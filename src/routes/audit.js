'use strict';

const express = require('express');

const auditRepository = require('../repositories/audit-repository');
const asyncHandler = require('../middleware/async-handler');
const { requireAuth, requireRole } = require('../middleware/require-auth');
const validate = require('../middleware/validate');
const { query } = require('express-validator');

const router = express.Router();

/**
 * GET /api/audit   (librarian only)
 *
 * The trail of privileged actions. Every write path in the application
 * already records to audit_log; until now nothing could read it back, which
 * made the record useful for forensics but invisible to the people running
 * the library.
 */
router.get(
  '/audit',
  requireAuth,
  requireRole('librarian'),
  [
    query('limit')
      .optional()
      .isInt({ min: 1, max: 200 })
      .withMessage('limit must be between 1 and 200.')
      .toInt(),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const entries = await auditRepository.recent(req.query.limit || 50);

    res.json({
      entries: entries.map((row) => ({
        id: Number(row.id),
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        details: row.details,
        at: row.created_at,
        by: row.user_name || null,
      })),
    });
  }),
);

module.exports = router;
