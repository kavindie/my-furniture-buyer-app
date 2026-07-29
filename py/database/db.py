"""This file is the only place in the app that talks directly to the
database. Everywhere else asks these functions for what it needs.

Only the `customers` table is used — the catalogue, balance, and orders
all come from the real furniture shop API instead (see
lib/furniture_api.py). An earlier version of this app kept its own local
products/orders tables before switching over to that real API; those are
dropped here since nothing reads them anymore.
"""
import sqlite3
from contextlib import contextmanager
from pathlib import Path

import bcrypt

DB_PATH = Path(__file__).parent / "furniture.db"
SCHEMA_PATH = Path(__file__).parent / "schema.sql"


@contextmanager
def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _init_schema():
    with get_connection() as conn:
        conn.executescript(SCHEMA_PATH.read_text())


def create_customer(name, email, password_hash, budget_limit):
    with get_connection() as conn:
        cursor = conn.execute(
            "INSERT INTO customers (name, email, password_hash, budget_limit) VALUES (?, ?, ?, ?)",
            (name, email, password_hash, budget_limit),
        )
        new_id = cursor.lastrowid
    return find_customer_by_id(new_id)


def find_customer_by_email(email):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM customers WHERE email = ?", (email,)).fetchone()
    return dict(row) if row else None


def find_customer_by_id(customer_id):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM customers WHERE id = ?", (customer_id,)).fetchone()
    return dict(row) if row else None


# A ready-made login for local testing/demos, so you don't have to sign up
# every time. Only created once; safe to leave this running.
TEST_LOGIN = {"email": "test@example.com", "password": "password123"}


def _seed_test_customer_if_missing():
    if find_customer_by_email(TEST_LOGIN["email"]):
        return
    password_hash = bcrypt.hashpw(TEST_LOGIN["password"].encode(), bcrypt.gensalt()).decode()
    create_customer("Test User", TEST_LOGIN["email"], password_hash, 1000)


_init_schema()
_seed_test_customer_if_missing()
