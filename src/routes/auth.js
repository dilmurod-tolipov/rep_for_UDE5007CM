'use strict';

const express = require('express');

const authController = require('../controllers/auth-controller');
const asyncHandler = require('../middleware/async-handler');
const validate = require('../middleware/validate');
const { requireAuth, optionalAuth } = require('../middleware/require-auth');
const { registerRules, loginRules } = require('../validators/auth-validators');

const router = express.Router();

// Register a new member account.
router.post('/auth/register', registerRules, validate, asyncHandler(authController.register));

// Exchange credentials for a token.
router.post('/auth/login', loginRules, validate, asyncHandler(authController.login));

// Discard the token cookie.
router.post('/auth/logout', asyncHandler(authController.logout));

// Who am I? Strict version for API clients: 401 without a valid token.
router.get('/auth/me', requireAuth, asyncHandler(authController.me));

// The frontend's page-load probe: always 200, with user null for a visitor.
router.get('/auth/session', optionalAuth, asyncHandler(authController.session));

module.exports = router;
