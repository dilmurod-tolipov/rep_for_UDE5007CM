'use strict';

const express = require('express');

const loanController = require('../controllers/loan-controller');
const asyncHandler = require('../middleware/async-handler');
const { requireAuth } = require('../middleware/require-auth');
const validate = require('../middleware/validate');
const { borrowRules, loanIdRules } = require('../validators/loan-validators');

const router = express.Router();

// Every loan route needs an account. Authorisation within them is per-record
// rather than per-role: a member may act on their own loans, a librarian on
// any, which the controller checks.
router.use('/loans', requireAuth);

router.post('/loans', borrowRules, validate, asyncHandler(loanController.borrow));

router.patch(
  '/loans/:id/return',
  loanIdRules,
  validate,
  asyncHandler(loanController.returnLoan),
);

module.exports = router;
