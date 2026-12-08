'use strict';

/**
 * Talking to the API from a test.
 *
 * Requests go through Supertest against the Express app directly: no port is
 * opened and no server is started, so the suite is fast and cannot collide
 * with a development server already running on 3000.
 */

const request = require('supertest');

const app = require('../../src/app');
const fixtures = require('./fixtures');

/** A plain, unauthenticated request builder. */
function api() {
  return request(app);
}

/**
 * Signs in and returns the pieces a test needs to act as that user.
 *
 * Both credentials the API issues are returned, because both are worth
 * testing: the httpOnly cookie a browser uses, and the bearer token an API
 * client such as Postman uses.
 */
async function signIn({ email, password }) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);

  const cookie = response.headers['set-cookie'];

  return {
    user: response.body.user,
    token: response.body.token,
    cookie,
    /** Attaches this session's cookie to a Supertest request. */
    as: (pending) => pending.set('Cookie', cookie),
    /** Attaches this session's bearer token instead. */
    asBearer: (pending) => pending.set('Authorization', `Bearer ${response.body.token}`),
  };
}

/** Creates a member and signs in as them. */
async function signInAsMember(overrides = {}) {
  const user = await fixtures.createMember(overrides);
  const session = await signIn({ email: user.email, password: user.password });
  return { ...session, record: user };
}

/** Creates a librarian and signs in as them. */
async function signInAsLibrarian(overrides = {}) {
  const user = await fixtures.createLibrarian(overrides);
  const session = await signIn({ email: user.email, password: user.password });
  return { ...session, record: user };
}

/** The field names a 422 complained about, for concise assertions. */
function invalidFields(response) {
  return (response.body.error?.details ?? []).map((detail) => detail.field);
}

module.exports = {
  app,
  api,
  signIn,
  signInAsMember,
  signInAsLibrarian,
  invalidFields,
};
