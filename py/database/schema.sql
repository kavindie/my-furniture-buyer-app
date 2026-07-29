-- One row per person who can log in. This is the only table the Python
-- app actually reads/writes — the catalogue, balance, and orders all
-- come from the real furniture shop API (see lib/furniture_api.py).
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  budget_limit REAL NOT NULL DEFAULT 1000,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
