'use strict';

/**
 * Borrowing and returning.
 *
 * This is where the application's business rules live, so it is the file with
 * the most to say: the borrowing limit, the block on borrowing while
 * something is overdue, fine accrual, per-record authorisation, and the
 * locking that stops the last copy being lent twice.
 */

const db = require('../src/db');
const config = require('../src/config/env');
const { api, signIn, signInAsMember, signInAsLibrarian, invalidFields } = require('./helpers/api');
const {
  PASSWORDS,
  createBook,
  createCategory,
  createLoan,
  createMember,
  createOverdueLoan,
} = require('./helpers/fixtures');

describe('POST /api/loans', () => {
  it('needs an account', async () => {
    const book = await createBook();
    await api().post('/api/loans').send({ bookId: book.id }).expect(401);
  });

  it('lends a copy, sets the due date from policy and decrements availability', async () => {
    const book = await createBook({ totalCopies: 2 });
    const member = await signInAsMember();

    const response = await member.as(api().post('/api/loans').send({ bookId: book.id })).expect(201);

    expect(response.body.loan).toMatchObject({
      isOpen: true,
      isOverdue: false,
      fineCents: 0,
      book: { id: book.id },
      member: { id: member.user.id },
    });
    expect(response.body.policy.loanPeriodDays).toBe(config.loanPeriodDays);

    const dueInDays = Math.round(
      (new Date(response.body.loan.dueAt) - new Date(response.body.loan.borrowedAt)) / 86_400_000,
    );
    expect(dueInDays).toBe(config.loanPeriodDays);

    const row = await db.queryOne('SELECT available_copies FROM books WHERE id = $1', [book.id]);
    expect(row.available_copies).toBe(1);
  });

  it('borrows in the signed-in member\'s name, whatever the body says', async () => {
    const book = await createBook();
    const member = await signInAsMember();
    const someoneElse = await createMember({ email: 'victim@library.test' });

    // Accepting a userId would let any member create a loan against another
    // account, so the field is refused outright rather than ignored.
    const response = await member
      .as(api().post('/api/loans').send({ bookId: book.id, userId: someoneElse.id }))
      .expect(422);

    expect(invalidFields(response)).toContain('userId');

    const row = await db.queryOne('SELECT count(*)::int AS n FROM loans');
    expect(row.n).toBe(0);
  });

  it('answers 404 for a book that does not exist', async () => {
    const member = await signInAsMember();
    await member.as(api().post('/api/loans').send({ bookId: 999999 })).expect(404);
  });

  it('refuses the same title twice', async () => {
    const book = await createBook({ totalCopies: 3 });
    const member = await signInAsMember();

    await member.as(api().post('/api/loans').send({ bookId: book.id })).expect(201);
    const second = await member.as(api().post('/api/loans').send({ bookId: book.id })).expect(409);

    expect(second.body.error.message).toMatch(/already have this title/i);
  });

  it('refuses when every copy is out', async () => {
    const book = await createBook({ totalCopies: 1 });
    const holder = await createMember({ email: 'holder@library.test' });
    await createLoan({ userId: holder.id, bookId: book.id });

    const member = await signInAsMember();
    const response = await member.as(api().post('/api/loans').send({ bookId: book.id })).expect(409);

    expect(response.body.error.message).toMatch(/every copy/i);
  });

  it('refuses at the borrowing limit', async () => {
    const category = await createCategory();
    const member = await signInAsMember();

    for (let index = 0; index < config.maxActiveLoans; index += 1) {
      const book = await createBook({
        categoryId: category.id,
        title: `Title ${index}`,
        isbn: `978000000${index}001`,
      });
      await createLoan({ userId: member.user.id, bookId: book.id });
    }

    const oneTooMany = await createBook({
      categoryId: category.id,
      title: 'One too many',
      isbn: '9780000000993',
    });

    const response = await member
      .as(api().post('/api/loans').send({ bookId: oneTooMany.id }))
      .expect(409);

    expect(response.body.error.message).toMatch(new RegExp(`limit of ${config.maxActiveLoans}`));
  });

  it('refuses while something is overdue', async () => {
    const category = await createCategory();
    const member = await signInAsMember();
    const late = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    await createOverdueLoan({ userId: member.user.id, bookId: late.id });

    const wanted = await createBook({
      categoryId: category.id,
      title: 'Next read',
      isbn: '9780000000023',
    });

    const response = await member.as(api().post('/api/loans').send({ bookId: wanted.id })).expect(409);
    expect(response.body.error.message).toMatch(/overdue/i);
  });

  it('lends the last copy exactly once when two members ask at the same moment', async () => {
    // The point of the row lock in the borrow transaction. Without it both
    // requests read available_copies = 1, both decrement, and the library
    // lends a book it does not have.
    const book = await createBook({ totalCopies: 1, availableCopies: 1 });

    await createMember({ email: 'first@library.test', password: PASSWORDS.member });
    await createMember({ email: 'second@library.test', password: PASSWORDS.member });

    const first = await signIn({ email: 'first@library.test', password: PASSWORDS.member });
    const second = await signIn({ email: 'second@library.test', password: PASSWORDS.member });

    const responses = await Promise.all([
      first.as(api().post('/api/loans').send({ bookId: book.id })),
      second.as(api().post('/api/loans').send({ bookId: book.id })),
    ]);

    const codes = responses.map((response) => response.status).sort();
    expect(codes).toEqual([201, 409]);

    const book_ = await db.queryOne('SELECT available_copies FROM books WHERE id = $1', [book.id]);
    expect(book_.available_copies).toBe(0);

    const loans = await db.queryOne('SELECT count(*)::int AS n FROM loans WHERE book_id = $1', [
      book.id,
    ]);
    expect(loans.n).toBe(1);
  });

  it.each([
    ['no bookId', {}],
    ['a bookId of zero', { bookId: 0 }],
    ['a bookId that is not a number', { bookId: 'one' }],
  ])('refuses %s with 422', async (_label, body) => {
    const member = await signInAsMember();
    const response = await member.as(api().post('/api/loans').send(body)).expect(422);
    expect(invalidFields(response)).toContain('bookId');
  });
});

