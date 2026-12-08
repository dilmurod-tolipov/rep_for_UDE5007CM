'use strict';

/**
 * Jest configuration.
 *
 * These are integration tests, not unit tests with the database mocked out.
 * The things most worth proving here — a unique index refusing a second open
 * loan, row locking settling two simultaneous borrows, ON DELETE RESTRICT
 * keeping a borrowing record — are behaviours of PostgreSQL. A mock would only
 * repeat what the application already believes, and would have agreed with
 * the code on every one of the bugs these tests exist to catch.
 */

module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.test.js'],

  // Runs in every worker before the test framework and before any require in a
  // test file, which is the only point early enough to redirect the database
  // connection: src/config/env.js reads process.env once, at require time.
  setupFiles: ['<rootDir>/tests/setup/use-test-database.js'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup/jest-setup.js'],
  globalSetup: '<rootDir>/tests/setup/global-setup.js',

  // One worker. Every test file shares one database and empties it between
  // cases, so two files running at once would delete each other's rows. The
  // suite is small enough that the time lost does not matter.
  maxWorkers: 1,

  collectCoverageFrom: [
    'src/**/*.js',
    '!src/server.js',
    '!src/config/**',
  ],

  // The database is a network away; a slow first connection should not be
  // reported as a failure.
  testTimeout: 30_000,
  verbose: true,
};
