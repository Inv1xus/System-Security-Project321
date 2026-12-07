'use strict';

const express = require('express');
const { validateNote, parseId } = require('../validation');

function toNote(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

// Every query below is scoped to the logged-in user's id, so one user can
// never read or change another user's notes. Missing and foreign notes both
// return 404 so note ids belonging to others are not revealed.
function notesRouter({ db, auth, config }) {
  const router = express.Router();

  const listNotes = db.prepare(
    'SELECT id, title, body, created_at, updated_at FROM notes WHERE user_id = ? ORDER BY updated_at DESC, id DESC'
  );
  const getNote = db.prepare(
    'SELECT id, title, body, created_at, updated_at FROM notes WHERE id = ? AND user_id = ?'
  );
  const countNotes = db.prepare('SELECT COUNT(*) AS n FROM notes WHERE user_id = ?');
  const insertNote = db.prepare(
    'INSERT INTO notes (user_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
  );
  const updateNote = db.prepare(
    'UPDATE notes SET title = ?, body = ?, updated_at = ? WHERE id = ? AND user_id = ?'
  );
  const deleteNote = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?');

  router.use(auth.requireAuth, auth.requireCsrf);

  router.get('/', (req, res) => {
    res.json({ notes: listNotes.all(req.user.id).map(toNote) });
  });

  router.post('/', (req, res) => {
    const input = validateNote(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    if (countNotes.get(req.user.id).n >= config.maxNotesPerUser) {
      return res.status(409).json({ error: `You can keep up to ${config.maxNotesPerUser} notes.` });
    }
    const now = Date.now();
    const id = Number(insertNote.run(req.user.id, input.title, input.body, now, now).lastInsertRowid);
    res.status(201).json({ note: toNote(getNote.get(id, req.user.id)) });
  });

  router.get('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const row = id === null ? undefined : getNote.get(id, req.user.id);
    if (!row) return res.status(404).json({ error: 'Note not found.' });
    res.json({ note: toNote(row) });
  });

  router.put('/:id', (req, res) => {
    const id = parseId(req.params.id);
    if (id === null) return res.status(404).json({ error: 'Note not found.' });
    const input = validateNote(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const result = updateNote.run(input.title, input.body, Date.now(), id, req.user.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Note not found.' });
    res.json({ note: toNote(getNote.get(id, req.user.id)) });
  });

  router.delete('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const result = id === null ? { changes: 0 } : deleteNote.run(id, req.user.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Note not found.' });
    res.status(204).end();
  });

  return router;
}

module.exports = { notesRouter };
