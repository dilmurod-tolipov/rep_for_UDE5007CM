'use strict';

/**
 * The member register, and the administrative actions on an account.
 *
 * These endpoints are the only ones that return a list of real people, and
 * the only ones that can take someone's access away, so most of what is
 * tested here is who may call them and what they are refused.
 */

const db = require('../src/db');
const { api, signInAsMember, signInAsLibrarian, invalidFields } = require('./helpers/api');
const {
  createBook,
  createCategory,
  createLoan,
  createMember,
  createOverdueLoan,
} = require('./helpers/fixtures');

describe('GET /api/users', () => {
  it('needs an account', async () => {
    await api().get('/api/users').expect(401);
  });

  it('is closed to members, who would otherwise read the whole register', async () => {
    const member = await signInAsMember();
    const response = await member.as(api().get('/api/users')).expect(403);

    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('lists accounts with each one\'s borrowing position', async () => {
    const librarian = await signInAsLibrarian();
    const borrower = await createMember({ email: 'borrower@library.test' });
    const quiet = await createMember({ email: 'quiet@library.test', fullName: 'Quiet Person' });
    const category = await createCategory();
    const book = await createBook({ categoryId: category.id });
    const other = await createBook({
      categoryId: category.id,
      title: 'Second',
      isbn: '9780000000205',
    });

    await createOverdueLoan({ userId: borrower.id, bookId: book.id });
    await createLoan({
      userId: borrower.id,
      bookId: other.id,
      daysAgo: 20,
      returnedAt: new Date(),
      fineCents: 275,
    });

    const response = await librarian.as(api().get('/api/users')).expect(200);

    const byEmail = Object.fromEntries(response.body.members.map((m) => [m.email, m]));

    expect(byEmail['borrower@library.test']).toMatchObject({
      openLoans: 1,
      overdueLoans: 1,
      totalLoans: 2,
      finesCharged: { cents: 275, formatted: '$2.75' },
      isActive: true,
      role: 'member',
    });

    // A member who has never borrowed is still in the register, with zeroes
    // rather than being dropped by the join.
    expect(byEmail[quiet.email]).toMatchObject({ openLoans: 0, totalLoans: 0 });
    expect(response.body.pagination).toMatchObject({
      total: response.body.members.length,
      totalPages: 1,
      hasNext: false,
      hasPrevious: false,
    });
  });

  it('never returns a password hash', async () => {
    const librarian = await signInAsLibrarian();
    const response = await librarian.as(api().get('/api/users')).expect(200);

    expect(JSON.stringify(response.body)).not.toMatch(/\$2[aby]\$/);
    expect(response.body.members.every((m) => m.passwordHash === undefined)).toBe(true);
  });

  it('searches by name or email, and treats a percent sign as text', async () => {
    const librarian = await signInAsLibrarian();
    await createMember({ email: 'ada@library.test', fullName: 'Ada Lovelace' });

    const byName = await librarian.as(api().get('/api/users?q=lovelace')).expect(200);
    expect(byName.body.members.map((m) => m.email)).toEqual(['ada@library.test']);

    const byEmail = await librarian.as(api().get('/api/users?q=ada@')).expect(200);
    expect(byEmail.body.members).toHaveLength(1);

    // A bare % would match every row if it reached LIKE unescaped.
    const wildcard = await librarian.as(api().get('/api/users?q=%25')).expect(200);
    expect(wildcard.body.members).toHaveLength(0);
  });

  it('filters by role and by whether the account is active', async () => {
    const librarian = await signInAsLibrarian();
    await createMember({ email: 'suspended@library.test', isActive: false });

    const members = await librarian.as(api().get('/api/users?role=member')).expect(200);
    expect(members.body.members.every((m) => m.role === 'member')).toBe(true);

    const suspended = await librarian.as(api().get('/api/users?status=suspended')).expect(200);
    expect(suspended.body.members.map((m) => m.email)).toEqual(['suspended@library.test']);
  });

  it('refuses a sort column it does not recognise', async () => {
    const librarian = await signInAsLibrarian();
    const response = await librarian
      .as(api().get('/api/users?sort=password_hash:asc'))
      .expect(422);

    expect(invalidFields(response)).toContain('sort');
  });
});

describe('GET /api/users/:id', () => {
  it('returns one member with their loans attached', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'single@library.test' });
    const book = await createBook();
    await createLoan({ userId: member.id, bookId: book.id });

    const response = await librarian.as(api().get(`/api/users/${member.id}`)).expect(200);

    expect(response.body.member.email).toBe('single@library.test');
    expect(response.body.loans).toHaveLength(1);
    expect(response.body.loans[0].book.title).toBe(book.title);
    expect(response.body.summary.openLoans).toBe(1);
  });

  it('answers 404 for an id that is not there', async () => {
    const librarian = await signInAsLibrarian();
    await librarian.as(api().get('/api/users/999999')).expect(404);
  });
});

