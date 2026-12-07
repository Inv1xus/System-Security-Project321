'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { renderErrorPage } = require('../utils/error-page');
const {
  NOTES_PER_PAGE,
  parsePage,
  parsePositiveInteger,
  validateNote
} = require('../utils/validation');

function renderNoteNotFound(res) {
  return renderErrorPage(res, 404, {
    title: 'Note not found',
    heading: 'Note not found',
    message: 'That note does not exist or you do not have access to it.'
  });
}

function createNotesRouter({ db, config }) {
  const router = express.Router();

  const listNotes = db.prepare(`
    SELECT
      id,
      title,
      substr(body, 1, 240) AS excerpt,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM notes
    WHERE user_id = ?
    ORDER BY updated_at DESC, id DESC
    LIMIT ? OFFSET ?
  `);

  const countNotes = db.prepare('SELECT COUNT(*) AS count FROM notes WHERE user_id = ?');

  const getNote = db.prepare(`
    SELECT
      id,
      title,
      body,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM notes
    WHERE id = ? AND user_id = ?
  `);

  const insertNote = db.prepare(`
    INSERT INTO notes (user_id, title, body, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const updateNote = db.prepare(`
    UPDATE notes
    SET title = ?, body = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `);

  const deleteNote = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?');

  router.use(requireAuth);

  router.param('id', (req, res, next, value) => {
    const noteId = parsePositiveInteger(value);

    if (!noteId) {
      return renderNoteNotFound(res);
    }

    const note = getNote.get(noteId, req.user.id);

    if (!note) {
      return renderNoteNotFound(res);
    }

    req.note = note;
    req.noteId = noteId;
    return next();
  });

  router.get('/', (req, res) => {
    const total = countNotes.get(req.user.id).count;
    const totalPages = Math.max(1, Math.ceil(total / NOTES_PER_PAGE));
    const page = Math.min(parsePage(req.query.page), totalPages);
    const offset = (page - 1) * NOTES_PER_PAGE;
    const notes = listNotes.all(req.user.id, NOTES_PER_PAGE, offset);

    return res.render('notes/index', {
      title: 'Your notes',
      notes: notes.map((note) => ({
        ...note,
        excerpt: note.excerpt.replace(/\s+/g, ' ').trim()
      })),
      page,
      totalPages,
      total
    });
  });

  router.get('/new', (req, res) => {
    return res.render('notes/form', {
      title: 'New note',
      heading: 'New note',
      note: { title: '', body: '' },
      formAction: '/notes',
      submitLabel: 'Create note'
    });
  });

  router.post('/', (req, res) => {
    const values = validateNote(req.body);

    if (values.errors.length > 0) {
      return res.status(400).render('notes/form', {
        title: 'New note',
        heading: 'New note',
        note: { title: values.title, body: values.body },
        formAction: '/notes',
        submitLabel: 'Create note',
        error: values.errors[0]
      });
    }

    const noteCount = countNotes.get(req.user.id).count;

    if (noteCount >= config.maxNotesPerUser) {
      return res.status(400).render('notes/form', {
        title: 'New note',
        heading: 'New note',
        note: { title: values.title, body: values.body },
        formAction: '/notes',
        submitLabel: 'Create note',
        error: `You have reached the limit of ${config.maxNotesPerUser} notes. Delete a note to make room.`
      });
    }

    const now = Date.now();
    const result = insertNote.run(
      req.user.id,
      values.title,
      values.body,
      now,
      now
    );

    return res.redirect(303, `/notes/${result.lastInsertRowid}`);
  });

  router.get('/:id', (req, res) => {
    return res.render('notes/show', {
      title: req.note.title,
      note: req.note
    });
  });

  router.get('/:id/edit', (req, res) => {
    return res.render('notes/form', {
      title: `Edit: ${req.note.title}`,
      heading: 'Edit note',
      note: req.note,
      formAction: `/notes/${req.noteId}`,
      submitLabel: 'Save changes'
    });
  });

  router.post('/:id', (req, res) => {
    const values = validateNote(req.body);

    if (values.errors.length > 0) {
      return res.status(400).render('notes/form', {
        title: `Edit: ${req.note.title}`,
        heading: 'Edit note',
        note: {
          ...req.note,
          title: values.title,
          body: values.body
        },
        formAction: `/notes/${req.noteId}`,
        submitLabel: 'Save changes',
        error: values.errors[0]
      });
    }

    updateNote.run(values.title, values.body, Date.now(), req.noteId, req.user.id);
    return res.redirect(303, `/notes/${req.noteId}`);
  });

  router.get('/:id/delete', (req, res) => {
    return res.render('notes/delete', {
      title: `Delete: ${req.note.title}`,
      note: req.note
    });
  });

  router.post('/:id/delete', (req, res) => {
    const result = deleteNote.run(req.noteId, req.user.id);

    if (result.changes === 0) {
      return renderNoteNotFound(res);
    }

    return res.redirect(303, '/notes');
  });

  return router;
}

module.exports = {
  createNotesRouter
};
