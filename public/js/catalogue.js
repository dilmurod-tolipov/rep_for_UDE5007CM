/**
 * Catalogue page: search, filter, sort, paginate, and look at one title.
 *
 * The filter controls are the only state this page has, and they live in the
 * query string rather than in a variable. That costs nothing and buys three
 * things: a search can be bookmarked or sent to someone, paging back works
 * with the browser's own back button, and a reload does not throw the
 * results away.
 */

import { get, post, formatDate } from './api.js';
import { showAlert, clearAlert, showEmpty, setBusy } from './layout.js';
import { currentUser } from './session.js';
import { returnFocusOnClose } from './dialog.js';

const PAGE_SIZE = 12;
const SEARCH_DEBOUNCE_MS = 300;

const form = document.querySelector('#filters');
const searchInput = document.querySelector('#q');
const categorySelect = document.querySelector('#categoryId');
const sortSelect = document.querySelector('#sort');
const availableToggle = document.querySelector('#available');
const clearButton = document.querySelector('#clear-filters');

const results = document.querySelector('#results');
const summary = document.querySelector('#result-summary');
const paginationNav = document.querySelector('#pagination-nav');
const pagination = document.querySelector('#pagination');

const modalElement = document.querySelector('#book-modal');
const modalTitle = document.querySelector('#book-modal-title');
const modalBody = document.querySelector('#book-modal-body');
const modalAction = document.querySelector('#book-modal-action');
// Messages about borrowing get their own slot: putting them in the body
// would mean replacing the very details the member is reading.
const modalMessage = document.querySelector('#book-modal-message');
const modal = new bootstrap.Modal(modalElement);
returnFocusOnClose(modalElement);

/** Cancels the request still in flight when a newer one starts. */
let inFlight = null;
let searchTimer = null;

/* -------------------------------------------------------------------------
 * State, read from and written to the query string
 * ---------------------------------------------------------------------- */

