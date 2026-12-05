'use strict';

const EMAIL_MAX_LENGTH = 254;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const TITLE_MAX_LENGTH = 200;
const BODY_MAX_LENGTH = 20_000;
const NOTES_PER_PAGE = 20;

// Pragmatic ASCII email validation. The address is also constrained to 254
// characters and stored lowercase.
const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

function stringValue(value) {
  return typeof value === 'string' ? value : '';
}

function normalizeEmail(value) {
  return stringValue(value).trim().toLowerCase();
}

function normalizeLineEndings(value) {
  return value.replace(/\r\n?/g, '\n');
}

function hasControlCharacters(value, allowWhitespace = false) {
  if (allowWhitespace) {
    return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);
  }

  return /[\u0000-\u001F\u007F]/.test(value);
}

function validateSignup(body = {}) {
  const email = normalizeEmail(body.email);
  const password = stringValue(body.password);
  const confirmPassword = stringValue(body.confirmPassword);
  const errors = [];

  if (!email) {
    errors.push('Enter your email address.');
  } else if (email.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    errors.push('Enter a valid email address.');
  }

  if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  } else if (password.length > PASSWORD_MAX_LENGTH) {
    errors.push(`Password must be no more than ${PASSWORD_MAX_LENGTH} characters.`);
  } else if (hasControlCharacters(password)) {
    errors.push('Password contains unsupported control characters.');
  }

  if (password !== confirmPassword) {
    errors.push('Passwords do not match.');
  }

  return { email, password, errors };
}

function validateLogin(body = {}) {
  const email = normalizeEmail(body.email);
  const password = stringValue(body.password);
  const errors = [];

  if (!email || email.length > EMAIL_MAX_LENGTH) {
    errors.push('Enter your email address.');
  }

  if (!password || password.length > PASSWORD_MAX_LENGTH) {
    errors.push('Enter your password.');
  }

  return { email, password, errors };
}

function validateNote(body = {}) {
  const title = stringValue(body.title).trim();
  const noteBody = normalizeLineEndings(stringValue(body.body));
  const errors = [];

  if (!title) {
    errors.push('Title is required.');
  } else if (title.length > TITLE_MAX_LENGTH) {
    errors.push(`Title must be no more than ${TITLE_MAX_LENGTH} characters.`);
  } else if (hasControlCharacters(title)) {
    errors.push('Title contains unsupported control characters.');
  }

  if (!noteBody.trim()) {
    errors.push('Note text is required.');
  } else if (noteBody.length > BODY_MAX_LENGTH) {
    errors.push(`Note text must be no more than ${BODY_MAX_LENGTH} characters.`);
  } else if (hasControlCharacters(noteBody, true)) {
    errors.push('Note text contains unsupported control characters.');
  }

  return {
    title,
    body: noteBody,
    errors
  };
}

function parsePositiveInteger(value, maximum = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function parsePage(value) {
  return parsePositiveInteger(value, 1_000_000) || 1;
}

module.exports = {
  EMAIL_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  BODY_MAX_LENGTH,
  NOTES_PER_PAGE,
  normalizeEmail,
  validateSignup,
  validateLogin,
  validateNote,
  parsePositiveInteger,
  parsePage
};
