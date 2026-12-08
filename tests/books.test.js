'use strict';

/**
 * The catalogue: public reading, librarian-only writing.
 *
 * Two themes run through this file. The first is authorisation — a member must
 * not be able to change the catalogue, however they ask. The second is that
 * copy counts are the application's own business: they are derived from loans,
 * never taken from a request, and reducing them below what readers are holding
 * is refused.
 */

const db = require('../src/db');
const { api, signInAsMember, signInAsLibrarian, invalidFields } = require('./helpers/api');
const { createBook, createCategory, createLoan, createMember } = require('./helpers/fixtures');

const NEW_BOOK = {
  title: 'The Pragmatic Programmer',
  author: 'David Thomas and Andrew Hunt',
  isbn: '9780135957059',
  publishedYear: 2019,
  totalCopies: 3,
};

describe('GET /api/books', () => {
  it('is public: no token needed to browse', async () => {
    const category = await createCategory();
    await createBook({ categoryId: category.id });

    const response = await api().get('/api/books').expect(200);
    expect(response.body.books).toHaveLength(1);
  });

  it('returns an empty list and a 200, not a 404, when nothing matches', async () => {
    const response = await api().get('/api/books').query({ q: 'nothing like this' }).expect(200);

    expect(response.body.books).toEqual([]);
    expect(response.body.pagination).toMatchObject({ total: 0, page: 1, totalPages: 1 });
  });

  it('searches title, author and ISBN', async () => {
    const category = await createCategory();
    await createBook({ categoryId: category.id, title: 'Clean Code', author: 'Robert C. Martin', isbn: '9780132350884' });
    await createBook({ categoryId: category.id, title: 'Sapiens', author: 'Yuval Noah Harari', isbn: '9780099590088' });

    const byTitle = await api().get('/api/books').query({ q: 'clean' }).expect(200);
    expect(byTitle.body.books.map((b) => b.title)).toEqual(['Clean Code']);

    const byAuthor = await api().get('/api/books').query({ q: 'harari' }).expect(200);
    expect(byAuthor.body.books.map((b) => b.title)).toEqual(['Sapiens']);

    const byIsbn = await api().get('/api/books').query({ q: '9780132350884' }).expect(200);
    expect(byIsbn.body.books.map((b) => b.title)).toEqual(['Clean Code']);
  });

  it('treats a percent sign in the search as text, not as a wildcard', async () => {
    const category = await createCategory();
    await createBook({ categoryId: category.id, title: 'Clean Code' });

    // Were the term interpolated into the LIKE pattern unescaped, '%' would
    // match everything and this would come back with the book in it.
    const response = await api().get('/api/books').query({ q: '%' }).expect(200);
    expect(response.body.books).toEqual([]);
  });

  it('filters to titles with a copy free', async () => {
    const category = await createCategory();
    const free = await createBook({ categoryId: category.id, title: 'On the shelf', isbn: '9780000000016' });
    const allOut = await createBook({
      categoryId: category.id,
      title: 'All out',
      isbn: '9780000000023',
      totalCopies: 1,
      availableCopies: 0,
    });

    const response = await api().get('/api/books').query({ available: 'true' }).expect(200);

    const ids = response.body.books.map((b) => b.id);
    expect(ids).toContain(free.id);
    expect(ids).not.toContain(allOut.id);
  });

  it('paginates, reporting the total across all pages', async () => {
    const category = await createCategory();
    for (let index = 0; index < 5; index += 1) {
      await createBook({
        categoryId: category.id,
        title: `Title ${index}`,
        isbn: `978000000${index}001`,
      });
    }

    const response = await api().get('/api/books').query({ page: 2, pageSize: 2 }).expect(200);

    expect(response.body.books).toHaveLength(2);
    expect(response.body.pagination).toMatchObject({
      page: 2,
      pageSize: 2,
      total: 5,
      totalPages: 3,
      hasNext: true,
      hasPrevious: true,
    });
  });

  it('rejects an unknown sort column rather than ignoring it', async () => {
    // The sort column cannot be a bound parameter, so it is checked against an
    // allow-list. This is the test that the allow-list is actually consulted.
    const response = await api()
      .get('/api/books')
      .query({ sort: 'title; DROP TABLE books' })
      .expect(422);

    expect(invalidFields(response)).toContain('sort');

    const row = await db.queryOne("SELECT to_regclass('public.books') AS table");
    expect(row.table).toBe('books');
  });

  it('rejects a page size beyond the cap', async () => {
    const response = await api().get('/api/books').query({ pageSize: 5000 }).expect(422);
    expect(invalidFields(response)).toContain('pageSize');
  });
});

