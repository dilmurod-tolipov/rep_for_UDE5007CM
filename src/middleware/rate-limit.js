'use strict';

const rateLimit = require('express-rate-limit');

const config = require('../config/env');

/**
 * Rate limiting.
 *
 * Two tiers, both keyed on the client IP. The general limiter protects the API
 * from being hammered; the much tighter auth limiter makes online password
 * guessing impractical. bcrypt already makes each attempt expensive, but
 * without a limit an attacker can still run attempts in parallel for as long
 * as they like.
 *
 * The limit is expressed in the API's own error shape so the frontend can show
 * it like any other failure, and the standard RateLimit-* headers are sent so
 * a client can see its remaining budget.
 *
 * A limitation worth stating plainly: the counters live in the memory of the
 * process holding them. On a host that runs one long-lived process this is
 * exactly the limit configured. On a serverless host such as Vercel, where
 * the platform may run several instances of the function at once, each
 * instance counts separately, so a determined attacker spread across
 * instances gets more attempts than the number here suggests. The limiter is
 * therefore one layer rather than the whole defence: bcrypt at cost 12 keeps
 * every individual attempt expensive, the login response does not reveal
 * whether an address is registered, and the password policy is enforced on
 * the server. Making the limit exact across instances would mean keeping the
 * counters in PostgreSQL, at the cost of a write on every request.
 */

const windowMs = config.rateLimitWindowMinutes * 60 * 1000;

function limitHandler(message) {
  return (req, res) => {
    res.status(429).json({ error: { message, code: 'RATE_LIMITED' } });
  };
}

const apiLimiter = rateLimit({
  windowMs,
  limit: config.rateLimitApiMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limitHandler('Too many requests. Please slow down and try again shortly.'),
});

const authLimiter = rateLimit({
  windowMs,
  limit: config.rateLimitAuthMax,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // A successful sign-in does not count towards the limit, so a legitimate
  // user who simply logs in often is never locked out; only failures count.
  skipSuccessfulRequests: true,
  handler: limitHandler(
    'Too many sign-in attempts from this address. Please wait a few minutes and try again.',
  ),
});

module.exports = { apiLimiter, authLimiter };
