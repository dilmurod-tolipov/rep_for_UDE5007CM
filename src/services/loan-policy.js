'use strict';

const config = require('../config/env');

/**
 * Library lending policy, in one place.
 *
 * These are business rules rather than technical ones, so they live apart from
 * the request handling and the SQL: a different library would lend for a
 * different period or charge a different fine, and changing that should not
 * mean editing a controller.
 */

const MS_PER_DAY = 86_400_000;

/**
 * The due date for a loan starting now.
 * @param {Date} [from]
 * @returns {Date}
 */
function dueDate(from = new Date()) {
  return new Date(from.getTime() + config.loanPeriodDays * MS_PER_DAY);
}

/**
 * Whole days a loan is past its due date, 0 when it is not overdue.
 *
 * Part of a day does not count: a book returned four hours late is not a day
 * late. The comparison is made in whole days so the fine a member is told
 * about matches the fine they are charged.
 *
 * @param {Date|string} dueAt
 * @param {Date} [at] the moment of comparison, defaults to now
 * @returns {number}
 */
function daysOverdue(dueAt, at = new Date()) {
  const due = dueAt instanceof Date ? dueAt : new Date(dueAt);
  const elapsed = at.getTime() - due.getTime();

  if (elapsed <= 0) return 0;

  return Math.floor(elapsed / MS_PER_DAY);
}

/**
 * The fine in cents for a loan returned at `at`.
 *
 * Stored and calculated in cents, never in floating-point currency: 0.1 + 0.2
 * is not 0.3 in binary floating point, and money that is one cent out is a bug
 * a library would notice. The fine is capped so an abandoned book cannot grow
 * an unbounded debt.
 *
 * @param {Date|string} dueAt
 * @param {Date} [at]
 * @returns {number} cents
 */
function fineCents(dueAt, at = new Date()) {
  const days = daysOverdue(dueAt, at);
  return Math.min(days * config.finePerDayCents, config.fineCapCents);
}

/**
 * The per-day rate and the cap, for the one place that has to express the same
 * calculation in SQL: summing what is accruing across many loans. Exposing
 * them here keeps a single source for the numbers.
 */
function ratePerDayCents() {
  return config.finePerDayCents;
}

function capCents() {
  return config.fineCapCents;
}

/** The policy as the API reports it, so the frontend can explain the rules. */
function describe() {
  return {
    loanPeriodDays: config.loanPeriodDays,
    maxActiveLoans: config.maxActiveLoans,
    finePerDayCents: config.finePerDayCents,
    fineCapCents: config.fineCapCents,
  };
}

module.exports = { dueDate, daysOverdue, fineCents, ratePerDayCents, capCents, describe, MS_PER_DAY };
