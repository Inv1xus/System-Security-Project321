'use strict';

const { renderErrorPage } = require('../utils/error-page');

function notFound(req, res) {
  return renderErrorPage(res, 404);
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error?.type === 'entity.too.large') {
    return renderErrorPage(res, 413);
  }

  if (error?.type === 'entity.parse.failed' || error?.status === 400) {
    return renderErrorPage(res, 400);
  }

  if (error?.status === 415) {
    return renderErrorPage(res, 415);
  }

  console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`, error);

  return renderErrorPage(res, 500);
}

module.exports = {
  notFound,
  errorHandler
};
