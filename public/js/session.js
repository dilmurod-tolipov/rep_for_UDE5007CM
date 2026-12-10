/**
 * Who is signed in, and what the page shows because of it.
 *
 * The authentication cookie is httpOnly, so JavaScript cannot read it and the
 * page cannot tell from the cookie alone whether anyone is signed in. It asks
 * the server instead, through GET /api/auth/session, and caches the answer for
 * the lifetime of the page so several components can ask without repeating the
 * request.
 */

import { get, post } from './api.js';

let currentUserPromise = null;

/**
 * The signed-in user, or null for a visitor.
 *
 * @param {object} [options]
 * @param {boolean} [options.refresh] ignore the cached answer
 * @returns {Promise<object|null>}
 */
export function currentUser({ refresh = false } = {}) {
  if (refresh || !currentUserPromise) {
    // /auth/session rather than /auth/me: it answers 200 with a null user for
    // a visitor, so an ordinary signed-out page view is not reported as an
    // error in the browser console or the server log.
    currentUserPromise = get('/auth/session').then((payload) => payload.user);
  }

  return currentUserPromise;
}

/** Forgets the cached user, after signing in or out. */
export function clearCache() {
  currentUserPromise = null;
}

/** Signs out, then sends the visitor to the given page. */
export async function signOut(redirectTo = '/') {
  try {
    await post('/auth/logout');
  } finally {
    // Even if the request failed, the local state must not claim a session.
    clearCache();
    window.location.assign(redirectTo);
  }
}

/**
 * Shows and hides the parts of the page that depend on who is signed in.
 *
 * Elements declare their audience in markup:
 *
 *   data-auth="guest"      only before signing in
 *   data-auth="user"       any signed-in account
 *   data-auth="member"     members only
 *   data-auth="librarian"  library staff only
 *
 * Everything starts hidden with the `d-none` class, so the correct version is
 * revealed once rather than flashing the wrong one while /auth/me is in
 * flight. Elements with data-user-name or data-user-role are filled in too.
 *
 * @param {object|null} user
 */
export function applyAuthState(user) {
  const audiences = new Set(user ? ['user', user.role] : ['guest']);

  for (const element of document.querySelectorAll('[data-auth]')) {
    const wanted = element.dataset.auth.split(/\s+/).filter(Boolean);
    element.classList.toggle('d-none', !wanted.some((audience) => audiences.has(audience)));
  }

  for (const element of document.querySelectorAll('[data-user-name]')) {
    element.textContent = user ? user.fullName : '';
  }

  for (const element of document.querySelectorAll('[data-user-role]')) {
    element.textContent = user ? (user.role === 'librarian' ? 'Librarian' : 'Member') : '';
  }

  document.body.dataset.role = user ? user.role : 'guest';
}

/**
 * Loads the session and applies it to the page. Call once per page load.
 * @returns {Promise<object|null>} the signed-in user, for the page to use
 */
export async function initSession() {
  let user = null;

  try {
    user = await currentUser();
  } catch {
    // Treat an unreachable server as "not signed in" for display purposes;
    // whatever the page does next will surface the real error.
    user = null;
  }

  applyAuthState(user);

  for (const button of document.querySelectorAll('[data-action="sign-out"]')) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      signOut();
    });
  }

  return user;
}

/**
 * Sends a visitor to the login page unless they are signed in, remembering
 * where they were going so login can return them there.
 *
 * @param {object} [options]
 * @param {'member'|'librarian'} [options.role] also require this role
 * @param {string} [options.wrongRoleGoesTo] where to send the wrong role
 *   instead of the forbidden page. A member at the staff desk is genuinely
 *   forbidden; a librarian on the member pages is not, they are just in the
 *   wrong place, and saying "access denied" to the person who administers
 *   the system would be nonsense.
 * @returns {Promise<object|null>} the user, or null when redirecting
 */
export async function requireUser({ role, wrongRoleGoesTo } = {}) {
  const user = await currentUser();

  if (!user) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace(`/login.html?next=${next}`);
    return null;
  }

  if (role && user.role !== role) {
    window.location.replace(wrongRoleGoesTo || '/forbidden.html');
    return null;
  }

  return user;
}
