'use strict';

const { body, param } = require('express-validator');

/** Rules for creating or replacing a category. */
const categoryBodyRules = [
  body('name')
    .exists({ values: 'falsy' })
    .withMessage('A category name is required.')
    .bail()
    .trim()
    .isLength({ min: 2, max: 80 })
    .withMessage('The name must be between 2 and 80 characters.'),

  body('description')
    .optional({ values: 'falsy' })
    .trim()
    .isLength({ max: 500 })
    .withMessage('The description must be 500 characters or fewer.'),
];

/** Rules for any route addressing a single category by id. */
const categoryIdRules = [
  param('id')
    .isInt({ min: 1 })
    .withMessage('The category id must be a positive whole number.')
    .toInt(),
];

module.exports = { categoryBodyRules, categoryIdRules };
