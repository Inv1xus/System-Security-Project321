import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, initDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- password hashing (scrypt) ----

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

// ---- session helpers ----

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}

async function requireAuth(req, res, next) {
  const token = parseCookies(req).sid;
  if (!token) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  const { rows } = await db.query(
    `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1`,
    [token]
  );
  if (rows.length === 0) {
    res.status(401).json({ error: 'Not signed in' });
    return;
  }
  req.user = rows[0];
  next();
}

function publicUser(user) {
  return { id: user.id, email: user.email };
}

// ---- validation helpers ----

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateCredentials(email, password) {
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return 'Please enter a valid email address.';
  }
  if (typeof password !== 'string' || password.length < 6) {
    return 'Password must be at least 6 characters.';
  }
  return null;
}

// ---- auth routes ----

app.post('/api/signup', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = req.body?.password;
    const error = validateCredentials(email, password);
    if (error) return res.status(400).json({ error });

    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const { rows } = await db.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, hashPassword(password)]
    );
    const token = crypto.randomBytes(32).toString('hex');
    await db.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, rows[0].id]);
    setSessionCookie(res, token);
    res.status(201).json({ user: publicUser(rows[0]) });
  } catch (err) {
    console.error('signup error', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = req.body?.password;
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash)) {
      return res.status(401).json({ error: 'Incorrect email or password.' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    await db.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, rows[0].id]);
    setSessionCookie(res, token);
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    console.error('login error', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

app.post('/api/logout', async (req, res) => {
  try {
    const token = parseCookies(req).sid;
    if (token) {
      await db.query('DELETE FROM sessions WHERE token = $1', [token]);
    }
  } finally {
    clearSessionCookie(res);
  }
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

// ---- notes routes (all scoped to the signed-in user) ----

app.get('/api/notes', requireAuth, async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT id, title, content, created_at, updated_at FROM notes WHERE user_id = $1 ORDER BY updated_at DESC',
      [req.user.id]
    );
    res.json({ notes: rows });
  } catch (err) {
    console.error('list notes error', err);
    res.status(500).json({ error: 'Could not load notes.' });
  }
});

app.post('/api/notes', requireAuth, async (req, res) => {
  try {
    const title = String(req.body?.title ?? '').trim();
    const content = String(req.body?.content ?? '');
    if (!title) {
      return res.status(400).json({ error: 'A title is required.' });
    }
    if (title.length > 200) {
      return res.status(400).json({ error: 'Title must be 200 characters or fewer.' });
    }
    const { rows } = await db.query(
      'INSERT INTO notes (user_id, title, content) VALUES ($1, $2, $3) RETURNING id, title, content, created_at, updated_at',
      [req.user.id, title, content]
    );
    res.status(201).json({ note: rows[0] });
  } catch (err) {
    console.error('create note error', err);
    res.status(500).json({ error: 'Could not save the note.' });
  }
});

app.put('/api/notes/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid note id.' });
    }
    const title = String(req.body?.title ?? '').trim();
    const content = String(req.body?.content ?? '');
    if (!title) {
      return res.status(400).json({ error: 'A title is required.' });
    }
    if (title.length > 200) {
      return res.status(400).json({ error: 'Title must be 200 characters or fewer.' });
    }
    const { rows } = await db.query(
      `UPDATE notes SET title = $1, content = $2, updated_at = now()
       WHERE id = $3 AND user_id = $4
       RETURNING id, title, content, created_at, updated_at`,
      [title, content, id, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Note not found.' });
    }
    res.json({ note: rows[0] });
  } catch (err) {
    console.error('update note error', err);
    res.status(500).json({ error: 'Could not update the note.' });
  }
});

app.delete('/api/notes/:id', requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'Invalid note id.' });
    }
    const { rowCount } = await db.query('DELETE FROM notes WHERE id = $1 AND user_id = $2', [
      id,
      req.user.id,
    ]);
    if (rowCount === 0) {
      return res.status(404).json({ error: 'Note not found.' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('delete note error', err);
    res.status(500).json({ error: 'Could not delete the note.' });
  }
});

// ---- start ----

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Private Notes running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database', err);
    process.exit(1);
  });
