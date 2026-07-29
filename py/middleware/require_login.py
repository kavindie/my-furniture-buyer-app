"""Wrap any route that should only be visible to a logged-in customer.
If nobody is logged in, send them to the login page instead."""
from functools import wraps

from flask import redirect, session


def require_login(view_func):
    @wraps(view_func)
    def wrapped(*args, **kwargs):
        if not session.get("customer"):
            return redirect("/login")
        return view_func(*args, **kwargs)

    return wrapped
