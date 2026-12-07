'use strict';

const crypto = require('node:crypto');
const { renderErrorPage } = require('../utils/error-page');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }

  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function normalizeOrigin(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return null;
  }

  try {
    const parsed = new URL(value);

    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }

    return parsed.origin;
  } catch {
    return null;
  }
}

function addHostOrigins(origins, hostHeader) {
  if (typeof hostHeader !== 'string') {
    return;
  }

  // X-Forwarded-Host may be a comma-separated chain. The closest proxy value
  // is first.
  const host = hostHeader.split(',')[0].trim();

  if (!host || /[\s,]/.test(host)) {
    return;
  }

  // Accept both schemes. TLS can terminate at a proxy that forwards the
  // original Host but not X-Forwarded-Proto; the CSRF token still binds the
  // submission to this browser session.
  for (const scheme of ['http', 'https']) {
    const origin = normalizeOrigin(`${scheme}://${host}`);

    if (origin) {
      origins.add(origin);
    }
  }
}

function allowedOrigins(req) {
  const origins = new Set();
  const publicOrigin = req.app.get('publicOrigin');

  if (publicOrigin) {
    const normalized = normalizeOrigin(publicOrigin);

    if (normalized) {
      origins.add(normalized);
    }
  }

  addHostOrigins(origins, req.get('host'));

  // Only trust forwarded host information when Express has explicitly been
  // configured to trust a proxy.
  if (req.app.get('trust proxy')) {
    addHostOrigins(origins, req.get('x-forwarded-host'));
  }

  return origins;
}

function logSameOriginRejection(req, reason) {
  const referer = req.get('referer');
  let refererOrigin = null;

  if (referer) {
    try {
      refererOrigin = new URL(referer).origin;
    } catch {
      refererOrigin = 'invalid';
    }
  }

  console.warn(
    '[security] Same-origin check rejected',
    JSON.stringify({
      reason,
      method: req.method,
      path: req.path,
      protocol: req.protocol,
      host: req.get('host') || null,
      forwardedHost: req.get('x-forwarded-host') || null,
      forwardedProto: req.get('x-forwarded-proto') || null,
      origin: req.get('origin') || null,
      refererOrigin,
      secFetchSite: req.get('sec-fetch-site') || null,
      publicOrigin: req.app.get('publicOrigin') || null
    })
  );
}

function rejectSameOrigin(req, res, reason) {
  logSameOriginRejection(req, reason);
  return renderErrorPage(res, 403);
}

function verifySameOrigin(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) {
    return next();
  }

  // Fetch Metadata is set by the browser and cannot be forged by cross-site
  // JavaScript. It remains accurate even when a reverse proxy rewrites Host or
  // terminates TLS. The CSRF token is still verified afterwards.
  const fetchSite = String(req.get('sec-fetch-site') || '')
    .trim()
    .toLowerCase();

  if (fetchSite === 'same-origin' || fetchSite === 'none') {
    return next();
  }

  if (fetchSite === 'same-site' || fetchSite === 'cross-site') {
    return rejectSameOrigin(req, res, `fetch-site:${fetchSite}`);
  }

  const origins = allowedOrigins(req);

  if (origins.size === 0) {
    return renderErrorPage(res, 400);
  }

  const origin = req.get('origin');

  if (origin) {
    const normalized = normalizeOrigin(origin);

    if (!normalized || !origins.has(normalized)) {
      return rejectSameOrigin(req, res, 'origin-mismatch');
    }

    return next();
  }

  const referer = req.get('referer');

  if (referer) {
    const normalized = normalizeOrigin(referer);

    if (!normalized || !origins.has(normalized)) {
      return rejectSameOrigin(req, res, 'referer-mismatch');
    }
  }

  return next();
}

function verifyCsrf(req, res, next) {
  if (!MUTATING_METHODS.has(req.method)) {
    return next();
  }

  const submitted = req.body?._csrf;
  const expected = req.session?.csrfToken;

  if (!constantTimeEqual(submitted, expected)) {
    console.warn(
      '[security] CSRF check rejected',
      JSON.stringify({
        method: req.method,
        path: req.path,
        hasSession: Boolean(req.session),
        hasToken: typeof submitted === 'string',
        host: req.get('host') || null,
        secFetchSite: req.get('sec-fetch-site') || null
      })
    );

    if (!req.session) {
      return renderErrorPage(res, 403, {
        title: 'Form expired',
        heading: 'Your session expired',
        message: 'Refresh the page and submit the form again. If this keeps happening, check that cookies are enabled.'
      });
    }

    return renderErrorPage(res, 403, {
      title: 'Request blocked',
      heading: 'Request could not be verified',
      message: 'Refresh the page and submit the form again.'
    });
  }

  return next();
}

module.exports = {
  verifySameOrigin,
  verifyCsrf
};