describe('GET /api/books/:id', () => {
  it('returns one book', async () => {
    const book = await createBook();
    const response = await api().get(`/api/books/${book.id}`).expect(200);

    expect(response.body.book).toMatchObject({ id: book.id, title: book.title });
  });

  it('answers 404 for an id that does not exist', async () => {
    await api().get('/api/books/999999').expect(404);
  });

  it('answers 422 for an id that is not a number', async () => {
    await api().get('/api/books/not-a-number').expect(422);
  });
});

describe('POST /api/books', () => {
  it('is refused without a token', async () => {
    const category = await createCategory();
    await api()
      .post('/api/books')
      .send({ ...NEW_BOOK, categoryId: category.id })
      .expect(401);
  });

  it('is refused for a member, by cookie and by bearer token alike', async () => {
    const category = await createCategory();
    const member = await signInAsMember();
    const body = { ...NEW_BOOK, categoryId: category.id };

    const viaCookie = await member.as(api().post('/api/books').send(body)).expect(403);
    expect(viaCookie.body.error.code).toBe('FORBIDDEN');

    await member.asBearer(api().post('/api/books').send(body)).expect(403);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM books');
    expect(row.n).toBe(0);
  });

  it('creates a title for a librarian, with every copy on the shelf', async () => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id }))
      .expect(201);

    expect(response.body.book).toMatchObject({
      title: NEW_BOOK.title,
      totalCopies: 3,
      availableCopies: 3,
      isAvailable: true,
    });
  });

  it('records the creation in the audit log', async () => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id }))
      .expect(201);

    const entry = await db.queryOne(
      "SELECT user_id, action, entity FROM audit_log WHERE action = 'book.create'",
    );
    expect(entry).toMatchObject({ user_id: librarian.user.id, entity: 'book' });
  });

  it('refuses availableCopies in the body rather than ignoring it', async () => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(
        api()
          .post('/api/books')
          .send({ ...NEW_BOOK, categoryId: category.id, availableCopies: 99 }),
      )
      .expect(422);

    expect(invalidFields(response)).toContain('availableCopies');
  });

  it('refuses a duplicate ISBN with 409, naming the title that holds it', async () => {
    const category = await createCategory();
    await createBook({ categoryId: category.id, title: 'Clean Code', isbn: NEW_BOOK.isbn });
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id }))
      .expect(409);

    expect(response.body.error.message).toMatch(/Clean Code/);
  });

  it('refuses a category that does not exist with 422, not a foreign-key error', async () => {
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: 999999 }))
      .expect(422);

    expect(invalidFields(response)).toContain('categoryId');
  });

  it('accepts zero copies: a withdrawn title keeps its record', async () => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id, totalCopies: 0 }))
      .expect(201);

    expect(response.body.book).toMatchObject({ totalCopies: 0, availableCopies: 0, isAvailable: false });
  });

  it.each([
    ['no title', { title: '' }, 'title'],
    ['no author', { author: '' }, 'author'],
    ['a malformed ISBN', { isbn: '12-34' }, 'isbn'],
    ['a year before printing', { publishedYear: 1200 }, 'publishedYear'],
    ['more copies than the cap', { totalCopies: 5000 }, 'totalCopies'],
    ['a javascript: cover URL', { coverUrl: 'javascript:alert(1)' }, 'coverUrl'],
    ['a protocol-relative cover URL', { coverUrl: '//elsewhere.example/x.jpg' }, 'coverUrl'],
    ['a data: cover URL', { coverUrl: 'data:image/png;base64,AAAA' }, 'coverUrl'],
    ['an ftp: cover URL', { coverUrl: 'ftp://files.example/x.jpg' }, 'coverUrl'],
    ['a bare word as a cover URL', { coverUrl: 'cover.jpg' }, 'coverUrl'],
  ])('refuses %s with 422', async (_label, override, field) => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id, ...override }))
      .expect(422);

    expect(invalidFields(response)).toContain(field);
  });

  it.each([
    ['a path on this site', '/img/covers/9780135957059.jpg'],
    ['an https URL', 'https://covers.openlibrary.org/b/isbn/9780135957059-M.jpg'],
  ])('accepts %s as a cover', async (_label, coverUrl) => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(api().post('/api/books').send({ ...NEW_BOOK, categoryId: category.id, coverUrl }))
      .expect(201);

    expect(response.body.book.coverUrl).toBe(coverUrl);
  });
});

