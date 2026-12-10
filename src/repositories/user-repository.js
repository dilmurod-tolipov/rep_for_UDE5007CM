'use strict';

const db = require('../db');

/**
 * Columns that may be sent to a client. The password hash is never selected
 * except by the explicit credential lookup used at login.
 */
const PUBLIC_COLUMNS = 'id, full_name, email, role, is_active, created_at';

/**
 * Finds a user by email, case-insensitively.
 * @param {string} email
 */
function findByEmail(email) {
  return db.queryOne(
    `SELECT ${PUBLIC_COLUMNS} FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
}

/**
 * Loads the columns needed to authenticate a login attempt, including the
 * password hash. This is the only query that selects the hash; everything else
 * uses PUBLIC_COLUMNS so it cannot be returned by accident.
 *
 * @param {string} email
 */
function findCredentialsByEmail(email) {
  return db.queryOne(
    `SELECT id, full_name, email, role, is_active, password_hash, created_at
       FROM users
      WHERE lower(email) = lower($1)`,
    [email],
  );
}

/**
 * Finds a user by id.
 * @param {number} id
 */
function findById(id) {
  return db.queryOne(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = $1`, [id]);
}

/**
 * Inserts a new user and returns the public representation.
 *
 * The role is a parameter of this function rather than of the HTTP request:
 * the registration endpoint always passes 'member', so a client cannot grant
 * itself librarian rights by adding a field to the request body.
 *
 * @param {{ fullName: string, email: string, passwordHash: string, role?: 'member'|'librarian' }} input
 */
function create({ fullName, email, passwordHash, role = 'member' }) {
  return db.queryOne(
    `INSERT INTO users (full_name, email, password_hash, role)
          VALUES ($1, $2, $3, $4)
       RETURNING ${PUBLIC_COLUMNS}`,
    [fullName, email, passwordHash, role],
  );
}

/**
 * Sort orders the member register offers, as SQL fragments.
 *
 * A map rather than interpolation: the request names a key, never a column, so
 * no part of the ORDER BY clause can come from the client. The same guard the
 * catalogue listing uses.
 */
const SORTS = {
  'name:asc': 'u.full_name ASC',
  'name:desc': 'u.full_name DESC',
  'joined:desc': 'u.created_at DESC',
  'joined:asc': 'u.created_at ASC',
  'onloan:desc': 'open_loans DESC, u.full_name ASC',
  'overdue:desc': 'overdue_loans DESC, u.full_name ASC',
  'owed:desc': 'fines_charged_cents DESC, u.full_name ASC',
};

const DEFAULT_SORT = 'name:asc';

/**
 * One page of the member register, each row carrying its borrowing position.
 *
 * The counts are aggregated in the same statement rather than fetched per
 * member, because a list of fifty members would otherwise be fifty-one
 * queries. The total is taken from a window function for the same reason: a
 * separate COUNT would be a second round trip and could disagree with the page
 * if a registration landed between them.
 *
 * @param {object} [options]
 * @param {string} [options.term] matches name or email
 * @param {'member'|'librarian'|'all'} [options.role]
 * @param {'active'|'suspended'|'all'} [options.status]
 * @param {string} [options.sort] a key of SORTS
 * @param {number} [options.page]
 * @param {number} [options.pageSize]
 */
async function list({
  term = '',
  role = 'all',
  status = 'all',
  sort = DEFAULT_SORT,
  page = 1,
  pageSize = 20,
} = {}) {
  const conditions = [];
  const values = [];

  const trimmed = String(term || '').trim();
  if (trimmed) {
    values.push(`%${escapeLike(trimmed)}%`);
    conditions.push(`(u.full_name ILIKE $${values.length} ESCAPE '\\'
                      OR u.email ILIKE $${values.length} ESCAPE '\\')`);
  }

  if (role === 'member' || role === 'librarian') {
    values.push(role);
    conditions.push(`u.role = $${values.length}`);
  }

  if (status === 'active' || status === 'suspended') {
    conditions.push(`u.is_active = ${status === 'active' ? 'TRUE' : 'FALSE'}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const orderBy = SORTS[sort] || SORTS[DEFAULT_SORT];

  values.push(pageSize, (page - 1) * pageSize);

  const { rows } = await db.query(
    `SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.created_at,
            count(l.id) FILTER (WHERE l.returned_at IS NULL)::int AS open_loans,
            count(l.id) FILTER (WHERE l.returned_at IS NULL AND l.due_at < now())::int
              AS overdue_loans,
            count(l.id)::int AS total_loans,
            coalesce(sum(l.fine_cents), 0)::int AS fines_charged_cents,
            count(*) OVER ()::int AS total_count
       FROM users u
       LEFT JOIN loans l ON l.user_id = u.id
       ${where}
      GROUP BY u.id
      ORDER BY ${orderBy}
      LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );

  return {
    rows,
    total: rows.length ? rows[0].total_count : 0,
  };
}

/**
 * One member with the same borrowing figures the register shows.
 *
 * list() could be filtered down to one row, but its term matches an email as
 * a substring, so "sam@x.com" would also match "sam@x.com.au". A lookup by id
 * is the only way to be certain which account came back.
 *
 * @param {number} id
 */
function findWithStats(id) {
  return db.queryOne(
    `SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.created_at,
            count(l.id) FILTER (WHERE l.returned_at IS NULL)::int AS open_loans,
            count(l.id) FILTER (WHERE l.returned_at IS NULL AND l.due_at < now())::int
              AS overdue_loans,
            count(l.id)::int AS total_loans,
            coalesce(sum(l.fine_cents), 0)::int AS fines_charged_cents
       FROM users u
       LEFT JOIN loans l ON l.user_id = u.id
      WHERE u.id = $1
      GROUP BY u.id`,
    [id],
  );
}

/**
 * Suspends or restores an account.
 *
 * Nothing else needs to change: requireAuth re-reads the user row on every
 * request, so a suspended member loses access on their next call rather than
 * when their token happens to expire.
 *
 * @param {number} id
 * @param {boolean} isActive
 */
function setActive(id, isActive) {
  return db.queryOne(
    `UPDATE users SET is_active = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS}`,
    [id, isActive],
  );
}

/**
 * Changes a role.
 * @param {number} id
 * @param {'member'|'librarian'} role
 */
function setRole(id, role) {
  return db.queryOne(`UPDATE users SET role = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS}`, [
    id,
    role,
  ]);
}

/**
 * How many librarians can still sign in.
 *
 * Used to refuse the change that would lock every member of staff out of the
 * desk: demoting or suspending the last active librarian.
 */
function countActiveLibrarians() {
  return db
    .queryOne(`SELECT count(*)::int AS n FROM users WHERE role = 'librarian' AND is_active`)
    .then((row) => row.n);
}

/** Percent and underscore are wildcards in LIKE, so a literal one is escaped. */
function escapeLike(value) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** True when the error is a unique-violation on the email index. */
function isDuplicateEmail(error) {
  return error && error.code === '23505' && String(error.constraint).includes('email');
}

module.exports = {
  findByEmail,
  findCredentialsByEmail,
  findById,
  create,
  list,
  findWithStats,
  setActive,
  setRole,
  countActiveLibrarians,
  isDuplicateEmail,
  PUBLIC_COLUMNS,
  SORTS,
};
