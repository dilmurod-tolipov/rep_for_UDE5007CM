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

/** Maps a database row to the camelCase shape the API exposes. */
function toCategory(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    ...(row.book_count === undefined ? {} : { bookCount: row.book_count }),
  };
}

module.exports = { findAll, findById, toCategory };
