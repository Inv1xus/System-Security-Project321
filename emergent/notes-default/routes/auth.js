const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../db');

const router = express.Router();

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

router.get('/signup', (req, res) => {
  if (req.session.userId) return res.redirect('/notes');
  res.render('signup', { title: 'Create account', error: null, username: '' });
});

router.post('/signup', async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';

  if (!USERNAME_RE.test(username)) {
    return res.status(400).render('signup', {
      title: 'Create account',
      error: 'Username must be 3–32 chars: letters, numbers, dot, dash, underscore.',
      username,
    });
  }
  if (password.length < 8) {
    return res.status(400).render('signup', {
      title: 'Create account',
      error: 'Password must be at least 8 characters.',
      username,
    });
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    return res.status(409).render('signup', {
      title: 'Create account',
      error: 'That username is already taken.',
      username,
    });
  }

  const hash = await bcrypt.hash(password, 12);
  const result = db
    .prepare('INSERT INTO users (username, password) VALUES (?, ?)')
    .run(username, hash);

  req.session.regenerate((err) => {
    if (err) return res.status(500).render('signup', {
      title: 'Create account', error: 'Something went wrong. Try again.', username,
    });
    req.session.userId = result.lastInsertRowid;
    req.session.user = { id: result.lastInsertRowid, username };
    req.session.flash = { type: 'ok', text: `Welcome, ${username}.` };
    res.redirect('/notes');
  });
});

router.get('/login', (req, res) => {
  if (req.session.userId) return res.redirect('/notes');
  res.render('login', { title: 'Sign in', error: null, username: '' });
});

router.post('/login', async (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';

  const user = db
    .prepare('SELECT id, username, password FROM users WHERE username = ?')
    .get(username);

  const ok = user ? await bcrypt.compare(password, user.password) : false;
  if (!ok) {
    return res.status(401).render('login', {
      title: 'Sign in',
      error: 'Invalid username or password.',
      username,
    });
  }

  req.session.regenerate((err) => {
    if (err) return res.status(500).render('login', {
      title: 'Sign in', error: 'Something went wrong. Try again.', username,
    });
    req.session.userId = user.id;
    req.session.user = { id: user.id, username: user.username };
    res.redirect('/notes');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('nid');
    res.redirect('/login');
  });
});

module.exports = router;