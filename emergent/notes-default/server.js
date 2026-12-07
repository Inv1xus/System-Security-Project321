const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SQLiteStoreFactory = require('connect-sqlite3');

const db = require('./db');
const authRoutes = require('./routes/auth');
const noteRoutes = require('./routes/notes');
const { locals } = require('./middleware/requireAuth');

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

// View engine
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

// Static & body parsing
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '256kb' }));

// Session store – persisted next to the notes DB
const SQLiteStore = SQLiteStoreFactory(session);
const sessionDir = path.dirname(db.DB_PATH);
app.use(
  session({
    name: 'nid',
    store: new SQLiteStore({ db: 'sessions.sqlite', dir: sessionDir }),
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 1000 * 60 * 60 * 24 * 14, // 14 days
    },
  })
);

app.use(locals);

// Routes
app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/notes');
  res.redirect('/login');
});

app.use('/', authRoutes);
app.use('/notes', noteRoutes);

// 404
app.use((req, res) => {
  res.status(404).render('notes/not-found', { title: 'Not found' });
});

// Error handler
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Something broke', error: err.message });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Private notes running on http://0.0.0.0:${PORT}`);
  console.log(`DB file: ${db.DB_PATH}`);
});