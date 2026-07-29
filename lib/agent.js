// A small tool-calling shopping assistant, built on Azure OpenAI (the
// gpt-5-mini deployment configured in .env) using four tools that each
// map directly to a lib/furnitureApi.js function. place_order is handled
// specially: we never let the model execute it directly — see
// runTurn()/resolvePendingOrder() below.
const { AzureOpenAI } = require('openai');
const furnitureApi = require('./furnitureApi');

const client = new AzureOpenAI({
  endpoint: process.env.AZURE_OPENAI_ENDPOINT,
  apiKey: process.env.AZURE_OPENAI_API_KEY,
  apiVersion: process.env.AZURE_OPENAI_API_VERSION,
  deployment: process.env.AZURE_OPENAI_DEPLOYMENT,
});

// The catalogue's categories are fixed for the event, so we fetch them
// once (lazily, cached for the life of the process) and hand the exact
// list to the model directly — otherwise it has to guess category names
// for search_catalogue, and a guess that doesn't match exactly silently
// returns the wrong (or no) products instead of an error.
let categoriesPromise = null;
function getCategoriesCached() {
  if (!categoriesPromise) {
    categoriesPromise = furnitureApi.getCategories().catch((err) => {
      categoriesPromise = null; // allow a retry on the next turn
      throw err;
    });
  }
  return categoriesPromise;
}

const BASE_SYSTEM_PROMPT = `You are a shopping assistant for a furniture store. You help the logged-in user browse the real product catalogue and place real orders that spend their real account balance.

You have four tools:
- search_catalogue: browse products, filtered to zero, one, or several EXACT category names at once. It has NO fuzzy matching — it cannot filter by price, colour, or vibes like "cheap" or "cozy". When the user's request maps to one or more of the categories listed below, pass ALL of the matching ones in a single call (e.g. a request spanning "Chairs" and "Sofas & armchairs" should pass both). If nothing maps closely, omit categories, browse broadly, and apply that judgement yourself by reading the price/colours/name fields in the results.
- get_product: look up one product's full detail (including exact dimensions) once you already know its item_id from a search result.
- check_balance: check the user's real remaining balance.
- place_order: place a REAL order that immediately spends real money. Before calling it, always tell the user in plain language exactly which items, quantities, and unit prices you're about to order and the total cost, and ask them to confirm. Only call it after they have clearly confirmed. The app itself will show the user a confirmation step before anything is actually purchased, so don't worry about double-confirming — just be clear about what you're about to buy.

If place_order fails because of insufficient balance or an item that no longer exists, explain that back to the user in plain, friendly language (never a raw error) and suggest something concrete to try instead — a cheaper item, a smaller quantity, or checking their balance first.

Keep responses short and conversational.`;

function buildSystemPrompt(categories) {
  if (!categories || categories.length === 0) {
    return `${BASE_SYSTEM_PROMPT}\n\n(The category list is unavailable right now — omit categories on search_catalogue and browse broadly instead.)`;
  }
  const list = categories.map((c) => `"${c}"`).join(', ');
  return `${BASE_SYSTEM_PROMPT}\n\nThe exact category names available in the catalogue are: ${list}. Only ever pass category names from this exact list to search_catalogue.`;
}

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'search_catalogue',
      description:
        "List furniture products, filtered to zero, one, or several exact category names (case-insensitive) — pass every category from the catalogue's fixed list (given in your instructions) that's relevant to the user's request. Matching is exact, not fuzzy — you cannot filter by price, colour, or descriptive terms like 'cheap' or 'modern' through this tool. If nothing fits, omit categories and browse broadly, then apply that judgement yourself over the price, colours, and name fields it returns.",
      parameters: {
        type: 'object',
        properties: {
          categories: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Zero or more exact category names to filter by, e.g. ["Chairs", "Sofas & armchairs"]. Omit or leave empty to browse all categories.',
          },
          limit: {
            type: 'integer',
            description: 'Max results to return per category (default 30, max 100).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_product',
      description:
        'Look up full detail — including exact dimensions — for one specific product you already have the item_id for (e.g. from a search result). Does not return the product image. Cannot be used to search or browse.',
      parameters: {
        type: 'object',
        properties: {
          item_id: { type: 'string', description: 'The item_id of the product to look up.' },
        },
        required: ['item_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_balance',
      description:
        "Check the current user's real remaining balance before recommending or confirming a purchase. Always reflects the one user this agent is acting as — there is no way to check anyone else's balance.",
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'place_order',
      description:
        "Place a REAL order — one or more items in a single call — that immediately and irreversibly spends the user's real balance. Only call this after the user has explicitly confirmed the exact items, quantities, and total cost. Never call it speculatively.",
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            description: 'The line items to order.',
            items: {
              type: 'object',
              properties: {
                item_id: { type: 'string' },
                quantity: { type: 'integer', minimum: 1 },
                name: { type: 'string', description: "The product's name, for display in the confirmation." },
                unit_price: { type: 'number', description: "The product's price, for display in the confirmation." },
              },
              required: ['item_id', 'quantity', 'name', 'unit_price'],
            },
          },
        },
        required: ['items'],
      },
    },
  },
];

