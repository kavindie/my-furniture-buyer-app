from flask import Blueprint, render_template, request, session

from lib import furniture_api

products_bp = Blueprint("products", __name__)

PAGE_SIZE = 60


# Anyone can browse the catalogue, logged in or not. Only placing an
# order (routes/cart.py) requires being logged in.
@products_bp.route("/", methods=["GET"])
def home():
    customer = session.get("customer")
    try:
        skip = max(0, int(request.args.get("skip", 0)))
    except ValueError:
        skip = 0
    category = request.args.get("category") or None

    products = []
    catalogue_error = None
    try:
        products = furniture_api.search_catalogue(category=category, limit=PAGE_SIZE, skip=skip)
    except Exception as err:
        catalogue_error = furniture_api.friendly_error_message(err, "loading the catalogue")

    categories = []
    try:
        categories = furniture_api.get_categories()
    except Exception:
        pass  # Non-critical — the category filter just won't be offered.

    balance = None
    balance_error = None
    if customer:
        try:
            account = furniture_api.get_balance()
            balance = account["balance"]
        except Exception as err:
            balance_error = furniture_api.friendly_error_message(err, "loading your balance")

    message = session.pop("message", None)

    return render_template(
        "home.html",
        products=products,
        catalogue_error=catalogue_error,
        categories=categories,
        selected_category=category,
        skip=skip,
        page_size=PAGE_SIZE,
        balance=balance,
        balance_error=balance_error,
        message=message,
    )
