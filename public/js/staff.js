/**
 * The staff desk: the catalogue, its sections, and every loan on the system.
 *
 * Three jobs share one page because they are one job in practice. A librarian
 * taking a book back also wants to see whether the title needs more copies,
 * and a title cannot be catalogued without a section to file it under, so
 * splitting these across three pages would mean three round trips for one
 * piece of desk work. They are separate tabs rather than separate pages: the
 * figures at the top stay visible, and each tab keeps its own filters.
 *
 * The page is guarded twice over. requireUser({ role: 'librarian' }) sends
 * anyone else away before anything loads, but that is only courtesy to the
 * visitor: every write here is a librarian-only endpoint, so a member who
 * opened this file directly would still be refused by the server. The real
 * authorisation is server-side; this is the part that makes it pleasant.
 *
 * No rule or figure is worked out here. Copy counts, fines, whether a title
 * can be deleted and whether a section is still in use are all decided by the
 * API, and a 409 is shown with the server's own wording rather than pre-empted
 * with a guess that could disagree with it.
 */

import { get, post, put, patch, del, formatMoney, formatDate, describeDue } from './api.js';
import { showAlert, clearAlert, showSkeleton, showEmpty, setBusy } from './layout.js';
import { requireUser } from './session.js';
import { validateForm, applyServerErrors, clearErrorsOnInput, clearFormErrors } from './forms.js';
import { returnFocusOnClose } from './dialog.js';

const LOANS_PAGE_SIZE = 10;
const BOOKS_PAGE_SIZE = 10;
const MEMBERS_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 300;

/* Loans tab */
const loanFilters = document.querySelector('#loan-filters');
const loanQuery = document.querySelector('#loan-q');
const loanStatus = document.querySelector('#loan-status');
const loanSort = document.querySelector('#loan-sort');
const loansResults = document.querySelector('#loans-results');
const loansSummary = document.querySelector('#loans-summary');
const loansNav = document.querySelector('#loans-pagination-nav');
const loansPagination = document.querySelector('#loans-pagination');

/* Catalogue tab */
const bookFilters = document.querySelector('#book-filters');
const bookQuery = document.querySelector('#book-q');
const bookCategory = document.querySelector('#book-category');
const bookSort = document.querySelector('#book-sort');
const booksResults = document.querySelector('#books-results');
const booksSummary = document.querySelector('#books-summary');
const booksNav = document.querySelector('#books-pagination-nav');
const booksPagination = document.querySelector('#books-pagination');

/* Members tab */
const memberFilters = document.querySelector('#member-filters');
const memberQuery = document.querySelector('#member-q');
const memberRole = document.querySelector('#member-role');
const memberStatus = document.querySelector('#member-status');
const memberSort = document.querySelector('#member-sort');
const membersResults = document.querySelector('#members-results');
const membersSummary = document.querySelector('#members-summary');
const membersNav = document.querySelector('#members-pagination-nav');
const membersPagination = document.querySelector('#members-pagination');

/* Activity tab */
const activityResults = document.querySelector('#activity-results');

/* Sections tab */
const sectionForm = document.querySelector('#section-form');
const sectionFormHeading = document.querySelector('#section-form-heading');
const sectionFormMessage = document.querySelector('#section-form-message');
const sectionSubmit = document.querySelector('#section-submit');
const sectionCancel = document.querySelector('#section-cancel');
const sectionsResults = document.querySelector('#sections-results');

/* Book dialog */
const bookModalElement = document.querySelector('#book-modal');
const bookModalTitle = document.querySelector('#book-modal-title');
const bookForm = document.querySelector('#book-form');
const bookFormMessage = document.querySelector('#book-form-message');
const bookFormCategory = document.querySelector('#book-form-category');
const bookCopiesNote = document.querySelector('#book-copies-note');
const bookSave = document.querySelector('#book-save');

/* Confirmation dialog */
const confirmModalElement = document.querySelector('#confirm-modal');
const confirmTitle = document.querySelector('#confirm-modal-title');
const confirmBody = document.querySelector('#confirm-modal-body');
const confirmOk = document.querySelector('#confirm-modal-ok');

const issueModalElement = document.querySelector('#issue-modal');
const issueForm = document.querySelector('#issue-form');
const issueFormMessage = document.querySelector('#issue-form-message');
const issueSubmit = document.querySelector('#issue-submit');
const issueMemberInput = document.querySelector('#issue-member');
const issueMemberOptions = document.querySelector('#issue-member-options');
const issueBookInput = document.querySelector('#issue-book');
const issueBookOptions = document.querySelector('#issue-book-options');
const issueTerms = document.querySelector('#issue-terms');

const memberModalElement = document.querySelector('#member-modal');
const memberModalTitle = document.querySelector('#member-modal-title');
const memberModalBody = document.querySelector('#member-modal-body');
const memberModalMessage = document.querySelector('#member-modal-message');
const memberModalActions = document.querySelector('#member-modal-actions');

const bookModal = new bootstrap.Modal(bookModalElement);
const confirmModal = new bootstrap.Modal(confirmModalElement);
const issueModal = new bootstrap.Modal(issueModalElement);
const memberModal = new bootstrap.Modal(memberModalElement);
returnFocusOnClose(bookModalElement);
returnFocusOnClose(confirmModalElement);

let loansPage = 1;
let booksPage = 1;
let categories = [];
let editingBookId = null;
let editingSectionId = null;

/* -------------------------------------------------------------------------
 * Small shared pieces
 * ---------------------------------------------------------------------- */

/**
 * Builds a pagination control into a list element.
 *
 * All three lists here page the same way, so the markup is written once and
 * told what to do when a page is chosen.
 */
function renderPagination(list, nav, { page, totalPages, hasNext, hasPrevious }, onChange) {
  list.replaceChildren();

  if (totalPages <= 1) {
    nav.classList.add('d-none');
    return;
  }

  nav.classList.remove('d-none');

  const button = (label, target, { disabled = false, current = false, ariaLabel } = {}) => {
    const item = document.createElement('li');
    item.className = `page-item${current ? ' active' : ''}${disabled ? ' disabled' : ''}`;

    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'page-link';
    element.textContent = label;
    element.disabled = disabled;
    if (ariaLabel) element.setAttribute('aria-label', ariaLabel);
    if (current) element.setAttribute('aria-current', 'page');
    element.addEventListener('click', () => onChange(target));

    item.append(element);
    return item;
  };

  list.append(button('‹', page - 1, { disabled: !hasPrevious, ariaLabel: 'Previous page' }));

  for (let number = 1; number <= totalPages; number += 1) {
    list.append(
      button(String(number), number, { current: number === page, ariaLabel: `Page ${number}` }),
    );
  }

  list.append(button('›', page + 1, { disabled: !hasNext, ariaLabel: 'Next page' }));
}

/**
 * Asks the librarian to confirm a deletion, and resolves to true only if they
 * do. A Bootstrap dialog rather than window.confirm, so the wording can name
 * the exact title or section and the page keeps its own styling and focus
 * handling.
 */
