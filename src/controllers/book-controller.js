'use strict';

const db = require('../db');
const auditRepository = require('../repositories/audit-repository');
const bookRepository = require('../repositories/book-repository');
const categoryRepository = require('../repositories/category-repository');
const AppError = require('../utils/app-error');

/**
 * GET /api/books
 *
 * Public catalogue search. Everything is optional:
 *
 *   q           free text matched against title, author and ISBN
 *   categoryId  restrict to one category
 *   available   'true' to hide titles with no free copy
 *   sort        title | author | year | added | availability   (default title)
 *   order       asc | desc                                     (default asc)
 *   page        1-based page number                            (default 1)
 *   pageSize    1-50 results per page                          (default 12)
 *
 * Responds 200 with { books, pagination }. An empty result is a successful
 * 200 with an empty array, not a 404: the collection exists, it simply has no
 * matching members.
 */
async function list(req, res) {
  const page = req.query.page ? Number.parseInt(req.query.page, 10) : 1;
  const pageSize = req.query.pageSize ? Number.parseInt(req.query.pageSize, 10) : 12;

  const { books, total } = await bookRepository.search({
    search: req.query.q,
    categoryId: req.query.categoryId ? Number.parseInt(req.query.categoryId, 10) : undefined,
    availableOnly: req.query.available === 'true',
    sort: req.query.sort,
    order: req.query.order,
    page,
    pageSize,
  });

  res.status(200).json({
    books,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      hasNext: page * pageSize < total,
      hasPrevious: page > 1,
    },
  });
}

/**
 * GET /api/books/:id
 *
 * Responds 200 with { book }, or 404 when no book has that id.
 */
async function getById(req, res) {
  const book = await bookRepository.findById(Number.parseInt(req.params.id, 10));

  if (!book) {
    throw AppError.notFound('No book was found with that id.');
  }

  res.status(200).json({ book });
}

/**
 * POST /api/books  (librarian only)
 *
 * Adds a title to the catalogue. available_copies is not accepted from the
 * client: a new book starts with every copy on the shelf.
 *
 * 201 Created | 409 duplicate ISBN | 422 validation | 401/403 auth
 */
async function create(req, res) {
  await assertCategoryExists(req.body.categoryId);

  const duplicate = await bookRepository.findByIsbn(req.body.isbn);
  if (duplicate) {
    throw AppError.conflict(`That ISBN is already catalogued as "${duplicate.title}".`);
  }

  let book;
  try {
    book = await bookRepository.create(req.body);
  } catch (error) {
    throw translateWriteError(error);
  }

  await auditRepository.record({
    userId: req.user.id,
    action: 'book.create',
    entity: 'book',
    entityId: book.id,
    details: { title: book.title, isbn: book.isbn, totalCopies: book.totalCopies },
  });

  res.status(201).json({ book });
}

/**
 * PUT /api/books/:id  (librarian only)
 *
 * Replaces a book's details. Copy counts are reconciled rather than
 * overwritten: changing total_copies shifts available_copies by the same
 * amount, so copies already on loan remain accounted for. Reducing the total
 * below the number currently on loan is refused, because those copies are in
 * readers' hands and cannot be removed from the shelf.
 *
 * 200 OK | 404 unknown book | 409 duplicate ISBN or too few copies | 422 validation
 */
async function update(req, res) {
  const id = req.params.id;

  await assertCategoryExists(req.body.categoryId);

  const duplicate = await bookRepository.findByIsbn(req.body.isbn, id);
  if (duplicate) {
    throw AppError.conflict(`That ISBN is already catalogued as "${duplicate.title}".`);
  }

  const book = await db.withTransaction(async (client) => {
    // Lock the row first: the new availability is computed from the current
    // values, so another transaction must not change them underneath us.
    const current = await bookRepository.lockForUpdate(id, client);

    if (!current) {
      throw AppError.notFound('No book was found with that id.');
    }

    const onLoan = current.total_copies - current.available_copies;

    if (req.body.totalCopies < onLoan) {
      throw AppError.conflict(
        `${onLoan} ${onLoan === 1 ? 'copy is' : 'copies are'} currently on loan, ` +
          `so the total cannot be reduced below ${onLoan}.`,
      );
    }

    const updated = await bookRepository.update(id, req.body, client);
    if (!updated) {
      throw AppError.notFound('No book was found with that id.');
    }

    await auditRepository.record(
      {
        userId: req.user.id,
        action: 'book.update',
        entity: 'book',
        entityId: id,
        details: {
          title: req.body.title,
          totalCopies: req.body.totalCopies,
          previousTotalCopies: current.total_copies,
        },
      },
      client,
    );

    // Read through the same client, so the response reflects the write that
    // this transaction has made but not yet committed.
    return bookRepository.findById(id, client);
  });

  res.status(200).json({ book });
}

/**
 * DELETE /api/books/:id  (librarian only)
 *
 * Removes a title that has never circulated. A book with loan history is kept:
 * deleting it would erase part of members' borrowing records, which the
 * ON DELETE RESTRICT on loans.book_id also enforces at database level. The
 * endpoint explains that instead of surfacing a foreign-key error.
 *
 * 204 No Content | 404 unknown book | 409 book has loans
 */
async function remove(req, res) {
  const id = req.params.id;

  await db.withTransaction(async (client) => {
    const current = await bookRepository.lockForUpdate(id, client);

    if (!current) {
      throw AppError.notFound('No book was found with that id.');
    }

    const { open_loans: openLoans, total_loans: totalLoans } = await bookRepository.loanCounts(
      id,
      client,
    );

    if (openLoans > 0) {
      throw AppError.conflict(
        `This title cannot be deleted while ${openLoans} ${openLoans === 1 ? 'copy is' : 'copies are'} on loan.`,
      );
    }

    if (totalLoans > 0) {
      throw AppError.conflict(
        'This title has borrowing history, which must be kept. ' +
          'Set its number of copies to zero instead of deleting it.',
      );
    }

    await bookRepository.remove(id, client);

    await auditRepository.record(
      { userId: req.user.id, action: 'book.delete', entity: 'book', entityId: id },
      client,
    );
  });

  res.status(204).end();
}

/** 422 rather than a foreign-key error when the category does not exist. */
async function assertCategoryExists(categoryId) {
  const category = await categoryRepository.findById(categoryId);

  if (!category) {
    throw AppError.validation([
      { field: 'categoryId', message: 'That category does not exist.' },
    ]);
  }
}

/** Turns the constraint violations this endpoint can provoke into clear errors. */
function translateWriteError(error) {
  if (error.code === '23505' && String(error.constraint).includes('isbn')) {
    return AppError.conflict('That ISBN is already catalogued.');
  }

  if (error.code === '23503') {
    return AppError.validation([
      { field: 'categoryId', message: 'That category does not exist.' },
    ]);
  }

  if (error.code === '23514') {
    return AppError.badRequest('The submitted values break a catalogue rule.', {
      code: 'CONSTRAINT_VIOLATION',
      details: [{ field: 'totalCopies', message: String(error.constraint) }],
    });
  }

  return error;
}

module.exports = { list, getById, create, update, remove };
