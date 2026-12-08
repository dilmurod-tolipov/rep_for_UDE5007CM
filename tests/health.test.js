'use strict';

/**
 * The health endpoint, and the harness itself.
 *
 * If this file fails, nothing else in the suite is worth reading: it means the
 * tests are not reaching a database, or are reaching the wrong one.
 */

const db = require('../src/db');
const { api } = require('./helpers/api');

describe('GET /api/health', () => {
  it('reports the service and its database as reachable', async () => {
    const response = await api().get('/api/health').expect(200);

    expect(response.body).toMatchObject({ status: 'ok' });
    expect(response.body.database).toBeDefined();
  });
});

describe('the test harness', () => {
  it('is connected to a database whose name ends in "test"', async () => {
    const row = await db.queryOne('SELECT current_database() AS name');
    expect(row.name).toMatch(/test$/);
  });

  it('starts each test with empty tables', async () => {
    const row = await db.queryOne(
      `SELECT (SELECT count(*) FROM users)      AS users,
              (SELECT count(*) FROM books)      AS books,
              (SELECT count(*) FROM loans)      AS loans,
              (SELECT count(*) FROM categories) AS categories`,
    );

    expect(row).toEqual({ users: '0', books: '0', loans: '0', categories: '0' });
  });
});
