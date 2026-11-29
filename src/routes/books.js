'use strict';

const express = require('express');

const bookController = require('../controllers/book-controller');
const asyncHandler = require('../middleware/async-handler');
const validate = require('../middleware/validate');
const { listRules, bookIdRules } = require('../validators/book-validators');

const router = express.Router();

// Browsing the catalogue needs no account: a visitor can search before
// registering. Borrowing, and any change to the catalogue, will require a
// token.
router.get('/books', listRules, validate, asyncHandler(bookController.list));
router.get('/books/:id', bookIdRules, validate, asyncHandler(bookController.getById));

module.exports = router;