function askToConfirm({ title, message, action = 'Delete' }) {
  confirmTitle.textContent = title;
  confirmBody.textContent = message;
  confirmOk.textContent = action;

  return new Promise((resolve) => {
    let confirmed = false;

    const onConfirm = () => {
      confirmed = true;
      confirmModal.hide();
    };

    // Resolving on hidden rather than on the click means a dismissal by the
    // Escape key, the backdrop or the Cancel button all settle the promise.
    const onHidden = () => {
      confirmOk.removeEventListener('click', onConfirm);
      confirmModalElement.removeEventListener('hidden.bs.modal', onHidden);
      resolve(confirmed);
    };

    confirmOk.addEventListener('click', onConfirm);
    confirmModalElement.addEventListener('hidden.bs.modal', onHidden);
    confirmModal.show();
  });
}

/** Appends a table cell carrying either text or an element. */
function cell(row, content, { className = '', title } = {}) {
  const td = document.createElement('td');
  td.className = className;

  if (content instanceof Node) {
    td.append(content);
  } else {
    td.textContent = content;
  }

  if (title) td.title = title;
  row.append(td);
  return td;
}

/**
 * A table with the given column headings, ready for rows.
 *
 * A heading can be given as `{ text, className, hidden }`; hidden keeps it in
 * the accessibility tree while taking it out of the visible row, which is what
 * the actions column needs - a blank th would leave a screen reader announcing
 * nothing for those buttons.
 */
function buildTable(headings) {
  const wrapper = document.createElement('div');
  // lms-table-wide keeps the columns legible on a phone: the table scrolls
  // sideways inside the card rather than squeezing every title into a narrow
  // stack of single words.
  wrapper.className = 'table-responsive lms-card lms-table-wide';

  const table = document.createElement('table');
  table.className = 'table align-middle mb-0';

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');

  for (const heading of headings) {
    const th = document.createElement('th');
    th.scope = 'col';

    if (typeof heading === 'string') {
      th.textContent = heading;
    } else if (heading.hidden) {
      // The class goes on a span inside the cell, not on the cell itself:
      // visually-hidden takes an element out of the layout, and a <th> that
      // leaves the layout collapses its column, so the header band stopped
      // short of the actions column while the rows below it did not. The
      // heading is still announced, and the column still has a header.
      const label = document.createElement('span');
      label.className = 'visually-hidden';
      label.textContent = heading.text;
      th.append(label);
      if (heading.className) th.className = heading.className;
    } else {
      th.textContent = heading.text;
      if (heading.className) th.className = heading.className;
    }

    headRow.append(th);
  }

  head.append(headRow);

  const body = document.createElement('tbody');
  table.append(head, body);
  wrapper.append(table);

  return { wrapper, body };
}

/** Runs a function no more than once per quiet period. */
function debounce(fn, wait) {
  let timer = null;

  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  };
}

/* -------------------------------------------------------------------------
 * Figures
 * ---------------------------------------------------------------------- */

function setStat(name, value) {
  const element = document.querySelector(`[data-stat="${name}"]`);
  if (element) element.textContent = value;
}

/**
 * The four figures above the tabs.
 *
 * They come out of the responses the tabs need anyway: the loan summary the
 * loans endpoint returns alongside its page, and the total the catalogue's
 * pagination reports. Nothing is counted twice, and no separate stats endpoint
 * is needed.
 */
function renderStats({ summary, titles, members }) {
  if (summary) {
    setStat('open', String(summary.openLoans));
    setStat('overdue', String(summary.overdueLoans));
    setStat('charged', summary.finesCharged.formatted);

    // An overdue count of zero should not be dressed up in alarm colours.
    const overdue = document.querySelector('[data-stat="overdue"]');
    if (overdue) overdue.classList.toggle('text-danger', summary.overdueLoans > 0);
  }

  if (titles !== undefined) setStat('titles', String(titles));
  if (members !== undefined) setStat('members', String(members));
}

/* -------------------------------------------------------------------------
 * Loans
 * ---------------------------------------------------------------------- */

/** Where a loan stands, coloured by how pressing it is. */
function loanStateBadge(loan) {
  const badge = document.createElement('span');
  badge.className = 'badge';

  if (!loan.isOpen) {
    badge.classList.add('lms-badge-available');
    badge.textContent = `Returned ${formatDate(loan.returnedAt)}`;
    return badge;
  }

  if (loan.isOverdue) {
    badge.classList.add('lms-badge-overdue');
  } else if (new Date(loan.dueAt).getTime() - Date.now() < 3 * 86_400_000) {
    badge.classList.add('lms-badge-due-soon');
  } else {
    badge.classList.add('lms-badge-available');
  }

  badge.textContent = describeDue(loan.dueAt, loan);
  return badge;
}

/**
 * Takes a copy back over the desk.
 *
 * The amount owed is whatever the server records at the moment of return, so
 * the confirmation quotes the response rather than the figure the row was
 * showing, which may be minutes old.
 */
async function returnLoan(loan, button) {
  clearAlert('#staff-message');
  setBusy(button, true, 'Returning…');

  try {
    const result = await patch(`/loans/${loan.id}/return`);

    const message =
      result.fine.cents > 0
        ? `"${loan.book.title}" returned by ${loan.member.name}, ${result.daysOverdue} ` +
          `${result.daysOverdue === 1 ? 'day' : 'days'} late. ` +
          `A fine of ${result.fine.formatted} has been recorded.`
        : `"${loan.book.title}" returned by ${loan.member.name}. Nothing to pay.`;

    showAlert('#staff-message', message, result.fine.cents > 0 ? 'warning' : 'success');

    // A return changes the figures, this list and the copy counts in the
    // catalogue tab, so both lists are reloaded rather than patched in place.
    await Promise.all([loadLoans(), loadBooks()]);
  } catch (error) {
    setBusy(button, false);

    // 409 means the copy is already back: another member of staff took it at
    // the same moment. Reloading shows what is actually true.
    if (error.status === 409) {
      showAlert('#staff-message', `${error.message} The list has been refreshed.`, 'info');
      await loadLoans();
      return;
    }

    showAlert('#staff-message', error.message, 'danger');
  }
}

function renderLoans(loans) {
  loansResults.removeAttribute('aria-busy');
  loansResults.replaceChildren();

  if (loans.length === 0) {
    showEmpty(
      loansResults,
      'No loans match these filters.',
      'Try a different status, or clear the search.',
    );
    return;
  }

  const { wrapper, body } = buildTable([
    'Title',
    'Member',
    'Borrowed',
    'Due',
    'State',
    { text: 'Fine', className: 'text-end' },
    { text: 'Actions', hidden: true },
  ]);

  for (const loan of loans) {
    const row = document.createElement('tr');
    if (loan.isOverdue) row.classList.add('lms-row-overdue');

    const title = document.createElement('th');
    title.scope = 'row';
    title.className = 'fw-semibold';
    title.textContent = loan.book.title;
    row.append(title);

    // Name and email together: two members can share a name, and the email is
    // what identifies the person at the desk.
    const member = document.createElement('div');
    const name = document.createElement('span');
    name.className = 'd-block';
    name.textContent = loan.member.name;
    const email = document.createElement('span');
    email.className = 'small text-secondary';
    email.textContent = loan.member.email;
    member.append(name, email);
    cell(row, member);

    cell(row, formatDate(loan.borrowedAt), { className: 'text-secondary' });
    cell(row, formatDate(loan.dueAt), { className: 'text-secondary' });
    cell(row, loanStateBadge(loan));

    // For an open loan this is what would be owed if the book came back now;
    // for a closed one it is what was actually charged. The API distinguishes
    // the two, and the tooltip says which this is.
    const fineCell = document.createElement('td');
    fineCell.className = 'text-end';

    if (loan.accruingFineCents > 0) {
      const amount = document.createElement('span');
      amount.className = 'badge lms-badge-overdue';
      amount.textContent = formatMoney(loan.accruingFineCents);
      amount.title = loan.isOpen ? 'Owed if returned today' : 'Charged on return';
      fineCell.append(amount);
    } else {
      fineCell.textContent = '—';
    }

    row.append(fineCell);

    const actions = document.createElement('td');
    actions.className = 'text-end';

    if (loan.isOpen) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-outline-accent btn-sm';
      button.textContent = 'Return';
      button.setAttribute(
        'aria-label',
        `Return ${loan.book.title}, borrowed by ${loan.member.name}`,
      );
      button.addEventListener('click', () => returnLoan(loan, button));
      actions.append(button);
    }

    row.append(actions);
    body.append(row);
  }

  loansResults.append(wrapper);
}

