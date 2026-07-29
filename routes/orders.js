const express = require('express');
const furnitureApi = require('../lib/furnitureApi');
const requireLogin = require('../middleware/requireLogin');

const router = express.Router();

router.get('/', requireLogin, async (req, res) => {
  let orders = [];
  let ordersError = null;
  try {
    orders = await furnitureApi.getOrderHistory();
  } catch (err) {
    ordersError = furnitureApi.friendlyErrorMessage(err, 'loading your orders');
  }

  let balance = null;
  let balanceError = null;
  try {
    const account = await furnitureApi.getBalance();
    balance = account.balance;
  } catch (err) {
    balanceError = furnitureApi.friendlyErrorMessage(err, 'loading your balance');
  }

  const checkoutResult = req.session.checkoutResult || null;
  delete req.session.checkoutResult;

  res.render('orders', { orders, ordersError, balance, balanceError, checkoutResult });
});

module.exports = router;
