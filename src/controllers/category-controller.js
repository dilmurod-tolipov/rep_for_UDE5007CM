'use strict';

const db = require('../db');
const auditRepository = require('../repositories/audit-repository');
const categoryRepository = require('../repositories/category-repository');
const AppError = require('../utils/app-error');

/**
 * GET /api/categories
 *
 * Public. Every category with the number of books filed under it, which the
 * catalogue filter and the librarian dashboard both display.
 */
async function list(req, res) {
  const categories = await categoryRepository.findAll();
  res.status(200).json({ categories });
}

/**
 * GET /api/categories/:id
 * Public. 200 with { category }, or 404.
 */
async function getById(req, res) {
  const category = await categoryRepository.findById(req.params.id);

  if (!category) {
    throw AppError.notFound('No category was found with that id.');
  }

  res.status(200).json({ category });
}

/**
 * POST /api/categories  (librarian only)
 * 201 Created | 409 name already used | 422 validation
 */
async function create(req, res) {
  await assertNameIsFree(req.body.name);

  let category;
  try {
    category = await categoryRepository.create(req.body);
  } catch (error) {
    throw translateWriteError(error, req.body.name);
  }

  await auditRepository.record({
    userId: req.user.id,
    action: 'category.create',
    entity: 'category',
    entityId: category.id,
    details: { name: category.name },
  });

  res.status(201).json({ category });
}

/**
 * PUT /api/categories/:id  (librarian only)
 * 200 OK | 404 unknown | 409 name already used | 422 validation
 */
async function update(req, res) {
  const id = req.params.id;

  await assertNameIsFree(req.body.name, id);

  let category;
  try {
    category = await categoryRepository.update(id, req.body);
  } catch (error) {
    throw translateWriteError(error, req.body.name);
  }

  if (!category) {
    throw AppError.notFound('No category was found with that id.');
  }

  await auditRepository.record({
    userId: req.user.id,
    action: 'category.update',
    entity: 'category',
    entityId: id,
    details: { name: category.name },
  });

  res.status(200).json({ category });
}

/**
 * DELETE /api/categories/:id  (librarian only)
 *
 * A category that still has books cannot be deleted: every book must belong to
 * a section, and books.category_id is ON DELETE RESTRICT, so the database
 * would refuse it anyway. The endpoint checks first and says how many books
 * stand in the way, which is more useful than a constraint error. Moving those
 * books to another category first is the intended workflow.
 *
 * 204 No Content | 404 unknown | 409 category still in use
 */
async function remove(req, res) {
  const id = req.params.id;

  await db.withTransaction(async (client) => {
    // Lock the row so a book cannot be filed under this category between the
    // count below and the delete.
    const existing = await client.query('SELECT id, name FROM categories WHERE id = $1 FOR UPDATE', [
      id,
    ]);

    if (existing.rows.length === 0) {
      throw AppError.notFound('No category was found with that id.');
    }

    const books = await categoryRepository.bookCount(id, client);

    if (books > 0) {
      throw AppError.conflict(
        `This category still contains ${books} ${books === 1 ? 'book' : 'books'}. ` +
          'Move them to another category before deleting it.',
      );
    }

    await categoryRepository.remove(id, client);

    await auditRepository.record(
      {
        userId: req.user.id,
        action: 'category.delete',
        entity: 'category',
        entityId: id,
        details: { name: existing.rows[0].name },
      },
      client,
    );
  });

  res.status(204).end();
}

/** 409 with the clashing name rather than a bare constraint violation. */
async function assertNameIsFree(name, exceptId = null) {
  const clash = await categoryRepository.findByName(name, exceptId);

  if (clash) {
    throw AppError.conflict(`A category named "${clash.name}" already exists.`);
  }
}

function translateWriteError(error, name) {
  if (error.code === '23505') {
    return AppError.conflict(`A category named "${name}" already exists.`);
  }

  return error;
}

module.exports = { list, getById, create, update, remove };