async function loadLoans() {
  const [sort, order] = loanSort.value.split(':');

  showSkeleton(loansResults, 4);

  try {
    const payload = await get('/loans', {
      query: {
        q: loanQuery.value.trim(),
        status: loanStatus.value,
        sort,
        order,
        page: loansPage,
        pageSize: LOANS_PAGE_SIZE,
      },
    });

    // The summary covers the whole library rather than this page of results,
    // which is why the figures above the tabs can come from it.
    renderStats({ summary: payload.summary });
    renderLoans(payload.loans);

    const { total } = payload.pagination;
    loansSummary.textContent =
      total === 0 ? 'No matching loans.' : `${total} ${total === 1 ? 'loan' : 'loans'} found.`;

    renderPagination(loansPagination, loansNav, payload.pagination, (page) => {
      loansPage = page;
      loadLoans();
    });

    return payload;
  } catch (error) {
    loansResults.removeAttribute('aria-busy');
    loansResults.replaceChildren();
    loansSummary.textContent = '';
    showAlert('#staff-message', error.message, 'danger');
    return null;
  }
}

/* -------------------------------------------------------------------------
 * Catalogue
 * ---------------------------------------------------------------------- */

function copiesBadge(book) {
  const badge = document.createElement('span');
  badge.className = `badge ${book.availableCopies > 0 ? 'lms-badge-available' : 'lms-badge-out'}`;
  badge.textContent = `${book.availableCopies} of ${book.totalCopies} free`;

  const onLoan = book.totalCopies - book.availableCopies;
  badge.title = onLoan === 0 ? 'Every copy is on the shelf' : `${onLoan} on loan`;

  return badge;
}

function renderBooks(books) {
  booksResults.removeAttribute('aria-busy');
  booksResults.replaceChildren();

  if (books.length === 0) {
    showEmpty(
      booksResults,
      'No titles match these filters.',
      'Try a different section, or clear the search.',
    );
    return;
  }

  const { wrapper, body } = buildTable([
    'Title',
    'Author',
    'ISBN',
    'Section',
    'Copies',
    { text: 'Actions', hidden: true },
  ]);

  for (const book of books) {
    const row = document.createElement('tr');

    const title = document.createElement('th');
    title.scope = 'row';

    const name = document.createElement('span');
    name.className = 'fw-semibold d-block';
    name.textContent = book.title;
    title.append(name);

    if (book.publishedYear) {
      const year = document.createElement('span');
      year.className = 'small text-secondary fw-normal';
      year.textContent = String(book.publishedYear);
      title.append(year);
    }

    row.append(title);

    cell(row, book.author, { className: 'text-secondary' });
    cell(row, book.isbn, { className: 'text-secondary font-monospace small' });

    const section = document.createElement('span');
    section.className = 'badge lms-badge-section';
    section.textContent = book.category.name;
    cell(row, section);

    cell(row, copiesBadge(book));

    const actions = document.createElement('td');
    actions.className = 'text-end text-nowrap';

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn btn-outline-accent btn-sm me-2';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit ${book.title}`);
    edit.addEventListener('click', () => openBookForm(book));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-outline-secondary btn-sm';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${book.title}`);
    remove.addEventListener('click', () => deleteBook(book, remove));

    actions.append(edit, remove);
    row.append(actions);
    body.append(row);
  }

  booksResults.append(wrapper);
}

/** True while the catalogue listing is showing a subset rather than all of it. */
function bookListIsFiltered() {
  return Boolean(bookQuery.value.trim() || bookCategory.value);
}

/**
 * The headline "titles catalogued" figure, fetched on its own.
 *
 * loadBooks() sets that figure only from an unfiltered listing, so that it
 * never quietly turns into "titles matching this search". The cost of that
 * rule is that adding or deleting a title while a filter is in force leaves
 * the figure as it was: a librarian who searches for a title, deletes it, and
 * glances up reads a count that is simply wrong, with nothing to say so. One
 * page of one title is enough, because only the pagination total is wanted.
 */
async function refreshTitleCount() {
  if (!bookListIsFiltered()) return;

  try {
    const payload = await get('/books', { query: { page: 1, pageSize: 1 } });
    renderStats({ titles: payload.pagination.total });
  } catch {
    // The figure is a convenience. A failure here must not replace the
    // message about the change that has just succeeded.
  }
}

async function loadBooks() {
  const [sort, order] = bookSort.value.split(':');

  showSkeleton(booksResults, 4);

  try {
    const payload = await get('/books', {
      query: {
        q: bookQuery.value.trim(),
        categoryId: bookCategory.value,
        sort,
        order,
        page: booksPage,
        pageSize: BOOKS_PAGE_SIZE,
      },
    });

    renderBooks(payload.books);

    // Only an unfiltered listing counts the whole catalogue, so the headline
    // figure is left alone while a filter is in force rather than quietly
    // becoming "titles matching this search". refreshTitleCount() keeps it
    // right after a change made while filtering.
    if (!bookListIsFiltered()) renderStats({ titles: payload.pagination.total });

    const { total } = payload.pagination;
    booksSummary.textContent =
      total === 0 ? 'No matching titles.' : `${total} ${total === 1 ? 'title' : 'titles'} found.`;

    renderPagination(booksPagination, booksNav, payload.pagination, (page) => {
      booksPage = page;
      loadBooks();
    });

    return payload;
  } catch (error) {
    booksResults.removeAttribute('aria-busy');
    booksResults.replaceChildren();
    booksSummary.textContent = '';
    showAlert('#staff-message', error.message, 'danger');
    return null;
  }
}

/**
 * Removes a title.
 *
 * The API refuses a title that has ever circulated, because deleting it would
 * take part of members' borrowing records with it. That refusal arrives as a
 * 409 explaining why, and is shown as it stands: this page does not try to
 * work out in advance which titles are deletable.
 */
