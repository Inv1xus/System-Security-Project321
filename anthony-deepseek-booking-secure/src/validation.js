'use strict';

const EMAIL_PATTERN =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!EMAIL_PATTERN.test(email)) return null;
  return email;
}

function validatePassword(value) {
  if (typeof value !== 'string') {
    return { ok: false, message: 'Password must be a string.' };
  }
  if (value.length < 12) {
    return { ok: false, message: 'Password must be at least 12 characters long.' };
  }
  if (value.length > 128) {
    return { ok: false, message: 'Password must be at most 128 characters long.' };
  }
  return { ok: true, value };
}

function parsePositiveId(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function parseIsoInstant(value) {
  if (typeof value !== 'string' || value.length !== 24) return null;
  if (!ISO_INSTANT_PATTERN.test(value)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString() === value ? value : null;
}

function parseDurationMinutes(value) {
  if (!Number.isInteger(value) || value < 15 || value > 480 || value % 15 !== 0) return null;
  return value;
}

module.exports = {
  normalizeEmail,
  validatePassword,
  parsePositiveId,
  parseIsoInstant,
  parseDurationMinutes,
};
