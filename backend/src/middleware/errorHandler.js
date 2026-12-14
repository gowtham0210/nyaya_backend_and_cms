const { failure } = require('../utils/response');
const { nodeEnv } = require('../config/env');

// eslint-disable-next-line no-unused-vars
module.exports = (err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return failure(res, 400, 'INVALID_JSON', 'Request body contains invalid JSON');
  }
  if (err.type === 'entity.too.large') {
    return failure(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }
  const status = err.statusCode || 500;
  if (status >= 500) (err.isOperational ? console.warn(`${err.code}: ${err.message}`) : console.error(err));
  const message = status >= 500 && nodeEnv === 'production' ? 'Internal server error' : err.message;
  return failure(res, status, err.code || 'INTERNAL_ERROR', message, err.details);
};
