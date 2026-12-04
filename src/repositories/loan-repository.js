'use strict';

const db = require('../db');
const loanPolicy = require('../services/loan-policy');

/**
 * Loan records.
 *
 * Borrowing and returning both change two tables at once - the loan and the
 * book's available copies - so these queries are written to be called inside a
 * transaction, with the book row already locked by the caller.
 */

const LOAN_COLUMNS = `
  l.id,
  l.user_id,
  l.book_id,
  l.borrowed_at,
  l.due_at,
  l.returned_at,
  l.fine_cents,
  b.title       AS book_title,
  b.author      AS book_author,
  b.isbn        AS book_isbn,
  b.cover_url   AS book_cover_url,
  u.full_name   AS member_name,
  u.email       AS member_email`;

const LOAN_JOINS = `
  FROM loans l
  JOIN books b ON b.id = l.book_id
  JOIN users u ON u.id = l.user_id`;

/**
 * Loads one loan with its book and member, or null.
 * @param {number} id
 * @param {import('pg').PoolClient} [client]
 */
async function findById(id, client) {
  const sql = `SELECT ${LOAN_COLUMNS} ${LOAN_JOINS} WHERE l.id = $1`;
  const row = client ? (await client.query(sql, [id])).rows[0] || null : await db.queryOne(sql, [id]);
  return row ? toLoan(row) : null;
}

/**
 * Locks a loan row and returns the few fields the return flow needs.
 *
 * Locking the loan stops two simultaneous return requests from both crediting
 * a copy back to the shelf.
 *
 * @param {number} id
 * @param {import('pg').PoolClient} client
 */
function lockForUpdate(id, client) {
  return client
    .query(
      `SELECT id, user_id, book_id, due_at, returned_at
         FROM loans
        WHERE id = $1
          FOR UPDATE`,
      [id],
    )
    .then(({ rows }) => rows[0] || null);
}

/**
 * How many loans a member currently has open, and how many of those are
 * overdue. Both feed the borrowing rules.
 *
 * @param {number} userId
 * @param {import('pg').PoolClient} [client]
 */
function activeSummary(userId, client) {
  const runner = client || db;

  return runner
    .query(
      `SELECT count(*)::int AS open_loans,
              count(*) FILTER (WHERE due_at < now())::int AS overdue_loans
         FROM loans
        WHERE user_id = $1 AND returned_at IS NULL`,
      [userId],
    )
    .then(({ rows }) => rows[0]);
}

/**
 * The member's open loan for a book, if there is one.
 * @param {number} userId
 * @param {number} bookId
 * @param {import('pg').PoolClient} [client]
 */
function findOpenForBook(userId, bookId, client) {
  const runner = client || db;

  return runner
    .query(
      `SELECT id, due_at
         FROM loans
        WHERE user_id = $1 AND book_id = $2 AND returned_at IS NULL`,
      [userId, bookId],
    )
    .then(({ rows }) => rows[0] || null);
}

/**
 * Creates a loan.
 * @param {{ userId: number, bookId: number, dueAt: Date }} input
 * @param {import('pg').PoolClient} client
 */
function create({ userId, bookId, dueAt }, client) {
  return client
    .query(
      `INSERT INTO loans (user_id, book_id, due_at)
            VALUES ($1, $2, $3)
         RETURNING id`,
      [userId, bookId, dueAt],
    )
    .then(({ rows }) => rows[0].id);
}

/**
 * Closes a loan, recording when it came back and any fine owed.
 * @param {number} id
 * @param {{ returnedAt: Date, fineCents: number }} input
 * @param {import('pg').PoolClient} client
 */
function close(id, { returnedAt, fineCents }, client) {
  return client
    .query(
      `UPDATE loans
          SET returned_at = $2, fine_cents = $3
        WHERE id = $1 AND returned_at IS NULL
      RETURNING id`,
      [id, returnedAt, fineCents],
    )
    .then(({ rowCount }) => rowCount > 0);
}

const SORT_COLUMNS = {
  borrowed: 'l.borrowed_at',
  due: 'l.due_at',
  returned: 'l.returned_at',
  title: 'b.title',
  member: 'u.full_name',
};

const DEFAULT_SORT = 'borrowed';

/**
 * Lists loans with filters, newest first by default.
 *
 * The same query serves a member's own history and the librarian's view of
 * every loan; the difference is only whether userId is fixed by the caller.
 * As in the catalogue, the sort column comes from an allow-list because an
 * identifier cannot be a bound parameter.
 *
 * @param {object} options
 * @param {number} [options.userId] restrict to one member
 * @param {'open'|'returned'|'overdue'|'all'} [options.status]
 * @param {number} [options.bookId]
 * @param {string} [options.search] member name or email, or book title
 * @param {keyof SORT_COLUMNS} [options.sort]
 * @param {'asc'|'desc'} [options.order]
 * @param {number} [options.page]
 * @param {number} [options.pageSize]
 */
