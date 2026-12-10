/**
 * A member's own borrowing: what is out, what is due when, what it would
 * cost to be late, and everything returned before.
 *
 * The page asks for its two lists separately — open loans and returned ones —
 * because they answer different questions and are read differently. What is
 * out is a short list of things to act on, so each entry carries its return
 * button. What has been returned is a record, so it is a paginated table.
 *
 * Nothing here decides policy or money. The server sends the fine already
 * worked out in cents and the loan period it applied; this page only reads
 * them out. Two implementations of the same rule would eventually disagree,
 * and the one the member saw would be the wrong one.
 */

import { get, patch, formatMoney, formatDate, describeDue } from './api.js';
import { showAlert, clearAlert, showSkeleton, showEmpty, setBusy } from './layout.js';
import { requireUser } from './session.js';

const HISTORY_PAGE_SIZE = 10;

const policyNote = document.querySelector('#policy-note');
const currentContainer = document.querySelector('#current-loans');
const historyContainer = document.querySelector('#history');
const historySummary = document.querySelector('#history-summary');
const historyNav = document.querySelector('#history-pagination-nav');
const historyPagination = document.querySelector('#history-pagination');

let historyPage = 1;

/* -------------------------------------------------------------------------
 * Summary and policy
 * ---------------------------------------------------------------------- */

function setSummary(name, value) {
  const element = document.querySelector(`[data-summary="${name}"]`);
  if (element) element.textContent = value;
}

function renderSummary(summary) {
  setSummary('open', String(summary.openLoans));
  setSummary('overdue', String(summary.overdueLoans));
  setSummary('accruing', summary.finesAccruing.formatted);
  setSummary('charged', summary.finesCharged.formatted);

  // An overdue count of zero should not be dressed up in alarm colours.
  const overdue = document.querySelector('[data-summary="overdue"]');
  if (overdue) overdue.classList.toggle('text-danger', summary.overdueLoans > 0);
}

function renderPolicy(policy, user) {
  const fine = formatMoney(policy.finePerDayCents);
  const cap = formatMoney(policy.fineCapCents);

  policyNote.textContent =
    `${user.fullName}, you may borrow up to ${policy.maxActiveLoans} titles at a time ` +
    `for ${policy.loanPeriodDays} days each. Late returns cost ${fine} a day, ` +
    `up to ${cap} per book.`;
}

/* -------------------------------------------------------------------------
 * Open loans
 * ---------------------------------------------------------------------- */

/** The due-date wording, coloured by how pressing it is. */
function renderDueBadge(loan) {
  const badge = document.createElement('span');
  badge.className = 'badge';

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

function renderOpenLoan(loan) {
  const item = document.createElement('article');
  item.className = 'lms-card lms-loan-row p-3 p-md-4 mb-3';

  const layout = document.createElement('div');
  layout.className = 'row g-3 align-items-center';

  // Title and author
  const main = document.createElement('div');
  main.className = 'col-md-5';

  const title = document.createElement('h3');
  title.className = 'h6 mb-1';
  title.textContent = loan.book.title;

  const author = document.createElement('p');
  author.className = 'text-secondary small mb-0';
  author.textContent = loan.book.author;

  main.append(title, author);

  // Dates
  const dates = document.createElement('div');
  dates.className = 'col-md-4';

  const borrowed = document.createElement('p');
  borrowed.className = 'small text-secondary mb-1';
  borrowed.textContent = `Borrowed ${formatDate(loan.borrowedAt)} · due ${formatDate(loan.dueAt)}`;

  const badges = document.createElement('div');
  badges.className = 'd-flex flex-wrap gap-2';
  badges.append(renderDueBadge(loan));

  // Only shown when there is something to owe: a $0.00 badge beside every
  // loan would train the member to ignore the one that matters.
  if (loan.accruingFineCents > 0) {
    const fine = document.createElement('span');
    fine.className = 'badge lms-badge-overdue';
    fine.textContent = `${formatMoney(loan.accruingFineCents)} to pay`;
    badges.append(fine);
  }

  dates.append(borrowed, badges);

  // Action
  const actions = document.createElement('div');
  actions.className = 'col-md-3 text-md-end';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-outline-accent btn-sm';
  button.textContent = 'Return';
  button.setAttribute('aria-label', `Return ${loan.book.title}`);
  button.addEventListener('click', () => returnLoan(loan, button));
  actions.append(button);

  layout.append(main, dates, actions);
  item.append(layout);
  return item;
}

async function returnLoan(loan, button) {
  clearAlert('#loans-message');
  setBusy(button, true, 'Returning…');

  try {
    const result = await patch(`/loans/${loan.id}/return`);

    // The server, not this page, decides whether anything is owed.
    const message =
      result.fine.cents > 0
        ? `"${loan.book.title}" returned ${result.daysOverdue} ${
            result.daysOverdue === 1 ? 'day' : 'days'
          } late. A fine of ${result.fine.formatted} has been recorded.`
        : `"${loan.book.title}" returned. Nothing to pay — thank you.`;

    showAlert('#loans-message', message, result.fine.cents > 0 ? 'warning' : 'success');

    // A return changes both lists and every figure in the summary, so the
    // whole page is reloaded rather than patched in three places.
    historyPage = 1;
    await loadAll();
  } catch (error) {
    setBusy(button, false);

    // 409 means it has already come back — someone returned it at the desk
    // while this page was open. Reloading shows the member the truth.
    if (error.status === 409) {
      showAlert('#loans-message', `${error.message} Your list has been refreshed.`, 'info');
      await loadAll();
      return;
    }

    showAlert('#loans-message', error.message, 'danger');
  }
}

function renderOpenLoans(loans) {
  currentContainer.removeAttribute('aria-busy');
  currentContainer.replaceChildren();

  if (loans.length === 0) {
    showEmpty(
      currentContainer,
      'You have nothing out at the moment.',
      'Anything you borrow from the catalogue will appear here.',
    );
    return;
  }

  // Whatever is closest to its due date is the thing to act on, so it goes
  // first regardless of when it was borrowed.
  const ordered = [...loans].sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));

  for (const loan of ordered) {
    currentContainer.append(renderOpenLoan(loan));
  }
}

