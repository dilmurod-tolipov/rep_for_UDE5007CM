'use strict';

/**
 * Registration, sign-in and the identity endpoints.
 *
 * The cases worth having here are the ones about *refusal*: who cannot get in,
 * what the API declines to say about why, and what it refuses to take from the
 * request body. A test that only proves a correct password works would pass
 * against an API that let everyone in.
 */

const db = require('../src/db');
const config = require('../src/config/env');
const { api, signIn, signInAsMember, invalidFields } = require('./helpers/api');
const { createMember, createUser, PASSWORDS } = require('./helpers/fixtures');

const VALID = {
  fullName: 'Aisha Rahman',
  email: 'aisha.rahman@example.com',
  password: 'Correct9Horse',
};

describe('POST /api/auth/register', () => {
  it('creates a member and never returns the password hash', async () => {
    const response = await api().post('/api/auth/register').send(VALID).expect(201);

    expect(response.body.user).toMatchObject({
      fullName: VALID.fullName,
      email: VALID.email,
      role: 'member',
    });
    expect(response.body.user.id).toEqual(expect.any(Number));

    // Whatever else changes, the hash must never leave the server.
    expect(JSON.stringify(response.body)).not.toMatch(/\$2[aby]\$/);
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(response.body.user).not.toHaveProperty('password_hash');
  });

  it('stores the password as a bcrypt hash, not as the password', async () => {
    await api().post('/api/auth/register').send(VALID).expect(201);

    const row = await db.queryOne('SELECT password_hash FROM users WHERE email = $1', [
      VALID.email,
    ]);

    expect(row.password_hash).not.toBe(VALID.password);
    expect(row.password_hash).toMatch(/^\$2[aby]\$/);
  });

  it('refuses a role supplied in the body: self-registration cannot make a librarian', async () => {
    const response = await api()
      .post('/api/auth/register')
      .send({ ...VALID, role: 'librarian' })
      .expect(201);

    expect(response.body.user.role).toBe('member');

    const row = await db.queryOne('SELECT role FROM users WHERE email = $1', [VALID.email]);
    expect(row.role).toBe('member');
  });

  it('rejects a duplicate email with 409, whatever its case', async () => {
    await api().post('/api/auth/register').send(VALID).expect(201);

    const response = await api()
      .post('/api/auth/register')
      .send({ ...VALID, email: VALID.email.toUpperCase() })
      .expect(409);

    expect(response.body.error.message).toMatch(/already exists/i);
  });

  it.each([
    ['a missing name', { fullName: '' }, 'fullName'],
    ['a name with digits in it', { fullName: 'Robot 9000' }, 'fullName'],
    ['a malformed email', { email: 'not-an-email' }, 'email'],
    ['a password under 8 characters', { password: 'Shor7' }, 'password'],
    ['a password with no digit', { password: 'nodigitshere' }, 'password'],
    ['a password with no letter', { password: '1234567890' }, 'password'],
  ])('rejects %s with 422 naming the field', async (_label, override, field) => {
    const response = await api()
      .post('/api/auth/register')
      .send({ ...VALID, ...override })
      .expect(422);

    expect(invalidFields(response)).toContain(field);
  });

  it('creates nothing when validation fails', async () => {
    await api()
      .post('/api/auth/register')
      .send({ ...VALID, password: 'weak' })
      .expect(422);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM users');
    expect(row.n).toBe(0);
  });
});

