#!/usr/bin/env node
'use strict';

/**
 * A library that looks like it has been used.
 *
 *   npm run db:seed:demo
 *
 * The catalogue seed gives a shelf of books and nothing else: no members
 * beyond the two demonstration accounts, no loans, no history, every figure
 * on the staff desk a zero. That is honest but it is impossible to judge, and
 * a screen recording of an empty system shows none of the work.
 *
 * This fills the rest in: a register of members who joined at different
 * times, books currently out, a few overdue with fines accruing, and a run of
 * returned loans going back months, some of them late and charged for.
 *
 * Three rules shape it.
 *
 * Nothing here bypasses the schema. Every loan goes in through the same
 * tables and constraints the application writes to, so the data could have
 * been produced by using the system - a seed that writes states the
 * application cannot reach would be a seed that demonstrates nothing.
 *
 * Fines are computed with the same policy service the API uses, rather than
 * with numbers typed into this file. If the rate changes, this data changes
 * with it, and a reader comparing the desk's arithmetic against the seed will
 * not find two different answers.
 *
 * It is idempotent and it is additive: members are matched on email and loans
 * are only created for a member who has none, so running it twice does not
 * double anyone's history. It never deletes.
 */

const db = require('../src/db');
const loanPolicy = require('../src/services/loan-policy');
const passwordService = require('../src/services/password-service');

/**
 * The demonstration members.
 *
 * `joinedDaysAgo` is what separates an established borrower from someone who
 * signed up last week, which is the difference between a register that looks
 * generated and one that looks lived in.
 */
const MEMBERS = [
  { fullName: 'Amira Haddad', email: 'amira.haddad@example.com', joinedDaysAgo: 282 },
  { fullName: 'Tom Whitfield', email: 'tom.whitfield@example.com', joinedDaysAgo: 215 },
  { fullName: 'Priya Raman', email: 'priya.raman@example.com', joinedDaysAgo: 168 },
  { fullName: 'Daniel Okonkwo', email: 'daniel.okonkwo@example.com', joinedDaysAgo: 141 },
  { fullName: 'Sofia Marchetti', email: 'sofia.marchetti@example.com', joinedDaysAgo: 120 },
  { fullName: 'Jakub Nowak', email: 'jakub.nowak@example.com', joinedDaysAgo: 96 },
  { fullName: 'Grace Mbeki', email: 'grace.mbeki@example.com', joinedDaysAgo: 73 },
  { fullName: 'Hassan Yildiz', email: 'hassan.yildiz@example.com', joinedDaysAgo: 54 },
  { fullName: 'Eleanor Pryce', email: 'eleanor.pryce@example.com', joinedDaysAgo: 31 },
  { fullName: 'Marco Silva', email: 'marco.silva@example.com', joinedDaysAgo: 9 },
  // One suspended account, so that the state is visible in the register
  // rather than only reachable by suspending somebody during a demonstration.
  {
    fullName: 'Ivan Petrov',
    email: 'ivan.petrov@example.com',
    joinedDaysAgo: 199,
    isActive: false,
  },
];

/**
 * Who has what.
 *
 * Written out rather than generated at random, because a demonstration should
 * show the same thing every time it is run. `borrowedDaysAgo` and
 * `returnedDaysAgo` are offsets from today, so the data ages correctly: a
 * loan described as four days overdue is four days overdue whenever the seed
 * is run, not four days overdue on the day it was written.
 */
