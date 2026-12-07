'use strict';

const { body, param, query } = require('express-validator');
const isURL = require('validator/lib/isURL');

const bookRepository = require('../repositories/book-repository');

/**
 * Query rules for the catalogue listing.
 *
 * Unknown or malformed parameters are rejected rather than ignored, so a typo
 * in a filter produces a clear 422 instead of silently returning the whole
 * catalogue. pageSize is capped so a client cannot request the entire table in
 * one response.
 */
const listRules = [
  query('q')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 120 })
    .withMessage('Search terms must be 120 characters or fewer.'),

  query('categoryId')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 })
    .withMessage('categoryId must be a positive whole number.')
    .toInt(),

  query('available')
    .optional({ values: 'falsy' })
    .isIn(['true', 'false'])
    .withMessage("available must be 'true' or 'false'."),

  query('sort')
    .optional({ values: 'falsy' })
    .isIn(Object.keys(bookRepository.SORT_COLUMNS))
    .withMessage(`sort must be one of: ${Object.keys(bookRepository.SORT_COLUMNS).join(', ')}.`),

  query('order')
    .optional({ values: 'falsy' })
    .isIn(['asc', 'desc'])
    .withMessage("order must be 'asc' or 'desc'."),

  query('page')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 10_000 })
    .withMessage('page must be a whole number of at least 1.')
    .toInt(),

  query('pageSize')
    .optional({ values: 'falsy' })
    .isInt({ min: 1, max: 50 })
    .withMessage('pageSize must be between 1 and 50.')
    .toInt(),
];

/** Rules for any route addressing a single book by id. */
const bookIdRules = [
  param('id').isInt({ min: 1 }).withMessage('The book id must be a positive whole number.').toInt(),
];

/**
 * Rules for creating or replacing a book.
 *
 * available_copies is deliberately absent: it is derived from total_copies and
 * the loans in progress, so accepting it from a client would let a librarian
 * desynchronise the catalogue from reality with one careless request.
 *
 * The ISBN check accepts the 10- and 13-digit forms with optional hyphens and
 * the trailing X used as a check digit in ISBN-10.
 */
const bookBodyRules = [
  body('title')
    .exists({ values: 'falsy' })
    .withMessage('A title is required.')
    .bail()
    .trim()
    .isLength({ min: 1, max: 200 })
    .withMessage('The title must be 200 characters or fewer.'),

  body('author')
    .exists({ values: 'falsy' })
    .withMessage('An author is required.')
    .bail()
    .trim()
    .isLength({ min: 1, max: 160 })
    .withMessage('The author must be 160 characters or fewer.'),

  body('isbn')
    .exists({ values: 'falsy' })
    .withMessage('An ISBN is required.')
    .bail()
    .trim()
    .matches(/^(?:\d[\d-]{8,18}[\dX])$/i)
    .withMessage('Enter a valid 10 or 13 digit ISBN, with or without hyphens.'),

  body('categoryId')
    .exists({ values: 'falsy' })
    .withMessage('A category is required.')
    .bail()
    .isInt({ min: 1 })
    .withMessage('categoryId must be a positive whole number.')
    .toInt(),

  body('publishedYear')
    .optional({ values: 'null' })
    .isInt({ min: 1450, max: 2100 })
    .withMessage('The publication year must be between 1450 and 2100.')
    .toInt(),

  // 'null' rather than 'falsy': zero is a legitimate number of copies, and
  // the delete endpoint explicitly advises setting a withdrawn title to zero
  // rather than removing it. Treating 0 as absent would make that impossible.
  body('totalCopies')
    .exists({ values: 'null' })
    .withMessage('The number of copies is required.')
    .bail()
    .isInt({ min: 0, max: 1000 })
    .withMessage('The number of copies must be between 0 and 1000.')
    .toInt(),

  // Two forms are accepted. The covers shipped with the project are served
  // by this application from /img/covers, so the catalogue renders with no
  // third-party request at all; a librarian may still paste an absolute
  // https URL for a title whose cover is not held locally. A protocol-
  // relative or scheme-bearing value that is not http(s) is refused, so this
  // cannot become a javascript: or data: injection point.
  body('coverUrl')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 500 })
    .withMessage('That cover URL is too long.')
    .bail()
    .custom((value) => {
      if (/^\/[^/]/.test(value)) return true;

      return /^https?:\/\//i.test(value) && isURL(value, {
        protocols: ['http', 'https'],
        require_protocol: true,
      });
    })
    .withMessage(
      'The cover image must be an https URL, or a path on this site such as /img/covers/name.jpg.',
    ),

  body('description')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 2000 })
    .withMessage('The description must be 2000 characters or fewer.'),

  // Reject a client that tries to set availability directly, rather than
  // ignoring it silently: a request that would not do what it says should fail
  // loudly.
  body('availableCopies')
    .not()
    .exists()
    .withMessage('availableCopies is managed by the system and cannot be set directly.'),
];

module.exports = { listRules, bookIdRules, bookBodyRules };
