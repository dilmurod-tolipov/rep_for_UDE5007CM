'use strict';

/**
 * Sections (categories).
 *
 * The interesting rule here is the one that refuses a delete. Every book must
 * belong to a section, so a section that still holds books cannot be removed;
 * the endpoint says how many stand in the way instead of letting the foreign
 * key produce an opaque error.
 */

const db = require('../src/db');
const { api, signInAsMember, signInAsLibrarian, invalidFields } = require('./helpers/api');
const { createBook, createCategory } = require('./helpers/fixtures');

describe('GET /api/categories', () => {
  it('is public, and reports how many books each section holds', async () => {
    const science = await createCategory({ name: 'Popular Science' });
    const empty = await createCategory({ name: 'Poetry' });
    await createBook({ categoryId: science.id, isbn: '9780000000016' });
    await createBook({ categoryId: science.id, title: 'Another', isbn: '9780000000023' });

    const response = await api().get('/api/categories').expect(200);

    const byId = new Map(response.body.categories.map((c) => [c.id, c]));
    expect(byId.get(science.id).bookCount).toBe(2);
    expect(byId.get(empty.id).bookCount).toBe(0);
  });

  it('returns an empty list when there are none', async () => {
    const response = await api().get('/api/categories').expect(200);
    expect(response.body.categories).toEqual([]);
  });
});

describe('GET /api/categories/:id', () => {
  it('returns one section', async () => {
    const category = await createCategory({ name: 'History' });
    const response = await api().get(`/api/categories/${category.id}`).expect(200);
    expect(response.body.category).toMatchObject({ id: category.id, name: 'History' });
  });

  it('answers 404 for an unknown id and 422 for a non-numeric one', async () => {
    await api().get('/api/categories/999999').expect(404);
    await api().get('/api/categories/abc').expect(422);
  });
});

describe('POST /api/categories', () => {
  it('is refused without a token, and for a member', async () => {
    await api().post('/api/categories').send({ name: 'Smuggled in' }).expect(401);

    const member = await signInAsMember();
    await member.as(api().post('/api/categories').send({ name: 'Smuggled in' })).expect(403);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM categories');
    expect(row.n).toBe(0);
  });

  it('creates a section for a librarian and logs it', async () => {
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/categories').send({ name: 'Reference', description: 'Not for loan.' }))
      .expect(201);

    expect(response.body.category).toMatchObject({
      name: 'Reference',
      description: 'Not for loan.',
    });

    const entry = await db.queryOne(
      "SELECT user_id FROM audit_log WHERE action = 'category.create'",
    );
    expect(entry.user_id).toBe(librarian.user.id);
  });

  it('refuses a duplicate name with 409', async () => {
    await createCategory({ name: 'Reference' });
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/categories').send({ name: 'Reference' }))
      .expect(409);

    expect(response.body.error.message).toMatch(/already exists/i);
  });

  it.each([
    ['an empty name', { name: '' }, 'name'],
    ['a one-character name', { name: 'A' }, 'name'],
    ['a name beyond 80 characters', { name: 'x'.repeat(81) }, 'name'],
    ['a description beyond 500 characters', { name: 'Fine', description: 'y'.repeat(501) }, 'description'],
  ])('refuses %s with 422', async (_label, body, field) => {
    const librarian = await signInAsLibrarian();
    const response = await librarian.as(api().post('/api/categories').send(body)).expect(422);
    expect(invalidFields(response)).toContain(field);
  });
});

describe('PUT /api/categories/:id', () => {
  it('renames a section', async () => {
    const category = await createCategory({ name: 'Sci-Fi' });
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().put(`/api/categories/${category.id}`).send({ name: 'Science Fiction' }))
      .expect(200);

    expect(response.body.category.name).toBe('Science Fiction');
  });

  it('lets a section keep its own name', async () => {
    // The uniqueness check has to exclude the row being edited, or saving a
    // section without renaming it would clash with itself.
    const category = await createCategory({ name: 'Sci-Fi' });
    const librarian = await signInAsLibrarian();

    await librarian
      .as(api().put(`/api/categories/${category.id}`).send({ name: 'Sci-Fi', description: 'Added.' }))
      .expect(200);
  });

  it('refuses another section name with 409', async () => {
    const first = await createCategory({ name: 'Sci-Fi' });
    await createCategory({ name: 'History' });
    const librarian = await signInAsLibrarian();

    await librarian
      .as(api().put(`/api/categories/${first.id}`).send({ name: 'History' }))
      .expect(409);
  });

  it('answers 404 for an unknown section', async () => {
    const librarian = await signInAsLibrarian();
    await librarian.as(api().put('/api/categories/999999').send({ name: 'Nowhere' })).expect(404);
  });
});

describe('DELETE /api/categories/:id', () => {
  it('removes an empty section', async () => {
    const category = await createCategory({ name: 'Poetry' });
    const librarian = await signInAsLibrarian();

    await librarian.as(api().delete(`/api/categories/${category.id}`)).expect(204);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM categories WHERE id = $1', [
      category.id,
    ]);
    expect(row.n).toBe(0);
  });

  it('refuses a section that still holds books, counting them in the message', async () => {
    const category = await createCategory({ name: 'Computer Science' });
    await createBook({ categoryId: category.id, isbn: '9780000000016' });
    await createBook({ categoryId: category.id, title: 'Another', isbn: '9780000000023' });
    const librarian = await signInAsLibrarian();

    const response = await librarian.as(api().delete(`/api/categories/${category.id}`)).expect(409);

    expect(response.body.error.message).toMatch(/still contains 2 books/i);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM categories WHERE id = $1', [
      category.id,
    ]);
    expect(row.n).toBe(1);
  });

  it('succeeds once the books have been moved out', async () => {
    const crowded = await createCategory({ name: 'Computer Science' });
    const target = await createCategory({ name: 'Reference' });
    const book = await createBook({ categoryId: crowded.id });
    const librarian = await signInAsLibrarian();

    await librarian.as(api().delete(`/api/categories/${crowded.id}`)).expect(409);

    await db.query('UPDATE books SET category_id = $1 WHERE id = $2', [target.id, book.id]);

    await librarian.as(api().delete(`/api/categories/${crowded.id}`)).expect(204);
  });

  it('is refused for a member', async () => {
    const category = await createCategory();
    const member = await signInAsMember();
    await member.as(api().delete(`/api/categories/${category.id}`)).expect(403);
  });

  it('answers 404 for an unknown section', async () => {
    const librarian = await signInAsLibrarian();
    await librarian.as(api().delete('/api/categories/999999')).expect(404);
  });
});
