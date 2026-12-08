'use strict';

/**
 * Points the application at the test database, before anything reads the
 * configuration.
 *
 * This runs as a Jest `setupFiles` entry, which executes in every worker
 * before the test framework and before any `require` in a test file. That
 * ordering matters: src/config/env.js reads process.env once, at require time,
 * so redirecting DATABASE_URL any later would leave the suite talking to the
 * development database.
 *
 * The guards below are deliberately blunt. A test suite truncates tables
 * between tests, so the cost of pointing it at the wrong database is the loss
 * of real data, and a check that is merely likely to catch that is not good
 * enough.
 */

const path = require('node:path');

require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env') });

function redirectToTestDatabase() {
  const testUrl = process.env.TEST_DATABASE_URL;

  if (!testUrl) {
    throw new Error(
      'TEST_DATABASE_URL is not set. The tests refuse to run without a database of ' +
        'their own, because they empty every table between cases. Add it to .env ' +
        '(see .env.example).',
    );
  }

  if (testUrl === process.env.DATABASE_URL) {
    throw new Error(
      'TEST_DATABASE_URL and DATABASE_URL are the same database. The tests would ' +
        'destroy development data. Point TEST_DATABASE_URL at a separate database.',
    );
  }

  const databaseName = decodeURIComponent(new URL(testUrl).pathname.replace(/^\//, ''));

  if (!/(^|[_-])test$/i.test(databaseName)) {
    throw new Error(
      `Refusing to run against the database "${databaseName}": the name must end ` +
        'in "test", so a misconfigured connection string cannot quietly point the ' +
        'suite at real data.',
    );
  }

  process.env.DATABASE_URL = testUrl;
  process.env.LMS_TEST_DATABASE_ACTIVE = '1';
}

// globalSetup runs this file first, in the main process, and Jest hands each
// worker a copy of the environment it leaves behind - so by the time a worker
// gets here the redirection has usually already happened. Without this flag the
// "same database" check would see its own work and refuse to run.
if (process.env.LMS_TEST_DATABASE_ACTIVE !== '1') {
  redirectToTestDatabase();
}

process.env.NODE_ENV = 'test';

// Rate limiting is proved by its own test, which builds a fresh limiter with a
// low budget. Everywhere else it would only mean an unrelated suite failing
// once it had made three hundred requests from one address.
process.env.RATE_LIMIT_API_MAX = '1000000';
process.env.RATE_LIMIT_AUTH_MAX = '1000000';

// bcrypt at cost 12 is a quarter of a second per hash, which is the right
// number for a real sign-in and the wrong one for a suite that creates dozens
// of accounts. The hashing itself is still exercised; only the work factor is
// lowered.
process.env.BCRYPT_ROUNDS = '4';

module.exports = {};
