'use strict';

// Forwards rejected promises from async route handlers to Express's error handler.
module.exports = function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
};
