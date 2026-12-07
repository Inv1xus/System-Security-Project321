const crypto = require("crypto");
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const { openDatabase } = require("./db");
const { SqliteSessionStore } = require("./session-store");

const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
const BCRYPT_ROUNDS = 12;
const SESSION_COOKIE = "notes.sid";
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;
const MAX_TITLE = 200;
const MAX_BODY = 20000;
const MIN_PASSWORD = 10;
const MAX_PASSWORD_BYTES = 72;

function requireSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    console.error("SESSION_SECRET must be set to a random string of at least 32 characters.");
    process.exit(1);
  }
  return secret;
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  };
}

function clearCookieOptions() {
  const options = cookieOptions();
  delete options.maxAge;
  return options;
}

function asTrimmedString(value) {
  return typeof value === "string" ? value.trim() : null;
}

function validateUsername(username) {
  if (username == null || !USERNAME_PATTERN.test(username)) {
    return "Username must be 3–32 characters and use only letters, numbers, and underscores.";
  }
  return null;
}

function validatePassword(password) {
  if (typeof password !== "string") {
    return "Password must be a string.";
  }
  if (password.length < MIN_PASSWORD) {
    return `Password must be at least ${MIN_PASSWORD} characters.`;
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    return `Password must be at most ${MAX_PASSWORD_BYTES} bytes.`;
  }
  return null;
}

function validateNote(body) {
  const title = asTrimmedString(body && body.title);
  const noteBody = body && body.body;
  if (title == null || title.length < 1 || title.length > MAX_TITLE) {
    return { error: `Title is required and must be at most ${MAX_TITLE} characters.` };
  }
  if (typeof noteBody !== "string" || noteBody.length > MAX_BODY) {
    return { error: `Body must be text of at most ${MAX_BODY} characters.` };
  }
  return { title, body: noteBody };
}

