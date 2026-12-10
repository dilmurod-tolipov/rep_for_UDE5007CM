'use strict';

const { body, param, query } = require('express-validator');

const loanRepository = require('../repositories/loan-repository');

/**
 * Who a loan is for depends on who is asking.
 *
 * For a member it comes from the authenticated token and nowhere else:
 * accepting a userId from them would let anyone create a loan in someone
 * else's name. For a librarian it is required, because the desk issues books
 * to the member standing in front of it, and staff have no ticket of their
 * own to borrow on.
 */
const borrowRules = [
  body('bookId')
    .exists({ values: 'falsy' })
    .withMessage('A bookId is required.')
    .bail()
    .isInt({ min: 1 })
    .withMessage('bookId must be a positive whole number.')
    .toInt(),

  // A member may never name the borrower: accepting a userId from them would
  // let anyone create a loan against someone else's account. A librarian must
  // name one, because the desk issues books to the person in front of it and
  // staff do not borrow on their own ticket.
  body('userId').custom((value, { req }) => {
    const isLibrarian = req.user && req.user.role === 'librarian';

    if (!isLibrarian) {
      if (value !== undefined) {
        throw new Error('userId cannot be set: a loan is always created for the signed-in user.');
      }
      return true;
    }

    if (value === undefined) {
      throw new Error('Name the member this loan is for. Library staff do not borrow on their own ticket.');
    }

    if (!Number.isInteger(Number(value)) || Number(value) < 1) {
      throw new Error('userId must be a positive whole number.');
    }

    return true;
  }),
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
