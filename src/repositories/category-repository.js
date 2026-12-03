'use strict';

const db = require('../db');

/** Every category with the number of books filed under it. */
function findAll() {
  return db
    .query(
      `SELECT c.id, c.name, c.description, count(b.id)::int AS book_count
         FROM categories c
         LEFT JOIN books b ON b.category_id = c.id
        GROUP BY c.id
        ORDER BY c.name ASC`,
    )
    .then(({ rows }) => rows.map(toCategory));
}

/**
 * Loads one category, or null.
 * @param {number} id
 */
async function findById(id) {
  const row = await db.queryOne('SELECT id, name, description FROM categories WHERE id = $1', [id]);
  return row ? toCategory(row) : null;
}

/**
 * Finds a category by name, case-insensitively, optionally ignoring one id.
 *
 * The schema's UNIQUE constraint on name is the real guarantee; this lookup
 * exists so a clash produces a helpful message instead of a constraint error,
 * and so 'Fiction' and 'fiction' are treated as the same section.
 *
 * @param {string} name
 * @param {number|null} [exceptId]
 */
function findByName(name, exceptId = null) {
  return db.queryOne(
    `SELECT id, name FROM categories
      WHERE lower(name) = lower($1) AND ($2::int IS NULL OR id <> $2)`,
    [name, exceptId],
  );
}

/**
 * Inserts a category.
 * @param {{ name: string, description?: string }} input
 */
async function create({ name, description }) {
  const row = await db.queryOne(
    `INSERT INTO categories (name, description)
          VALUES ($1, $2)
       RETURNING id, name, description`,
    [name, description ?? null],
  );

  return toCategory(row);
}

/**
 * Updates a category's name and description.
 * @param {number} id
 * @param {{ name: string, description?: string }} input
 */
async function update(id, { name, description }) {
  const row = await db.queryOne(
    `UPDATE categories
        SET name = $2, description = $3
      WHERE id = $1
    RETURNING id, name, description`,
    [id, name, description ?? null],
  );

  return row ? toCategory(row) : null;
}

/**
 * Deletes a category. The caller checks for books first; the schema's
 * ON DELETE RESTRICT on books.category_id is the backstop.
 * @param {number} id
 * @param {import('pg').PoolClient} [client]
 */
async function remove(id, client) {
  const runner = client || db;
  const { rowCount } = await runner.query('DELETE FROM categories WHERE id = $1', [id]);
  return rowCount > 0;
}

/**
 * How many books are filed under a category.
 * @param {number} id
 * @param {import('pg').PoolClient} [client]
 */
function bookCount(id, client) {
  const runner = client || db;

  return runner
    .query('SELECT count(*)::int AS total FROM books WHERE category_id = $1', [id])
    .then(({ rows }) => rows[0].total);
}

/** Maps a database row to the camelCase shape the API exposes. */
function toCategory(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ...(row.book_count === undefined ? {} : { bookCount: row.book_count }),
  };
}

module.exports = {
  findAll,
  findById,
  findByName,
  create,
  update,
  remove,
  bookCount,
  toCategory,
};