async function deleteBook(book, button) {
  const confirmed = await askToConfirm({
    title: 'Delete this title?',
    message:
      `"${book.title}" will be removed from the catalogue. ` +
      'This cannot be undone, and it is refused if the title has ever been borrowed.',
  });

  if (!confirmed) return;

  clearAlert('#staff-message');
  setBusy(button, true, 'Deleting…');

  try {
    await del(`/books/${book.id}`);
    showAlert('#staff-message', `"${book.title}" has been removed from the catalogue.`, 'success');

    // The section book counts shown in the filter and the sections tab have
    // just changed too.
    await Promise.all([loadBooks(), loadCategories(), refreshTitleCount()]);
  } catch (error) {
    setBusy(button, false);
    showAlert('#staff-message', error.message, error.status === 409 ? 'warning' : 'danger');
  }
}

/* -------------------------------------------------------------------------
 * The book form
 * ---------------------------------------------------------------------- */

/** Fills both section dropdowns from one request's worth of categories. */
function fillCategoryOptions() {
  // The filter keeps its "all sections" choice; the form does not, because a
  // book must be filed somewhere.
  const filterValue = bookCategory.value;

  bookCategory.replaceChildren();
  const all = document.createElement('option');
  all.value = '';
  all.textContent = 'All sections';
  bookCategory.append(all);

  bookFormCategory.replaceChildren();
  const prompt = document.createElement('option');
  prompt.value = '';
  prompt.textContent = 'Choose a section';
  bookFormCategory.append(prompt);

  for (const category of categories) {
    const filterOption = document.createElement('option');
    filterOption.value = String(category.id);
    filterOption.textContent = `${category.name} (${category.bookCount})`;
    bookCategory.append(filterOption);

    const formOption = document.createElement('option');
    formOption.value = String(category.id);
    formOption.textContent = category.name;
    bookFormCategory.append(formOption);
  }

  // Keep the filter where it was, unless that section has just been deleted.
  if (filterValue && bookCategory.querySelector(`option[value="${filterValue}"]`)) {
    bookCategory.value = filterValue;
  }
}

/**
 * Opens the dialog, either empty for a new title or filled in for an existing
 * one. The same form serves both, because the fields are identical and a
 * second near-copy of them would drift out of step.
 */
function openBookForm(book = null) {
  editingBookId = book ? book.id : null;

  clearFormErrors(bookForm);
  clearAlert(bookFormMessage);
  bookForm.reset();

  bookModalTitle.textContent = book ? 'Edit this title' : 'Add a title';
  bookSave.textContent = book ? 'Save changes' : 'Add to catalogue';

  if (book) {
    bookForm.elements.title.value = book.title;
    bookForm.elements.author.value = book.author;
    bookForm.elements.isbn.value = book.isbn;
    bookForm.elements.categoryId.value = String(book.category.id);
    bookForm.elements.publishedYear.value = book.publishedYear ?? '';
    bookForm.elements.totalCopies.value = String(book.totalCopies);
    bookForm.elements.coverUrl.value = book.coverUrl ?? '';
    bookForm.elements.description.value = book.description ?? '';

    // The copies a member is holding cannot be taken off the shelf, so the
    // floor is stated before the librarian types a number the server will
    // refuse.
    const onLoan = book.totalCopies - book.availableCopies;
    bookCopiesNote.textContent =
      onLoan === 0
        ? 'Every copy is on the shelf.'
        : `${onLoan} ${onLoan === 1 ? 'copy is' : 'copies are'} on loan, ` +
          `so the total cannot go below ${onLoan}.`;
  } else {
    bookCopiesNote.textContent = 'A new title starts with every copy on the shelf.';
  }

  bookModal.show();
}

/**
 * What the form must get right before the request is worth making.
 *
 * These repeat the API's own rules, which is the one place this page does so.
 * It is for the typing experience only - a mistyped ISBN is caught without a
 * round trip - and the server's answer still decides. Where the two could
 * disagree, as with copy counts against loans, only the server judges.
 */
function bookFormChecks() {
  const fields = bookForm.elements;

  return {
    title: () => (fields.title.value.trim() ? null : 'A title is required.'),
    author: () => (fields.author.value.trim() ? null : 'An author is required.'),
    isbn: () => {
      const value = fields.isbn.value.trim();
      if (!value) return 'An ISBN is required.';

      return /^\d[\d-]{8,18}[\dX]$/i.test(value)
        ? null
        : 'Enter a valid 10 or 13 digit ISBN, with or without hyphens.';
    },
    categoryId: () => (fields.categoryId.value ? null : 'Choose a section for this title.'),
    totalCopies: () => {
      const value = fields.totalCopies.value.trim();
      if (!value) return 'Enter how many copies the library holds.';

      const copies = Number(value);
      return Number.isInteger(copies) && copies >= 0 && copies <= 1000
        ? null
        : 'The number of copies must be a whole number between 0 and 1000.';
    },
  };
}

/** The request body, with the optional fields left out rather than sent empty. */
function bookFormBody() {
  const fields = bookForm.elements;

  const body = {
    title: fields.title.value.trim(),
    author: fields.author.value.trim(),
    isbn: fields.isbn.value.trim(),
    categoryId: Number(fields.categoryId.value),
    totalCopies: Number(fields.totalCopies.value),
  };

  const year = fields.publishedYear.value.trim();
  if (year) body.publishedYear = Number(year);

  const cover = fields.coverUrl.value.trim();
  if (cover) body.coverUrl = cover;

  const description = fields.description.value.trim();
  if (description) body.description = description;

  return body;
}

async function submitBookForm(event) {
  event.preventDefault();
  clearAlert(bookFormMessage);

  if (!validateForm(bookForm, bookFormChecks())) return;

  // Read before the await: an edit that succeeds clears this, and the
  // confirmation wording below needs to know which it was.
  const wasEditing = editingBookId !== null;

  setBusy(bookSave, true, 'Saving…');

  try {
    const body = bookFormBody();

    const { book } = wasEditing
      ? await put(`/books/${editingBookId}`, body)
      : await post('/books', body);

    bookModal.hide();

    showAlert(
      '#staff-message',
      wasEditing
        ? `"${book.title}" has been updated.`
        : `"${book.title}" has been added to the catalogue.`,
      'success',
    );

    // A new title changes its section's book count, and an edit may have moved
    // it to another section, so the sections reload alongside the books.
    await Promise.all([loadBooks(), loadCategories(), refreshTitleCount()]);
  } catch (error) {
    // A 422 belongs beside the fields it is about; anything else is shown at
    // the top of the dialog, where the form stays visible for a second try.
    if (error.isValidation && applyServerErrors(bookForm, error)) return;

    showAlert(bookFormMessage, error.message, error.status === 409 ? 'warning' : 'danger');
  } finally {
    setBusy(bookSave, false);
  }
}

/* -------------------------------------------------------------------------
 * Sections
 * ---------------------------------------------------------------------- */

