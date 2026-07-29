from flask import Blueprint, redirect, render_template, request, session

from lib import furniture_api
from middleware.require_login import require_login

cart_bp = Blueprint("cart", __name__)


# The cart lives in the session (not the database) — it's a working list
# while shopping, not a record we need to keep once an order is placed.
# Shape: { "<item_id>": { name, price, quantity } } — name/price are
# snapshotted from the catalogue page at add-time so viewing the cart
# doesn't need extra API calls; checkout still goes through the real API,
# which is the actual source of truth on price and availability.
def _get_cart():
    if "cart" not in session:
        session["cart"] = {}
    return session["cart"]


def _get_cart_items():
    cart = _get_cart()
    return [
        {
            "item_id": item_id,
            "name": entry["name"],
            "price": entry["price"],
            "quantity": entry["quantity"],
            "subtotal": entry["price"] * entry["quantity"],
        }
        for item_id, entry in cart.items()
    ]


@cart_bp.route("/add", methods=["POST"])
@require_login
def add():
    item_id = request.form.get("item_id")
    name = request.form.get("name")
    try:
        price = float(request.form.get("price"))
    except (TypeError, ValueError):
        price = None
    try:
        quantity = max(1, int(request.form.get("quantity", 1)))
    except (TypeError, ValueError):
        quantity = 1

    if not item_id or not name or price is None:
        session["message"] = {"type": "error", "text": "That product could not be added."}
        return redirect("/")

    cart = _get_cart()
    existing = cart.get(item_id)
    cart[item_id] = {"name": name, "price": price, "quantity": (existing["quantity"] if existing else 0) + quantity}
    session["cart"] = cart

    session["message"] = {"type": "success", "text": f"Added {quantity} x {name} to your cart."}
    return redirect("/")


@cart_bp.route("/", methods=["GET"], strict_slashes=False)
@require_login
def view():
    items = _get_cart_items()
    cart_total = sum(item["subtotal"] for item in items)

    balance = None
    balance_error = None
    try:
        account = furniture_api.get_balance()
        balance = account["balance"]
    except Exception as err:
        balance_error = furniture_api.friendly_error_message(err, "loading your balance")

    message = session.pop("message", None)

    return render_template(
        "cart.html", items=items, cart_total=cart_total, balance=balance, balance_error=balance_error, message=message
    )


@cart_bp.route("/update", methods=["POST"])
@require_login
def update():
    item_id = request.form.get("item_id")
    cart = _get_cart()

    if item_id not in cart:
        return redirect("/cart")

    try:
        quantity = int(request.form.get("quantity"))
    except (TypeError, ValueError):
        quantity = None

    if not quantity or quantity <= 0:
        del cart[item_id]
    else:
        cart[item_id]["quantity"] = quantity
    session["cart"] = cart
    return redirect("/cart")


@cart_bp.route("/remove", methods=["POST"])
@require_login
def remove():
    cart = _get_cart()
    cart.pop(request.form.get("item_id"), None)
    session["cart"] = cart
    return redirect("/cart")


# Places the whole cart as one real order (the API accepts a multi-line
# `items` array). If anything's wrong — not enough balance, an item that
# no longer exists — the whole order is rejected and the cart is left
# untouched so it can be fixed and retried; nothing is spent either way.
@cart_bp.route("/checkout", methods=["POST"])
@require_login
def checkout():
    items = _get_cart_items()

    if not items:
        session["message"] = {"type": "error", "text": "Your cart is empty."}
        return redirect("/cart")

    name_by_item_id = {item["item_id"]: item["name"] for item in items}

    try:
        order = furniture_api.place_order([{"item_id": item["item_id"], "quantity": item["quantity"]} for item in items])
        session["cart"] = {}
        session["checkout_result"] = {
            "status": "success",
            "order_id": order["order_id"],
            "total_price": order["total_price"],
            "remaining_balance": order["remaining_balance"],
            "items": [
                {**line, "name": name_by_item_id.get(line["item_id"], line["item_id"])} for line in order["items"]
            ],
        }
    except Exception as err:
        session["checkout_result"] = {
            "status": "error",
            "message": furniture_api.friendly_error_message(err, "placing this order"),
        }

    return redirect("/orders")
