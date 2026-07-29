from flask import Blueprint, render_template, session

from lib import furniture_api
from middleware.require_login import require_login

orders_bp = Blueprint("orders", __name__)


@orders_bp.route("/", methods=["GET"], strict_slashes=False)
@require_login
def index():
    orders = []
    orders_error = None
    try:
        orders = furniture_api.get_order_history()
    except Exception as err:
        orders_error = furniture_api.friendly_error_message(err, "loading your orders")

    balance = None
    balance_error = None
    try:
        account = furniture_api.get_balance()
        balance = account["balance"]
    except Exception as err:
        balance_error = furniture_api.friendly_error_message(err, "loading your balance")

    checkout_result = session.pop("checkout_result", None)

    return render_template(
        "orders.html",
        orders=orders,
        orders_error=orders_error,
        balance=balance,
        balance_error=balance_error,
        checkout_result=checkout_result,
    )
