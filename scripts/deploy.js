#!/usr/bin/env node
'use strict';

/**
 * Prepares the database for a deployment.
 *
 *   npm run db:deploy
 *
 * Run once per deploy, by hand or from a build command, rather than from the web
 * process at start-up: changing a schema is not something several instances
 * should attempt at the same moment.
 *
 * The three steps differ in how they treat data that is already there:
 *
 *   schema    applied every time. db/schema.sql is written with IF NOT EXISTS
 *             throughout, so applying it to an up-to-date database is a no-op.
 *   catalogue loaded only when the catalogue is empty, which in practice means
 *             the first deploy. Later deploys leave the library's data alone;
 *             a book a librarian deleted stays deleted.
 *   accounts  refreshed every time, so the demonstration credentials always
 *             match what is configured on the platform.
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const config = require('../src/config/env');
const db = require('../src/db');
const seedUsers = require('./seed-users');

const DB_DIR = path.join(__dirname, '..', 'db');

/**
 * Refuses to touch a database whose name marks it as the test database.
 *
 * `npm test` drops and recreates every table in TEST_DATABASE_URL. Pointing a
 * deployment at that same database would mean a test run wiping production,
 * so the two are kept apart at both ends.
 */
function assertNotTheTestDatabase() {
  const name = databaseName();

  if (name && /(^|[_-])test$/i.test(name)) {
    throw new Error(
      `DATABASE_URL points at "${name}", which looks like the test database. ` +
        'The test suite drops every table in it. Point the deployment at the ' +
        'real database instead.',
    );
  }
}

/** The database name from the connection string, without exposing the rest of it. */
function databaseName() {
  try {
    return decodeURIComponent(new URL(config.databaseUrl).pathname.replace(/^\//, '')) || null;
  } catch {
    return null;
  }
}

async function applySchema() {
  const sql = await fs.readFile(path.join(DB_DIR, 'schema.sql'), 'utf8');
  await db.pool.query(sql);

  const { rows } = await db.query(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name`,
  );

  console.log(`[deploy] schema applied; tables: ${rows.map((r) => r.table_name).join(', ')}`);
}

async function seedCatalogueIfEmpty() {
  const { books } = await db.queryOne('SELECT count(*)::int AS books FROM books');

  if (books > 0) {
    console.log(`[deploy] catalogue already holds ${books} titles; leaving it untouched`);
    return;
  }

  const sql = await fs.readFile(path.join(DB_DIR, 'seed.sql'), 'utf8');
  await db.pool.query(sql);

  const counts = await db.queryOne(
    `SELECT (SELECT count(*) FROM categories)::int AS categories,
            (SELECT count(*) FROM books)::int      AS books`,
  );

  console.log(
    `[deploy] catalogue loaded: ${counts.categories} sections, ${counts.books} titles`,
  );
}

async function main() {
  assertNotTheTestDatabase();

  console.log(
    `[deploy] ${config.nodeEnv}, database "${databaseName() ?? 'unknown'}", ` +
      `TLS ${config.databaseSsl ? 'on' : 'off'}`,
  );

  await applySchema();
  await seedCatalogueIfEmpty();
  await seedUsers.run();

  console.log('[deploy] database ready');
}

main()
  .catch((error) => {
    console.error(`[deploy] failed: ${db.describeError(error)}`);
    process.exitCode = 1;
  })
  .finally(() => db.close());
