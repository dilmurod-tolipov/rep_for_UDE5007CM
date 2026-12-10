'use strict';

const config = require('../config/env');
const db = require('../db');
const auditRepository = require('../repositories/audit-repository');
const bookRepository = require('../repositories/book-repository');
const loanRepository = require('../repositories/loan-repository');
const userRepository = require('../repositories/user-repository');
const loanPolicy = require('../services/loan-policy');
const AppError = require('../utils/app-error');

/**
 * POST /api/loans
 *
 * Takes a copy off the shelf. Body: { bookId } for a member borrowing for
 * themselves, { bookId, userId } for a librarian issuing at the desk.
 *
 * The whole operation is one transaction, because two tables change together:
 * a loan row appears and the book loses an available copy. If either half
 * failed on its own the catalogue would be lying about its shelves.
 *
 * 201 Created | 404 unknown book | 409 policy or availability refusal
 */
async function borrow(req, res) {
  const { bookId } = req.body;

  // A librarian is issuing to someone else; a member is borrowing for
  // themselves. Everything below is the same transaction either way, but the
  // refusals have to name the right person, because "you have 2 overdue
  // items" is wrong and confusing when read by the librarian at the desk.
  const onBehalf = req.user.role === 'librarian';
  const userId = onBehalf ? req.body.userId : req.user.id;

  let borrower = req.user;

  if (onBehalf) {
    borrower = await userRepository.findById(userId);

    if (!borrower) {
      throw AppError.notFound('No member was found with that id.');
    }

    if (borrower.role === 'librarian') {
      throw AppError.conflict(
        'Library staff do not borrow on their own ticket. Issue this to a member instead.',
      );
    }

    if (!borrower.is_active) {
      throw AppError.conflict(
        `${borrower.full_name}'s account is suspended, so nothing can be issued to it.`,
      );
    }
  }

  const who = onBehalf ? borrower.full_name : 'You';
  const has = onBehalf ? 'has' : 'have';

  const loan = await db.withTransaction(async (client) => {
    // Lock the book row first. Availability is read and then written, so
    // without the lock two members could both see the last copy as free and
    // both borrow it - the classic lost update.
    const book = await bookRepository.lockForUpdate(bookId, client);

    if (!book) {
      throw AppError.notFound('No book was found with that id.');
    }

    const existing = await loanRepository.findOpenForBook(userId, bookId, client);
    if (existing) {
      throw AppError.conflict(`${who} already ${has} this title on loan.`);
    }

    const { open_loans: openLoans, overdue_loans: overdueLoans } =
      await loanRepository.activeSummary(userId, client);

    if (overdueLoans > 0) {
      throw AppError.conflict(
        `${who} ${has} ${overdueLoans} overdue ${overdueLoans === 1 ? 'item' : 'items'}. ` +
          `${onBehalf ? 'They must' : 'Please'} return ` +
          `${overdueLoans === 1 ? 'it' : 'them'} before borrowing anything else.`,
      );
    }

    if (openLoans >= config.maxActiveLoans) {
      throw AppError.conflict(
        `${who} already ${has} ${openLoans} items on loan, ` +
          `which is the limit of ${config.maxActiveLoans}.`,
      );
    }

    if (book.available_copies < 1) {
      throw AppError.conflict('Every copy of this title is currently on loan.');
    }

    const dueAt = loanPolicy.dueDate();

    let loanId;
    try {
      loanId = await loanRepository.create({ userId, bookId, dueAt }, client);
    } catch (error) {
      // The partial unique index is the real guarantee behind the check above,
      // and it is what would catch two simultaneous requests from one member.
      if (loanRepository.isDuplicateOpenLoan(error)) {
        throw AppError.conflict(`${who} already ${has} this title on loan.`);
      }
      throw error;
    }

    await client.query('UPDATE books SET available_copies = available_copies - 1 WHERE id = $1', [
      bookId,
    ]);

    await auditRepository.record(
      {
        // The actor, not the borrower: an entry reading "Layla issued this"
        // is the useful one when a loan is queried later.
        userId: req.user.id,
        action: onBehalf ? 'loan.issue' : 'loan.borrow',
        entity: 'loan',
        entityId: loanId,
        details: {
          bookId,
          dueAt: dueAt.toISOString(),
          ...(onBehalf ? { issuedTo: borrower.email } : {}),
        },
      },
      client,
    );

    return loanRepository.findById(loanId, client);
  });

  res.status(201).json({ loan, policy: loanPolicy.describe() });
}

/**
 * PATCH /api/loans/:id/return
 *
 * Returns a borrowed copy. A member may return their own loan; a librarian may
 * return any, because books come back over the desk.
 *
 * The fine is calculated at this moment from the due date, capped by policy,
 * and stored on the loan so the amount a member was charged stays on record
 * even if the policy later changes.
 *
 * 200 OK | 403 someone else's loan | 404 unknown loan | 409 already returned
 */