async function executeReadOnlyTool(name, args) {
  switch (name) {
    case 'search_catalogue': {
      const limit = Math.min(Math.max(1, Number(args.limit) || 30), 100);
      return furnitureApi.searchCatalogue({ categories: args.categories, limit });
    }
    case 'get_product':
      return furnitureApi.getProduct(args.item_id);
    case 'check_balance':
      return furnitureApi.getBalance();
    default:
      throw new Error(`Unknown read-only tool: ${name}`);
  }
}

const MAX_TOOL_ROUNDS = 6;

// Runs the model against the given message history until it produces a
// normal reply, executing every tool call except place_order along the
// way. If the model calls place_order, we stop immediately — *before*
// touching the real API — and hand back a pendingOrder for the caller to
// confirm with the human first.
async function runTurn(messages) {
  let categories = [];
  try {
    categories = await getCategoriesCached();
  } catch {
    categories = [];
  }
  const systemPrompt = buildSystemPrompt(categories);

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const completion = await client.chat.completions.create({
      model: process.env.AZURE_OPENAI_DEPLOYMENT,
      messages: [{ role: 'system', content: systemPrompt }, ...messages],
      tools: TOOLS,
    });

    const message = completion.choices[0].message;
    messages.push({ role: 'assistant', content: message.content, tool_calls: message.tool_calls });

    const toolCalls = message.tool_calls || [];
    if (toolCalls.length === 0) {
      return { messages, reply: message.content, pendingOrder: null };
    }

    const placeOrderCall = toolCalls.find((call) => call.function.name === 'place_order');
    const otherCalls = toolCalls.filter((call) => call !== placeOrderCall);

    for (const call of otherCalls) {
      let resultText;
      try {
        const args = JSON.parse(call.function.arguments || '{}');
        const result = await executeReadOnlyTool(call.function.name, args);
        resultText = JSON.stringify(result);
      } catch (err) {
        resultText = JSON.stringify({
          error: furnitureApi.friendlyErrorMessage(err, `calling ${call.function.name}`),
        });
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: resultText });
    }

    if (placeOrderCall) {
      const args = JSON.parse(placeOrderCall.function.arguments || '{}');
      return {
        messages,
        reply: message.content,
        pendingOrder: { toolCallId: placeOrderCall.id, items: args.items || [] },
      };
    }
  }

  return {
    messages,
    reply: "Sorry, I'm having trouble completing that — could you try rephrasing?",
    pendingOrder: null,
  };
}

// Called after the human confirms or cancels a pending place_order call.
// Appends the real (or cancelled) tool result, then lets the model react
// in its own words before handing control back to runTurn.
async function resolvePendingOrder(messages, pendingOrder, confirmed) {
  let resultText;
  if (!confirmed) {
    resultText = JSON.stringify({
      status: 'cancelled',
      message: 'The user did not confirm this order — it was not placed.',
    });
  } else {
    try {
      const order = await furnitureApi.placeOrder(
        pendingOrder.items.map((item) => ({ item_id: item.item_id, quantity: item.quantity }))
      );
      resultText = JSON.stringify(order);
    } catch (err) {
      resultText = JSON.stringify({ error: furnitureApi.friendlyErrorMessage(err, 'placing this order') });
    }
  }

  messages.push({ role: 'tool', tool_call_id: pendingOrder.toolCallId, content: resultText });
  return runTurn(messages);
}

module.exports = { runTurn, resolvePendingOrder };
