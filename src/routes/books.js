'use strict';

const express = require('express');

const bookController = require('../controllers/book-controller');
const asyncHandler = require('../middleware/async-handler');
const validate = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/require-auth');
const { listRules, bookIdRules, bookBodyRules } = require('../validators/book-validators');

const router = express.Router();

// Browsing the catalogue needs no account: a visitor can search before
// registering. Borrowing, and any change to the catalogue, will require a
// token.
router.get('/books', listRules, validate, asyncHandler(bookController.list));
router.get('/books/:id', bookIdRules, validate, asyncHandler(bookController.getById));

// Everything below changes the catalogue, so it is restricted to library
// staff. requireAuth runs first and answers 401 for an absent or invalid
// token; requireRole then answers 403 for a signed-in member.
const librarianOnly = [requireAuth, requireRole('librarian')];

router.post('/books', librarianOnly, bookBodyRules, validate, asyncHandler(bookController.create));

router.put(
  '/books/:id',
  librarianOnly,
  [...bookIdRules, ...bookBodyRules],
  validate,
  asyncHandler(bookController.update),
);

router.delete(
  '/books/:id',
  librarianOnly,
  bookIdRules,
  validate,
  asyncHandler(bookController.remove),
);

module.exports = router;
