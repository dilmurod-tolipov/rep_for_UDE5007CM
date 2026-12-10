'use strict';

const { body, param, query } = require('express-validator');

const userRepository = require('../repositories/user-repository');

/** Rules for the member register listing. */
const listRules = [
  query('q').optional().isString().trim().isLength({ max: 120 }).withMessage(
    'A search term may be at most 120 characters.',
  ),

  query('role')
    .optional()
    .isIn(['member', 'librarian', 'all'])
    .withMessage('role must be member, librarian or all.'),

  query('status')
    .optional()
    .isIn(['active', 'suspended', 'all'])
    .withMessage('status must be active, suspended or all.'),

  query('sort')
    .optional()
    .isIn(Object.keys(userRepository.SORTS))
    .withMessage(`sort must be one of: ${Object.keys(userRepository.SORTS).join(', ')}.`),

  query('page').optional().isInt({ min: 1 }).withMessage('page must be 1 or more.').toInt(),

  query('pageSize')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('pageSize must be between 1 and 100.')
    .toInt(),
];

/** Rules for any route addressing one account by id. */
const userIdRules = [
  param('id').isInt({ min: 1 }).withMessage('The member id must be a positive whole number.').toInt(),
];

/**
 * Rules for changing an account.
 *
 * Only two fields may be changed here, and neither is a free-text one. A name
 * or email change belongs to the account holder, not to the desk, and a
 * password can only be set by the person who will use it.
 */
const updateRules = [
  body('isActive')
    .optional()
    .isBoolean()
    .withMessage('isActive must be true or false.')
    .toBoolean(),

  body('role')
    .optional()
    .isIn(['member', 'librarian'])
    .withMessage('role must be member or librarian.'),

  body().custom((value) => {
    if (value.isActive === undefined && value.role === undefined) {
      throw new Error('Send isActive, role, or both.');
    }
    return true;
  }),
];

module.exports = { listRules, userIdRules, updateRules };
