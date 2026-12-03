'use strict';

const db = require('../db');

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

/**
 * True when the error is the partial unique index that stops a member holding
 * two open loans for the same title.
 */
function isDuplicateOpenLoan(error) {
  return error && error.code === '23505' && String(error.constraint).includes('one_open_per_user_book');
}

/** Maps a database row to the camelCase shape the API exposes. */
function toLoan(row) {
  return {
    id: row.id,
    borrowedAt: row.borrowed_at,
    dueAt: row.due_at,
    returnedAt: row.returned_at,
    fineCents: row.fine_cents,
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
};
