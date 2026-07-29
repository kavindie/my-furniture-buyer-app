const express = require('express');
const furnitureApi = require('../lib/furnitureApi');

const router = express.Router();

const PAGE_SIZE = 60;

// Anyone can browse the catalogue, logged in or not. Only placing an
// order (routes/cart.js) requires being logged in.
router.get('/', async (req, res) => {
  const customer = req.session.customer || null;
  const skip = Math.max(0, Number(req.query.skip) || 0);
  const category = req.query.category || null;

  let products = [];
  let catalogueError = null;
  try {
    products = await furnitureApi.searchCatalogue({ category, limit: PAGE_SIZE, skip });
  } catch (err) {
    catalogueError = furnitureApi.friendlyErrorMessage(err, 'loading the catalogue');
  }

  let categories = [];
  try {
    categories = await furnitureApi.getCategories();
  } catch {
    // Non-critical — the category filter just won't be offered.
  }

  let balance = null;
  let balanceError = null;
  if (customer) {
    try {
      const account = await furnitureApi.getBalance();
      balance = account.balance;
    } catch (err) {
      balanceError = furnitureApi.friendlyErrorMessage(err, 'loading your balance');
    }
  }

  const message = req.session.message;
  delete req.session.message;

  res.render('home', {
    products,
    catalogueError,
    categories,
    selectedCategory: category,
    skip,
    pageSize: PAGE_SIZE,
    balance,
    balanceError,
    message,
  });
});

module.exports = router;
