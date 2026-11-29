'use strict';

const { param, query } = require('express-validator');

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

module.exports = { listRules, bookIdRules };
