'use strict';

const crypto = require('crypto');
const { normalizeEmail, passwordIssue } = require('./config');

const SLOT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/;
const TWO_YEARS_MS = 1000 * 60 * 60 * 24 * 366 * 2;

function parseId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id)) return null;
  return id;
}

function parseSlotStart(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (trimmed.length < 16 || trimmed.length > 40 || !SLOT_PATTERN.test(trimmed)) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  parsed.setUTCSeconds(0, 0);
  const time = parsed.getTime();
  const now = Date.now();
  if (time <= now || time > now + TWO_YEARS_MS) return null;
  return parsed.toISOString();
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function isJsonObject(body) {
  return Boolean(body) && typeof body === 'object' && !Array.isArray(body);
}

module.exports = {
  normalizeEmail,
  passwordIssue,
  parseId,
  parseSlotStart,
  safeEqual,
  isJsonObject,
};