describe('PATCH /api/loans/:id/return', () => {
  it('closes the loan, puts the copy back and charges nothing when on time', async () => {
    const book = await createBook({ totalCopies: 1 });
    const member = await signInAsMember();
    const loan = await createLoan({ userId: member.user.id, bookId: book.id });

    const response = await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(200);

    expect(response.body.loan).toMatchObject({ isOpen: false, fineCents: 0 });
    expect(response.body.daysOverdue).toBe(0);
    expect(response.body.fine.formatted).toBe('$0.00');

    const row = await db.queryOne('SELECT available_copies FROM books WHERE id = $1', [book.id]);
    expect(row.available_copies).toBe(1);
  });

  it('charges the daily rate for each whole day late and records it on the loan', async () => {
    const book = await createBook();
    const member = await signInAsMember();
    const loan = await createOverdueLoan({ userId: member.user.id, bookId: book.id, daysOverdue: 6 });

    const response = await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(200);

    const expected = 6 * config.finePerDayCents;
    expect(response.body.daysOverdue).toBe(6);
    expect(response.body.loan.fineCents).toBe(expected);
    expect(response.body.fine.formatted).toBe(`$${(expected / 100).toFixed(2)}`);

    const row = await db.queryOne('SELECT fine_cents, returned_at FROM loans WHERE id = $1', [
      loan.id,
    ]);
    expect(row.fine_cents).toBe(expected);
    expect(row.returned_at).not.toBeNull();
  });

  it('caps the fine however long the book is kept', async () => {
    const book = await createBook();
    const member = await signInAsMember();
    const daysOverdue = Math.ceil(config.fineCapCents / config.finePerDayCents) + 30;
    const loan = await createOverdueLoan({ userId: member.user.id, bookId: book.id, daysOverdue });

    const response = await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(200);
    expect(response.body.loan.fineCents).toBe(config.fineCapCents);
  });

  it('refuses a second return with 409', async () => {
    const book = await createBook();
    const member = await signInAsMember();
    const loan = await createLoan({ userId: member.user.id, bookId: book.id });

    await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(200);
    const again = await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(409);
    expect(again.body.error.message).toMatch(/already been returned/i);

    // And the copy came back once, not twice.
    const row = await db.queryOne(
      'SELECT available_copies, total_copies FROM books WHERE id = $1',
      [book.id],
    );
    expect(row.available_copies).toBe(row.total_copies);
  });

  it('refuses another member\'s loan with 403', async () => {
    const book = await createBook();
    const other = await createMember({ email: 'other@library.test' });
    const loan = await createLoan({ userId: other.id, bookId: book.id });

    const member = await signInAsMember();
    const response = await member.as(api().patch(`/api/loans/${loan.id}/return`)).expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');

    const row = await db.queryOne('SELECT returned_at FROM loans WHERE id = $1', [loan.id]);
    expect(row.returned_at).toBeNull();
  });

  it('lets a librarian return a loan over the desk', async () => {
    const book = await createBook();
    const member = await createMember();
    const loan = await createLoan({ userId: member.id, bookId: book.id });

    const librarian = await signInAsLibrarian();
    await librarian.as(api().patch(`/api/loans/${loan.id}/return`)).expect(200);

    const entry = await db.queryOne(
      "SELECT user_id, details FROM audit_log WHERE action = 'loan.return'",
    );
    expect(entry.user_id).toBe(librarian.user.id);
    expect(entry.details.byLibrarian).toBe(true);
  });

  it('answers 404 for a loan that does not exist', async () => {
    const member = await signInAsMember();
    await member.as(api().patch('/api/loans/999999/return')).expect(404);
  });
});

