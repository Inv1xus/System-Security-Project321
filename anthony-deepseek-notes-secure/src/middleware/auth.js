'use strict';

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.redirect(303, '/login');
  }

  return next();
}

function redirectIfAuthenticated(req, res, next) {
  if (req.user) {
    return res.redirect(303, '/notes');
  }

  return next();
}

module.exports = {
  requireAuth,
  redirectIfAuthenticated
};
