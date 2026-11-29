'use strict';

const db = require('../db');

/**
 * Catalogue queries.
 *
 * Every user-supplied value is bound as a parameter. The one thing that cannot
 * be a parameter in SQL is an identifier - a column name in ORDER BY - so sort
 * options are resolved through the SORT_COLUMNS allow-list below and the
 * request's own text never reaches the statement.
 */

const SORT_COLUMNS = {
  title: 'b.title',
  author: 'b.author',
  year: 'b.published_year',
  added: 'b.created_at',
  availability: 'b.available_copies',
};

const DEFAULT_SORT = 'title';

/** The shape returned to clients for a catalogue row. */
const BOOK_COLUMNS = `
  b.id,
  b.title,
  b.author,
  b.isbn,
  b.published_year,
  b.total_copies,
  b.available_copies,
  b.cover_url,
  b.description,
  b.created_at,
  b.category_id,
  c.name AS category_name`;

/**
 * Searches the catalogue.
 *
 * @param {object} options
 * @param {string} [options.search] matched against title, author and ISBN
 * @param {number} [options.categoryId]
 * @param {boolean} [options.availableOnly] only titles with a free copy
 * @param {keyof SORT_COLUMNS} [options.sort]
 * @param {'asc'|'desc'} [options.order]
 * @param {number} [options.page] 1-based
 * @param {number} [options.pageSize]
 * @returns {Promise<{ books: Array<object>, total: number }>}
 */
async function search({
  search: term,
  categoryId,
  availableOnly = false,
  sort = DEFAULT_SORT,
  order = 'asc',
  page = 1,
  pageSize = 12,
} = {}) {
  const conditions = [];
  const params = [];

  if (term) {
    // One parameter used by three comparisons. ILIKE is case-insensitive, and
    // the term is escaped below so a user typing % or _ searches for those
    // characters literally instead of turning them into wildcards.
    params.push(`%${escapeLike(term)}%`);
    const placeholder = `$${params.length}`;
    conditions.push(
      `(b.title ILIKE ${placeholder} ESCAPE '\\'
        OR b.author ILIKE ${placeholder} ESCAPE '\\'
        OR b.isbn ILIKE ${placeholder} ESCAPE '\\')`,
    );
  }

  if (categoryId) {
    params.push(categoryId);
    conditions.push(`b.category_id = $${params.length}`);
  }

  if (availableOnly) {
    conditions.push('b.available_copies > 0');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const sortColumn = SORT_COLUMNS[sort] || SORT_COLUMNS[DEFAULT_SORT];
  const direction = order === 'desc' ? 'DESC' : 'ASC';

  params.push(pageSize, (page - 1) * pageSize);
  const limitPlaceholder = `$${params.length - 1}`;
  const offsetPlaceholder = `$${params.length}`;

  // COUNT(*) OVER () returns the size of the full result set alongside the
  // page, so filtering and counting happen in a single round trip to the
  // database instead of two.
  const { rows } = await db.query(
    `SELECT ${BOOK_COLUMNS},
            COUNT(*) OVER () AS total_count
       FROM books b
       JOIN categories c ON c.id = b.category_id
       ${where}
      ORDER BY ${sortColumn} ${direction} NULLS LAST, b.id ASC
      LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    params,
  );

  const total = rows.length > 0 ? Number.parseInt(rows[0].total_count, 10) : await count({ term, categoryId, availableOnly });

  return { books: rows.map(toBook), total };
}

/**
 * Counts matches without fetching a page. Only needed when a page is empty,
 * for example when the requested page is past the end of the result set.
 */
async function count({ term, categoryId, availableOnly }) {
  const conditions = [];
  const params = [];

  if (term) {
    params.push(`%${escapeLike(term)}%`);
    const placeholder = `$${params.length}`;
    conditions.push(
      `(b.title ILIKE ${placeholder} ESCAPE '\\'
        OR b.author ILIKE ${placeholder} ESCAPE '\\'
        OR b.isbn ILIKE ${placeholder} ESCAPE '\\')`,
    );
  }

  if (categoryId) {
    params.push(categoryId);
    conditions.push(`b.category_id = $${params.length}`);
  }

  if (availableOnly) {
    conditions.push('b.available_copies > 0');
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const row = await db.queryOne(`SELECT count(*)::int AS total FROM books b ${where}`, params);

  return row.total;
}

/**
 * Loads one book by id, or null when it does not exist.
 * @param {number} id
 */
async function findById(id) {
  const row = await db.queryOne(
    `SELECT ${BOOK_COLUMNS}
       FROM books b
       JOIN categories c ON c.id = b.category_id
      WHERE b.id = $1`,
    [id],
  );

  return row ? toBook(row) : null;
}

/**
 * Escapes the LIKE metacharacters so they are matched literally.
 * Without this, searching for "100%" would match every title.
 */
function escapeLike(value) {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Maps a database row to the camelCase shape the API exposes. */
function toBook(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    isbn: row.isbn,
    publishedYear: row.published_year,
    totalCopies: row.total_copies,
    availableCopies: row.available_copies,
    isAvailable: row.available_copies > 0,
    coverUrl: row.cover_url,
    description: row.description,
    createdAt: row.created_at,
    category: { id: row.category_id, name: row.category_name },
  };
}

module.exports = { search, findById, count, toBook, SORT_COLUMNS, DEFAULT_SORT };