function readState() {
  const params = new URLSearchParams(window.location.search);
  const page = Number.parseInt(params.get('page') ?? '1', 10);

  return {
    q: params.get('q') ?? '',
    categoryId: params.get('categoryId') ?? '',
    sort: params.get('sort') ?? 'title',
    order: params.get('order') ?? 'asc',
    available: params.get('available') === 'true',
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/**
 * Writes the state back to the address bar.
 *
 * `replace` is used for changes a visitor makes to the same search — typing,
 * switching a filter — so the back button does not have to step through every
 * keystroke. Turning a page pushes, because going back to the previous page
 * of results is exactly what the button is for.
 */
function writeState(state, { replace = false } = {}) {
  const params = new URLSearchParams();

  if (state.q) params.set('q', state.q);
  if (state.categoryId) params.set('categoryId', state.categoryId);
  if (state.available) params.set('available', 'true');
  if (state.sort !== 'title' || state.order !== 'asc') {
    params.set('sort', state.sort);
    params.set('order', state.order);
  }
  if (state.page > 1) params.set('page', String(state.page));

  const query = params.toString();
  const url = query ? `${window.location.pathname}?${query}` : window.location.pathname;

  if (replace) {
    window.history.replaceState(null, '', url);
  } else {
    window.history.pushState(null, '', url);
  }
}

/** Puts the controls in step with the state, after a load or a back button. */
function applyStateToControls(state) {
  searchInput.value = state.q;
  categorySelect.value = state.categoryId;
  sortSelect.value = `${state.sort}:${state.order}`;
  availableToggle.checked = state.available;

  const filtered = Boolean(state.q || state.categoryId || state.available);
  clearButton.classList.toggle('d-none', !filtered);
}

/** The state the controls currently describe, back at page 1. */
function stateFromControls() {
  const [sort, order] = sortSelect.value.split(':');

  return {
    q: searchInput.value.trim(),
    categoryId: categorySelect.value,
    sort,
    order,
    available: availableToggle.checked,
    // Any change to the filters invalidates the page number: page 4 of the
    // old result set is meaningless in the new one, and is very often past
    // the end of it.
    page: 1,
  };
}

/* -------------------------------------------------------------------------
 * Rendering
 * ---------------------------------------------------------------------- */

/** Placeholder cards, so the grid does not collapse while loading. */
function showGridSkeleton() {
  results.setAttribute('aria-busy', 'true');
  results.replaceChildren();

  for (let index = 0; index < 8; index += 1) {
    const column = document.createElement('div');
    column.className = 'col-sm-6 col-lg-4 col-xl-3';

    const card = document.createElement('div');
    card.className = 'lms-card h-100 p-3';

    const cover = document.createElement('div');
    cover.className = 'lms-skeleton lms-cover mb-3';
    card.append(cover);

    for (const width of ['w-75', 'w-50']) {
      const line = document.createElement('div');
      line.className = `lms-skeleton lms-skeleton-row mb-2 ${width}`;
      card.append(line);
    }

    column.append(card);
    results.append(column);
  }
}

/** The cover image, or lettering when a book has no cover on file. */
function renderCover(book) {
  if (book.coverUrl) {
    const image = document.createElement('img');
    image.className = 'lms-cover';
    image.src = book.coverUrl;
    image.loading = 'lazy';
    // Decoded off the main thread, and given its intrinsic proportions in
    // markup as well as in CSS, so a cover arriving late never shifts the
    // cards below it even for the moment before the stylesheet applies.
    image.decoding = 'async';
    image.width = 200;
    image.height = 300;
    // The title is already written beside the image, so repeating it here
    // would only make a screen reader say it twice.
    image.alt = '';
    image.addEventListener('error', () => image.replaceWith(renderCoverFallback(book)));
    return image;
  }

  return renderCoverFallback(book);
}

function renderCoverFallback(book) {
  const fallback = document.createElement('div');
  fallback.className = 'lms-cover lms-cover-fallback';
  fallback.setAttribute('aria-hidden', 'true');
  fallback.textContent = (book.title ?? '?').trim().charAt(0).toUpperCase();
  return fallback;
}

/** The availability badge: wording a reader can act on, not a raw count. */
function renderAvailability(book) {
  const badge = document.createElement('span');

  if (book.availableCopies > 0) {
    badge.className = 'badge lms-badge-available';
    badge.textContent =
      book.availableCopies === 1 ? '1 copy on the shelf' : `${book.availableCopies} copies on the shelf`;
  } else {
    badge.className = 'badge lms-badge-out';
    badge.textContent = 'All copies on loan';
  }

  return badge;
}

function renderCard(book) {
  const column = document.createElement('div');
  column.className = 'col-sm-6 col-lg-4 col-xl-3';

  const card = document.createElement('article');
  card.className = 'lms-card lms-book-card h-100 p-3 d-flex flex-column';

  card.append(renderCover(book));

  const title = document.createElement('h2');
  title.className = 'lms-book-title mb-1';
  title.textContent = book.title;
  card.append(title);

  const author = document.createElement('p');
  author.className = 'text-secondary small mb-2';
  author.textContent = book.publishedYear ? `${book.author} · ${book.publishedYear}` : book.author;
  card.append(author);

  const meta = document.createElement('div');
  meta.className = 'd-flex flex-wrap gap-2 mb-3';

  if (book.category?.name) {
    const section = document.createElement('span');
    section.className = 'badge lms-badge-section';
    section.textContent = book.category.name;
    meta.append(section);
  }

  meta.append(renderAvailability(book));
  card.append(meta);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-outline-accent btn-sm mt-auto w-100';
  button.textContent = 'Details';
  // The accessible name has to say which book: a screen-reader user listing
  // the buttons on this page would otherwise hear "Details" twelve times.
  button.setAttribute('aria-label', `Details of ${book.title}`);
  button.addEventListener('click', () => openDetails(book.id));
  card.append(button);

  column.append(card);
  return column;
}

function renderResults(books) {
  results.removeAttribute('aria-busy');
  results.replaceChildren();

  for (const book of books) {
    results.append(renderCard(book));
  }
}

/** "Showing 1–12 of 40 titles", with the filters named where they apply. */
function renderSummary(state, { total, page }) {
  if (total === 0) {
    summary.textContent = 'No titles match';
    return;
  }

  const first = (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  const noun = total === 1 ? 'title' : 'titles';

  const qualifier = state.available ? ' on the shelf' : '';
  summary.textContent = `Showing ${first}–${last} of ${total} ${noun}${qualifier}`;
}

function pageButton(label, page, { current = false, disabled = false, ariaLabel } = {}) {
  const item = document.createElement('li');
  item.className = `page-item${current ? ' active' : ''}${disabled ? ' disabled' : ''}`;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'page-link';
  button.textContent = label;
  if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
  if (current) button.setAttribute('aria-current', 'page');
  button.disabled = disabled;
  button.addEventListener('click', () => goToPage(page));

  item.append(button);
  return item;
}

/**
 * Page controls, showing at most five numbers around the current page so the
 * row does not run off a phone screen on a large catalogue.
 */
function renderPagination({ page, totalPages, hasNext, hasPrevious }) {
  pagination.replaceChildren();

  if (totalPages <= 1) {
    paginationNav.classList.add('d-none');
    return;
  }

  paginationNav.classList.remove('d-none');

  pagination.append(
    pageButton('‹', page - 1, { disabled: !hasPrevious, ariaLabel: 'Previous page' }),
  );

  const first = Math.max(1, Math.min(page - 2, totalPages - 4));
  const last = Math.min(totalPages, Math.max(page + 2, 5));

  for (let number = first; number <= last; number += 1) {
    pagination.append(
      pageButton(String(number), number, {
        current: number === page,
        ariaLabel: `Page ${number}`,
      }),
    );
  }

  pagination.append(pageButton('›', page + 1, { disabled: !hasNext, ariaLabel: 'Next page' }));
}

/* -------------------------------------------------------------------------
 * Loading
 * ---------------------------------------------------------------------- */

async function load(state) {
  clearAlert('#catalogue-message');
  showGridSkeleton();

  // A slow request for "har" must not land after the quick one for "harry"
  // and overwrite it. Aborting the previous request removes the race rather
  // than trying to detect it afterwards.
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;

  try {
    const payload = await get('/books', {
      signal: controller.signal,
      query: {
        q: state.q,
        categoryId: state.categoryId,
        available: state.available ? 'true' : '',
        sort: state.sort,
        order: state.order,
        page: state.page,
        pageSize: PAGE_SIZE,
      },
    });

    renderSummary(state, payload.pagination);

    if (payload.books.length === 0) {
      results.removeAttribute('aria-busy');
      renderPagination(payload.pagination);
      showEmptyResult(state);
      return;
    }

    renderResults(payload.books);
    renderPagination(payload.pagination);
  } catch (error) {
    // An abort is this page superseding itself, not a failure to report.
    if (error.name === 'AbortError') return;

    results.removeAttribute('aria-busy');
    results.replaceChildren();
    paginationNav.classList.add('d-none');
    summary.textContent = 'The catalogue could not be loaded';

    showAlert('#catalogue-message', error.message, 'danger');
  } finally {
    if (inFlight === controller) inFlight = null;
  }
}

/** An empty result is a normal answer, so it explains itself. */
function showEmptyResult(state) {
  const column = document.createElement('div');
  column.className = 'col-12';
  results.replaceChildren(column);

  if (state.q || state.categoryId || state.available) {
    showEmpty(
      column,
      'No titles match those filters.',
      'Try a different search, another section, or switch off "On the shelf now".',
    );
    return;
  }

  showEmpty(column, 'The catalogue is empty.', 'Library staff have not added any titles yet.');
}

async function loadCategories(selected) {
  try {
    const { categories } = await get('/categories');

    for (const category of categories) {
      const option = document.createElement('option');
      option.value = String(category.id);
      option.textContent = `${category.name} (${category.bookCount})`;
      categorySelect.append(option);
    }

    // The value could not be set before the options existed.
    if (selected) categorySelect.value = selected;
  } catch {
    // Losing the section filter is not worth an error message: searching,
    // sorting and paging all still work without it.
    categorySelect.disabled = true;
  }
}

/* -------------------------------------------------------------------------
 * Details
 * ---------------------------------------------------------------------- */

function detailRow(label, value, hook) {
  const row = document.createElement('div');
  row.className = 'col-sm-6';

  const term = document.createElement('p');
  term.className = 'small text-uppercase text-secondary mb-1';
  term.textContent = label;

  const description = document.createElement('p');
  description.className = 'mb-0';
  description.textContent = value;
  // Lets a successful borrow update this one figure in place, without
  // re-rendering the dialog around the reader.
  if (hook) description.dataset.detail = hook;

  row.append(term, description);
  return row;
}

function renderDetails(book) {
  modalTitle.textContent = book.title;
  modalBody.replaceChildren();

  const layout = document.createElement('div');
  layout.className = 'row g-4';

  const coverColumn = document.createElement('div');
  coverColumn.className = 'col-sm-4';
  const cover = renderCover(book);
  cover.classList.add('lms-cover-lg');
  coverColumn.append(cover);

  const detailColumn = document.createElement('div');
  detailColumn.className = 'col-sm-8';

  const author = document.createElement('p');
  author.className = 'lead mb-2';
  author.textContent = book.author;
  detailColumn.append(author);

  const badges = document.createElement('div');
  badges.className = 'd-flex flex-wrap gap-2 mb-3';

  if (book.category?.name) {
    const section = document.createElement('span');
    section.className = 'badge lms-badge-section';
    section.textContent = book.category.name;
    badges.append(section);
  }

  const availability = renderAvailability(book);
  availability.dataset.detail = 'availability-badge';
  badges.append(availability);
  detailColumn.append(badges);

  if (book.description) {
    const description = document.createElement('p');
    description.textContent = book.description;
    detailColumn.append(description);
  }

  const facts = document.createElement('div');
  facts.className = 'row g-3 mt-0';
  facts.append(
    detailRow('ISBN', book.isbn),
    detailRow('Published', book.publishedYear ? String(book.publishedYear) : 'Not recorded'),
    detailRow('Copies held', String(book.totalCopies)),
    detailRow('On the shelf', String(book.availableCopies), 'available'),
  );
  detailColumn.append(facts);

  layout.append(coverColumn, detailColumn);
  modalBody.append(layout);

  renderBorrowAction(book);
}

/**
 * What the dialog offers to do about this book, which depends on who is
 * reading it.
 *
 * Borrowing lives here rather than on the card so that the member sees the
 * copy count and the loan terms in front of them as they commit, and so the
 * grid stays a list of twelve things rather than twelve buttons that each
 * change the library's state.
 */
async function renderBorrowAction(book) {
  modalAction.replaceChildren();

  const user = await currentUser();

  // The dialog may already have been closed and reopened on another title
  // while this was waiting.
  if (modalTitle.textContent !== book.title) return;

  if (!user) {
    const prompt = document.createElement('span');
    prompt.className = 'small text-secondary';

    const link = document.createElement('a');
    link.href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    link.textContent = 'Sign in';
    prompt.append(link, document.createTextNode(' to borrow this title.'));

    modalAction.append(prompt);
    return;
  }

  // Staff do not borrow on their own ticket: the API refuses it, and offering
  // a button that cannot work would be a lie. They are pointed at the desk,
  // which is where a librarian issues this title to the member in front of
  // them.
  if (user.role === 'librarian') {
    const note = document.createElement('span');
    note.className = 'small text-secondary';

    const link = document.createElement('a');
    link.href = '/staff.html#issue';
    link.textContent = 'Issue it at the desk';
    note.append(link, document.createTextNode(' to lend this title to a member.'));

    modalAction.append(note);
    return;
  }

  if (book.availableCopies < 1) {
    const note = document.createElement('span');
    note.className = 'small text-secondary';
    note.textContent = 'Every copy is out. Please try again later.';
    modalAction.append(note);
    return;
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-accent';
  button.textContent = 'Borrow this title';
  button.addEventListener('click', () => borrow(book, button));
  modalAction.append(button);
}

/**
 * Borrows a copy.
 *
 * Every rule behind this — the loan limit, the overdue block, one copy per
 * member, the last copy going to whoever asked first — is enforced by the
 * server inside one transaction. The page's job is to report what it decided,
 * not to anticipate it: a 409 is a normal answer here, not a failure.
 */
/**
 * Takes one copy off the dialog's own figures after a successful borrow.
 *
 * The server is the authority on availability and the grid behind is reloaded
 * from it; this only keeps the panel the reader is looking at from
 * contradicting the confirmation it is showing.
 */
function updateDialogAvailability(book) {
  book.availableCopies = Math.max(0, book.availableCopies - 1);

  const value = modalBody.querySelector('[data-detail="available"]');
  if (value) value.textContent = String(book.availableCopies);

  const badge = modalBody.querySelector('[data-detail="availability-badge"]');
  if (badge) {
    const fresh = renderAvailability(book);
    fresh.dataset.detail = 'availability-badge';
    badge.replaceWith(fresh);
  }
}

async function borrow(book, button) {
  setBusy(button, true, 'Borrowing…');

  try {
    const { loan, policy } = await post('/loans', { bookId: book.id });

    clearAlert(modalMessage);
    modalAction.replaceChildren();

    const confirmation = document.createElement('span');
    confirmation.className = 'small';
    confirmation.textContent =
      `Borrowed. Please return it by ${formatDate(loan.dueAt)} ` +
      `(${policy.loanPeriodDays} days).`;

    const link = document.createElement('a');
    link.className = 'btn btn-outline-accent btn-sm ms-2';
    link.href = '/my-loans.html';
    link.textContent = 'My loans';

    modalAction.append(confirmation, link);

    // The dialog is still open on this title, and its own figures were read
    // before the loan existed: leaving them would have it say a copy is free
    // directly beneath the message saying the reader has just taken it.
    updateDialogAvailability(book);

    // Replacing the action area destroyed the button that had focus, which
    // would otherwise fall back to the document body - outside the dialog,
    // where Escape no longer closes it and a keyboard user is stranded.
    // Moving focus to the next sensible action keeps it in the dialog.
    link.focus();

    // The copy count on the card behind the dialog is now out of date.
    load(readState());
  } catch (error) {
    setBusy(button, false);

    if (error.isUnauthenticated) {
      showAlert(modalMessage, 'Your session has expired. Please sign in again.', 'warning');
      return;
    }

    // 409 carries the reason: the limit, an overdue item, a duplicate, or
    // the last copy having just gone.
    showAlert(modalMessage, error.message, error.status === 409 ? 'warning' : 'danger');
  }
}

async function openDetails(id) {
  modalTitle.textContent = 'Book details';
  modalBody.replaceChildren();
  modalAction.replaceChildren();
  clearAlert(modalMessage);

  const loading = document.createElement('p');
  loading.className = 'text-secondary mb-0';
  loading.textContent = 'Loading…';
  modalBody.append(loading);

  modal.show();

  try {
    // Re-read rather than reusing the card's copy: a details panel showing a
    // count that another member has since changed is worse than a short wait.
    const { book } = await get(`/books/${id}`);
    renderDetails(book);
  } catch (error) {
    modalTitle.textContent = 'Book details';
    modalBody.replaceChildren();
    showAlert(modalMessage, error.message, 'danger');
  }
}

/* -------------------------------------------------------------------------
 * Wiring
 * ---------------------------------------------------------------------- */

/** Applies the controls, records the new state, and reloads. */
function refresh({ replace = true } = {}) {
  const state = stateFromControls();
  applyStateToControls(state);
  writeState(state, { replace });
  load(state);
}

function goToPage(page) {
  const state = { ...stateFromControls(), page };
  writeState(state, { replace: false });
  load(state);
  // The visitor's eyes are at the bottom of the page they just left.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
}

searchInput.addEventListener('input', () => {
  // One request per pause in typing, not one per keystroke.
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => refresh(), SEARCH_DEBOUNCE_MS);
});

for (const control of [categorySelect, sortSelect, availableToggle]) {
  control.addEventListener('change', () => refresh());
}

form.addEventListener('submit', (event) => {
  // Nothing is posted: the page has already answered as the controls changed.
  event.preventDefault();
  window.clearTimeout(searchTimer);
  refresh();
});

clearButton.addEventListener('click', () => {
  searchInput.value = '';
  categorySelect.value = '';
  availableToggle.checked = false;
  refresh();
  searchInput.focus();
});

// The back and forward buttons move between searches, so the page has to
// follow the address bar rather than its own controls.
window.addEventListener('popstate', () => {
  const state = readState();
  applyStateToControls(state);
  load(state);
});

const initial = readState();
applyStateToControls(initial);
loadCategories(initial.categoryId);
load(initial);