const LOANS = [
  // Out now, comfortably within the loan period.
  { email: 'amira.haddad@example.com', isbn: '9780132350884', borrowedDaysAgo: 3 },
  { email: 'amira.haddad@example.com', isbn: '9780141186887', borrowedDaysAgo: 9 },
  { email: 'tom.whitfield@example.com', isbn: '9780857501004', borrowedDaysAgo: 2 },
  { email: 'priya.raman@example.com', isbn: '9780465026562', borrowedDaysAgo: 11 },
  { email: 'sofia.marchetti@example.com', isbn: '9780141396507', borrowedDaysAgo: 6 },
  { email: 'grace.mbeki@example.com', isbn: '9781846683817', borrowedDaysAgo: 12 },
  { email: 'marco.silva@example.com', isbn: '9780099590088', borrowedDaysAgo: 1 },

  // Due within the next three days, which the desk badges differently.
  { email: 'jakub.nowak@example.com', isbn: '9780134757599', borrowedDaysAgo: 13 },
  { email: 'hassan.yildiz@example.com', isbn: '9780198788607', borrowedDaysAgo: 12 },

  // Overdue, with a fine accruing against each.
  { email: 'daniel.okonkwo@example.com', isbn: '9780099760115', borrowedDaysAgo: 23 },
  { email: 'tom.whitfield@example.com', isbn: '9780571258093', borrowedDaysAgo: 31 },
  { email: 'eleanor.pryce@example.com', isbn: '9780262046305', borrowedDaysAgo: 19 },

  // Returned on time.
  { email: 'amira.haddad@example.com', isbn: '9780241398630', borrowedDaysAgo: 64, returnedDaysAgo: 53 },
  { email: 'priya.raman@example.com', isbn: '9780141033570', borrowedDaysAgo: 58, returnedDaysAgo: 47 },
  { email: 'tom.whitfield@example.com', isbn: '9781449373320', borrowedDaysAgo: 51, returnedDaysAgo: 40 },
  { email: 'grace.mbeki@example.com', isbn: '9780571258246', borrowedDaysAgo: 44, returnedDaysAgo: 33 },
  { email: 'jakub.nowak@example.com', isbn: '9780133594140', borrowedDaysAgo: 39, returnedDaysAgo: 29 },
  { email: 'sofia.marchetti@example.com', isbn: '9780099302780', borrowedDaysAgo: 36, returnedDaysAgo: 24 },
  { email: 'daniel.okonkwo@example.com', isbn: '9783319110790', borrowedDaysAgo: 30, returnedDaysAgo: 20 },
  { email: 'hassan.yildiz@example.com', isbn: '9781400052189', borrowedDaysAgo: 27, returnedDaysAgo: 15 },
  { email: 'eleanor.pryce@example.com', isbn: '9780670921607', borrowedDaysAgo: 22, returnedDaysAgo: 12 },
  { email: 'marco.silva@example.com', isbn: '9780141975658', borrowedDaysAgo: 8, returnedDaysAgo: 2 },

  // Returned late. The fine is worked out below from the policy, not typed.
  { email: 'ivan.petrov@example.com', isbn: '9780135957059', borrowedDaysAgo: 92, returnedDaysAgo: 70 },
  { email: 'priya.raman@example.com', isbn: '9780262510875', borrowedDaysAgo: 77, returnedDaysAgo: 56 },
  { email: 'daniel.okonkwo@example.com', isbn: '9780099740919', borrowedDaysAgo: 70, returnedDaysAgo: 48 },
  { email: 'grace.mbeki@example.com', isbn: '9781781256176', borrowedDaysAgo: 48, returnedDaysAgo: 25 },
  { email: 'amira.haddad@example.com', isbn: '9781633691780', borrowedDaysAgo: 41, returnedDaysAgo: 19 },
  { email: 'tom.whitfield@example.com', isbn: '9780571086269', borrowedDaysAgo: 34, returnedDaysAgo: 17 },
];

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'Library-Demo-2026!';

/** A timestamp n days before now. */
function daysAgo(days) {
  return new Date(Date.now() - days * 86_400_000);
}

/**
 * What the policy would charge for a book this late.
 *
 * The same service the return endpoint uses, so the seeded history agrees
 * with what the application would have charged at the time.
 */
function fineFor(dueAt, returnedAt) {
  // fineCents takes "now" as its second argument, so passing the return date
  // asks the same question the return endpoint asks on the day a book comes
  // back. The rate, the cap and the rounding are therefore not restated here.
  return loanPolicy.fineCents(dueAt, returnedAt);
}

