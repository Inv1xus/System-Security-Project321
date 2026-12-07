'use strict';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function objectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Send a JSON object.');
  }
  return body;
}

function emailAddress(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'Enter a valid email address.');
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Enter a valid email address, up to 254 characters.');
  }
  return email;
}

function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) {
    throw new HttpError(400, 'Password must be between 10 and 128 characters.');
  }
  return value;
}

function credentials(body) {
  objectBody(body);
  return { email: emailAddress(body.email), password: passwordValue(body.password) };
}

function signupInput(body) {
  const input = credentials(body);
  if (typeof body.name !== 'string') throw new HttpError(400, 'Name must be between 2 and 60 characters.');
  const name = body.name.trim();
  if (name.length < 2 || name.length > 60) {
    throw new HttpError(400, 'Name must be between 2 and 60 characters.');
  }
  return { ...input, name };
}

function noteInput(body) {
  objectBody(body);
  if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 120) {
    throw new HttpError(400, 'Title must be between 1 and 120 characters.');
  }
  if (typeof body.content !== 'string' || body.content.length > 50000) {
    throw new HttpError(400, 'Content must be text with no more than 50,000 characters.');
  }
  return { title: body.title.trim(), content: body.content };
}

function noteId(value) {
  if (!/^[1-9]\d{0,15}$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new HttpError(404, 'Note not found.');
  }
  return Number(value);
}

module.exports = { HttpError, credentials, signupInput, noteInput, noteId };
