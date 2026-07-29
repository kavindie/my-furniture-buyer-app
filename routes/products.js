const express = require('express');
const db = require('../database/db');

const router = express.Router();

// Anyone can browse the catalogue, logged in or not. Only placing an
// order (routes/orders.js) requires being logged in.
router.get('/', (req, res) => {
  const products = db.getAllProducts();
  const customer = req.session.customer || null;

  let totalSpent = null;
  let budgetRemaining = null;
  if (customer) {
    totalSpent = db.getTotalSpentByCustomer(customer.id);
    budgetRemaining = customer.budgetLimit - totalSpent;
  }

  const message = req.session.message;
  delete req.session.message;

  res.render('home', { products, totalSpent, budgetRemaining, message });
});

module.exports = router;
