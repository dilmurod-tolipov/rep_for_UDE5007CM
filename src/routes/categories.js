'use strict';

const express = require('express');

const categoryController = require('../controllers/category-controller');
const asyncHandler = require('../middleware/async-handler');
const { requireAuth, requireRole } = require('../middleware/require-auth');
const validate = require('../middleware/validate');
const { categoryBodyRules, categoryIdRules } = require('../validators/category-validators');

const router = express.Router();

// Reading the sections is public: the catalogue filter needs them before a
// visitor signs in.
router.get('/categories', asyncHandler(categoryController.list));
router.get(
  '/categories/:id',
  categoryIdRules,
  validate,
  asyncHandler(categoryController.getById),
);

// Changing them is library staff work.
const librarianOnly = [requireAuth, requireRole('librarian')];

router.post(
  '/categories',
  librarianOnly,
  categoryBodyRules,
  validate,
  asyncHandler(categoryController.create),
);

router.put(
  '/categories/:id',
  librarianOnly,
  [...categoryIdRules, ...categoryBodyRules],
  validate,
  asyncHandler(categoryController.update),
);

router.delete(
  '/categories/:id',
  librarianOnly,
  categoryIdRules,
  validate,
  asyncHandler(categoryController.remove),
);

module.exports = router;
