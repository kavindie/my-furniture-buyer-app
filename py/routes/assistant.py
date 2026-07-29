import json

from flask import Blueprint, redirect, render_template, request, session

from lib import agent
from middleware.require_login import require_login

assistant_bp = Blueprint("assistant", __name__)

# Product-returning tools whose results should render as catalogue-style
# cards (image, category, name, price) instead of raw JSON.
PRODUCT_TOOLS = {"search_catalogue", "get_product"}


# Turns the raw message history into something simple to render:
# user/assistant text bubbles, a light "used a tool" note, and product
# cards for any search_catalogue/get_product result.
def _to_display_messages(messages):
    display = []
    tool_name_by_call_id = {}

    for message in messages:
        role = message.get("role")
        if role == "user":
            display.append({"type": "user", "text": message.get("content")})
        elif role == "assistant":
            if message.get("content"):
                display.append({"type": "assistant", "text": message["content"]})
            for call in message.get("tool_calls") or []:
                tool_name_by_call_id[call["id"]] = call["function"]["name"]
                display.append({"type": "tool-call", "name": call["function"]["name"]})
        elif role == "tool":
            tool_name = tool_name_by_call_id.get(message.get("tool_call_id"))
            if tool_name not in PRODUCT_TOOLS:
                continue
            try:
                parsed = json.loads(message["content"])
            except (json.JSONDecodeError, TypeError):
                continue
            products = parsed if isinstance(parsed, list) else [parsed]
            if products and isinstance(products[0], dict) and products[0].get("item_id"):
                display.append({"type": "product-list", "products": products})
    return display


@assistant_bp.route("/", methods=["GET"], strict_slashes=False)
@require_login
def index():
    messages = session.get("agent_messages") or []
    pending_order = session.get("pending_order")
    message = session.pop("message", None)

    pending_order_total = None
    if pending_order:
        pending_order_total = sum(item["quantity"] * item["unit_price"] for item in pending_order["items"])

    return render_template(
        "assistant.html",
        display=_to_display_messages(messages),
        pending_order=pending_order,
        pending_order_total=pending_order_total,
        message=message,
    )


@assistant_bp.route("/message", methods=["POST"])
@require_login
def send_message():
    text = (request.form.get("message") or "").strip()
    if not text:
        return redirect("/assistant")

    messages = session.get("agent_messages") or []
    messages.append({"role": "user", "content": text})

    try:
        result = agent.run_turn(messages)
        session["agent_messages"] = result["messages"]
        session["pending_order"] = result["pending_order"]
    except Exception as err:
        session["agent_messages"] = messages
        session["message"] = {"type": "error", "text": f"The assistant hit a problem: {err}"}

    return redirect("/assistant")


@assistant_bp.route("/confirm-order", methods=["POST"])
@require_login
def confirm_order():
    messages = session.get("agent_messages") or []
    pending_order = session.get("pending_order")
    if not pending_order:
        return redirect("/assistant")

    try:
        result = agent.resolve_pending_order(messages, pending_order, True)
        session["agent_messages"] = result["messages"]
        session["pending_order"] = result["pending_order"]
    except Exception as err:
        session["message"] = {"type": "error", "text": f"The assistant hit a problem: {err}"}

    return redirect("/assistant")


@assistant_bp.route("/cancel-order", methods=["POST"])
@require_login
def cancel_order():
    messages = session.get("agent_messages") or []
    pending_order = session.get("pending_order")
    if not pending_order:
        return redirect("/assistant")

    try:
        result = agent.resolve_pending_order(messages, pending_order, False)
        session["agent_messages"] = result["messages"]
        session["pending_order"] = result["pending_order"]
    except Exception as err:
        session["message"] = {"type": "error", "text": f"The assistant hit a problem: {err}"}

    return redirect("/assistant")
