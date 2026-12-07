'use strict';

const { rateLimit } = require('express-rate-limit');
const { renderErrorPage } = require('../utils/error-page');

function createRateLimitedHandler(windowMs) {
  return (req, res) => {
    const resetTime = req.rateLimit?.resetTime;
    const retryAfterSeconds = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(windowMs / 1000);

    res.setHeader('Retry-After', String(retryAfterSeconds));
    return renderErrorPage(res, 429);
  };
}

function createRateLimiters(config) {
  const renderRateLimited = createRateLimitedHandler(config.rateLimit.windowMs);

  const general = rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.generalMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: renderRateLimited
  });

  const login = rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.loginMax,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: renderRateLimited
  });

  const signup = rateLimit({
    windowMs: config.rateLimit.windowMs,
    limit: config.rateLimit.signupMax,
    standardHeaders: true,
    legacyHeaders: false,
    handler: renderRateLimited
  });

  return { general, login, signup };
}

module.exports = {
  createRateLimiters
};
