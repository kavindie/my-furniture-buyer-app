"""A small tool-calling shopping assistant, built on Azure OpenAI (the
gpt-5-mini deployment configured in .env) using four tools that each map
directly to a lib/furniture_api.py function. place_order is handled
specially: we never let the model execute it directly — see
run_turn()/resolve_pending_order() below.
"""
import json
import os

from openai import AzureOpenAI

from . import furniture_api

DEPLOYMENT = os.environ.get("AZURE_OPENAI_DEPLOYMENT")

client = AzureOpenAI(
    azure_endpoint=os.environ.get("AZURE_OPENAI_ENDPOINT"),
    api_key=os.environ.get("AZURE_OPENAI_API_KEY"),
    api_version=os.environ.get("AZURE_OPENAI_API_VERSION"),
    azure_deployment=DEPLOYMENT,
)

# The catalogue's categories are fixed for the event, so we fetch them
# once (lazily, cached for the life of the process) and hand the exact
# list to the model directly — otherwise it has to guess category names
# for search_catalogue, and a guess that doesn't match exactly silently
# returns the wrong (or no) products instead of an error.
_categories_cache = None


def _get_categories_cached():
    global _categories_cache
    if _categories_cache is None:
        _categories_cache = furniture_api.get_categories()
    return _categories_cache


BASE_SYSTEM_PROMPT = """You are a shopping assistant for a furniture store. You help the logged-in user browse the real product catalogue and place real orders that spend their real account balance.

You have four tools:
- search_catalogue: browse products, filtered to zero, one, or several EXACT category names at once. It has NO fuzzy matching — it cannot filter by price, colour, or vibes like "cheap" or "cozy". When the user's request maps to one or more of the categories listed below, pass ALL of the matching ones in a single call (e.g. a request spanning "Chairs" and "Sofas & armchairs" should pass both). If nothing maps closely, omit categories, browse broadly, and apply that judgement yourself by reading the price/colours/name fields in the results.
- get_product: look up one product's full detail (including exact dimensions) once you already know its item_id from a search result.
- check_balance: check the user's real remaining balance.
- place_order: place a REAL order that immediately spends real money. Before calling it, always tell the user in plain language exactly which items, quantities, and unit prices you're about to order and the total cost, and ask them to confirm. Only call it after they have clearly confirmed. The app itself will show the user a confirmation step before anything is actually purchased, so don't worry about double-confirming — just be clear about what you're about to buy.

If place_order fails because of insufficient balance or an item that no longer exists, explain that back to the user in plain, friendly language (never a raw error) and suggest something concrete to try instead — a cheaper item, a smaller quantity, or checking their balance first.

Keep responses short and conversational."""


def _build_system_prompt(categories):
    if not categories:
        return (
            f"{BASE_SYSTEM_PROMPT}\n\n"
            "(The category list is unavailable right now — omit categories on search_catalogue "
            "and browse broadly instead.)"
        )
    listing = ", ".join(f'"{c}"' for c in categories)
    return (
        f"{BASE_SYSTEM_PROMPT}\n\nThe exact category names available in the catalogue are: {listing}. "
        "Only ever pass category names from this exact list to search_catalogue."
    )


TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "search_catalogue",
            "description": (
                "List furniture products, filtered to zero, one, or several exact category names "
                "(case-insensitive) — pass every category from the catalogue's fixed list (given in "
                "your instructions) that's relevant to the user's request. Matching is exact, not "
                "fuzzy — you cannot filter by price, colour, or descriptive terms like 'cheap' or "
                "'modern' through this tool. If nothing fits, omit categories and browse broadly, "
                "then apply that judgement yourself over the price, colours, and name fields it returns."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "categories": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": (
                            'Zero or more exact category names to filter by, e.g. '
                            '["Chairs", "Sofas & armchairs"]. Omit or leave empty to browse all categories.'
                        ),
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Max results to return per category (default 30, max 100).",
                    },
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_product",
            "description": (
                "Look up full detail — including exact dimensions — for one specific product you "
                "already have the item_id for (e.g. from a search result). Does not return the "
                "product image. Cannot be used to search or browse."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "item_id": {"type": "string", "description": "The item_id of the product to look up."},
                },
                "required": ["item_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "check_balance",
            "description": (
                "Check the current user's real remaining balance before recommending or confirming "
                "a purchase. Always reflects the one user this agent is acting as — there is no way "
                "to check anyone else's balance."
            ),
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "place_order",
            "description": (
                "Place a REAL order — one or more items in a single call — that immediately and "
                "irreversibly spends the user's real balance. Only call this after the user has "
                "explicitly confirmed the exact items, quantities, and total cost. Never call it "
                "speculatively."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "description": "The line items to order.",
                        "items": {
                            "type": "object",
                            "properties": {
                                "item_id": {"type": "string"},
                                "quantity": {"type": "integer", "minimum": 1},
                                "name": {
                                    "type": "string",
                                    "description": "The product's name, for display in the confirmation.",
                                },
                                "unit_price": {
                                    "type": "number",
                                    "description": "The product's price, for display in the confirmation.",
                                },
                            },
                            "required": ["item_id", "quantity", "name", "unit_price"],
                        },
                    },
                },
                "required": ["items"],
            },
        },
    },
]