/* -------------------------------------------------------------------------
 * History
 * ---------------------------------------------------------------------- */

function cell(row, text, { className = '' } = {}) {
  const td = document.createElement('td');
  td.className = className;
  td.textContent = text;
  row.append(td);
  return td;
}

function renderHistory(loans) {
  historyContainer.removeAttribute('aria-busy');
  historyContainer.replaceChildren();

  if (loans.length === 0) {
    showEmpty(
      historyContainer,
      'Nothing returned yet.',
      'Books you bring back will be listed here with what they cost, if anything.',
    );
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = 'table-responsive lms-card';

  const table = document.createElement('table');
  table.className = 'table align-middle mb-0';

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');

  for (const label of ['Title', 'Borrowed', 'Due', 'Returned', 'Fine']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    if (label === 'Fine') th.className = 'text-end';
    headRow.append(th);
  }

  head.append(headRow);
  table.append(head);

  const body = document.createElement('tbody');

  for (const loan of loans) {
    const row = document.createElement('tr');

    // The title is the row's heading, so it is a th rather than a td: a
    // screen reader then announces it with every other cell in the row.
    const title = document.createElement('th');
    title.scope = 'row';
    title.className = 'fw-semibold';
    title.textContent = loan.book.title;
    row.append(title);

    cell(row, formatDate(loan.borrowedAt), { className: 'text-secondary' });
    cell(row, formatDate(loan.dueAt), { className: 'text-secondary' });
    cell(row, formatDate(loan.returnedAt), { className: 'text-secondary' });

    const fine = document.createElement('td');
    fine.className = 'text-end';

    if (loan.fineCents > 0) {
      const amount = document.createElement('span');
      amount.className = 'badge lms-badge-overdue';
      amount.textContent = formatMoney(loan.fineCents);
      amount.title = `${loan.daysOverdue} ${loan.daysOverdue === 1 ? 'day' : 'days'} late`;
      fine.append(amount);
    } else {
      fine.textContent = '—';
    }

    row.append(fine);
    body.append(row);
  }

  table.append(body);
  wrapper.append(table);
  historyContainer.append(wrapper);
}

function renderHistoryPagination({ page, totalPages, total, hasNext, hasPrevious }) {
  historySummary.textContent =
    total === 0 ? '' : `${total} ${total === 1 ? 'loan' : 'loans'} returned`;

  historyPagination.replaceChildren();

  if (totalPages <= 1) {
    historyNav.classList.add('d-none');
    return;
  }

  historyNav.classList.remove('d-none');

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

    element.addEventListener('click', () => {
      historyPage = target;
      loadHistory();
    });

    item.append(element);
    return item;
  };

  historyPagination.append(
    button('‹', page - 1, { disabled: !hasPrevious, ariaLabel: 'Previous page' }),
  );

  for (let number = 1; number <= totalPages; number += 1) {
    historyPagination.append(
      button(String(number), number, { current: number === page, ariaLabel: `Page ${number}` }),
    );
  }

  historyPagination.append(button('›', page + 1, { disabled: !hasNext, ariaLabel: 'Next page' }));
}

/* -------------------------------------------------------------------------
 * Loading
 * ---------------------------------------------------------------------- */

async function loadOpen() {
  currentContainer.setAttribute('aria-busy', 'true');
  showSkeleton(currentContainer, 2);

  // A member can hold at most maxActiveLoans titles, so this list never
  // needs paging; asking for more than the limit costs nothing and keeps
  // the page correct if the limit is ever raised.
  const payload = await get('/loans/my', { query: { status: 'open', pageSize: 50 } });

  renderSummary(payload.summary);
  renderOpenLoans(payload.loans);

  return payload;
}

async function loadHistory() {
  historyContainer.setAttribute('aria-busy', 'true');
  showSkeleton(historyContainer, 3);

  const payload = await get('/loans/my', {
    query: { status: 'returned', page: historyPage, pageSize: HISTORY_PAGE_SIZE },
  });

  renderHistory(payload.loans);
  renderHistoryPagination(payload.pagination);
}

async function loadAll() {
  try {
    const [open] = await Promise.all([loadOpen(), loadHistory()]);
    return open;
  } catch (error) {
    currentContainer.removeAttribute('aria-busy');
    historyContainer.removeAttribute('aria-busy');
    currentContainer.replaceChildren();
    historyContainer.replaceChildren();

    showAlert('#loans-message', error.message, 'danger');
    return null;
  }
}

async function start() {
  // Signed out, this page has nothing to show; requireUser sends the visitor
  // to sign in and brings them back here afterwards. Staff are sent to the
  // desk instead: they hold no ticket, so this page would only ever show
  // them an empty list, and the work they came to do is over there.
  const user = await requireUser({ role: 'member', wrongRoleGoesTo: '/staff.html' });
  if (!user) return;

  const payload = await loadAll();
  if (payload) renderPolicy(payload.policy, user);
}

start();
