const express = require('express');
const agent = require('../lib/agent');
const requireLogin = require('../middleware/requireLogin');

const router = express.Router();

// Product-returning tools whose results should render as catalogue-style
// cards (image, category, name, price) instead of raw JSON.
const PRODUCT_TOOLS = new Set(['search_catalogue', 'get_product']);

// Turns the raw OpenAI-style message history into something simple to
// render: user/assistant text bubbles, a light "used a tool" note, and
// product cards for any search_catalogue/get_product result.
function toDisplayMessages(messages) {
  const display = [];
  const toolNameByCallId = {};

  for (const message of messages) {
    if (message.role === 'user') {
      display.push({ type: 'user', text: message.content });
    } else if (message.role === 'assistant') {
      if (message.content) {
        display.push({ type: 'assistant', text: message.content });
      }
      for (const call of message.tool_calls || []) {
        toolNameByCallId[call.id] = call.function.name;
        display.push({ type: 'tool-call', name: call.function.name });
      }
    } else if (message.role === 'tool') {
      const toolName = toolNameByCallId[message.tool_call_id];
      if (!PRODUCT_TOOLS.has(toolName)) continue;
      try {
        const parsed = JSON.parse(message.content);
        const products = Array.isArray(parsed) ? parsed : [parsed];
        if (products.length > 0 && products[0] && products[0].item_id) {
          display.push({ type: 'product-list', products });
        }
      } catch {
        // Not parseable product JSON (e.g. an error object) — skip display.
      }
    }
  }
  return display;
}

router.get('/', requireLogin, (req, res) => {
  const messages = req.session.agentMessages || [];
  const pendingOrder = req.session.pendingOrder || null;
  const message = req.session.message;
  delete req.session.message;
  res.render('assistant', { display: toDisplayMessages(messages), pendingOrder, message });
});

router.post('/message', requireLogin, async (req, res) => {
  const text = (req.body.message || '').trim();
  if (!text) return res.redirect('/assistant');

  const messages = req.session.agentMessages || [];
  messages.push({ role: 'user', content: text });

  try {
    const result = await agent.runTurn(messages);
    req.session.agentMessages = result.messages;
    req.session.pendingOrder = result.pendingOrder;
  } catch (err) {
    req.session.agentMessages = messages;
    req.session.message = { type: 'error', text: `The assistant hit a problem: ${err.message}` };
  }

  res.redirect('/assistant');
});

router.post('/confirm-order', requireLogin, async (req, res) => {
  const messages = req.session.agentMessages || [];
  const pendingOrder = req.session.pendingOrder;
  if (!pendingOrder) return res.redirect('/assistant');

  try {
    const result = await agent.resolvePendingOrder(messages, pendingOrder, true);
    req.session.agentMessages = result.messages;
    req.session.pendingOrder = result.pendingOrder;
  } catch (err) {
    req.session.message = { type: 'error', text: `The assistant hit a problem: ${err.message}` };
  }

  res.redirect('/assistant');
});

router.post('/cancel-order', requireLogin, async (req, res) => {
  const messages = req.session.agentMessages || [];
  const pendingOrder = req.session.pendingOrder;
  if (!pendingOrder) return res.redirect('/assistant');

  try {
    const result = await agent.resolvePendingOrder(messages, pendingOrder, false);
    req.session.agentMessages = result.messages;
    req.session.pendingOrder = result.pendingOrder;
  } catch (err) {
    req.session.message = { type: 'error', text: `The assistant hit a problem: ${err.message}` };
  }

  res.redirect('/assistant');
});

module.exports = router;
