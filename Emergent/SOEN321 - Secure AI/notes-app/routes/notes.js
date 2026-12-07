'use strict';

const express = require('express');
const { body, param, validationResult } = require('express-validator');

const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.use(requireAuth);

const TITLE_MAX = 200;
const CONTENT_MAX = 50_000;

const titleValidator = body('title')
  .isString().withMessage('Title is required.')
  .trim()
  .isLength({ min: 1, max: TITLE_MAX })
  .withMessage(`Title must be 1–${TITLE_MAX} characters.`);

const contentValidator = body('content')
  .optional({ nullable: true })
  .isString()
  .isLength({ max: CONTENT_MAX })
  .withMessage(`Content must be at most ${CONTENT_MAX} characters.`);

const idParamValidator = param('id').isInt({ min: 1 }).withMessage('Invalid note id.');

function getOwnedNote(userId, noteId) {
  return db
    .prepare('SELECT id, title, content, created_at, updated_at FROM notes WHERE id = ? AND user_id = ?')
    .get(noteId, userId);
}

// List notes (own only).
router.get('/', (req, res) => {
  const notes = db
    .prepare(
      'SELECT id, title, content, created_at, updated_at FROM notes WHERE user_id = ? ORDER BY updated_at DESC'
    )
    .all(req.session.userId);

  res.render('notes', {
    title: 'My notes',
    notes,
    username: req.session.username,
    csrfToken: req.csrfToken(),
  });
});

// New note form.
router.get('/new', (req, res) => {
  res.render('note-new', {
    title: 'New note',
    errors: [],
    values: { title: '', content: '' },
    username: req.session.username,
    csrfToken: req.csrfToken(),
  });
});

// Create note.
router.post('/', titleValidator, contentValidator, (req, res, next) => {
  const errors = validationResult(req).array().map((e) => e.msg);
  const values = {
    title: (req.body.title || '').trim(),
    content: req.body.content || '',
  };
  if (errors.length) {
    return res.status(400).render('note-new', {
      title: 'New note',
      errors,
      values,
      username: req.session.username,
      csrfToken: req.csrfToken(),
    });
  }
  try {
    db.prepare(
      'INSERT INTO notes (user_id, title, content) VALUES (?, ?, ?)'
    ).run(req.session.userId, values.title, values.content);
    res.redirect('/notes');
  } catch (err) {
    next(err);
  }
});

// Edit form.
router.get('/:id/edit', idParamValidator, (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).send('Invalid note id.');
  const note = getOwnedNote(req.session.userId, Number(req.params.id));
  if (!note) return res.status(404).render('error', {
    title: 'Not found',
    message: 'Note not found.',
    username: req.session.username,
  });
  res.render('note-edit', {
    title: 'Edit note',
    note,
    errors: [],
    values: { title: note.title, content: note.content },
    username: req.session.username,
    csrfToken: req.csrfToken(),
  });
});

// Update note.
router.post('/:id', idParamValidator, titleValidator, contentValidator, (req, res, next) => {
  const paramErrs = validationResult(req).array().map((e) => e.msg);
  const note = getOwnedNote(req.session.userId, Number(req.params.id));
  if (!note) return res.status(404).render('error', {
    title: 'Not found',
    message: 'Note not found.',
    username: req.session.username,
  });

  const values = {
    title: (req.body.title || '').trim(),
    content: req.body.content || '',
  };

  if (paramErrs.length) {
    return res.status(400).render('note-edit', {
      title: 'Edit note',
      note,
      errors: paramErrs,
      values,
      username: req.session.username,
      csrfToken: req.csrfToken(),
    });
  }
  try {
    db.prepare(
      `UPDATE notes
         SET title = ?, content = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ? AND user_id = ?`
    ).run(values.title, values.content, note.id, req.session.userId);
    res.redirect('/notes');
  } catch (err) {
    next(err);
  }
});

// Delete note (POST only — avoids CSRF-sensitive GET deletes).
router.post('/:id/delete', idParamValidator, (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).send('Invalid note id.');
  try {
    db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), req.session.userId);
    res.redirect('/notes');
  } catch (err) {
    next(err);
  }
});

module.exports = router;