describe('PUT /api/books/:id', () => {
  it('reconciles availability when the total changes', async () => {
    const category = await createCategory();
    const book = await createBook({ categoryId: category.id, totalCopies: 4 });
    const member = await signInAsMember();
    await createLoan({ userId: member.user.id, bookId: book.id });

    const librarian = await signInAsLibrarian();

    // 4 held, 1 out, 3 free. Adding two copies must make two more borrowable,
    // not reset availability to the new total.
    const response = await librarian
      .as(
        api()
          .put(`/api/books/${book.id}`)
          .send({
            title: book.title,
            author: book.author,
            isbn: book.isbn,
            categoryId: category.id,
            totalCopies: 6,
          }),
      )
      .expect(200);

    expect(response.body.book).toMatchObject({ totalCopies: 6, availableCopies: 5 });
  });

  it('refuses to cut the total below the copies readers are holding', async () => {
    const category = await createCategory();
    const book = await createBook({ categoryId: category.id, totalCopies: 2 });
    const member = await signInAsMember();
    await createLoan({ userId: member.user.id, bookId: book.id });

    const librarian = await signInAsLibrarian();

    const response = await librarian
      .as(
        api()
          .put(`/api/books/${book.id}`)
          .send({
            title: book.title,
            author: book.author,
            isbn: book.isbn,
            categoryId: category.id,
            totalCopies: 0,
          }),
      )
      .expect(409);

    expect(response.body.error.message).toMatch(/on loan/i);

    const row = await db.queryOne('SELECT total_copies FROM books WHERE id = $1', [book.id]);
    expect(row.total_copies).toBe(2);
  });

  it('answers 404 for a book that does not exist', async () => {
    const category = await createCategory();
    const librarian = await signInAsLibrarian();

    await librarian
      .as(
        api()
          .put('/api/books/999999')
          .send({ ...NEW_BOOK, categoryId: category.id }),
      )
      .expect(404);
  });

  it('is refused for a member', async () => {
    const category = await createCategory();
    const book = await createBook({ categoryId: category.id });
    const member = await signInAsMember();

    await member
      .as(
        api()
          .put(`/api/books/${book.id}`)
          .send({ ...NEW_BOOK, categoryId: category.id }),
      )
      .expect(403);
  });
});

describe('DELETE /api/books/:id', () => {
  it('removes a title that has never circulated', async () => {
    const book = await createBook();
    const librarian = await signInAsLibrarian();

    await librarian.as(api().delete(`/api/books/${book.id}`)).expect(204);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM books WHERE id = $1', [book.id]);
    expect(row.n).toBe(0);
  });

  it('refuses while a copy is out', async () => {
    const book = await createBook();
    const member = await signInAsMember();
    await createLoan({ userId: member.user.id, bookId: book.id });
    const librarian = await signInAsLibrarian();

    const response = await librarian.as(api().delete(`/api/books/${book.id}`)).expect(409);
    expect(response.body.error.message).toMatch(/on loan/i);
  });

  it('refuses a title with borrowing history, so the record survives', async () => {
    const book = await createBook();
    const member = await signInAsMember();

    // Borrowed and already brought back: nothing is out, but the loan row is
    // part of a member's record and deleting the book would take it with it.
    await createLoan({
      userId: member.user.id,
      bookId: book.id,
      daysAgo: 30,
      dueInDays: -16,
      returnedAt: new Date(),
    });

    const librarian = await signInAsLibrarian();

    const response = await librarian.as(api().delete(`/api/books/${book.id}`)).expect(409);
    expect(response.body.error.message).toMatch(/history/i);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM books WHERE id = $1', [book.id]);
    expect(row.n).toBe(1);
  });

  it('is refused for a member', async () => {
    const book = await createBook();
    const member = await signInAsMember();

    await member.as(api().delete(`/api/books/${book.id}`)).expect(403);

    const row = await db.queryOne('SELECT count(*)::int AS n FROM books WHERE id = $1', [book.id]);
    expect(row.n).toBe(1);
  });

  it('answers 404 for a book that does not exist', async () => {
    const librarian = await signInAsLibrarian();
    await librarian.as(api().delete('/api/books/999999')).expect(404);
  });
});