def _execute_read_only_tool(name, args):
    if name == "search_catalogue":
        limit = min(max(1, int(args.get("limit") or 30)), 100)
        return furniture_api.search_catalogue(categories=args.get("categories"), limit=limit)
    if name == "get_product":
        return furniture_api.get_product(args["item_id"])
    if name == "check_balance":
        return furniture_api.get_balance()
    raise ValueError(f"Unknown read-only tool: {name}")


MAX_TOOL_ROUNDS = 6


# Runs the model against the given message history until it produces a
# normal reply, executing every tool call except place_order along the
# way. If the model calls place_order, we stop immediately — *before*
# touching the real API — and hand back a pending_order for the caller
# to confirm with the human first.
def run_turn(messages):
    try:
        categories = _get_categories_cached()
    except Exception:
        categories = []
    system_prompt = _build_system_prompt(categories)

    for _ in range(MAX_TOOL_ROUNDS):
        completion = client.chat.completions.create(
            model=DEPLOYMENT,
            messages=[{"role": "system", "content": system_prompt}] + messages,
            tools=TOOLS,
        )

        message = completion.choices[0].message
        tool_calls = message.tool_calls or []

        assistant_message = {"role": "assistant", "content": message.content}
        if tool_calls:
            assistant_message["tool_calls"] = [
                {
                    "id": call.id,
                    "type": "function",
                    "function": {"name": call.function.name, "arguments": call.function.arguments},
                }
                for call in tool_calls
            ]
        messages.append(assistant_message)

        if not tool_calls:
            return {"messages": messages, "reply": message.content, "pending_order": None}

        place_order_call = next((c for c in tool_calls if c.function.name == "place_order"), None)
        other_calls = [c for c in tool_calls if c is not place_order_call]

        for call in other_calls:
            try:
                args = json.loads(call.function.arguments or "{}")
                result = _execute_read_only_tool(call.function.name, args)
                result_text = json.dumps(result)
            except Exception as err:
                result_text = json.dumps(
                    {"error": furniture_api.friendly_error_message(err, f"calling {call.function.name}")}
                )
            messages.append({"role": "tool", "tool_call_id": call.id, "content": result_text})

        if place_order_call:
            args = json.loads(place_order_call.function.arguments or "{}")
            return {
                "messages": messages,
                "reply": message.content,
                "pending_order": {"tool_call_id": place_order_call.id, "items": args.get("items") or []},
            }

    return {
        "messages": messages,
        "reply": "Sorry, I'm having trouble completing that — could you try rephrasing?",
        "pending_order": None,
    }


# Called after the human confirms or cancels a pending place_order call.
# Appends the real (or cancelled) tool result, then lets the model react
# in its own words before handing control back to run_turn.
def resolve_pending_order(messages, pending_order, confirmed):
    if not confirmed:
        result_text = json.dumps(
            {"status": "cancelled", "message": "The user did not confirm this order — it was not placed."}
        )
    else:
        try:
            order = furniture_api.place_order(
                [
                    {"item_id": item["item_id"], "quantity": item["quantity"]}
                    for item in pending_order["items"]
                ]
            )
            result_text = json.dumps(order)
        except Exception as err:
            result_text = json.dumps({"error": furniture_api.friendly_error_message(err, "placing this order")})

    messages.append({"role": "tool", "tool_call_id": pending_order["tool_call_id"], "content": result_text})
    return run_turn(messages)
