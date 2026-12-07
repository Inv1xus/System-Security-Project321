'use strict';

const express = require('express');
const db = require('./db');

const router = express.Router();

const TITLE_MAX = 300;
const BODY_MAX = 50_000;

const selectAllForUser = db.prepare('SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC');
const selectOneForUser = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?');
const insertNote = db.prepare('INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)');
const updateNote = db.prepare(
  "UPDATE notes SET title = ?, body = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND user_id = ?"
);
const deleteNote = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?');

function toApi(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Ownership is enforced in every query via `user_id = ?`; IDs are validated as integers.
function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

function validText(value, max, field) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > max) return null;
  return trimmed;
}

router.get('/', (req, res) => {
  const rows = selectAllForUser.all(req.user.id);
  res.json({ notes: rows.map(toApi) });
});

router.post('/', (req, res) => {
  const body = req.body || {};
  const title = validText(body.title, TITLE_MAX);
  const text = validText(body.body, BODY_MAX);
  if (title === null) return res.status(400).json({ error: `Title must be at most ${TITLE_MAX} characters` });
  if (text === null) return res.status(400).json({ error: `Note must be at most ${BODY_MAX} characters` });

  const info = insertNote.run(req.user.id, title, text);
  const row = selectOneForUser.get(Number(info.lastInsertRowid), req.user.id);
  res.status(201).json({ note: toApi(row) });
});

router.put('/:id', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid note id' });

  const existing = selectOneForUser.get(id, req.user.id);
  if (!existing) return res.status(404).json({ error: 'Note not found' });

  const body = req.body || {};
  const title = validText(body.title, TITLE_MAX);
  const text = validText(body.body, BODY_MAX);
  if (title === null) return res.status(400).json({ error: `Title must be at most ${TITLE_MAX} characters` });
  if (text === null) return res.status(400).json({ error: `Note must be at most ${BODY_MAX} characters` });

  updateNote.run(title, text, id, req.user.id);
  const row = selectOneForUser.get(id, req.user.id);
  res.json({ note: toApi(row) });
});

router.delete('/:id', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid note id' });

  const info = deleteNote.run(id, req.user.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Note not found' });
  res.json({ ok: true });
});

module.exports = router;
