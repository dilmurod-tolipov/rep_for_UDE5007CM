'use strict';

/**
 * The defences that are not tied to any one resource.
 *
 * Security headers, CORS, the body size limit, rate limiting, and the promise
 * that an internal fault never reaches the client as a stack trace. These are
 * easy to configure once and break later without noticing, which is exactly
 * what a test is for.
 */

const express = require('express');
const request = require('supertest');

const vercelConfig = require('../vercel.json');
const config = require('../src/config/env');
const { api, signInAsLibrarian, invalidFields } = require('./helpers/api');
const { createBook } = require('./helpers/fixtures');

describe('security headers', () => {
  it('sends a Content-Security-Policy that keeps scripts on this origin', async () => {
    const response = await api().get('/api/health').expect(200);
    const policy = response.headers['content-security-policy'];

    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'self'");
    // Covers may come from Open Library, nothing else may.
    expect(policy).toContain('img-src');
    expect(policy).toContain('https://covers.openlibrary.org');
    // The inline allowance is for style attributes only. An injected
    // <script> is still refused.
    expect(policy).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it('does not advertise the framework', async () => {
    const response = await api().get('/api/health').expect(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('sends the other helmet headers', async () => {
    const response = await api().get('/api/health').expect(200);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('same-origin');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
  });

  it('serves the frontend with those headers too', async () => {
    // The static pages are what a browser actually renders, so the policy has
    // to reach them and not only the API.
    const response = await api().get('/index.html').expect(200);
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });
});

describe('CORS', () => {
  it('allows a listed origin, with credentials', async () => {
    const origin = config.corsOrigins[0];

    const response = await api().get('/api/health').set('Origin', origin).expect(200);

    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  it('refuses an origin that is not on the list', async () => {
    const response = await api()
      .get('/api/health')
      .set('Origin', 'https://attacker.example')
      .expect(403);

    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('never answers with a wildcard, which would defeat the cookie', async () => {
    const response = await api().get('/api/health').set('Origin', config.corsOrigins[0]);
    expect(response.headers['access-control-allow-origin']).not.toBe('*');
  });
});

describe('request bodies', () => {
  it('refuses a body over the limit with 413 rather than reading it', async () => {
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(
        api()
          .post('/api/books')
          .set('Content-Type', 'application/json')
          .send(JSON.stringify({ description: 'x'.repeat(200_000) })),
      )
      .expect(413);

    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers 400 for malformed JSON, not 500', async () => {
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').set('Content-Type', 'application/json').send('{"title": '))
      .expect(400);

    expect(response.body.error.code).toBe('INVALID_JSON');
  });
});

describe('error responses', () => {
  it('answers an unknown API route with JSON, not an HTML page', async () => {
    const response = await api().get('/api/nothing-here').expect(404);

    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('answers an unknown page with the styled 404 page', async () => {
    const response = await api().get('/no-such-page').set('Accept', 'text/html').expect(404);
    expect(response.headers['content-type']).toMatch(/text\/html/);
  });

  it('reports a validation failure field by field', async () => {
    const librarian = await signInAsLibrarian();

    const response = await librarian.as(api().post('/api/books').send({})).expect(422);

    expect(response.body.error.code).toBe('VALIDATION_FAILED');
    expect(invalidFields(response)).toEqual(
      expect.arrayContaining(['title', 'author', 'isbn', 'categoryId', 'totalCopies']),
    );
  });
});

describe('SQL injection', () => {
  it('treats injection attempts in a search as ordinary text', async () => {
    const book = await createBook({ title: 'Clean Code' });

    for (const term of ["' OR 1=1 --", "'; DROP TABLE books; --", "1' UNION SELECT null--"]) {
      const response = await api().get('/api/books').query({ q: term }).expect(200);
      expect(response.body.books).toEqual([]);
    }

    // Everything is still there: the terms above were parameters, never SQL.
    const stillThere = await api().get(`/api/books/${book.id}`).expect(200);
    expect(stillThere.body.book.title).toBe('Clean Code');
  });

  it('stores a script payload verbatim instead of interpreting it', async () => {
    // The API's job is to store exactly what was sent; it is the frontend's
    // use of textContent that makes it harmless. What matters here is that no
    // sanitising happens silently, so the two layers cannot disagree.
    const payload = '<script>alert(1)</script>';
    const librarian = await signInAsLibrarian();
    const category = await librarian
      .as(api().post('/api/categories').send({ name: 'Payloads' }))
      .expect(201);

    const response = await librarian
      .as(
        api().post('/api/books').send({
          title: payload,
          author: 'Nobody',
          isbn: '9780000000016',
          categoryId: category.body.category.id,
          totalCopies: 1,
        }),
      )
      .expect(201);

    expect(response.body.book.title).toBe(payload);
  });
});

describe('rate limiting', () => {
  /**
   * The suite raises both limits to a million so that running hundreds of
   * tests does not trip them, which means the real app cannot be used to
   * prove the limiter works. The limiter module is re-required here with small
   * limits in the environment and mounted on a bare Express app, so what is
   * under test is this project's own configuration of it.
   */
  function appWithLimiter({ limit, which }) {
    let middleware;

    jest.isolateModules(() => {
      const previous = {
        api: process.env.RATE_LIMIT_API_MAX,
        auth: process.env.RATE_LIMIT_AUTH_MAX,
      };

      process.env.RATE_LIMIT_API_MAX = String(limit);
      process.env.RATE_LIMIT_AUTH_MAX = String(limit);

      // eslint-disable-next-line global-require
      middleware = require('../src/middleware/rate-limit')[which];

      process.env.RATE_LIMIT_API_MAX = previous.api;
      process.env.RATE_LIMIT_AUTH_MAX = previous.auth;
    });

    const bare = express();
    bare.use(middleware);
    // A route that succeeds and one that fails, because the auth limiter is
    // configured to count only failures.
    bare.all('/ok', (req, res) => res.status(200).json({ ok: true }));
    bare.all('/fail', (req, res) => res.status(401).json({ no: true }));
    return bare;
  }

  it('answers 429 in the API error shape once the general limit is reached', async () => {
    const bare = appWithLimiter({ limit: 3, which: 'apiLimiter' });

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await request(bare).get('/ok').expect(200);
    }

    const blocked = await request(bare).get('/ok').expect(429);

    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.message).toMatch(/slow down/i);
  });

  it('sends the standard RateLimit headers and no legacy ones', async () => {
    const bare = appWithLimiter({ limit: 5, which: 'apiLimiter' });

    const response = await request(bare).get('/ok').expect(200);

    expect(response.headers.ratelimit).toBeDefined();
    expect(response.headers['ratelimit-policy']).toBeDefined();
    expect(response.headers['x-ratelimit-limit']).toBeUndefined();
  });

  it('blocks repeated failed sign-in attempts on the tighter limiter', async () => {
    const bare = appWithLimiter({ limit: 2, which: 'authLimiter' });

    await request(bare).post('/fail').expect(401);
    await request(bare).post('/fail').expect(401);

    const blocked = await request(bare).post('/fail').expect(429);

    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.message).toMatch(/sign-in attempts/i);
  });

  it('does not count successful sign-ins towards that limit', async () => {
    // A member who simply signs in often must never be locked out: only
    // failures accumulate, which is what skipSuccessfulRequests buys.
    const bare = appWithLimiter({ limit: 2, which: 'authLimiter' });

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await request(bare).post('/ok').expect(200);
    }
  });
});

describe('the headers the edge serves', () => {
  /**
   * Static files are served by the hosting platform straight from the edge,
   * so they never reach Express and helmet never runs on them. The policy is
   * restated in vercel.json for those paths, which means the same rules are
   * written down twice - and two copies of a security policy drift apart.
   * These tests are what stops that happening silently: they read the
   * deployed configuration and compare it with what the application itself
   * sends.
   */

  /** "a 'b'; c 'd'" -> { a: "'b'", c: "'d'" } */
  function parsePolicy(value) {
    const directives = {};

    for (const part of value.split(';')) {
      const [name, ...rest] = part.trim().split(/\s+/);
      if (name) directives[name] = rest.join(' ');
    }

    return directives;
  }

  function edgeHeaders() {
    const rule = vercelConfig.headers.find((entry) => entry.source.includes('api'));
    return Object.fromEntries(rule.headers.map((header) => [header.key.toLowerCase(), header.value]));
  }

  it('states the same Content-Security-Policy that the application sends', async () => {
    const response = await api().get('/api/health').expect(200);

    const fromApp = parsePolicy(response.headers['content-security-policy']);
    const fromEdge = parsePolicy(edgeHeaders()['content-security-policy']);

    // upgrade-insecure-requests is only sent in production, and these tests
    // run with NODE_ENV=test. The edge config is only ever used in
    // production, so it carries the directive unconditionally; everything
    // else must match exactly.
    delete fromEdge['upgrade-insecure-requests'];
    delete fromApp['upgrade-insecure-requests'];

    expect(fromEdge).toEqual(fromApp);
  });

  it('states the same header values as the application for the rest', async () => {
    const response = await api().get('/api/health').expect(200);
    const fromEdge = edgeHeaders();

    for (const header of [
      'x-content-type-options',
      'x-frame-options',
      'referrer-policy',
      'cross-origin-opener-policy',
      'cross-origin-resource-policy',
      'x-dns-prefetch-control',
    ]) {
      expect(`${header}=${fromEdge[header]}`).toBe(`${header}=${response.headers[header]}`);
    }
  });

  it('leaves /api to the application, so no header is sent twice', () => {
    const sources = vercelConfig.headers.map((entry) => entry.source);

    // A negative lookahead on the api prefix: the function sets these itself.
    expect(sources).toEqual(['/((?!api/).*)']);
    expect(new RegExp(`^${sources[0]}$`).test('/api/books')).toBe(false);
    expect(new RegExp(`^${sources[0]}$`).test('/catalogue.html')).toBe(true);
  });
});