function renderSections() {
  sectionsResults.removeAttribute('aria-busy');
  sectionsResults.replaceChildren();

  if (categories.length === 0) {
    showEmpty(
      sectionsResults,
      'There are no sections yet.',
      'Add one on the left before cataloguing a title.',
    );
    return;
  }

  const { wrapper, body } = buildTable(['Section', 'Books', { text: 'Actions', hidden: true }]);

  for (const category of categories) {
    const row = document.createElement('tr');

    const name = document.createElement('th');
    name.scope = 'row';

    const label = document.createElement('span');
    label.className = 'fw-semibold d-block';
    label.textContent = category.name;
    name.append(label);

    if (category.description) {
      const description = document.createElement('span');
      // fw-normal because the cell is a <th>, whose bold weight the span
      // would otherwise inherit, leaving the description as heavy as the
      // section name it sits under.
      description.className = 'small text-secondary fw-normal';
      description.textContent = category.description;
      name.append(description);
    }

    row.append(name);
    cell(row, String(category.bookCount), { className: 'text-secondary' });

    const actions = document.createElement('td');
    actions.className = 'text-end text-nowrap';

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'btn btn-outline-accent btn-sm me-2';
    edit.textContent = 'Edit';
    edit.setAttribute('aria-label', `Edit the ${category.name} section`);
    edit.addEventListener('click', () => startEditingSection(category));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-outline-secondary btn-sm';
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete the ${category.name} section`);
    remove.addEventListener('click', () => deleteSection(category, remove));

    actions.append(edit, remove);
    row.append(actions);
    body.append(row);
  }

  sectionsResults.append(wrapper);
}

/**
 * The sections list, which three things depend on: this tab, the catalogue
 * filter and the book form's dropdown. One request keeps all three in step.
 */
async function loadCategories() {
  try {
    const payload = await get('/categories');
    categories = payload.categories;

    fillCategoryOptions();
    renderSections();
  } catch (error) {
    sectionsResults.removeAttribute('aria-busy');
    sectionsResults.replaceChildren();
    showAlert('#staff-message', error.message, 'danger');
  }
}

/**
 * Turns the add form into an edit form, in place.
 *
 * One form for both, for the same reason as the book dialog: two sets of the
 * same two fields would eventually validate differently.
 */
function startEditingSection(category) {
  editingSectionId = category.id;

  clearFormErrors(sectionForm);
  clearAlert(sectionFormMessage);

  sectionFormHeading.textContent = `Edit "${category.name}"`;
  sectionForm.elements.name.value = category.name;
  sectionForm.elements.description.value = category.description ?? '';
  sectionSubmit.textContent = 'Save changes';
  sectionCancel.classList.remove('d-none');

  sectionForm.elements.name.focus();
}

function stopEditingSection() {
  editingSectionId = null;

  sectionForm.reset();
  clearFormErrors(sectionForm);
  clearAlert(sectionFormMessage);

  sectionFormHeading.textContent = 'Add a section';
  sectionSubmit.textContent = 'Add section';
  sectionCancel.classList.add('d-none');
}

async function submitSectionForm(event) {
  event.preventDefault();
  clearAlert(sectionFormMessage);

  const fields = sectionForm.elements;

  const valid = validateForm(sectionForm, {
    name: () => {
      const value = fields.name.value.trim();
      if (!value) return 'A section name is required.';

      return value.length >= 2 ? null : 'The name must be at least 2 characters.';
    },
  });

  if (!valid) return;

  const wasEditing = editingSectionId !== null;

  setBusy(sectionSubmit, true, 'Saving…');

  try {
    const body = { name: fields.name.value.trim() };

    const description = fields.description.value.trim();
    if (description) body.description = description;

    const { category } = wasEditing
      ? await put(`/categories/${editingSectionId}`, body)
      : await post('/categories', body);

    stopEditingSection();

    showAlert(
      '#staff-message',
      wasEditing
        ? `The "${category.name}" section has been updated.`
        : `The "${category.name}" section has been added.`,
      'success',
    );

    // Renaming a section changes what the catalogue rows show, so both lists
    // are refreshed.
    await Promise.all([loadCategories(), loadBooks()]);
  } catch (error) {
    if (error.isValidation && applyServerErrors(sectionForm, error)) return;

    showAlert(sectionFormMessage, error.message, error.status === 409 ? 'warning' : 'danger');
  } finally {
    setBusy(sectionSubmit, false);
  }
}

/**
 * Removes a section.
 *
 * The API refuses one that still has books filed under it, and says how many,
 * because every book must belong to a section. The message is passed straight
 * through: moving those books first is the way round it.
 */
async function deleteSection(category, button) {
  const confirmed = await askToConfirm({
    title: 'Delete this section?',
    message:
      `The "${category.name}" section will be removed. ` +
      'This is refused while books are still filed under it.',
  });

  if (!confirmed) return;

  clearAlert('#staff-message');
  setBusy(button, true, 'Deleting…');

  try {
    await del(`/categories/${category.id}`);

    // If the section being edited has just gone, the form must not keep
    // offering to save changes to it.
    if (editingSectionId === category.id) stopEditingSection();

    showAlert('#staff-message', `The "${category.name}" section has been removed.`, 'success');
    await loadCategories();
  } catch (error) {
    setBusy(button, false);
    showAlert('#staff-message', error.message, error.status === 409 ? 'warning' : 'danger');
  }
}

/* -------------------------------------------------------------------------
 * Wiring
 * ---------------------------------------------------------------------- */

function wireLoanFilters() {
  const reload = () => {
    // Any change to the filters starts again at the first page: page 4 of the
    // old result set rarely exists in the new one.
    loansPage = 1;
    loadLoans();
  };

  loanQuery.addEventListener('input', debounce(reload, SEARCH_DEBOUNCE_MS));
  loanStatus.addEventListener('change', reload);
  loanSort.addEventListener('change', reload);

  loanFilters.addEventListener('submit', (event) => {
    event.preventDefault();
    reload();
  });

  loanFilters.addEventListener('reset', () => {
    // The browser clears the controls after this event, so the reload waits
    // for the next turn of the loop and reads the cleared values rather than
    // the old ones. The two selects are set back to the page's defaults
    // instead, which reset alone would not do.
    window.setTimeout(() => {
      loanStatus.value = 'open';
      loanSort.value = 'due:asc';
      reload();
    }, 0);
  });
}

function wireBookFilters() {
  const reload = () => {
    booksPage = 1;
    loadBooks();
  };

  bookQuery.addEventListener('input', debounce(reload, SEARCH_DEBOUNCE_MS));
  bookCategory.addEventListener('change', reload);
  bookSort.addEventListener('change', reload);

  bookFilters.addEventListener('submit', (event) => {
    event.preventDefault();
    reload();
  });

  bookFilters.addEventListener('reset', () => {
    window.setTimeout(() => {
      bookCategory.value = '';
      bookSort.value = 'title:asc';
      reload();
    }, 0);
  });
}

/* -------------------------------------------------------------------------
 * Members
 *
 * The register is the one list here that is about people rather than books,
 * and the only one carrying an action that takes someone's access away. Two
 * habits follow from that. Nothing is deleted: an account is suspended, which
 * is reversible and keeps the borrowing history a library has to retain. And
 * every refusal is the server's own: this page does not try to work out which
 * account may be suspended, because the rule that protects the last librarian
 * has to hold for an API client too.
 * ---------------------------------------------------------------------- */

let membersPage = 1;

/** A badge reading the state of an account. */
function accountBadge(member) {
  const badge = document.createElement('span');
  badge.className = 'badge';

  if (!member.isActive) {
    badge.classList.add('lms-badge-overdue');
    badge.textContent = 'Suspended';
    return badge;
  }

  if (member.role === 'librarian') {
    badge.classList.add('lms-badge-due-soon');
    badge.textContent = 'Librarian';
    return badge;
  }

  badge.classList.add('lms-badge-available');
  badge.textContent = 'Member';
  return badge;
}

function renderMembers(members) {
  membersResults.removeAttribute('aria-busy');
  membersResults.replaceChildren();

  if (members.length === 0) {
    showEmpty(
      membersResults,
      'No accounts match these filters.',
      'Try a different search, or clear the filters.',
    );
    return;
  }

  const { wrapper, body } = buildTable([
    'Member',
    'Joined',
    { text: 'On loan', className: 'text-end' },
    { text: 'Overdue', className: 'text-end' },
    { text: 'Charged', className: 'text-end' },
    'Account',
    { text: 'Actions', hidden: true },
  ]);

  for (const member of members) {
    const row = document.createElement('tr');
    if (member.overdueLoans > 0) row.classList.add('lms-row-overdue');

    const who = document.createElement('th');
    who.scope = 'row';
    who.className = 'fw-semibold';
    const name = document.createElement('span');
    name.className = 'd-block';
    name.textContent = member.fullName;
    const email = document.createElement('span');
    email.className = 'small text-secondary fw-normal';
    email.textContent = member.email;
    who.append(name, email);
    row.append(who);

    cell(row, formatDate(member.joinedAt), { className: 'text-secondary' });
    cell(row, String(member.openLoans), { className: 'text-end' });

    const overdue = document.createElement('td');
    overdue.className = 'text-end';
    if (member.overdueLoans > 0) overdue.classList.add('text-danger', 'fw-semibold');
    overdue.textContent = String(member.overdueLoans);
    row.append(overdue);

    cell(row, member.finesCharged.formatted, { className: 'text-end' });
    cell(row, accountBadge(member));

    const actions = document.createElement('td');
    actions.className = 'text-end text-nowrap';

    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'btn btn-outline-secondary btn-sm';
    view.textContent = 'Open';
    view.setAttribute('aria-label', `Open the record for ${member.fullName}`);
    view.addEventListener('click', () => openMember(member.id));
    actions.append(view);

    row.append(actions);
    body.append(row);
  }

  membersResults.append(wrapper);
}

async function loadMembers() {
  showSkeleton(membersResults, 4);

  try {
    const payload = await get('/users', {
      query: {
        q: memberQuery.value.trim(),
        role: memberRole.value,
        status: memberStatus.value,
        sort: memberSort.value,
        page: membersPage,
        pageSize: MEMBERS_PAGE_SIZE,
      },
    });

    renderMembers(payload.members);

    // As with the catalogue, the headline figure counts the register and not
    // the current search, so it is only set from an unfiltered listing.
    if (!memberListIsFiltered()) renderStats({ members: payload.pagination.total });

    const { total } = payload.pagination;
    membersSummary.textContent =
      total === 0 ? 'No accounts found.' : `${total} ${total === 1 ? 'account' : 'accounts'}.`;

    renderPagination(membersPagination, membersNav, payload.pagination, (page) => {
      membersPage = page;
      loadMembers();
    });
  } catch (error) {
    membersResults.removeAttribute('aria-busy');
    showAlert('#staff-message', error.message, 'danger');
  }
}

/** True while the register is showing a subset rather than all of it. */
function memberListIsFiltered() {
  return Boolean(
    memberQuery.value.trim() || memberRole.value !== 'all' || memberStatus.value !== 'all',
  );
}

/** The register count on its own, for after a change made under a filter. */
async function refreshMemberCount() {
  if (!memberListIsFiltered()) return;

  try {
    const payload = await get('/users', { query: { page: 1, pageSize: 1 } });
    renderStats({ members: payload.pagination.total });
  } catch {
    // A convenience figure; its failure must not bury the message about the
    // change that just succeeded.
  }
}

/* -------------------------------------------------------------------------
 * One member's record
 * ---------------------------------------------------------------------- */

let openMemberId = null;

/** A labelled figure for the member dialog. */
function miniStat(label, value, { danger = false } = {}) {
  const column = document.createElement('div');
  column.className = 'col-6 col-md-3';

  const box = document.createElement('div');
  box.className = 'lms-stat h-100';
  if (danger) box.classList.add('lms-stat-alert');

  const figure = document.createElement('p');
  figure.className = 'lms-stat-value mb-1';
  figure.textContent = value;

  const caption = document.createElement('p');
  caption.className = 'lms-stat-label mb-0';
  caption.textContent = label;

  box.append(figure, caption);
  column.append(box);
  return column;
}

function renderMemberRecord({ member, summary, loans }) {
  memberModalTitle.textContent = member.fullName;
  memberModalBody.removeAttribute('aria-busy');
  memberModalBody.replaceChildren();

  const identity = document.createElement('p');
  identity.className = 'text-secondary mb-3';
  identity.textContent = `${member.email} · joined ${formatDate(member.joinedAt)}`;
  memberModalBody.append(identity, accountBadge(member));

  const figures = document.createElement('div');
  figures.className = 'row g-3 my-1';
  figures.append(
    miniStat('On loan now', String(summary.openLoans)),
    miniStat('Overdue', String(summary.overdueLoans), { danger: summary.overdueLoans > 0 }),
    miniStat('Owed if returned today', summary.finesAccruing.formatted),
    miniStat('Charged to date', summary.finesCharged.formatted),
  );
  memberModalBody.append(figures);

  const heading = document.createElement('h3');
  heading.className = 'h6 mt-4 mb-2';
  heading.textContent = 'Borrowing history';
  memberModalBody.append(heading);

  if (loans.length === 0) {
    const none = document.createElement('p');
    none.className = 'text-secondary mb-0';
    none.textContent = 'This account has never borrowed anything.';
    memberModalBody.append(none);
    return;
  }

  const { wrapper, body } = buildTable([
    'Title',
    'Borrowed',
    'Due',
    'State',
    { text: 'Fine', className: 'text-end' },
  ]);

  for (const loan of loans) {
    const row = document.createElement('tr');
    if (loan.isOverdue) row.classList.add('lms-row-overdue');

    const title = document.createElement('th');
    title.scope = 'row';
    title.className = 'fw-semibold';
    title.textContent = loan.book.title;
    row.append(title);

    cell(row, formatDate(loan.borrowedAt), { className: 'text-secondary' });
    cell(row, formatDate(loan.dueAt), { className: 'text-secondary' });
    cell(row, loanStateBadge(loan));

    const fine = loan.isOpen ? loan.accruingFineCents : loan.fineCents;
    cell(row, fine > 0 ? formatMoney(fine) : '—', { className: 'text-end' });

    body.append(row);
  }

  memberModalBody.append(wrapper);
}

/** The buttons under a member's record, which depend on what they are. */
function renderMemberActions(member) {
  memberModalActions.replaceChildren();

  const suspend = document.createElement('button');
  suspend.type = 'button';
  suspend.className = member.isActive ? 'btn btn-outline-danger' : 'btn btn-outline-accent';
  suspend.textContent = member.isActive ? 'Suspend account' : 'Restore account';
  suspend.addEventListener('click', () => changeAccount(member, { isActive: !member.isActive }, suspend));

  const role = document.createElement('button');
  role.type = 'button';
  role.className = 'btn btn-outline-secondary';
  role.textContent = member.role === 'librarian' ? 'Make an ordinary member' : 'Make library staff';
  role.addEventListener('click', () =>
    changeAccount(member, { role: member.role === 'librarian' ? 'member' : 'librarian' }, role),
  );

  memberModalActions.append(suspend, role);
}

async function openMember(id) {
  openMemberId = id;
  memberModalTitle.textContent = 'Member';
  memberModalActions.replaceChildren();
  clearAlert(memberModalMessage);
  showSkeleton(memberModalBody, 3);
  memberModal.show();

  try {
    const payload = await get(`/users/${id}`);

    // The dialog may have been closed, or another member opened, while this
    // request was in flight.
    if (openMemberId !== id) return;

    renderMemberRecord(payload);
    renderMemberActions(payload.member);
  } catch (error) {
    memberModalBody.removeAttribute('aria-busy');
    memberModalBody.replaceChildren();
    showAlert(memberModalMessage, error.message, 'danger');
  }
}

/**
 * Suspends, restores or re-roles an account.
 *
 * Both changes are asked about first. Suspending ends someone's access on
 * their very next request, and promoting hands over the keys to the
 * catalogue; neither should happen on a misplaced click.
 */
async function changeAccount(member, change, button) {
  const suspending = change.isActive === false;
  const promoting = change.role === 'librarian';
  const demoting = change.role === 'member';

  let question;

  if (suspending) {
    question = {
      title: 'Suspend this account?',
      message:
        `${member.fullName} will be signed out on their next request and will not be able ` +
        'to sign in or borrow. Their borrowing history is kept, and the account can be ' +
        'restored at any time.',
      action: 'Suspend',
    };
  } else if (change.isActive === true) {
    question = {
      title: 'Restore this account?',
      message: `${member.fullName} will be able to sign in and borrow again.`,
      action: 'Restore',
    };
  } else if (promoting) {
    question = {
      title: 'Make this member library staff?',
      message:
        `${member.fullName} will be able to add, edit and delete titles, see every member's ` +
        'borrowing, and suspend accounts. This is recorded in the activity log.',
      action: 'Promote',
    };
  } else {
    question = {
      title: 'Remove staff access?',
      message:
        `${member.fullName} will lose the desk and become an ordinary member. ` +
        'This is recorded in the activity log.',
      action: 'Demote',
    };
  }

  const confirmed = await askToConfirm(question);
  if (!confirmed) return;

  clearAlert(memberModalMessage);
  setBusy(button, true, 'Saving…');

  try {
    const payload = await patch(`/users/${member.id}`, change);

    // Re-read the record rather than patching the dialog by hand: the
    // response carries the account, but the figures and history beside it
    // come from other queries, and two sources of truth on one screen is how
    // a stale number gets shown to the person who just changed it. The
    // message goes up after the reload, which clears the message area.
    await openMember(member.id);

    showAlert(
      memberModalMessage,
      suspending || demoting
        ? `${payload.member.fullName}'s access has been reduced.`
        : `${payload.member.fullName}'s account has been updated.`,
      'success',
    );

    // The row behind the dialog, and the activity trail, both moved.
    await Promise.all([loadMembers(), refreshMemberCount(), loadActivity()]);
  } catch (error) {
    setBusy(button, false);
    showAlert(memberModalMessage, error.message, error.status === 409 ? 'warning' : 'danger');
  }
}

