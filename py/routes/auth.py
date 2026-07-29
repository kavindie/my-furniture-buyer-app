import bcrypt
from flask import Blueprint, redirect, render_template, request, session

from database import db

auth_bp = Blueprint("auth", __name__)


@auth_bp.route("/signup", methods=["GET"])
def signup_form():
    return render_template("signup.html", error=None, form={"name": "", "email": "", "budget_limit": 1000})


@auth_bp.route("/signup", methods=["POST"])
def signup():
    name = request.form.get("name", "")
    email = request.form.get("email", "")
    password = request.form.get("password", "")
    budget_limit_raw = request.form.get("budget_limit", "")
    form = {"name": name, "email": email, "budget_limit": budget_limit_raw}

    if not name or not email or not password:
        return render_template("signup.html", error="Please fill in every field.", form=form)
    if db.find_customer_by_email(email):
        return render_template("signup.html", error="That email is already registered.", form=form)

    password_hash = bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()
    try:
        parsed_budget = float(budget_limit_raw)
    except (TypeError, ValueError):
        parsed_budget = None
    budget_limit = parsed_budget if parsed_budget and parsed_budget > 0 else 1000

    customer = db.create_customer(name, email, password_hash, budget_limit)

    session["customer"] = {
        "id": customer["id"],
        "name": customer["name"],
        "email": customer["email"],
        "budget_limit": customer["budget_limit"],
    }
    return redirect("/")


@auth_bp.route("/login", methods=["GET"])
def login_form():
    return render_template("login.html", error=None, email="")


@auth_bp.route("/login", methods=["POST"])
def login():
    email = request.form.get("email", "")
    password = request.form.get("password", "")
    customer = db.find_customer_by_email(email)

    password_matches = customer and bcrypt.checkpw(password.encode(), customer["password_hash"].encode())
    if not password_matches:
        return render_template("login.html", error="Incorrect email or password.", email=email)

    session["customer"] = {
        "id": customer["id"],
        "name": customer["name"],
        "email": customer["email"],
        "budget_limit": customer["budget_limit"],
    }
    return redirect("/")


@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect("/login")
