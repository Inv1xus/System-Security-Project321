'use strict';

const ERROR_COPY = Object.freeze({
  400: {
    title: 'Bad request',
    heading: 'That request could not be processed',
    message: 'Please go back and try again.'
  },
  403: {
    title: 'Request blocked',
    heading: 'Request blocked',
    message: 'The request could not be verified. Go back, refresh the page, and try again.'
  },
  404: {
    title: 'Page not found',
    heading: 'Page not found',
    message: 'The page you requested does not exist.'
  },
  413: {
    title: 'Request too large',
    heading: 'That note is too large',
    message: 'The submitted content exceeded the allowed size.'
  },
  415: {
    title: 'Unsupported request',
    heading: 'Unsupported request format',
    message: 'Submit the form using the standard URL-encoded format.'
  },
  429: {
    title: 'Too many requests',
    heading: 'Slow down for a moment',
    message: 'Too many requests were made from this connection. Please wait and try again.'
  },
  500: {
    title: 'Something went wrong',
    heading: 'Something went wrong',
    message: 'An unexpected error occurred. Please try again.'
  }
});

function renderErrorPage(res, statusCode, overrides = {}) {
  const fallback = ERROR_COPY[500];
  const copy = ERROR_COPY[statusCode] || fallback;

  return res.status(statusCode).render('errors/error', {
    ...copy,
    ...overrides,
    statusCode
  });
}

module.exports = {
  ERROR_COPY,
  renderErrorPage
};