describe('PATCH /api/users/:id', () => {
  it('suspends an account, and the suspension bites on the next request', async () => {
    const librarian = await signInAsLibrarian();
    const member = await signInAsMember({ email: 'tobe@library.test' });

    // The member is signed in and working before the change.
    await member.as(api().get('/api/loans/my')).expect(200);

    const response = await librarian
      .as(api().patch(`/api/users/${member.user.id}`).send({ isActive: false }))
      .expect(200);

    expect(response.body.member.isActive).toBe(false);

    // Their token is still valid and unexpired; the user row is what stops
    // them, which is the point of re-reading it on every request.
    await member.as(api().get('/api/loans/my')).expect(401);
  });

  it('restores a suspended account', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'back@library.test', isActive: false });

    const response = await librarian
      .as(api().patch(`/api/users/${member.id}`).send({ isActive: true }))
      .expect(200);

    expect(response.body.member.isActive).toBe(true);
  });

  it('promotes a member and records who did it', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'rising@library.test' });

    const response = await librarian
      .as(api().patch(`/api/users/${member.id}`).send({ role: 'librarian' }))
      .expect(200);

    expect(response.body.member.role).toBe('librarian');

    const entry = await db.queryOne(
      "SELECT user_id, entity_id, details FROM audit_log WHERE action = 'user.role'",
    );
    expect(entry.user_id).toBe(librarian.user.id);
    expect(entry.entity_id).toBe(member.id);
    expect(entry.details).toMatchObject({ from: 'member', to: 'librarian' });
  });

  it('will not let a librarian suspend or demote themselves', async () => {
    const librarian = await signInAsLibrarian();
    await signInAsLibrarian({ email: 'second@library.test' });

    const suspend = await librarian
      .as(api().patch(`/api/users/${librarian.user.id}`).send({ isActive: false }))
      .expect(409);
    expect(suspend.body.error.message).toMatch(/your own account/i);

    await librarian
      .as(api().patch(`/api/users/${librarian.user.id}`).send({ role: 'member' }))
      .expect(409);
  });

  it('will not leave the library without an active librarian', async () => {
    const librarian = await signInAsLibrarian();
    const other = await signInAsLibrarian({ email: 'only-other@library.test' });

    // Two exist, so one may go.
    await librarian
      .as(api().patch(`/api/users/${other.user.id}`).send({ isActive: false }))
      .expect(200);

    // The one that is left cannot, even by a different librarian's request.
    const response = await other
      .as(api().patch(`/api/users/${librarian.user.id}`).send({ isActive: false }))
      .expect(401);

    // The suspended librarian cannot act at all, which is the stronger
    // guarantee: their session died with their account.
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('refuses a role that is not one of the two', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'nope@library.test' });

    const response = await librarian
      .as(api().patch(`/api/users/${member.id}`).send({ role: 'superuser' }))
      .expect(422);

    expect(invalidFields(response)).toContain('role');
  });

  it('refuses an empty change', async () => {
    const librarian = await signInAsLibrarian();
    const member = await createMember({ email: 'empty@library.test' });

    await librarian.as(api().patch(`/api/users/${member.id}`).send({})).expect(422);
  });

  it('is closed to members', async () => {
    const member = await signInAsMember();
    const victim = await createMember({ email: 'victim@library.test' });

    await member
      .as(api().patch(`/api/users/${victim.id}`).send({ isActive: false }))
      .expect(403);
  });
});
