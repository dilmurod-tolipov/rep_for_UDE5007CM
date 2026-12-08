#!/usr/bin/env node
'use strict';

/**
 * Creates the two demonstration accounts used during development and for the
 * project demonstration:
 *
 *   librarian@library.test  - full catalogue and loan management rights
 *   member@library.test     - an ordinary borrower
 *
 * Passwords are hashed with bcrypt here rather than being written into
 * db/seed.sql, so no password or hand-made hash is ever committed. Override the
 * development defaults with SEED_LIBRARIAN_PASSWORD / SEED_MEMBER_PASSWORD.
 *
 *   npm run db:seed:users
 *
 * In production those two variables are required rather than optional. A
 * deployed application is reachable by anyone, and a librarian account whose
 * password is published in this repository would let any visitor empty the
 * catalogue. The script refuses to run rather than create such an account.
 */

const config = require('../src/config/env');
const db = require('../src/db');
const passwordService = require('../src/services/password-service');

const ACCOUNTS = [
  {
    fullName: 'Layla Karimova',
    email: 'librarian@library.test',
    role: 'librarian',
    variable: 'SEED_LIBRARIAN_PASSWORD',
    developmentPassword: 'Librarian#2026',
  },
  {
    fullName: 'Demo Member',
    email: 'member@library.test',
    role: 'member',
    variable: 'SEED_MEMBER_PASSWORD',
    developmentPassword: 'Member#2026',
  },
];

/** The password for one account, or an explanation of why there isn't one. */
function passwordFor(account) {
  const supplied = process.env[account.variable];

  if (supplied) {
    if (config.isProduction && supplied.length < 12) {
      throw new Error(
        `${account.variable} must be at least 12 characters in production. ` +
          'Generate one with: openssl rand -base64 18',
      );
    }

    return supplied;
  }

  if (config.isProduction) {
    throw new Error(
      `${account.variable} must be set when NODE_ENV=production. The default ` +
        `password for ${account.email} is published in this repository, and a ` +
        'deployed application is reachable by anyone.',
    );
  }

  return account.developmentPassword;
}

/** Creates or refreshes both accounts. Returns what it did, for logging. */
async function run() {
  const results = [];

  for (const account of ACCOUNTS) {
    const passwordHash = await passwordService.hash(passwordFor(account));

    // Re-runnable: an existing account has its password and role reset rather
    // than causing a unique-violation.
    const row = await db.queryOne(
      `INSERT INTO users (full_name, email, password_hash, role)
            VALUES ($1, $2, $3, $4)
       ON CONFLICT (lower(email))
       DO UPDATE SET full_name = EXCLUDED.full_name,
                     password_hash = EXCLUDED.password_hash,
                     role = EXCLUDED.role
         RETURNING id, email, role`,
      [account.fullName, account.email, passwordHash, account.role],
    );

    console.log(`[seed:users] ${row.email} (${row.role}), id ${row.id}`);
    results.push(row);
  }

  return results;
}

module.exports = { run, ACCOUNTS };

// Only run when invoked directly, so scripts/deploy.js can reuse run() without
// the process-level wiring below firing twice.
if (require.main === module) {
  run()
    .catch((error) => {
      console.error(`[seed:users] failed: ${db.describeError(error)}`);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}
