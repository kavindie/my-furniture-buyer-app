const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../database/db');

const router = express.Router();

router.get('/signup', (req, res) => {
  res.render('signup', { error: null, form: { name: '', email: '', budgetLimit: 1000 } });
});

router.post('/signup', async (req, res) => {
  const { name, email, password, budgetLimit } = req.body;
  const form = { name, email, budgetLimit };

  if (!name || !email || !password) {
    return res.render('signup', { error: 'Please fill in every field.', form });
  }
  if (db.findCustomerByEmail(email)) {
    return res.render('signup', { error: 'That email is already registered.', form });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const parsedBudget = Number(budgetLimit);
  const customer = db.createCustomer({
    name,
    email,
    passwordHash,
    budgetLimit: Number.isFinite(parsedBudget) && parsedBudget > 0 ? parsedBudget : 1000,
  });

  req.session.customer = {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    budgetLimit: customer.budget_limit,
  };
  res.redirect('/');
});

router.get('/login', (req, res) => {
  res.render('login', { error: null, email: '' });
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const customer = db.findCustomerByEmail(email);

  const passwordMatches = customer && (await bcrypt.compare(password, customer.password_hash));
  if (!passwordMatches) {
    return res.render('login', { error: 'Incorrect email or password.', email });
  }

  req.session.customer = {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    budgetLimit: customer.budget_limit,
  };
  res.redirect('/');
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;
