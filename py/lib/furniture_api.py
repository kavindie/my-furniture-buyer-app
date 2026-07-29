"""Talks to the real, external furniture shop API (separate from our own
database) — the real catalogue, the real per-event balance, and real
orders that actually spend that balance. Every other module that needs
any of that should go through here rather than calling requests directly.
"""
import os
from urllib.parse import quote

import requests

BASE_URL = os.environ.get("FURNITURE_API_BASE_URL")
USER_ID = os.environ.get("FURNITURE_API_USER_ID")
API_KEY = os.environ.get("FURNITURE_API_KEY")


class FurnitureApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def _request(path, method="GET", params=None, body=None, auth=False):
    headers = {"X-Api-Key": API_KEY} if auth else {}

    try:
        response = requests.request(
            method, f"{BASE_URL}{path}", params=params, json=body, headers=headers, timeout=30
        )
    except requests.RequestException as err:
        raise FurnitureApiError(0, f"Could not reach the furniture shop API: {err}") from err

    if not response.ok:
        detail = None
        try:
            detail = response.json()
        except ValueError:
            pass
        message = None
        if isinstance(detail, dict):
            message = detail.get("detail") or detail.get("message")
        raise FurnitureApiError(response.status_code, message or response.reason)

    if response.status_code == 204:
        return None
    return response.json()


# category: a single exact category (used by the catalogue page, with skip
# pagination). categories: a list of exact categories (used by the agent)
# — the real API only takes one category per call, so a multi-category
# search fires one request per category and merges the results, deduped
# by item_id. Passing neither browses everything.
def search_catalogue(category=None, categories=None, limit=60, skip=0):
    category_list = categories if categories else ([category] if category else [])

    if len(category_list) <= 1:
        params = {"limit": limit, "skip": skip}
        if category_list:
            params["category"] = category_list[0]
        return _request("/catalogue/search-index", params=params)

    per_category_limit = min(max(1, limit), 100)
    seen = set()
    merged = []
    for category_name in category_list:
        products = _request(
            "/catalogue/search-index", params={"category": category_name, "limit": per_category_limit}
        )
        for product in products:
            if product["item_id"] in seen:
                continue
            seen.add(product["item_id"])
            merged.append(product)
    return merged


def get_categories():
    return _request("/catalogue/categories")


# Full detail for one product (dimensions included). Strips the image
# fields — callers that need them should hit /catalogue/{id}/image
# directly; we never want image bytes flowing into an LLM's context.
def get_product(item_id):
    product = dict(_request(f"/catalogue/{quote(str(item_id), safe='')}"))
    product.pop("image_url", None)
    product.pop("image_mime_type", None)
    return product


def get_balance():
    return _request(f"/users/{quote(USER_ID, safe='')}", auth=True)


# items: [{item_id, quantity}, ...] — one order, one or more lines. The
# real API's schema (checked via its /openapi.json) takes an `items`
# array, so a whole cart becomes one order, not one per line.
def place_order(items):
    return _request("/orders", method="POST", auth=True, body={"user_id": USER_ID, "items": items})


def get_order_history():
    return _request(f"/orders/{quote(USER_ID, safe='')}", auth=True)


# Turns a FurnitureApiError into something safe to show a shopper,
# instead of a raw status code or stack trace.
def friendly_error_message(err, context="that request"):
    if not isinstance(err, FurnitureApiError):
        return f"Something went wrong with {context}. Please try again."
    if err.status == 402:
        return "You don't have enough balance for this order."
    if err.status == 404:
        return "This item is no longer available."
    if err.status in (401, 403):
        return "The furniture shop API rejected our credentials — check the API key in .env."
    if err.status == 429:
        return "Too many requests right now — please wait a moment and try again."
    return f"Something went wrong with {context}. Please try again."
