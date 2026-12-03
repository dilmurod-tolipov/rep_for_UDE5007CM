'use strict';

const { body, param } = require('express-validator');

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

module.exports = { borrowRules, loanIdRules };