async function returnLoan(req, res) {
  const loanId = req.params.id;
  const actor = req.user;

  const result = await db.withTransaction(async (client) => {
    const loan = await loanRepository.lockForUpdate(loanId, client);

    if (!loan) {
      throw AppError.notFound('No loan was found with that id.');
    }

    if (loan.user_id !== actor.id && actor.role !== 'librarian') {
      throw AppError.forbidden('You can only return your own loans.');
    }

    if (loan.returned_at) {
      throw AppError.conflict('This loan has already been returned.');
    }

    // The return time comes from the database clock, not from this process.
    // borrowed_at was stamped by the server with now(), and the two clocks are
    // not guaranteed to agree: on a machine running a second or two behind the
    // database, a book returned immediately after borrowing would be recorded
    // as coming back before it went out, which loans_return_after_borrow
    // rightly refuses. Reading now() inside the transaction puts both ends of
    // the loan on one clock.
    const { rows } = await client.query('SELECT now() AS at');
    const returnedAt = rows[0].at;
    const fineCents = loanPolicy.fineCents(loan.due_at, returnedAt);
    const daysOverdue = loanPolicy.daysOverdue(loan.due_at, returnedAt);

    const closed = await loanRepository.close(loanId, { returnedAt, fineCents }, client);

    if (!closed) {
      // Another transaction closed it between the lock and the update.
      throw AppError.conflict('This loan has already been returned.');
    }

    // LEAST keeps the count within the total even if the catalogue's copy
    // count was reduced while this copy was out, which the CHECK constraint
    // would otherwise refuse.
    await client.query(
      `UPDATE books
          SET available_copies = LEAST(available_copies + 1, total_copies)
        WHERE id = $1`,
      [loan.book_id],
    );

    await auditRepository.record(
      {
        userId: actor.id,
        action: 'loan.return',
        entity: 'loan',
        entityId: loanId,
        details: { bookId: loan.book_id, daysOverdue, fineCents, byLibrarian: actor.id !== loan.user_id },
      },
      client,
    );

    return {
      loan: await loanRepository.findById(loanId, client),
      daysOverdue,
    };
  });

  res.status(200).json({
    loan: result.loan,
    daysOverdue: result.daysOverdue,
    fine: formatFine(result.loan.fineCents),
  });
}

/** Cents to a display string, so the frontend never does currency arithmetic. */
function formatFine(cents) {
  return {
    cents,
    formatted: `$${(cents / 100).toFixed(2)}`,
  };
}

/**
 * GET /api/loans/my   (any signed-in user)
 *
 * The signed-in member's borrowing history, newest first, with a summary for
 * their dashboard. The member id comes from the token, so one member cannot
 * read another's history by changing a parameter.
 *
 *   status    open | returned | overdue | all   (default all)
 *   sort      borrowed | due | returned | title | member
 *   order     asc | desc                        (default desc)
 *   page, pageSize
 */
async function listMine(req, res) {
  const page = req.query.page || 1;
  const pageSize = req.query.pageSize || 10;

  const [{ loans, total }, summary] = await Promise.all([
    loanRepository.search({
      userId: req.user.id,
      status: req.query.status,
      sort: req.query.sort,
      order: req.query.order,
      page,
      pageSize,
    }),
    loanRepository.summary(req.user.id),
  ]);

  res.status(200).json({
    loans,
    summary: withFormattedTotals(summary),
    pagination: paginate(page, pageSize, total),
    policy: loanPolicy.describe(),
  });
}

/**
 * GET /api/loans   (librarian only)
 *
 * Every loan in the library, for the staff dashboard and the overdue report.
 * Adds filters a member's own view does not need: by member, by title, and a
 * free-text search over member name, email and book title.
 */
async function listAll(req, res) {
  const page = req.query.page || 1;
  const pageSize = req.query.pageSize || 10;

  const [{ loans, total }, summary] = await Promise.all([
    loanRepository.search({
      userId: req.query.userId,
      bookId: req.query.bookId,
      status: req.query.status,
      search: req.query.q,
      sort: req.query.sort,
      order: req.query.order,
      page,
      pageSize,
    }),
    loanRepository.summary(req.query.userId),
  ]);

  res.status(200).json({
    loans,
    summary: withFormattedTotals(summary),
    pagination: paginate(page, pageSize, total),
    policy: loanPolicy.describe(),
  });
}

/**
 * GET /api/loans/:id
 *
 * One loan. A member may read their own; a librarian may read any.
 */
async function getById(req, res) {
  const loan = await loanRepository.findById(req.params.id);

  if (!loan) {
    throw AppError.notFound('No loan was found with that id.');
  }

  if (loan.member.id !== req.user.id && req.user.role !== 'librarian') {
    throw AppError.forbidden('You can only view your own loans.');
  }

  res.status(200).json({ loan, policy: loanPolicy.describe() });
}

/** Adds display strings to the money in a summary. */
function withFormattedTotals(summary) {
  return {
    ...summary,
    finesCharged: formatFine(summary.finesChargedCents),
    finesAccruing: formatFine(summary.finesAccruingCents),
  };
}

function paginate(page, pageSize, total) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    hasNext: page * pageSize < total,
    hasPrevious: page > 1,
  };
}

module.exports = { borrow, returnLoan, listMine, listAll, getById, formatFine };
