'use strict';

const db = require('../db');

/**
 * Append-only record of privileged actions.
 *
 * Who changed the catalogue, and when, is useful operationally and is the kind
 * of accountability a real library system needs. Writing the entry must never
 * break the action it describes, so a failure here is logged and swallowed
 * rather than propagated.
 *
 * @param {object} entry
 * @param {number|null} entry.userId
 * @param {string} entry.action e.g. 'book.create'
 * @param {string} entry.entity e.g. 'book'
 * @param {number|null} [entry.entityId]
 * @param {object} [entry.details] small JSON document, never secrets
 * @param {import('pg').PoolClient} [client] run inside an existing transaction
 */
async function record({ userId, action, entity, entityId = null, details = null }, client) {
  const runner = client || db;

  try {
    await runner.query(
      `INSERT INTO audit_log (user_id, action, entity, entity_id, details)
            VALUES ($1, $2, $3, $4, $5)`,
      [userId, action, entity, entityId, details ? JSON.stringify(details) : null],
    );
  } catch (error) {
    console.error(`[audit] could not record ${action}: ${db.describeError(error)}`);
  }
}

/**
 * Most recent entries, newest first. Used by the librarian dashboard.
 * @param {number} [limit]
 */
function recent(limit = 50) {
  return db
    .query(
      `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.created_at,
              u.full_name AS user_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.user_id
        ORDER BY a.created_at DESC
        LIMIT $1`,
      [limit],
    )
    .then(({ rows }) => rows);
}

module.exports = { record, recent };
