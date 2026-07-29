require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');

const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const orderRoutes = require('./routes/orders');
const cartRoutes = require('./routes/cart');
const assistantRoutes = require('./routes/assistant');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
  })
);

// Makes the logged-in customer's info available in every template
// (e.g. for the "Hi, name" greeting in the header) without repeating
// this in every route.
app.use((req, res, next) => {
  res.locals.customer = req.session.customer || null;
  const cart = req.session.cart || {};
  res.locals.cartCount = Object.values(cart).reduce((sum, entry) => sum + entry.quantity, 0);
  next();
});

app.use('/', authRoutes);
app.use('/', productRoutes);
app.use('/orders', orderRoutes);
app.use('/cart', cartRoutes);
app.use('/assistant', assistantRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Furniture buyer app running at http://localhost:${PORT}`);
});
