'use strict';

const { body, param, query } = require('express-validator');

const loanRepository = require('../repositories/loan-repository');

/**
 * Borrowing takes only a book id: who is borrowing comes from the
 * authenticated token, never from the request body. Accepting a userId here
 * would let any member create a loan in someone else's name.
 */
const borrowRules = [
  body('bookId')
    .exists({ values: 'falsy' })
    .withMessage('A bookId is required.')
    .bail()
    .isInt({ min: 1 })
    .withMessage('bookId must be a positive whole number.')
    .toInt(),

  body('userId')
    .not()
    .exists()
    .withMessage('userId cannot be set: a loan is always created for the signed-in user.'),
];

/** Rules for any route addressing a single loan by id. */
const loanIdRules = [
  param('id').isInt({ min: 1 }).withMessage('The loan id must be a positive whole number.').toInt(),
];

/**
 * Query rules shared by the member's own history and the librarian's view of
 * every loan. The librarian-only filters are accepted here too, but the
 * member route never passes them on: its user id comes from the token.
 */
const listRules = [
  query('status')
    .optional({ values: 'falsy' })
    .isIn(['open', 'returned', 'overdue', 'all'])
    .withMessage("status must be one of: open, returned, overdue, all."),

  query('sort')
    .optional({ values: 'falsy' })
    .isIn(Object.keys(loanRepository.SORT_COLUMNS))
    .withMessage(`sort must be one of: ${Object.keys(loanRepository.SORT_COLUMNS).join(', ')}.`),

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

  query('userId')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 })
    .withMessage('userId must be a positive whole number.')
    .toInt(),

  query('bookId')
    .optional({ values: 'falsy' })
    .isInt({ min: 1 })
    .withMessage('bookId must be a positive whole number.')
    .toInt(),

  query('q')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 120 })
    .withMessage('Search terms must be 120 characters or fewer.'),
];

module.exports = { borrowRules, loanIdRules, listRules };