/* -------------------------------------------------------------------------
 * Activity
 * ---------------------------------------------------------------------- */

/** Plain English for the action codes the audit trail stores. */
const ACTION_WORDS = {
  'book.create': 'added a title',
  'book.update': 'edited a title',
  'book.delete': 'removed a title',
  'category.create': 'added a section',
  'category.update': 'renamed a section',
  'category.delete': 'removed a section',
  'loan.borrow': 'borrowed a book',
  'loan.issue': 'issued a book at the desk',
  'loan.return': 'took a book back',
  'user.suspend': 'suspended an account',
  'user.restore': 'restored an account',
  'user.role': 'changed an account\u2019s role',
};

/**
 * The details column is a free-form JSON document written by whichever
 * endpoint recorded the entry, so it is rendered as plain key-value text
 * rather than interpreted. Anything unrecognised still shows something
 * useful, and nothing inside it can become markup.
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T/;

/** Turns one detail value into something readable at a glance. */
function describeValue(value) {
  if (value === null) return 'none';
  if (typeof value === 'object') return JSON.stringify(value);
  // A due date is stored as an ISO instant, which is right for a record and
  // unreadable in a table.
  if (typeof value === 'string' && ISO_DATE.test(value)) return formatDate(value);
  return String(value);
}

/** Words for the keys the endpoints happen to record. */
const DETAIL_WORDS = {
  dueAt: 'due',
  issuedTo: 'to',
  bookId: 'book',
  fineCents: 'fine',
  from: 'from',
  to: 'to',
};

