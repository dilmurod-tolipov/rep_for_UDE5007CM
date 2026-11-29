'use strict';

const bookRepository = require('../repositories/book-repository');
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

module.exports = { list, getById };
