import os
from pathlib import Path

from dotenv import load_dotenv

# The .env file lives at the repo root, one level up from this py/ folder.
load_dotenv(Path(__file__).parent.parent / ".env")

from flask import Flask, session  # noqa: E402  (must come after load_dotenv)
from flask_session import Session  # noqa: E402

from routes.auth import auth_bp  # noqa: E402
from routes.products import products_bp  # noqa: E402
from routes.orders import orders_bp  # noqa: E402
from routes.cart import cart_bp  # noqa: E402
from routes.assistant import assistant_bp  # noqa: E402

app = Flask(__name__, static_url_path="")

app.secret_key = os.environ.get("SESSION_SECRET")
app.config["SESSION_TYPE"] = "filesystem"
app.config["SESSION_FILE_DIR"] = str(Path(__file__).parent / "flask_session")
app.config["SESSION_PERMANENT"] = False
Session(app)


# Makes the logged-in customer's info available in every template (e.g.
# for the "Hi, name" greeting in the header) without repeating this in
# every route.
@app.context_processor
def inject_globals():
    customer = session.get("customer")
    cart = session.get("cart") or {}
    cart_count = sum(entry["quantity"] for entry in cart.values())
    return {"customer": customer, "cart_count": cart_count}


app.register_blueprint(auth_bp)
app.register_blueprint(products_bp)
app.register_blueprint(orders_bp, url_prefix="/orders")
app.register_blueprint(cart_bp, url_prefix="/cart")
app.register_blueprint(assistant_bp, url_prefix="/assistant")

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 3000))
    print(f"Furniture buyer app running at http://localhost:{port}")
    app.run(port=port)
