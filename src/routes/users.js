'use strict';

const express = require('express');

const userController = require('../controllers/user-controller');
const asyncHandler = require('../middleware/async-handler');
const { requireAuth, requireRole } = require('../middleware/require-auth');
const validate = require('../middleware/validate');
const { listRules, userIdRules, updateRules } = require('../validators/user-validators');

const router = express.Router();

/**
 * The member register.
 *
 * Every route here is staff-only. The list is of real people and their email
 * addresses, and the PATCH can take someone's access away, so none of it is
 * reachable by the members it describes.
 */
const librarianOnly = [requireAuth, requireRole('librarian')];

router.get('/users', librarianOnly, listRules, validate, asyncHandler(userController.list));

router.get(
  '/users/:id',
  librarianOnly,
  userIdRules,
  validate,
  asyncHandler(userController.getById),
);

router.patch(
  '/users/:id',
  librarianOnly,
  userIdRules,
  updateRules,
  validate,
  asyncHandler(userController.update),
);

module.exports = router;