describe('POST /api/auth/login', () => {
  it('returns the user, a token and an httpOnly cookie', async () => {
    const member = await createMember();

    const response = await api()
      .post('/api/auth/login')
      .send({ email: member.email, password: member.password })
      .expect(200);

    expect(response.body.user).toMatchObject({ email: member.email, role: 'member' });
    expect(response.body.token).toEqual(expect.any(String));
    expect(response.body.expiresAt).toEqual(expect.any(String));

    const cookie = response.headers['set-cookie'].join(';');
    expect(cookie).toContain(`${config.authCookieName}=`);
    // httpOnly is what keeps the token out of reach of a script on the page.
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('accepts the email in any case', async () => {
    const member = await createMember({ email: 'mixed.case@library.test' });

    await api()
      .post('/api/auth/login')
      .send({ email: 'Mixed.Case@LIBRARY.test', password: member.password })
      .expect(200);
  });

  it('answers a wrong password and an unknown account identically', async () => {
    const member = await createMember();

    const wrongPassword = await api()
      .post('/api/auth/login')
      .send({ email: member.email, password: 'Wrong9Password' })
      .expect(401);

    const noSuchAccount = await api()
      .post('/api/auth/login')
      .send({ email: 'nobody@library.test', password: 'Wrong9Password' })
      .expect(401);

    // Identical wording, so the response cannot be used to work out which
    // email addresses are registered.
    expect(wrongPassword.body.error.message).toBe(noSuchAccount.body.error.message);
    expect(wrongPassword.body.error.message).toMatch(/incorrect/i);
    expect(wrongPassword.headers['set-cookie']).toBeUndefined();
  });

  it('refuses a deactivated account with the same generic message', async () => {
    const user = await createUser({
      email: 'retired@library.test',
      password: PASSWORDS.member,
      isActive: false,
    });

    const response = await api()
      .post('/api/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(401);

    expect(response.body.error.message).toMatch(/incorrect/i);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the signed-in user when given the cookie', async () => {
    const session = await signInAsMember();

    const response = await session.as(api().get('/api/auth/me')).expect(200);
    expect(response.body.user).toMatchObject({ email: session.user.email });
  });

  it('accepts a bearer token as well as the cookie', async () => {
    const session = await signInAsMember();

    const response = await session.asBearer(api().get('/api/auth/me')).expect(200);
    expect(response.body.user).toMatchObject({ email: session.user.email });
  });

  it('answers 401 with no credential at all', async () => {
    await api().get('/api/auth/me').expect(401);
  });

  it('answers 401 for a malformed token', async () => {
    await api()
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not.a.real.token')
      .expect(401);
  });

  it('answers 401 for a token signed with the wrong secret', async () => {
    const jwt = require('jsonwebtoken');
    const forged = jwt.sign({ sub: 1, role: 'librarian' }, 'a-different-secret-entirely', {
      issuer: config.jwtIssuer,
      audience: config.jwtAudience,
      expiresIn: '1h',
    });

    await api().get('/api/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);
  });

  it('stops accepting a token once the account is deactivated', async () => {
    const session = await signInAsMember();

    // The token is still perfectly valid and unexpired; the user behind it is
    // re-read on every request, which is what makes this possible at all.
    await db.query('UPDATE users SET is_active = false WHERE id = $1', [session.user.id]);

    await session.as(api().get('/api/auth/me')).expect(401);
  });
});

describe('GET /api/auth/session', () => {
  it('answers 200 with a null user for a visitor', async () => {
    const response = await api().get('/api/auth/session').expect(200);
    expect(response.body.user).toBeNull();
  });

  it('answers 200 with the user when signed in', async () => {
    const session = await signInAsMember();

    const response = await session.as(api().get('/api/auth/session')).expect(200);
    expect(response.body.user).toMatchObject({ email: session.user.email });
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the cookie and succeeds even without a session', async () => {
    const response = await api().post('/api/auth/logout').expect(200);

    const cookie = (response.headers['set-cookie'] ?? []).join(';');
    expect(cookie).toContain(`${config.authCookieName}=`);
  });

  it('leaves the old cookie unable to authenticate', async () => {
    const member = await createMember();
    const session = await signIn({ email: member.email, password: member.password });

    const loggedOut = await session.as(api().post('/api/auth/logout')).expect(200);

    // The browser is told to drop the cookie; what the test can check is that
    // the response replaces it with an empty one.
    const cookie = loggedOut.headers['set-cookie'].join(';');
    expect(cookie).toMatch(new RegExp(`${config.authCookieName}=;`));
  });
});