function describeDetails(details) {
  if (!details || typeof details !== 'object') return '';

  return Object.entries(details)
    .map(([key, value]) => `${DETAIL_WORDS[key] || key} ${describeValue(value)}`)
    .join(' · ');
}

function renderActivity(entries) {
  activityResults.removeAttribute('aria-busy');
  activityResults.replaceChildren();

  if (entries.length === 0) {
    showEmpty(
      activityResults,
      'Nothing has been recorded yet.',
      'Adding a title or issuing a book will appear here.',
    );
    return;
  }

  const { wrapper, body } = buildTable(['When', 'Who', 'What', 'Details']);

  for (const entry of entries) {
    const row = document.createElement('tr');

    const when = document.createElement('th');
    when.scope = 'row';
    when.className = 'text-nowrap fw-normal text-secondary';
    when.textContent = new Date(entry.at).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    row.append(when);

    // An entry survives the account that made it: the foreign key is ON
    // DELETE SET NULL, so the trail does not lose its history with a user.
    cell(row, entry.by || 'A removed account', { className: entry.by ? '' : 'text-secondary' });
    cell(row, ACTION_WORDS[entry.action] || entry.action);
    cell(row, describeDetails(entry.details), { className: 'small text-secondary' });

    body.append(row);
  }

  activityResults.append(wrapper);
}

async function loadActivity() {
  showSkeleton(activityResults, 5);

  try {
    const payload = await get('/audit', { query: { limit: 50 } });
    renderActivity(payload.entries);
  } catch (error) {
    activityResults.removeAttribute('aria-busy');
    showAlert('#staff-message', error.message, 'danger');
  }
}

/* -------------------------------------------------------------------------
 * Issuing a book at the desk
 *
 * The member and the title are chosen by typing rather than from two long
 * dropdowns, because a library with a thousand titles cannot put them all in
 * a <select>. Each field is a text input bound to a datalist that is refilled
 * from the API as the librarian types, and the typed text is matched back to
 * an id on submit: a free-text entry that matches nothing is refused here
 * rather than sent as a guess.
 * ---------------------------------------------------------------------- */

let issueMembers = [];
let issueBooks = [];

/** The label shown in the member list, which is also what is matched back. */
function memberLabel(member) {
  return `${member.fullName} — ${member.email}`;
}

function bookLabel(book) {
  return `${book.title} — ${book.author}`;
}