describe('GET /api/loans/my', () => {
  it('shows only the signed-in member\'s loans', async () => {
    const category = await createCategory();
    const mine = await createBook({ categoryId: category.id, title: 'Mine', isbn: '9780000000016' });
    const theirs = await createBook({
      categoryId: category.id,
      title: 'Theirs',
      isbn: '9780000000023',
    });

    const member = await signInAsMember();
    const other = await createMember({ email: 'other@library.test' });
    await createLoan({ userId: member.user.id, bookId: mine.id });
    await createLoan({ userId: other.id, bookId: theirs.id });

    const response = await member.as(api().get('/api/loans/my')).expect(200);

    expect(response.body.loans).toHaveLength(1);
    expect(response.body.loans[0].book.title).toBe('Mine');
  });

  it('summarises open, overdue and accruing fines', async () => {
    const category = await createCategory();
    const member = await signInAsMember();
    const onTime = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    const late = await createBook({ categoryId: category.id, title: 'Late', isbn: '9780000000023' });

    await createLoan({ userId: member.user.id, bookId: onTime.id });
    await createOverdueLoan({ userId: member.user.id, bookId: late.id, daysOverdue: 4 });

    const response = await member.as(api().get('/api/loans/my')).expect(200);

    expect(response.body.summary).toMatchObject({
      openLoans: 2,
      overdueLoans: 1,
      returnedLoans: 0,
      finesChargedCents: 0,
      finesAccruingCents: 4 * config.finePerDayCents,
    });
    expect(response.body.summary.finesAccruing.formatted).toBe(
      `$${((4 * config.finePerDayCents) / 100).toFixed(2)}`,
    );
  });

  it('filters by status', async () => {
    const category = await createCategory();
    const member = await signInAsMember();
    const open = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    const back = await createBook({ categoryId: category.id, title: 'Back', isbn: '9780000000023' });

    await createLoan({ userId: member.user.id, bookId: open.id });
    await createLoan({
      userId: member.user.id,
      bookId: back.id,
      daysAgo: 30,
      dueInDays: -16,
      returnedAt: new Date(),
    });

    const openOnly = await member.as(api().get('/api/loans/my').query({ status: 'open' })).expect(200);
    expect(openOnly.body.loans.map((l) => l.book.title)).toEqual(['Clean Code']);

    const returnedOnly = await member
      .as(api().get('/api/loans/my').query({ status: 'returned' }))
      .expect(200);
    expect(returnedOnly.body.loans.map((l) => l.book.title)).toEqual(['Back']);
  });

  it('refuses an unknown status rather than ignoring it', async () => {
    const member = await signInAsMember();
    const response = await member
      .as(api().get('/api/loans/my').query({ status: 'whatever' }))
      .expect(422);
    expect(invalidFields(response)).toContain('status');
  });
});

