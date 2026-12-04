/**
 * Shared API client.
 *
 * Every request the frontend makes goes through here, so error handling,
 * credentials and JSON decoding are written once rather than in every page.
 *
 * Authentication rides on the httpOnly cookie the login endpoint sets. The
 * browser sends it automatically with `credentials: 'same-origin'`, and the
 * page itself never sees the token: nothing here reads or stores it, which is
 * the whole point of keeping the cookie httpOnly.
 */

const BASE = '/api';

/**
 * An error carrying what the API reported: the HTTP status, the stable code
 * and, for a validation failure, the per-field details the forms display.
 */
export class ApiError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status ?? 0;
    this.code = code ?? null;
    this.details = details ?? null;
  }

  /** True when the server rejected the submitted fields. */
  get isValidation() {
    return this.status === 422;
  }

  /** True when the visitor is not signed in, or their session has expired. */
  get isUnauthenticated() {
    return this.status === 401;
  }

  /** Field name to message, for marking up a form. */
  fieldErrors() {
    const map = new Map();

    for (const detail of this.details ?? []) {
      if (detail.field && !map.has(detail.field)) {
        map.set(detail.field, detail.message);
      }
    }

    return map;
  }
}

/**
 * Performs a request and returns the decoded body.
 *
 * @param {string} path path under /api, e.g. '/books'
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {object} [options.body] sent as JSON
 * @param {Record<string, unknown>} [options.query] appended as a query string
 * @param {AbortSignal} [options.signal]
 * @returns {Promise<object|null>}
 * @throws {ApiError}
 */
export async function request(path, { method = 'GET', body, query, signal } = {}) {
  const url = new URL(`${BASE}${path}`, window.location.origin);

  for (const [key, value] of Object.entries(query ?? {})) {
    // An absent filter must not become '?q=undefined'.
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      // Same-origin is enough: the frontend is served by the same process as
      // the API, so this is not a cross-origin request and no CORS exchange
      // takes place.
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;

    // fetch only rejects when the request never completed at all.
    throw new ApiError('Could not reach the server. Check your connection and try again.', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  }

  // 204 carries no body, so there is nothing to decode.
  if (response.status === 204) return null;

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = payload?.error ?? {};

    throw new ApiError(error.message || `Request failed with status ${response.status}.`, {
      status: response.status,
      code: error.code,
      details: error.details,
    });
  }

  return payload;
}

export const get = (path, options) => request(path, { ...options, method: 'GET' });
export const post = (path, body, options) => request(path, { ...options, method: 'POST', body });
export const put = (path, body, options) => request(path, { ...options, method: 'PUT', body });
export const patch = (path, body, options) => request(path, { ...options, method: 'PATCH', body });
export const del = (path, options) => request(path, { ...options, method: 'DELETE' });

/** Money arrives from the API as cents; the frontend never does the arithmetic. */
export function formatMoney(cents) {
  return `$${((cents ?? 0) / 100).toFixed(2)}`;
}

/** A date for reading, e.g. "4 Dec 2026". */
export function formatDate(value) {
  if (!value) return '—';

  return new Date(value).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Relative wording for a due date, e.g. "due in 3 days", "4 days overdue". */
export function describeDue(dueAt, { isOverdue, daysOverdue } = {}) {
  if (isOverdue) {
    return `${daysOverdue} ${daysOverdue === 1 ? 'day' : 'days'} overdue`;
  }

  const days = Math.ceil((new Date(dueAt).getTime() - Date.now()) / 86_400_000);

  if (days <= 0) return 'due today';
  if (days === 1) return 'due tomorrow';

  return `due in ${days} days`;
}
