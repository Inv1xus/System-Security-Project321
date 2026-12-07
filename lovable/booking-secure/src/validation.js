'use strict';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SLOT_MS = 24 * 60 * 60 * 1000;
const MIN_SLOT_MS = 5 * 60 * 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'Email is required.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  return email;
}

function validatePassword(value, minLength = 8) {
  if (typeof value !== 'string') throw new HttpError(400, 'Password is required.');
  if (value.length < minLength) {
    throw new HttpError(400, `Password must be at least ${minLength} characters.`);
  }
  if (value.length > 128) throw new HttpError(400, 'Password must be at most 128 characters.');
  return value;
}

function parseId(value) {
  const s = String(value);
  if (!/^[1-9]\d{0,15}$/.test(s)) throw new HttpError(400, 'Invalid id.');
  return Number(s);
}

function parseInstant(value, label) {
  if (typeof value !== 'string' || value.length > 40) {
    throw new HttpError(400, `${label} is required.`);
  }
  // Require an explicit timezone (Z or ±hh:mm) so the server never guesses.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new HttpError(400, `${label} must be an ISO 8601 date-time with timezone.`);
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${label} is not a valid date.`);
  return d;
}

function validateSlotRange(startsAtRaw, endsAtRaw, now = new Date()) {
  const start = parseInstant(startsAtRaw, 'Start time');
  const end = parseInstant(endsAtRaw, 'End time');
  const duration = end.getTime() - start.getTime();
  if (duration <= 0) throw new HttpError(400, 'End time must be after start time.');
  if (duration < MIN_SLOT_MS) throw new HttpError(400, 'A slot must be at least 5 minutes long.');
  if (duration > MAX_SLOT_MS) throw new HttpError(400, 'A slot can be at most 24 hours long.');
  if (start.getTime() <= now.getTime()) throw new HttpError(400, 'Start time must be in the future.');
  return { startsAt: start.toISOString(), endsAt: end.toISOString() };
}

module.exports = {
  HttpError,
  normalizeEmail,
  validatePassword,
  parseId,
  validateSlotRange,
};