describe('GET /api/loans', () => {
  it('is librarian-only', async () => {
    const member = await signInAsMember();
    const response = await member.as(api().get('/api/loans')).expect(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('shows every loan in the library', async () => {
    const category = await createCategory();
    const first = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    const second = await createBook({
      categoryId: category.id,
      title: 'Second',
      isbn: '9780000000023',
    });

    const memberA = await createMember({ email: 'a@library.test' });
    const memberB = await createMember({ email: 'b@library.test' });
    await createLoan({ userId: memberA.id, bookId: first.id });
    await createLoan({ userId: memberB.id, bookId: second.id });

    const librarian = await signInAsLibrarian();
    const response = await librarian.as(api().get('/api/loans')).expect(200);

    expect(response.body.loans).toHaveLength(2);
    expect(response.body.summary.openLoans).toBe(2);
  });

  it('searches by member name, member email and book title', async () => {
    const category = await createCategory();
    const book = await createBook({ categoryId: category.id, title: 'Sapiens', isbn: '9780000000016' });
    const member = await createMember({ fullName: 'Aziza Rahimova', email: 'aziza@library.test' });
    await createLoan({ userId: member.id, bookId: book.id });

    const librarian = await signInAsLibrarian();

    for (const term of ['aziza', 'aziza@library.test', 'sapiens']) {
      const response = await librarian.as(api().get('/api/loans').query({ q: term })).expect(200);
      expect(response.body.loans).toHaveLength(1);
    }

    const miss = await librarian.as(api().get('/api/loans').query({ q: 'nobody' })).expect(200);
    expect(miss.body.loans).toEqual([]);
  });

  it('filters to the overdue report', async () => {
    const category = await createCategory();
    const member = await createMember();
    const onTime = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    const late = await createBook({ categoryId: category.id, title: 'Late', isbn: '9780000000023' });

    await createLoan({ userId: member.id, bookId: onTime.id });
    await createOverdueLoan({ userId: member.id, bookId: late.id });

    const librarian = await signInAsLibrarian();
    const response = await librarian.as(api().get('/api/loans').query({ status: 'overdue' })).expect(200);

    expect(response.body.loans).toHaveLength(1);
    expect(response.body.loans[0]).toMatchObject({ isOverdue: true, book: { title: 'Late' } });
  });
});

describe('GET /api/loans/:id', () => {
  it('lets a member read their own loan and refuses someone else\'s', async () => {
    const category = await createCategory();
    const mine = await createBook({ categoryId: category.id, isbn: '9780000000016' });
    const theirs = await createBook({ categoryId: category.id, title: 'T', isbn: '9780000000023' });

    const member = await signInAsMember();
    const other = await createMember({ email: 'other@library.test' });
    const ownLoan = await createLoan({ userId: member.user.id, bookId: mine.id });
    const otherLoan = await createLoan({ userId: other.id, bookId: theirs.id });

    const own = await member.as(api().get(`/api/loans/${ownLoan.id}`)).expect(200);
    expect(own.body.loan.id).toBe(ownLoan.id);

    await member.as(api().get(`/api/loans/${otherLoan.id}`)).expect(403);
  });

  it('lets a librarian read any loan', async () => {
    const book = await createBook();
    const member = await createMember();
    const loan = await createLoan({ userId: member.id, bookId: book.id });

    const librarian = await signInAsLibrarian();
    await librarian.as(api().get(`/api/loans/${loan.id}`)).expect(200);
  });

  it('never reads "my" as an id', async () => {
    // /loans/my is registered before /loans/:id. Were the order reversed, this
    // would be a 422 about a non-numeric id.
    const member = await signInAsMember();
    await member.as(api().get('/api/loans/my')).expect(200);
  });
});

describe('issuing a loan at the desk', () => {
  it('lets a librarian issue a copy to a named member', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'at-the-desk@library.test' });
    const book = await createBook({ totalCopies: 2 });

    const response = await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: member.id }))
      .expect(201);

    expect(response.body.loan.member.id).toBe(member.id);
    expect(response.body.loan.member.email).toBe('at-the-desk@library.test');

    const row = await db.queryOne('SELECT available_copies FROM books WHERE id = $1', [book.id]);
    expect(row.available_copies).toBe(1);
  });

  it('records who issued it, not only who holds it', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'held-by@library.test' });
    const book = await createBook();

    await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: member.id }))
      .expect(201);

    const entry = await db.queryOne(
      "SELECT user_id, action, details FROM audit_log WHERE action = 'loan.issue'",
    );

    // The trail answers "who did this", so it holds the librarian's id even
    // though the loan belongs to the member.
    expect(entry.user_id).toBe(librarian.user.id);
    expect(entry.details.issuedTo).toBe('held-by@library.test');
  });

  it('refuses to put a loan on a librarian\'s own ticket', async () => {
    const librarian = await signInAsLibrarian();
    const book = await createBook();

    const response = await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: librarian.user.id }))
      .expect(409);

    expect(response.body.error.message).toMatch(/do not borrow on their own ticket/i);
  });

  it('makes a librarian name the member, rather than defaulting to themselves', async () => {
    const librarian = await signInAsLibrarian();
    const book = await createBook();

    const response = await librarian
      .as(api().post('/api/loans').send({ bookId: book.id }))
      .expect(422);

    expect(invalidFields(response)).toContain('userId');
  });

  it('refuses to issue to a suspended account', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'frozen@library.test', isActive: false });
    const book = await createBook();

    const response = await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: member.id }))
      .expect(409);

    expect(response.body.error.message).toMatch(/suspended/i);
  });

  it('answers 404 for a member who does not exist', async () => {
    const librarian = await signInAsLibrarian();
    const book = await createBook();

    await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: 999999 }))
      .expect(404);
  });

  it('names the member in a refusal, rather than saying "you"', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'late@library.test', fullName: 'Ada Lovelace' });
    const category = await createCategory();
    const overdueBook = await createBook({ categoryId: category.id });
    const wanted = await createBook({
      categoryId: category.id,
      title: 'Wanted',
      isbn: '9780000000301',
    });

    await createOverdueLoan({ userId: member.id, bookId: overdueBook.id });

    const response = await librarian
      .as(api().post('/api/loans').send({ bookId: wanted.id, userId: member.id }))
      .expect(409);

    // The librarian is reading this message, so it has to be about the member
    // standing at the desk and not about the person signed in.
    expect(response.body.error.message).toMatch(/^Ada Lovelace has 1 overdue item/);
    expect(response.body.error.message).not.toMatch(/\byou\b/i);
  });
});

describe('GET /api/audit', () => {
  it('is closed to members', async () => {
    const member = await signInAsMember();
    await member.as(api().get('/api/audit')).expect(403);
  });

  it('returns the trail of privileged actions, newest first', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'trail@library.test' });
    const book = await createBook();

    await librarian
      .as(api().post('/api/loans').send({ bookId: book.id, userId: member.id }))
      .expect(201);

    const response = await librarian.as(api().get('/api/audit')).expect(200);

    expect(response.body.entries.length).toBeGreaterThan(0);
    expect(response.body.entries[0]).toMatchObject({
      action: 'loan.issue',
      entity: 'loan',
      by: librarian.user.fullName,
    });

    const times = response.body.entries.map((e) => new Date(e.at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
});