async function search({
  userId,
  status = 'all',
  bookId,
  search: term,
  sort = DEFAULT_SORT,
  order = 'desc',
  page = 1,
  pageSize = 10,
} = {}) {
  const { conditions, params } = buildFilters({ userId, status, bookId, term });
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sortColumn = SORT_COLUMNS[sort] || SORT_COLUMNS[DEFAULT_SORT];
  const direction = order === 'asc' ? 'ASC' : 'DESC';

  params.push(pageSize, (page - 1) * pageSize);
  const limitPlaceholder = `$${params.length - 1}`;
  const offsetPlaceholder = `$${params.length}`;

  const { rows } = await db.query(
    `SELECT ${LOAN_COLUMNS},
            COUNT(*) OVER () AS total_count
       ${LOAN_JOINS}
       ${where}
      ORDER BY ${sortColumn} ${direction} NULLS LAST, l.id DESC
      LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    params,
  );

  const total =
    rows.length > 0
      ? Number.parseInt(rows[0].total_count, 10)
      : await count({ userId, status, bookId, term });

  return { loans: rows.map(toLoan), total };
}

/** Counts matching loans without fetching a page. */
async function count({ userId, status = 'all', bookId, term }) {
  const { conditions, params } = buildFilters({ userId, status, bookId, term });
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const row = await db.queryOne(`SELECT count(*)::int AS total ${LOAN_JOINS} ${where}`, params);
  return row.total;
}

/**
 * Totals for a dashboard: how many loans are open, how many of those are
 * overdue, how many have been returned, what has been charged in fines and
 * what is still accruing on books that are late but not yet back.
 *
 * The accruing figure is computed in SQL from the same per-day rate and cap as
 * loan-policy, because summing it row by row in JavaScript would mean fetching
 * every overdue loan just to add up a number.
 *
 * @param {number} [userId] omit for library-wide totals
 */
async function summary(userId) {
  const params = [loanPolicy.ratePerDayCents(), loanPolicy.capCents()];
  let scope = '';

  if (userId) {
    params.push(userId);
    scope = `WHERE user_id = $${params.length}`;
  }

  const row = await db.queryOne(
    `SELECT count(*) FILTER (WHERE returned_at IS NULL)::int AS open_loans,
            count(*) FILTER (WHERE returned_at IS NULL AND due_at < now())::int AS overdue_loans,
            count(*) FILTER (WHERE returned_at IS NOT NULL)::int AS returned_loans,
            COALESCE(sum(fine_cents), 0)::int AS fines_charged_cents,
            COALESCE(sum(
              CASE WHEN returned_at IS NULL AND due_at < now()
                   THEN LEAST(floor(extract(epoch FROM (now() - due_at)) / 86400) * $1, $2)
                   ELSE 0 END
            ), 0)::int AS fines_accruing_cents
       FROM loans
       ${scope}`,
    params,
  );

  return {
    openLoans: row.open_loans,
    overdueLoans: row.overdue_loans,
    returnedLoans: row.returned_loans,
    finesChargedCents: row.fines_charged_cents,
    finesAccruingCents: row.fines_accruing_cents,
  };
}

/** Shared WHERE construction, so list and count can never disagree. */
function buildFilters({ userId, status, bookId, term }) {
  const conditions = [];
  const params = [];

  if (userId) {
    params.push(userId);
    conditions.push(`l.user_id = $${params.length}`);
  }

  if (bookId) {
    params.push(bookId);
    conditions.push(`l.book_id = $${params.length}`);
  }

  if (status === 'open') {
    conditions.push('l.returned_at IS NULL');
  } else if (status === 'returned') {
    conditions.push('l.returned_at IS NOT NULL');
  } else if (status === 'overdue') {
    conditions.push('l.returned_at IS NULL AND l.due_at < now()');
  }

  if (term) {
    params.push(`%${escapeLike(term)}%`);
    const placeholder = `$${params.length}`;
    conditions.push(
      `(b.title ILIKE ${placeholder} ESCAPE '\\'
        OR u.full_name ILIKE ${placeholder} ESCAPE '\\'
        OR u.email ILIKE ${placeholder} ESCAPE '\\')`,
    );
  }

  return { conditions, params };
}

/** Escapes LIKE metacharacters so they are matched literally. */
function escapeLike(value) {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/**
 * True when the error is the partial unique index that stops a member holding
 * two open loans for the same title.
 */
function isDuplicateOpenLoan(error) {
  return error && error.code === '23505' && String(error.constraint).includes('one_open_per_user_book');
}

/**
 * Maps a database row to the camelCase shape the API exposes.
 *
 * Overdue status and the fine still accruing are derived at read time rather
 * than stored, because they change with the clock: a loan becomes overdue
 * without anything writing to the row. Once the book is back, the stored
 * fine_cents is what was actually charged and is reported as-is.
 */
function toLoan(row) {
  const isOpen = row.returned_at === null;
  const daysOverdue = loanPolicy.daysOverdue(row.due_at, isOpen ? new Date() : row.returned_at);

  return {
    id: row.id,
    borrowedAt: row.borrowed_at,
    dueAt: row.due_at,
    returnedAt: row.returned_at,
    fineCents: row.fine_cents,
    isOpen,
    isOverdue: isOpen && daysOverdue > 0,
    daysOverdue,
    // What the member owes if the book came back right now. For a closed loan
    // this equals the fine already recorded on it.
    accruingFineCents: isOpen ? loanPolicy.fineCents(row.due_at) : row.fine_cents,
    book: {
      id: row.book_id,
      title: row.book_title,
      author: row.book_author,
      isbn: row.book_isbn,
      coverUrl: row.book_cover_url,
    },
    member: {
      id: row.user_id,
      name: row.member_name,
      email: row.member_email,
    },
  };
}

module.exports = {
  search,
  count,
  summary,
  findById,
  lockForUpdate,
  activeSummary,
  findOpenForBook,
  create,
  close,
  isDuplicateOpenLoan,
  toLoan,
  LOAN_COLUMNS,
  LOAN_JOINS,
  SORT_COLUMNS,
  DEFAULT_SORT,
};
