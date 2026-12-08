'use strict';

/**
 * Builds the test database's schema once, before any worker starts.
 *
 * The same db/schema.sql the application uses is applied here, rather than a
 * copy maintained for the tests. A schema written twice drifts, and tests that
 * pass against a schema the application does not have are worse than no tests.
 */

const fs = require('node:fs/promises');
const path = require('node:path');
const { Client } = require('pg');

require('./use-test-database');

module.exports = async function globalSetup() {
  const root = path.resolve(__dirname, '..', '..');
  const schema = await fs.readFile(path.join(root, 'db', 'schema.sql'), 'utf8');
  const drop = await fs.readFile(path.join(root, 'db', 'drop.sql'), 'utf8');

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: true },
  });

  await client.connect();

  try {
    // Dropped and rebuilt rather than migrated: the suite must start from the
    // schema as it is defined today, not from whatever a previous run left.
    await client.query(drop);
    await client.query(schema);
  } finally {
    await client.end();
  }
};
