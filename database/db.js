// This file is the only place in the app that talks directly to the
// database. Everywhere else asks these functions for what it needs.
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');

const db = new Database(path.join(__dirname, 'furniture.db'));

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// Placeholder catalogue data. Replace this list (or load it from
// somewhere else) once a real product catalogue is available.
const PLACEHOLDER_PRODUCTS = [
  {
    name: 'Oak Dining Table',
    description: 'Solid oak table, seats 6.',
    price: 450,
    image_url: 'https://placehold.co/300x200?text=Dining+Table',
  },
  {
    name: 'Velvet Armchair',
    description: 'Deep green velvet armchair.',
    price: 220,
    image_url: 'https://placehold.co/300x200?text=Armchair',
  },
  {
    name: 'Oak Bookshelf',
    description: '5-tier oak bookshelf.',
    price: 180,
    image_url: 'https://placehold.co/300x200?text=Bookshelf',
  },
  {
    name: 'Queen Bed Frame',
    description: 'Minimalist walnut bed frame.',
    price: 600,
    image_url: 'https://placehold.co/300x200?text=Bed+Frame',
  },
  {
    name: 'Round Coffee Table',
    description: 'Glass-top coffee table.',
    price: 150,
    image_url: 'https://placehold.co/300x200?text=Coffee+Table',
  },
  {
    name: 'Compact Office Desk',
    description: 'Desk with a single drawer.',
    price: 275,
    image_url: 'https://placehold.co/300x200?text=Office+Desk',
  },
];

function seedProductsIfEmpty() {
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM products').get();
  if (count > 0) return;

  const insert = db.prepare(
    'INSERT INTO products (name, description, price, image_url) VALUES (@name, @description, @price, @image_url)'
  );
  const insertMany = db.transaction((products) => {
    for (const product of products) insert.run(product);
  });
  insertMany(PLACEHOLDER_PRODUCTS);
}

seedProductsIfEmpty();

function getAllProducts() {
  return db.prepare('SELECT * FROM products ORDER BY id').all();
}

function getProductById(id) {
  return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
}

function createCustomer({ name, email, passwordHash, budgetLimit }) {
  const result = db
    .prepare(
      'INSERT INTO customers (name, email, password_hash, budget_limit) VALUES (?, ?, ?, ?)'
    )
    .run(name, email, passwordHash, budgetLimit);
  return findCustomerById(result.lastInsertRowid);
}

function findCustomerByEmail(email) {
  return db.prepare('SELECT * FROM customers WHERE email = ?').get(email);
}

function findCustomerById(id) {
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

// A ready-made login for local testing/demos, so you don't have to sign up
// every time. Only created once; safe to leave this running.
const TEST_LOGIN = { email: 'test@example.com', password: 'password123' };

function seedTestCustomerIfMissing() {
  if (findCustomerByEmail(TEST_LOGIN.email)) return;
  createCustomer({
    name: 'Test User',
    email: TEST_LOGIN.email,
    passwordHash: bcrypt.hashSync(TEST_LOGIN.password, 10),
    budgetLimit: 1000,
  });
}

seedTestCustomerIfMissing();

// Wipes the catalogue and replaces it with a new list of products, all in
// one all-or-nothing step. Used by scripts/import-catalog.js.
const replaceAllProducts = db.transaction((products) => {
  db.prepare('DELETE FROM products').run();
  const insert = db.prepare(
    'INSERT INTO products (name, description, price, image_url) VALUES (@name, @description, @price, @image_url)'
  );
  for (const product of products) insert.run(product);
});

function getTotalSpentByCustomer(customerId) {
  const { total } = db
    .prepare(
      'SELECT COALESCE(SUM(total_amount), 0) AS total FROM orders WHERE customer_id = ?'
    )
    .get(customerId);
  return total;
}

// Places one order covering every line in a cart (each { product, quantity }),
// recording the order and all of its line items in one all-or-nothing
// transaction — this is how a cart checkout becomes a single order.
const placeOrder = db.transaction((customerId, items) => {
  const totalAmount = items.reduce((sum, item) => sum + item.product.price * item.quantity, 0);
  const orderResult = db
    .prepare('INSERT INTO orders (customer_id, total_amount) VALUES (?, ?)')
    .run(customerId, totalAmount);

  const insertItem = db.prepare(
    'INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price) VALUES (?, ?, ?, ?, ?)'
  );
  for (const item of items) {
    insertItem.run(orderResult.lastInsertRowid, item.product.id, item.product.name, item.quantity, item.product.price);
  }

  return orderResult.lastInsertRowid;
});

// Every past order for a customer, newest first, each with its line items.
function getOrdersByCustomer(customerId) {
  const orders = db
    .prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC, id DESC')
    .all(customerId);

  const itemsStmt = db.prepare(
    'SELECT product_name, quantity, unit_price FROM order_items WHERE order_id = ? ORDER BY id'
  );

  return orders.map((order) => ({
    ...order,
    items: itemsStmt.all(order.id),
  }));
}

module.exports = {
  getAllProducts,
  getProductById,
  createCustomer,
  findCustomerByEmail,
  findCustomerById,
  getTotalSpentByCustomer,
  getOrdersByCustomer,
  placeOrder,
  replaceAllProducts,
};