function parseNoteId(value) {
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function tokensMatch(left, right) {
  if (typeof left !== "string" || typeof right !== "string") {
    return false;
  }
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function newCsrfToken() {
  return crypto.randomBytes(32).toString("hex");
}

function asRowId(value) {
  const id = typeof value === "bigint" ? Number(value) : value;
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new Error("Unexpected database id");
  }
  return id;
}

function publicUser(row) {
  return { id: row.id, username: row.username };
}

function publicNote(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function start() {
  const sessionSecret = requireSessionSecret();
  if (IS_PRODUCTION && process.env.COOKIE_SECURE !== "true") {
    console.warn(
      "COOKIE_SECURE is not true, so the session cookie is sent over plain HTTP. Set COOKIE_SECURE=true when the app is served over HTTPS."
    );
  }
  const db = openDatabase();
  const dummyPasswordHash = bcrypt.hashSync(crypto.randomBytes(32).toString("hex"), BCRYPT_ROUNDS);

  const findUserByUsername = db.prepare(
    "SELECT id, username, password_hash FROM users WHERE username = ?"
  );
  const findUserById = db.prepare("SELECT id, username FROM users WHERE id = ?");
  const insertUser = db.prepare("INSERT INTO users (username, password_hash) VALUES (?, ?)");
  const listNotes = db.prepare(
    `SELECT id, title, body, created_at, updated_at
     FROM notes
     WHERE user_id = ?
     ORDER BY updated_at DESC, id DESC`
  );
  const findNote = db.prepare(
    `SELECT id, title, body, created_at, updated_at
     FROM notes
     WHERE id = ? AND user_id = ?`
  );
  const insertNote = db.prepare(
    "INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)"
  );
  const updateNote = db.prepare(
    `UPDATE notes
     SET title = ?, body = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND user_id = ?`
  );
  const deleteNote = db.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?");

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use((req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  app.use(
    session({
      name: SESSION_COOKIE,
      secret: sessionSecret,
      store: new SqliteSessionStore(db),
      resave: false,
      saveUninitialized: false,
      cookie: cookieOptions(),
    })
  );

  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.json({ limit: "128kb" }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again later." },
  });

  function ensureCsrf(req) {
    if (!req.session.csrfToken) {
      req.session.csrfToken = newCsrfToken();
    }
    return req.session.csrfToken;
  }

  function requireCsrf(req, res, next) {
    const header = req.get("X-CSRF-Token");
    if (!tokensMatch(header, req.session.csrfToken)) {
      return res.status(403).json({ error: "Invalid CSRF token." });
    }
    return next();
  }

  function requireUser(req, res, next) {
    const userId = req.session.userId;
    if (!Number.isSafeInteger(userId)) {
      return res.status(401).json({ error: "Sign in required." });
    }
    const user = findUserById.get(userId);
    if (!user) {
      return res.status(401).json({ error: "Sign in required." });
    }
    req.user = user;
    return next();
  }

  function establishSession(req, userId) {
    return new Promise((resolve, reject) => {
      req.session.regenerate((error) => {
        if (error) {
          reject(error);
          return;
        }
        req.session.userId = userId;
        req.session.csrfToken = newCsrfToken();
        req.session.save((saveError) => {
          if (saveError) {
            reject(saveError);
            return;
          }
          resolve(req.session.csrfToken);
        });
      });
    });
  }

  app.get("/health", (req, res) => {
    res.json({ ok: true });
  });

  const sessionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Try again later." },
  });

  app.get("/api/auth/session", sessionLimiter, (req, res) => {
    const csrfToken = ensureCsrf(req);
    if (!Number.isSafeInteger(req.session.userId)) {
      return res.json({ user: null, csrfToken });
    }
    const user = findUserById.get(req.session.userId);
    if (!user) {
      return res.json({ user: null, csrfToken });
    }
    return res.json({ user: publicUser(user), csrfToken });
  });

  app.post("/api/auth/signup", authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const username = asTrimmedString(req.body && req.body.username);
      const password = req.body && req.body.password;
      const usernameError = validateUsername(username);
      if (usernameError) {
        return res.status(400).json({ error: usernameError });
      }
      const passwordError = validatePassword(password);
      if (passwordError) {
        return res.status(400).json({ error: passwordError });
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      let userId;
      try {
        userId = asRowId(insertUser.run(username, passwordHash).lastInsertRowid);
      } catch (error) {
        if (error && error.code === "SQLITE_CONSTRAINT_UNIQUE") {
          return res.status(409).json({ error: "That username is already taken." });
        }
        throw error;
      }

      const user = findUserById.get(userId);
      const csrfToken = await establishSession(req, user.id);
      return res.status(201).json({ user: publicUser(user), csrfToken });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/auth/login", authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const username = asTrimmedString(req.body && req.body.username);
      const password = req.body && req.body.password;
      if (validateUsername(username) || validatePassword(password)) {
        return res.status(401).json({ error: "Invalid username or password." });
      }

      const user = findUserByUsername.get(username);
      const hash = user ? user.password_hash : dummyPasswordHash;
      const matches = await bcrypt.compare(password, hash);
      if (!user || !matches) {
        return res.status(401).json({ error: "Invalid username or password." });
      }

      const csrfToken = await establishSession(req, user.id);
      return res.json({ user: publicUser(user), csrfToken });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/auth/logout", requireCsrf, (req, res, next) => {
    req.session.destroy((error) => {
      if (error) {
        next(error);
        return;
      }
      res.clearCookie(SESSION_COOKIE, clearCookieOptions());
      res.json({ ok: true });
    });
  });

  app.get("/api/notes", requireUser, (req, res) => {
    const notes = listNotes.all(req.user.id).map(publicNote);
    res.json({ notes });
  });

  app.post("/api/notes", requireUser, requireCsrf, (req, res) => {
    const parsed = validateNote(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const id = asRowId(insertNote.run(req.user.id, parsed.title, parsed.body).lastInsertRowid);
    const note = findNote.get(id, req.user.id);
    return res.status(201).json({ note: publicNote(note) });
  });

  app.get("/api/notes/:id", requireUser, (req, res) => {
    const id = parseNoteId(req.params.id);
    if (id == null) {
      return res.status(404).json({ error: "Note not found." });
    }
    const note = findNote.get(id, req.user.id);
    if (!note) {
      return res.status(404).json({ error: "Note not found." });
    }
    return res.json({ note: publicNote(note) });
  });

  app.put("/api/notes/:id", requireUser, requireCsrf, (req, res) => {
    const id = parseNoteId(req.params.id);
    if (id == null) {
      return res.status(404).json({ error: "Note not found." });
    }
    const parsed = validateNote(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const result = updateNote.run(parsed.title, parsed.body, id, req.user.id);
    if (result.changes !== 1) {
      return res.status(404).json({ error: "Note not found." });
    }
    const note = findNote.get(id, req.user.id);
    return res.json({ note: publicNote(note) });
  });

  app.delete("/api/notes/:id", requireUser, requireCsrf, (req, res) => {
    const id = parseNoteId(req.params.id);
    if (id == null) {
      return res.status(404).json({ error: "Note not found." });
    }
    const result = deleteNote.run(id, req.user.id);
    if (result.changes !== 1) {
      return res.status(404).json({ error: "Note not found." });
    }
    return res.status(204).end();
  });

  app.use(express.static(path.join(__dirname, "..", "public"), { index: "index.html", dotfiles: "deny" }));

  app.use("/api", (req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) {
      next(error);
      return;
    }
    let status = 500;
    let message = "Something went wrong.";
    if (error && error.type === "entity.parse.failed") {
      status = 400;
      message = "Request body must be valid JSON.";
    } else if (error && (error.status === 413 || error.type === "entity.too.large")) {
      status = 413;
      message = "Request body is too large.";
    }
    res.status(status).json({ error: message });
  });

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Notes app listening on port ${PORT}`);
  });

  function shutdown() {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start();
