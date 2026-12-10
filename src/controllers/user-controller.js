'use strict';

const auditRepository = require('../repositories/audit-repository');
const loanRepository = require('../repositories/loan-repository');
const userRepository = require('../repositories/user-repository');
const AppError = require('../utils/app-error');

/** Cents to the shape the frontend formats, matching the loan endpoints. */
function money(cents) {
  return { cents, formatted: `$${(cents / 100).toFixed(2)}` };
}

/** The public view of a member row, including their borrowing position. */
function toMember(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    isActive: row.is_active,
    joinedAt: row.created_at,
    openLoans: row.open_loans,
    overdueLoans: row.overdue_loans,
    totalLoans: row.total_loans,
    finesCharged: money(row.fines_charged_cents),
  };
}

/**
 * GET /api/users   (librarian only)
 *
 * The member register: who is signed up, where they stand, and whether their
 * account is active. Staff-only, because it is a list of every account holder
 * and their email address.
 *
 * Query: q, role, status, sort, page, pageSize
 */
async function list(req, res) {
  const page = req.query.page || 1;
  const pageSize = req.query.pageSize || 20;

  const { rows, total } = await userRepository.list({
    term: req.query.q,
    role: req.query.role,
    status: req.query.status,
    sort: req.query.sort,
    page,
    pageSize,
  });

  res.json({
    members: rows.map(toMember),
    // The same shape every other list returns, so the page's shared
    // pagination renderer does not need a special case for this one.
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      hasNext: page * pageSize < total,
      hasPrevious: page > 1,
    },
  });
}

/**
 * GET /api/users/:id   (librarian only)
 *
 * One member, with their borrowing history attached, so that the desk can
 * answer "what has this person got out?" in a single request.
 */
async function getById(req, res) {
  const row = await userRepository.findWithStats(req.params.id);

  if (!row) {
    throw AppError.notFound('No member was found with that id.');
  }

  const [summary, { loans }] = await Promise.all([
    loanRepository.summary(row.id),
    loanRepository.search({
      userId: row.id,
      status: 'all',
      sort: 'borrowed',
      order: 'desc',
      page: 1,
      pageSize: 50,
    }),
  ]);

  res.json({
    member: toMember(row),
    summary: {
      ...summary,
      finesCharged: money(summary.finesChargedCents),
      finesAccruing: money(summary.finesAccruingCents),
    },
    loans,
  });
}

/**
 * PATCH /api/users/:id   (librarian only)
 *
 * Suspends, restores, or changes the role of an account. Body may carry
 * isActive, role, or both.
 *
 * Two refusals protect the system from being locked. A librarian cannot
 * suspend or demote themselves, which would end their own session mid-action;
 * and the last active librarian cannot be suspended or demoted by anyone,
 * because the result would be a library no member of staff can administer.
 */
async function update(req, res) {
  const id = req.params.id;
  const target = await userRepository.findById(id);

  if (!target) {
    throw AppError.notFound('No member was found with that id.');
  }

  const wantsSuspend = req.body.isActive === false;
  const wantsDemote = req.body.role === 'member' && target.role === 'librarian';

  if (id === req.user.id && (wantsSuspend || wantsDemote)) {
    throw AppError.conflict(
      'You cannot suspend or demote your own account. Ask another librarian to do it.',
    );
  }

  if ((wantsSuspend || wantsDemote) && target.role === 'librarian' && target.is_active) {
    const remaining = await userRepository.countActiveLibrarians();

    if (remaining <= 1) {
      throw AppError.conflict(
        'This is the only active librarian. Promote another member before changing this account.',
      );
    }
  }

  let updated = target;

  if (req.body.role !== undefined && req.body.role !== target.role) {
    updated = await userRepository.setRole(id, req.body.role);

    await auditRepository.record({
      userId: req.user.id,
      action: 'user.role',
      entity: 'user',
      entityId: id,
      details: { from: target.role, to: req.body.role, email: target.email },
    });
  }

  if (req.body.isActive !== undefined && req.body.isActive !== target.is_active) {
    updated = await userRepository.setActive(id, req.body.isActive);

    await auditRepository.record({
      userId: req.user.id,
      action: req.body.isActive ? 'user.restore' : 'user.suspend',
      entity: 'user',
      entityId: id,
      details: { email: target.email },
    });
  }

  res.json({ member: toMember(await userRepository.findWithStats(updated.id)) });
}

module.exports = { list, getById, update, toMember };
