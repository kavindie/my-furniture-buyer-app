const express = require('express');
const db = require('../database/db');
const requireLogin = require('../middleware/requireLogin');

const router = express.Router();

router.get('/', requireLogin, (req, res) => {
  const customer = req.session.customer;
  const orders = db.getOrdersByCustomer(customer.id);
  const totalSpent = db.getTotalSpentByCustomer(customer.id);
  res.render('orders', { orders, totalSpent, budgetLimit: customer.budgetLimit });
});

module.exports = router;
