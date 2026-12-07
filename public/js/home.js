/**
 * Landing page: the collection figures in the hero panel.
 *
 * The numbers come from endpoints the catalogue already needs, so the home
 * page adds no API surface of its own: one book request with pageSize=1 for
 * the totals, and the category list for the section count.
 */

import { get } from './api.js';
import { showAlert } from './layout.js';

/** Writes a number into its stat slot, replacing the loading placeholder. */
function setStat(name, value) {
  const element = document.querySelector(`[data-stat="${name}"]`);
  if (!element) return;

  element.textContent = String(value);
  // The figure has arrived, so the slot is no longer busy and the placeholder
  // it replaced is gone.
  element.removeAttribute('aria-busy');
}

async function loadStats() {
  try {
    const [catalogue, availableOnly, categories] = await Promise.all([
      get('/books', { query: { pageSize: 1 } }),
      get('/books', { query: { pageSize: 1, available: 'true' } }),
      get('/categories'),
    ]);

    setStat('books', catalogue.pagination.total);
    setStat('available', availableOnly.pagination.total);
    setStat('categories', categories.categories.length);
  } catch (error) {
    // The page is still perfectly usable without the figures, so this is a
    // quiet notice rather than an error that blocks anything.
    for (const name of ['books', 'available', 'categories']) {
      setStat(name, '—');
    }

    showAlert(
      '#stats-message',
      `The collection figures could not be loaded. ${error.message}`,
      'warning',
    );
  }
}

loadStats();
