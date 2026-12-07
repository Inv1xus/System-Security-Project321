'use strict';

const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const TITLE_MAX = 200;
const BODY_MAX = 20000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateCredentials(body) {
  if (!isPlainObject(body)) return { error: 'Username and password are required.' };
  const { username, password } = body;
  if (typeof username !== 'string' || typeof password !== 'string') {
    return { error: 'Username and password are required.' };
  }
  const normalized = username.trim().toLowerCase();
  if (!USERNAME_RE.test(normalized)) {
    return { error: 'Username must be 3-32 characters using letters, numbers, dots, dashes or underscores.' };
  }
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return { error: `Password must be between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters.` };
  }
  return { username: normalized, password };
}

function validateNote(body) {
  if (!isPlainObject(body)) return { error: 'Invalid note.' };
  const { title } = body;
  const text = body.body === undefined ? '' : body.body;
  if (typeof title !== 'string' || typeof text !== 'string') return { error: 'Title and body must be text.' };
  const trimmedTitle = title.trim();
  if (trimmedTitle.length === 0) return { error: 'Please give the note a title.' };
  if (trimmedTitle.length > TITLE_MAX) return { error: `Title must be at most ${TITLE_MAX} characters.` };
  if (text.length > BODY_MAX) return { error: `Note must be at most ${BODY_MAX} characters.` };
  return { title: trimmedTitle, body: text };
}

function parseId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

module.exports = { validateCredentials, validateNote, parseId, PASSWORD_MIN, PASSWORD_MAX, TITLE_MAX, BODY_MAX };
