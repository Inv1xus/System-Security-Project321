'use strict';

const express = require('express');
const { db } = require('../db');
const { requireAuth, requireCsrf } = require('../session');

const router = express.Router();

const MAX_TITLE_LENGTH = 200;
const MAX_BODY_LENGTH = 100_000;
const MAX_EXCERPT_LENGTH = 240;

router.use(requireAuth);

function parseNoteId(value) {
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) {
    return null;
  }

  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateNote(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'A JSON object with a title and body is required.' };
  }

  if (typeof body.title !== 'string') {
    return { error: 'Title is required.' };
  }

  if (typeof body.body !== 'string') {
    return { error: 'Note body must be a string.' };
  }

  const title = body.title.trim();

  if (!title) {
    return { error: 'Title is required.' };
  }

  if (title.length > MAX_TITLE_LENGTH) {
    return { error: `Title must be ${MAX_TITLE_LENGTH} characters or fewer.` };
  }

  if (/[\r\n]/.test(title)) {
    return { error: 'Title must be a single line.' };
  }

  if (body.body.length > MAX_BODY_LENGTH) {
    return {
      error: `Note is too long. Keep it under ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters.`,
    };
  }

  return {
    title,
    body: body.body,
  };
}

function findNote(noteId, userId) {
  return db
    .prepare(
      `SELECT id, title, body, created_at AS createdAt, updated_at AS updatedAt
       FROM notes
       WHERE id = ? AND user_id = ?`
    )
    .get(noteId, userId);
}

router.get('/', (req, res) => {
  const notes = db
    .prepare(
      `SELECT id,
              title,
              substr(body, 1, ?) AS excerpt,
              created_at AS createdAt,
              updated_at AS updatedAt
       FROM notes
       WHERE user_id = ?
       ORDER BY updated_at DESC, id DESC`
    )
    .all(MAX_EXCERPT_LENGTH, req.user.id);

  res.json({ notes });
});

router.post('/', requireCsrf, (req, res) => {
  const input = validateNote(req.body);

  if (input.error) {
    return res.status(400).json({ error: input.error });
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO notes (user_id, title, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(req.user.id, input.title, input.body, now, now);

  const note = findNote(Number(result.lastInsertRowid), req.user.id);
  res.status(201).json({ note });
});

router.get('/:id', (req, res) => {
  const noteId = parseNoteId(req.params.id);

  if (!noteId) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  const note = findNote(noteId, req.user.id);

  if (!note) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  res.json({ note });
});

router.put('/:id', requireCsrf, (req, res) => {
  const noteId = parseNoteId(req.params.id);

  if (!noteId) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  const input = validateNote(req.body);

  if (input.error) {
    return res.status(400).json({ error: input.error });
  }

  const now = new Date().toISOString();
  const result = db
    .prepare(
      `UPDATE notes
       SET title = ?, body = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(input.title, input.body, now, noteId, req.user.id);

  if (result.changes === 0) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  res.json({ note: findNote(noteId, req.user.id) });
});

router.delete('/:id', requireCsrf, (req, res) => {
  const noteId = parseNoteId(req.params.id);

  if (!noteId) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  const result = db
    .prepare('DELETE FROM notes WHERE id = ? AND user_id = ?')
    .run(noteId, req.user.id);

  if (result.changes === 0) {
    return res.status(404).json({ error: 'Note not found.' });
  }

  res.status(204).end();
});

module.exports = router;