async function seedMembers() {
  const hash = await passwordService.hash(DEMO_PASSWORD);
  let created = 0;

  for (const member of MEMBERS) {
    const existing = await db.queryOne('SELECT id FROM users WHERE lower(email) = lower($1)', [
      member.email,
    ]);

    if (existing) continue;

    await db.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_active, created_at)
            VALUES ($1, $2, $3, 'member', $4, $5)`,
      [member.fullName, member.email, hash, member.isActive !== false, daysAgo(member.joinedDaysAgo)],
    );

    created += 1;
  }

  return created;
}

async function seedLoans() {
  let created = 0;
  let skipped = 0;

  for (const entry of LOANS) {
    const user = await db.queryOne('SELECT id FROM users WHERE lower(email) = lower($1)', [
      entry.email,
    ]);
    const book = await db.queryOne('SELECT id, available_copies FROM books WHERE isbn = $1', [
      entry.isbn,
    ]);

    if (!user || !book) {
      skipped += 1;
      continue;
    }

    const borrowedAt = daysAgo(entry.borrowedDaysAgo);
    const dueAt = loanPolicy.dueDate(borrowedAt);
    const returnedAt = entry.returnedDaysAgo === undefined ? null : daysAgo(entry.returnedDaysAgo);
    const isOpen = returnedAt === null;

    // Whether this entry is already here is decided by the member, the title
    // and whether the loan is open, not by its timestamps: every date in this
    // file is an offset from the moment the script runs, so a second run
    // computes different instants for the same entry and matching on them
    // would insert everything twice. The open case is also what the partial
    // unique index enforces, so getting it wrong is a crash rather than a
    // duplicate - which is how this was found.
    const already = await db.queryOne(
      `SELECT id FROM loans
        WHERE user_id = $1 AND book_id = $2
          AND (returned_at IS NULL) = $3`,
      [user.id, book.id, isOpen],
    );

    if (already) {
      skipped += 1;
      continue;
    }

    // An open loan has to come off the shelf. Without a free copy the
    // catalogue would claim more copies available than exist, so the loan is
    // dropped rather than the count being allowed to lie.
    if (isOpen && book.available_copies < 1) {
      skipped += 1;
      continue;
    }

    await db.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO loans (user_id, book_id, borrowed_at, due_at, returned_at, fine_cents)
              VALUES ($1, $2, $3, $4, $5, $6)`,
        [user.id, book.id, borrowedAt, dueAt, returnedAt, isOpen ? 0 : fineFor(dueAt, returnedAt)],
      );

      if (isOpen) {
        await client.query(
          'UPDATE books SET available_copies = available_copies - 1 WHERE id = $1',
          [book.id],
        );
      }
    });

    created += 1;
  }

  return { created, skipped };
}

async function run() {
  const members = await seedMembers();
  const loans = await seedLoans();

  const figures = await db.queryOne(
    `SELECT (SELECT count(*) FROM users WHERE role = 'member')               AS members,
            (SELECT count(*) FROM loans WHERE returned_at IS NULL)           AS open_loans,
            (SELECT count(*) FROM loans
              WHERE returned_at IS NULL AND due_at < now())                  AS overdue,
            (SELECT coalesce(sum(fine_cents), 0) FROM loans)                 AS fines_cents`,
  );

  console.log(`[seed:demo] members added: ${members}`);
  console.log(`[seed:demo] loans added: ${loans.created} (${loans.skipped} already there or unavailable)`);
  console.log(
    `[seed:demo] now: ${figures.members} members, ${figures.open_loans} out on loan, ` +
      `${figures.overdue} overdue, $${(figures.fines_cents / 100).toFixed(2)} charged`,
  );
}

if (require.main === module) {
  run()
    .catch((error) => {
      console.error(`[seed:demo] failed: ${db.describeError(error)}`);
      process.exitCode = 1;
    })
    .finally(() => db.close());
}

module.exports = { run, MEMBERS, LOANS };
