const express = require('express');
const furnitureApi = require('../lib/furnitureApi');
const requireLogin = require('../middleware/requireLogin');

const router = express.Router();

// The cart lives in the session (not the database) — it's a working list
// while shopping, not a record we need to keep once an order is placed.
// Shape: { "<itemId>": { name, price, quantity } } — name/price are
// snapshotted from the catalogue page at add-time so viewing the cart
// doesn't need extra API calls; checkout still goes through the real API,
// which is the actual source of truth on price and availability.
function getCart(req) {
  if (!req.session.cart) req.session.cart = {};
  return req.session.cart;
}

function getCartItems(req) {
  const cart = getCart(req);
  return Object.entries(cart).map(([itemId, entry]) => ({
    itemId,
    name: entry.name,
    price: entry.price,
    quantity: entry.quantity,
    subtotal: entry.price * entry.quantity,
  }));
}

router.post('/add', requireLogin, (req, res) => {
  const itemId = req.body.itemId;
  const name = req.body.name;
  const price = Number(req.body.price);
  const quantity = Math.max(1, Number(req.body.quantity) || 1);

  if (!itemId || !name || !Number.isFinite(price)) {
    req.session.message = { type: 'error', text: 'That product could not be added.' };
    return res.redirect('/');
  }

  const cart = getCart(req);
  const existing = cart[itemId];
  cart[itemId] = { name, price, quantity: (existing ? existing.quantity : 0) + quantity };

  req.session.message = { type: 'success', text: `Added ${quantity} x ${name} to your cart.` };
  res.redirect('/');
});

router.get('/', requireLogin, async (req, res) => {
  const items = getCartItems(req);
  const cartTotal = items.reduce((sum, item) => sum + item.subtotal, 0);

  let balance = null;
  let balanceError = null;
  try {
    const account = await furnitureApi.getBalance();
    balance = account.balance;
  } catch (err) {
    balanceError = furnitureApi.friendlyErrorMessage(err, 'loading your balance');
  }

  const message = req.session.message;
  delete req.session.message;

  res.render('cart', { items, cartTotal, balance, balanceError, message });
});

router.post('/update', requireLogin, (req, res) => {
  const itemId = req.body.itemId;
  const quantity = Number(req.body.quantity);
  const cart = getCart(req);

  if (!cart[itemId]) return res.redirect('/cart');

  if (!Number.isFinite(quantity) || quantity <= 0) {
    delete cart[itemId];
  } else {
    cart[itemId].quantity = quantity;
  }
  res.redirect('/cart');
});

router.post('/remove', requireLogin, (req, res) => {
  const cart = getCart(req);
  delete cart[req.body.itemId];
  res.redirect('/cart');
});

// Places the whole cart as one real order (the API accepts a multi-line
// `items` array). If anything's wrong — not enough balance, an item that
// no longer exists — the whole order is rejected and the cart is left
// untouched so it can be fixed and retried; nothing is spent either way.
router.post('/checkout', requireLogin, async (req, res) => {
  const items = getCartItems(req);

  if (items.length === 0) {
    req.session.message = { type: 'error', text: 'Your cart is empty.' };
    return res.redirect('/cart');
  }

  const nameByItemId = Object.fromEntries(items.map((item) => [item.itemId, item.name]));

  try {
    const order = await furnitureApi.placeOrder(
      items.map((item) => ({ item_id: item.itemId, quantity: item.quantity }))
    );
    req.session.cart = {};
    req.session.checkoutResult = {
      status: 'success',
      orderId: order.order_id,
      totalPrice: order.total_price,
      remainingBalance: order.remaining_balance,
      items: order.items.map((line) => ({
        ...line,
        name: nameByItemId[line.item_id] || line.item_id,
      })),
    };
  } catch (err) {
    req.session.checkoutResult = {
      status: 'error',
      message: furnitureApi.friendlyErrorMessage(err, 'placing this order'),
    };
  }

  res.redirect('/orders');
});

module.exports = router;