const searchIssueMembers = debounce(async () => {
  try {
    const payload = await get('/users', {
      query: { q: issueMemberInput.value.trim(), role: 'member', status: 'active', pageSize: 10 },
    });

    issueMembers = payload.members;
    issueMemberOptions.replaceChildren();

    for (const member of issueMembers) {
      const option = document.createElement('option');
      option.value = memberLabel(member);
      issueMemberOptions.append(option);
    }
  } catch {
    // Suggestions are a convenience; failing to fetch them must not stop a
    // librarian who already knows the exact name.
  }
}, SEARCH_DEBOUNCE_MS);

const searchIssueBooks = debounce(async () => {
  try {
    const payload = await get('/books', {
      query: { q: issueBookInput.value.trim(), availableOnly: true, pageSize: 10 },
    });

    issueBooks = payload.books;
    issueBookOptions.replaceChildren();

    for (const book of issueBooks) {
      const option = document.createElement('option');
      option.value = bookLabel(book);
      option.label = `${book.availableCopies} on the shelf`;
      issueBookOptions.append(option);
    }
  } catch {
    // As above.
  }
}, SEARCH_DEBOUNCE_MS);

function openIssueForm() {
  issueForm.reset();
  clearFormErrors(issueForm);
  clearAlert(issueFormMessage);
  issueTerms.textContent = '';
  issueMembers = [];
  issueBooks = [];
  issueMemberOptions.replaceChildren();
  issueBookOptions.replaceChildren();
  issueModal.show();

  // Prime both lists so the first keystroke is not the first request.
  searchIssueMembers();
  searchIssueBooks();
}

async function submitIssueForm(event) {
  event.preventDefault();
  clearAlert(issueFormMessage);

  // Both fields are free text bound to a datalist, so "filled in" is not the
  // same as "chosen": what matters is whether the text matches an entry that
  // was actually offered. Both checks therefore resolve the typed text to a
  // record first, and the failure message goes beside the field rather than
  // at the top of the dialog.
  const member = issueMembers.find((m) => memberLabel(m) === issueMemberInput.value.trim());
  const book = issueBooks.find((b) => bookLabel(b) === issueBookInput.value.trim());

  const valid = validateForm(issueForm, {
    memberSearch: () => {
      if (!issueMemberInput.value.trim()) return 'Choose the member this is for.';
      return member ? null : 'Pick a member from the list. Keep typing to narrow it down.';
    },
    bookSearch: () => {
      if (!issueBookInput.value.trim()) return 'Choose the title to issue.';
      return book ? null : 'Pick a title from the list. Only titles with a copy free are offered.';
    },
  });

  if (!valid) return;

  setBusy(issueSubmit, true, 'Issuing…');

  try {
    const { loan } = await post('/loans', { bookId: book.id, userId: member.id });

    issueModal.hide();
    showAlert(
      '#staff-message',
      `"${loan.book.title}" issued to ${member.fullName}. Due back ${formatDate(loan.dueAt)}.`,
      'success',
    );

    // The loan list, the copy counts and the member's position all moved.
    await Promise.all([loadLoans(), loadBooks(), loadMembers(), loadActivity()]);
  } catch (error) {
    if (error.isValidation && applyServerErrors(issueForm, error)) return;

    showAlert(issueFormMessage, error.message, error.status === 409 ? 'warning' : 'danger');
  } finally {
    setBusy(issueSubmit, false);
  }
}

function wireMemberFilters() {
  const reload = () => {
    membersPage = 1;
    loadMembers();
  };

  memberQuery.addEventListener('input', debounce(reload, SEARCH_DEBOUNCE_MS));
  memberRole.addEventListener('change', reload);
  memberStatus.addEventListener('change', reload);
  memberSort.addEventListener('change', reload);

  memberFilters.addEventListener('submit', (event) => event.preventDefault());

  // A reset fires before the fields are actually cleared, so the reload is
  // deferred to the next tick - the same thing the other two tabs do.
  memberFilters.addEventListener('reset', () => {
    window.setTimeout(reload, 0);
  });
}

async function start() {
  // A member who typed this address in is sent to the forbidden page before
  // any request is made. The server would refuse the writes regardless.
  const user = await requireUser({ role: 'librarian' });
  if (!user) return;

  document.querySelector('#staff-intro').textContent =
    `${user.fullName}, this is the desk view: the catalogue, its sections, ` +
    'and every loan on the system.';

  document.querySelector('#add-book').addEventListener('click', () => openBookForm());
  document.querySelector('#issue-loan').addEventListener('click', openIssueForm);
  document.querySelector('#refresh-activity').addEventListener('click', loadActivity);

  issueForm.addEventListener('submit', submitIssueForm);
  clearErrorsOnInput(issueForm);
  issueMemberInput.addEventListener('input', searchIssueMembers);
  issueBookInput.addEventListener('input', searchIssueBooks);

  bookForm.addEventListener('submit', submitBookForm);
  clearErrorsOnInput(bookForm);

  sectionForm.addEventListener('submit', submitSectionForm);
  sectionCancel.addEventListener('click', stopEditingSection);
  clearErrorsOnInput(sectionForm);

  // Focus belongs on the first field when the dialog opens, and a dismissed
  // dialog must not leave the page thinking it is still editing a title.
  bookModalElement.addEventListener('shown.bs.modal', () => bookForm.elements.title.focus());
  issueModalElement.addEventListener('shown.bs.modal', () => issueMemberInput.focus());
  memberModalElement.addEventListener('hidden.bs.modal', () => {
    openMemberId = null;
  });
  bookModalElement.addEventListener('hidden.bs.modal', () => {
    editingBookId = null;
    clearAlert(bookFormMessage);
  });

  wireLoanFilters();
  wireBookFilters();
  wireMemberFilters();

  // Both new dialogs return focus to whatever opened them, which Bootstrap
  // only does for dialogs opened by a data attribute.
  returnFocusOnClose(issueModalElement);
  returnFocusOnClose(memberModalElement);

  // The desk opens on the loans tab, so the register and the trail are
  // fetched when their tab is first shown rather than on every page load.
  let loadedMembers = false;
  let loadedActivity = false;

  document.querySelector('#members-tab').addEventListener('shown.bs.tab', () => {
    if (loadedMembers) return;
    loadedMembers = true;
    loadMembers();
  });

  document.querySelector('#activity-tab').addEventListener('shown.bs.tab', () => {
    if (loadedActivity) return;
    loadedActivity = true;
    loadActivity();
  });

  // The sections load first: the catalogue filter and the book form both need
  // their options before a librarian can use them. The two lists after that
  // are independent of each other.
  await loadCategories();
  await Promise.all([loadLoans(), loadBooks(), loadMemberCount()]);

  // A link from the catalogue dialog arrives here asking to issue a book.
  if (window.location.hash === '#issue') openIssueForm();
}

/**
 * The register's headline figure, without loading the tab.
 *
 * One page of one account is enough: only the total is wanted, and fetching
 * the first ten members for a number nobody has asked to see would be waste.
 */
async function loadMemberCount() {
  try {
    const payload = await get('/users', { query: { page: 1, pageSize: 1 } });
    renderStats({ members: payload.pagination.total });
  } catch {
    // The tile keeps its dash.
  }
}

start();
