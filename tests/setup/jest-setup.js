'use strict';

/**
 * Per-worker setup: empty the database before each test, and close the pool
 * when the file is done.
 *
 * Emptying *before* each test rather than after means a failing test leaves
 * its rows behind for inspection, and a test still starts from a known state
 * even if the previous one threw half-way through.
 */

const db = require('../../src/db');
const { resetDatabase } = require('../helpers/fixtures');

// Neon is a network hop away, so the default five seconds is tight for a case
// that signs in twice and borrows a book.
jest.setTimeout(30_000);

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  // Without this the pool keeps the worker's event loop alive and Jest warns
  // that it could not exit.
  await db.close();
});
