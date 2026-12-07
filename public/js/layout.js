/**
 * Page furniture: things every page needs regardless of what it shows.
 *
 * Marks the current navigation link, fills in the footer year, and provides
 * the small helpers pages use to show a message or a loading state.
 */

import { initSession } from './session.js';

/** Marks the navbar link matching the current page, for sighted and AT users. */
function markCurrentPage() {
  const here = window.location.pathname.replace(/index\.html$/, '') || '/';

  for (const link of document.querySelectorAll('.navbar-nav .nav-link[href]')) {
    const target = new URL(link.getAttribute('href'), window.location.origin).pathname.replace(
      /index\.html$/,
      '',
    );

    const isCurrent = target === here;
    link.classList.toggle('active', isCurrent);

    if (isCurrent) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function fillFooterYear() {
  for (const element of document.querySelectorAll('[data-current-year]')) {
    element.textContent = String(new Date().getFullYear());
  }
}

/**
 * Shows a dismissible message in a container.
 *
 * Text is assigned with textContent, never innerHTML: a book title, a member
 * name or a server message must never be able to inject markup into the page.
 *
 * @param {HTMLElement|string} target element or selector
 * @param {string} message
 * @param {'success'|'danger'|'warning'|'info'} [variant]
 */
export function showAlert(target, message, variant = 'info') {
  const container = typeof target === 'string' ? document.querySelector(target) : target;
  if (!container) return;

  container.replaceChildren();

  const alert = document.createElement('div');
  alert.className = `alert alert-${variant} alert-dismissible fade show`;
  alert.setAttribute('role', variant === 'danger' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.textContent = message;
  alert.append(text);

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn-close';
  close.setAttribute('data-bs-dismiss', 'alert');
  close.setAttribute('aria-label', 'Dismiss this message');
  alert.append(close);

  container.append(alert);
}

/** Empties a message container. */
export function clearAlert(target) {
  const container = typeof target === 'string' ? document.querySelector(target) : target;
  if (container) container.replaceChildren();
}

/**
 * Replaces a container's contents with shimmering placeholder blocks while a
 * request is in flight, so the layout does not jump when data arrives.
 *
 * @param {HTMLElement|string} target
 * @param {number} [rows]
 */
export function showSkeleton(target, rows = 3) {
  const container = typeof target === 'string' ? document.querySelector(target) : target;
  if (!container) return;

  container.setAttribute('aria-busy', 'true');
  container.replaceChildren();

  for (let index = 0; index < rows; index += 1) {
    const block = document.createElement('div');
    block.className = 'lms-skeleton lms-skeleton-row mb-2';
    block.textContent = 'Loading';
    // The blocks are a visual stand-in, not content. aria-busy on the
    // container already tells assistive technology that something is coming,
    // so without this a screen reader would read "Loading" once per block.
    block.setAttribute('aria-hidden', 'true');
    container.append(block);
  }
}

/** Renders a short explanatory block for an empty result. */
export function showEmpty(target, message, hint) {
  const container = typeof target === 'string' ? document.querySelector(target) : target;
  if (!container) return;

  container.removeAttribute('aria-busy');
  container.replaceChildren();

  const wrapper = document.createElement('div');
  wrapper.className = 'lms-empty';

  const headline = document.createElement('p');
  headline.className = 'mb-1 fw-semibold';
  headline.textContent = message;
  wrapper.append(headline);

  if (hint) {
    const sub = document.createElement('p');
    sub.className = 'mb-0 small';
    sub.textContent = hint;
    wrapper.append(sub);
  }

  container.append(wrapper);
}

/** Sets a button into or out of a working state, keeping its label. */
export function setBusy(button, busy, busyLabel = 'Working…') {
  if (!button) return;

  if (busy) {
    button.dataset.idleLabel = button.dataset.idleLabel ?? button.textContent;
    button.disabled = true;
    button.textContent = busyLabel;
  } else {
    button.disabled = false;
    if (button.dataset.idleLabel) button.textContent = button.dataset.idleLabel;
  }
}

// Every page runs this much.
markCurrentPage();
fillFooterYear();
initSession();
