'use strict';

/**
 * Test data and the helpers that put it there.
 *
 * Every suite starts from an empty database and creates exactly the rows it
 * needs. Nothing is shared between test files beyond the schema, so a test can
 * be read on its own and cannot be broken by one that ran before it.
 */

const db = require('../../src/db');
const passwordService = require('../../src/services/password-service');

const PASSWORDS = {
  member: 'Member#2026',
  librarian: 'Librarian#2026',
};

/**
 * Empties every table.
 *
 * TRUNCATE rather than DELETE, and RESTART IDENTITY so ids are predictable
 * from one test to the next. CASCADE covers the foreign keys between loans,
 * books and categories in one statement.
 */
async function resetDatabase() {
  await db.query('TRUNCATE audit_log, loans, books, categories, users RESTART IDENTITY CASCADE');
}

/** Inserts a user directly, bypassing the API, and returns the row plus its password. */
async function createUser({
  fullName = 'Test Person',
  email = 'test.person@library.test',
  password = PASSWORDS.member,
  role = 'member',
  isActive = true,
} = {}) {
  const passwordHash = await passwordService.hash(password);

  const row = await db.queryOne(
    `INSERT INTO users (full_name, email, password_hash, role, is_active)
          VALUES ($1, $2, $3, $4, $5)
       RETURNING id, full_name, email, role, is_active`,
    [fullName, email, passwordHash, role, isActive],
  );

  return { ...row, password };
}

/** A member account, ready to sign in with. */
function createMember(overrides = {}) {
  return createUser({
    fullName: 'Demo Member',
    email: 'demo.member@library.test',
    password: PASSWORDS.member,
    role: 'member',
    ...overrides,
  });
}

/** A librarian account, ready to sign in with. */
function createLibrarian(overrides = {}) {
  return createUser({
    fullName: 'Layla Karimova',
    email: 'demo.librarian@library.test',
    password: PASSWORDS.librarian,
    role: 'librarian',
    ...overrides,
  });
}

async function createCategory({ name = 'Computer Science', description = null } = {}) {
  return db.queryOne(
    `INSERT INTO categories (name, description) VALUES ($1, $2)
       RETURNING id, name, description`,
    [name, description],
  );
}

/**
 * Inserts a book. available_copies defaults to total_copies, which is the
 * state a newly catalogued title is in.
 */
async function createBook({
  title = 'Clean Code',
  author = 'Robert C. Martin',
  isbn = '9780132350884',
  categoryId,
  publishedYear = 2008,
  totalCopies = 3,
  availableCopies,
  coverUrl = null,
  description = null,
} = {}) {
  const category = categoryId ?? (await createCategory()).id;

  return db.queryOne(
    `INSERT INTO books
            (title, author, isbn, category_id, published_year,
             total_copies, available_copies, cover_url, description)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, title, author, isbn, category_id, total_copies, available_copies`,
    [
      title,
      author,
      isbn,
      category,
      publishedYear,
      totalCopies,
      availableCopies ?? totalCopies,
      coverUrl,
      description,
    ],
  );
}

/**
 * Inserts a loan directly and decrements the book, which is what borrowing
 * through the API would have done.
 *
 * `daysAgo` and `dueInDays` move both ends of the loan, because the schema
 * refuses a due date that is not after the borrow date: backdating only the
 * due date violates loans_due_after_borrow. That constraint caught a bad
 * fixture once already, which is a point in its favour.
 */
async function createLoan({
  userId,
  bookId,
  daysAgo = 0,
  dueInDays = 14,
  returnedAt = null,
  fineCents = 0,
} = {}) {
  const loan = await db.queryOne(
    `INSERT INTO loans (user_id, book_id, borrowed_at, due_at, returned_at, fine_cents)
          VALUES ($1, $2,
                  now() - ($3 || ' days')::interval,
                  now() + ($4 || ' days')::interval,
                  $5, $6)
       RETURNING id, user_id, book_id, borrowed_at, due_at, returned_at, fine_cents`,
    [userId, bookId, String(daysAgo), String(dueInDays), returnedAt, fineCents],
  );

  if (!returnedAt) {
    await db.query('UPDATE books SET available_copies = available_copies - 1 WHERE id = $1', [
      bookId,
    ]);
  }

  return loan;
}

/**
 * A loan that is already past its due date, and still out.
 *
 * The due date is set half a day beyond the whole number of days asked for.
 * Fines count whole days only, so a due date exactly N days in the past sits
 * on the boundary between N - 1 and N, and a fraction of a second of clock
 * drift between this process and the database decides which. The extra twelve
 * hours puts the loan squarely inside the day, leaving the test measuring the
 * policy rather than the clock.
 */
function createOverdueLoan({ userId, bookId, daysOverdue = 6 }) {
  return createLoan({
    userId,
    bookId,
    daysAgo: daysOverdue + 14,
    dueInDays: -(daysOverdue + 0.5),
  });
}

module.exports = {
  PASSWORDS,
  resetDatabase,
  createUser,
  createMember,
  createLibrarian,
  createCategory,
  createBook,
  createLoan,
  createOverdueLoan,
};
