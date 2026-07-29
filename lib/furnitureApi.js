// Talks to the real, external furniture shop API (separate from our own
// database) — the real catalogue, the real per-event balance, and real
// orders that actually spend that balance. Every other file that needs
// any of that should go through here rather than calling fetch directly.
const BASE_URL = process.env.FURNITURE_API_BASE_URL;
const USER_ID = process.env.FURNITURE_API_USER_ID;
const API_KEY = process.env.FURNITURE_API_KEY;

class FurnitureApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'FurnitureApiError';
    this.status = status;
  }
}

async function request(path, { method = 'GET', body, auth = false } = {}) {
  const headers = {};
  if (auth) headers['X-Api-Key'] = API_KEY;
  if (body) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new FurnitureApiError(0, `Could not reach the furniture shop API: ${err.message}`);
  }

  if (!response.ok) {
    let detail = null;
    try {
      detail = await response.json();
    } catch {
      // response wasn't JSON — fall through with detail left null
    }
    const message = detail?.detail || detail?.message || response.statusText;
    throw new FurnitureApiError(response.status, message);
  }

  if (response.status === 204) return null;
  return response.json();
}

// category: single exact category (used by the catalogue page, with skip
//   pagination). categories: an array of exact categories (used by the
//   agent) — the real API only takes one category per call, so a multi-
// category search fires one request per category and merges the results,
// deduped by item_id. Passing neither browses everything.
async function searchCatalogue({ category, categories, limit = 60, skip = 0 } = {}) {
  const categoryList = Array.isArray(categories) && categories.length > 0 ? categories : category ? [category] : [];

  if (categoryList.length <= 1) {
    const params = new URLSearchParams();
    if (categoryList[0]) params.set('category', categoryList[0]);
    params.set('limit', limit);
    params.set('skip', skip);
    return request(`/catalogue/search-index?${params.toString()}`);
  }

  const perCategoryLimit = Math.min(Math.max(1, limit), 100);
  const resultsByCategory = await Promise.all(
    categoryList.map((cat) => {
      const params = new URLSearchParams();
      params.set('category', cat);
      params.set('limit', perCategoryLimit);
      return request(`/catalogue/search-index?${params.toString()}`);
    })
  );

  const seen = new Set();
  const merged = [];
  for (const products of resultsByCategory) {
    for (const product of products) {
      if (seen.has(product.item_id)) continue;
      seen.add(product.item_id);
      merged.push(product);
    }
  }
  return merged;
}

function getCategories() {
  return request('/catalogue/categories');
}

// Full detail for one product (dimensions included). Strips the image
// fields — callers that need them should hit /catalogue/{id}/image
// directly; we never want image bytes flowing into an LLM's context.
async function getProduct(itemId) {
  const product = await request(`/catalogue/${encodeURIComponent(itemId)}`);
  const { image_url, image_mime_type, ...rest } = product;
  return rest;
}

function getBalance() {
  return request(`/users/${encodeURIComponent(USER_ID)}`, { auth: true });
}

// items: [{ item_id, quantity }, ...] — one order, one or more lines.
// (The participant guide's example shows a single item_id/quantity, but
// the API's real schema — checked via its /openapi.json — takes an
// `items` array, so a whole cart becomes one order, not one per line.)
function placeOrder(items) {
  return request('/orders', {
    method: 'POST',
    auth: true,
    body: { user_id: USER_ID, items },
  });
}

function getOrderHistory() {
  return request(`/orders/${encodeURIComponent(USER_ID)}`, { auth: true });
}

// Turns a FurnitureApiError into something safe to show a shopper,
// instead of a raw status code or stack trace.
function friendlyErrorMessage(err, context = 'that request') {
  if (!(err instanceof FurnitureApiError)) {
    return `Something went wrong with ${context}. Please try again.`;
  }
  switch (err.status) {
    case 402:
      return "You don't have enough balance for this order.";
    case 404:
      return 'This item is no longer available.';
    case 401:
    case 403:
      return 'The furniture shop API rejected our credentials — check the API key in .env.';
    case 429:
      return 'Too many requests right now — please wait a moment and try again.';
    default:
      return `Something went wrong with ${context}. Please try again.`;
  }
}

module.exports = {
  FurnitureApiError,
  searchCatalogue,
  getCategories,
  getProduct,
  getBalance,
  placeOrder,
  getOrderHistory,
  friendlyErrorMessage,
};
