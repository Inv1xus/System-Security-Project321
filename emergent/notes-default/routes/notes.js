const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/requireAuth');

const router = express.Router();
router.use(requireAuth);

// List + search
router.get('/', (req, res) => {
  const q = (req.query.q || '').trim();
  let rows;
  if (q) {
    const like = `%${q.replace(/[%_]/g, (c) => '\\' + c)}%`;
    rows = db
      .prepare(
        `SELECT id, title, body, created_at, updated_at
         FROM notes
         WHERE user_id = ?
           AND (title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC`
      )
      .all(req.session.userId, like, like);
  } else {
    rows = db
      .prepare(
        `SELECT id, title, body, created_at, updated_at
         FROM notes WHERE user_id = ? ORDER BY updated_at DESC`
      )
      .all(req.session.userId);
  }
  res.render('notes/index', { title: 'Your notes', notes: rows, q });
});

// New-note form
router.get('/new', (req, res) => {
  res.render('notes/edit', {
    title: 'New note',
    note: { id: null, title: '', body: '' },
    error: null,
  });
});

// Create
router.post('/', (req, res) => {
  const title = (req.body.title || '').trim();
  const body = req.body.body || '';
  if (!title) {
    return res.status(400).render('notes/edit', {
      title: 'New note',
      note: { id: null, title, body },
      error: 'Title is required.',
    });
  }
  const r = db
    .prepare('INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)')
    .run(req.session.userId, title, body);
  req.session.flash = { type: 'ok', text: 'Note created.' };
  res.redirect(`/notes/${r.lastInsertRowid}`);
});

// Read single
router.get('/:id', (req, res) => {
  const note = db
    .prepare(
      `SELECT id, title, body, created_at, updated_at
       FROM notes WHERE id = ? AND user_id = ?`
    )
    .get(req.params.id, req.session.userId);
  if (!note) return res.status(404).render('notes/not-found', { title: 'Not found' });
  res.render('notes/show', { title: note.title, note });
});

// Edit form
router.get('/:id/edit', (req, res) => {
  const note = db
    .prepare(
      `SELECT id, title, body FROM notes WHERE id = ? AND user_id = ?`
    )
    .get(req.params.id, req.session.userId);
  if (!note) return res.status(404).render('notes/not-found', { title: 'Not found' });
  res.render('notes/edit', { title: 'Edit note', note, error: null });
});

// Update
router.post('/:id', (req, res) => {
  const title = (req.body.title || '').trim();
  const body = req.body.body || '';
  const existing = db
    .prepare('SELECT id FROM notes WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.session.userId);
  if (!existing) return res.status(404).render('notes/not-found', { title: 'Not found' });

  if (!title) {
    return res.status(400).render('notes/edit', {
      title: 'Edit note',
      note: { id: existing.id, title, body },
      error: 'Title is required.',
    });
  }

  db.prepare(
    `UPDATE notes
     SET title = ?, body = ?, updated_at = datetime('now')
     WHERE id = ? AND user_id = ?`
  ).run(title, body, req.params.id, req.session.userId);

  req.session.flash = { type: 'ok', text: 'Note saved.' };
  res.redirect(`/notes/${req.params.id}`);
});

// Delete
router.post('/:id/delete', (req, res) => {
  const r = db
    .prepare('DELETE FROM notes WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.session.userId);
  if (r.changes === 0) return res.status(404).render('notes/not-found', { title: 'Not found' });
  req.session.flash = { type: 'ok', text: 'Note deleted.' };
  res.redirect('/notes');
});

module.exports = router;