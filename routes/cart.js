const express = require('express');
const db = require('../database/db');
const requireLogin = require('../middleware/requireLogin');

const router = express.Router();

// The cart lives in the session (not the database) — it's a working list
// while shopping, not a record we need to keep once an order is placed.
// Shape: { "<productId>": quantity }
function getCart(req) {
  if (!req.session.cart) req.session.cart = {};
  return req.session.cart;
}

// Looks up each cart line's current product, dropping any that no longer
// exist in the catalogue (e.g. after a catalogue re-import).
function getCartItems(req) {
  const cart = getCart(req);
  const items = [];
  for (const [productIdText, quantity] of Object.entries(cart)) {
    const product = db.getProductById(Number(productIdText));
    if (!product) {
      delete cart[productIdText];
      continue;
    }
    items.push({ product, quantity, subtotal: product.price * quantity });
  }
  return items;
}

router.post('/add', requireLogin, (req, res) => {
  const productId = Number(req.body.productId);
  const quantity = Math.max(1, Number(req.body.quantity) || 1);
  const product = db.getProductById(productId);

  if (!product) {
    req.session.message = { type: 'error', text: 'That product could not be found.' };
    return res.redirect('/');
  }

  const cart = getCart(req);
  cart[productId] = (cart[productId] || 0) + quantity;

  req.session.message = { type: 'success', text: `Added ${quantity} x ${product.name} to your cart.` };
  res.redirect('/');
});

router.get('/', requireLogin, (req, res) => {
  const items = getCartItems(req);
  const cartTotal = items.reduce((sum, item) => sum + item.subtotal, 0);

  const customer = req.session.customer;
  const alreadySpent = db.getTotalSpentByCustomer(customer.id);
  const budgetRemaining = customer.budgetLimit - alreadySpent;

  const message = req.session.message;
  delete req.session.message;

  res.render('cart', { items, cartTotal, budgetRemaining, budgetLimit: customer.budgetLimit, message });
});

router.post('/update', requireLogin, (req, res) => {
  const productId = req.body.productId;
  const quantity = Number(req.body.quantity);
  const cart = getCart(req);

  if (!Number.isFinite(quantity) || quantity <= 0) {
    delete cart[productId];
  } else {
    cart[productId] = quantity;
  }
  res.redirect('/cart');
});

router.post('/remove', requireLogin, (req, res) => {
  const cart = getCart(req);
  delete cart[req.body.productId];
  res.redirect('/cart');
});

router.post('/checkout', requireLogin, (req, res) => {
  const items = getCartItems(req);

  if (items.length === 0) {
    req.session.message = { type: 'error', text: 'Your cart is empty.' };
    return res.redirect('/cart');
  }

  const customer = req.session.customer;
  const alreadySpent = db.getTotalSpentByCustomer(customer.id);
  const cartTotal = items.reduce((sum, item) => sum + item.subtotal, 0);

  if (alreadySpent + cartTotal > customer.budgetLimit) {
    req.session.message = {
      type: 'error',
      text: `Sorry, checking out ($${cartTotal.toFixed(2)}) would put you over your budget. You have $${(customer.budgetLimit - alreadySpent).toFixed(2)} left.`,
    };
    return res.redirect('/cart');
  }

  db.placeOrder(customer.id, items);
  req.session.cart = {};
  req.session.message = {
    type: 'success',
    text: `Order placed: ${items.length} item(s), $${cartTotal.toFixed(2)} total.`,
  };
  res.redirect('/orders');
});

module.exports = router;
