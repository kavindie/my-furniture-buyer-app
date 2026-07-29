# Data Model

This describes the main "things" the app needs to remember, based on
[requirements.md](requirements.md), and how they connect to each other.

```mermaid
classDiagram
    class Customer {
        int id
        string name
        string email
        string password_hash
        float budget_limit
        datetime created_at
    }

    class Product {
        int id
        string name
        string description
        float price
        string image_url
    }

    class Order {
        int id
        int customer_id
        datetime created_at
        string status
        float total_amount
    }

    class OrderItem {
        int id
        int order_id
        int product_id
        int quantity
        float unit_price
    }

    Customer "1" --> "*" Order : places
    Order "1" --> "*" OrderItem : contains
    Product "1" --> "*" OrderItem : appears in
```

## In plain English

**Customer** — one row per person who can log in. Holds their name, email,
scrambled password (never the real password), and their **budget_limit**: the
most they're allowed to spend in total. `password_hash` is what makes login
possible; `budget_limit` is what makes the "can't overspend" rule possible.

**Product** — one row per item in the catalogue: what it's called, what it
costs, a description, and a picture. This is the same for every customer —
nobody edits Products, they just browse them.

**Order** — created the moment a customer places an order. It links back to
exactly one Customer (`customer_id`), records when it happened, its status
(e.g. "placed"), and a `total_amount` — the order's total cost, stored so
reports don't have to recalculate it every time.

**OrderItem** — an order is rarely just one product, so each Order is broken
into line items: "2 of this chair," "1 of that table." Each OrderItem records
which Order it belongs to, which Product it is, how many (`quantity`), and the
product's price *at the time of purchase* (`unit_price`). That last detail
matters: if a product's price changes later, past orders should still show
what the customer actually paid, not today's price.

## How the pieces answer the requirements

- **Entity model**: Customer, Product, Order, and OrderItem are the four
  things the app remembers — this page.
- **Login**: Customer's `email` + `password_hash` tell users apart.
- **Save data**: all four become tables in the SQLite database — they persist
  after the app restarts.
- **Workflow/controller logic** ("can't overspend"): before an Order is saved,
  the app adds up `total_amount` across a Customer's existing Orders, adds the
  new order's cost, and rejects it if the sum would exceed `budget_limit`.
- **Reports**: "past orders" = a Customer's Orders (with their OrderItems);
  "total spent" = the sum of `total_amount` across those Orders. No new tables
  needed — reports are just questions asked of this same data.

## One thing to decide

Right now `budget_limit` lives directly on Customer — one fixed budget per
person. If the budget should instead reset per month, or be set by an admin
separately from the customer's own record, that would call for a separate
**Budget** entity instead. Flagging this now in case it matters for the demo.
