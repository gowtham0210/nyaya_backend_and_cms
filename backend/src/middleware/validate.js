const AppError = require('../utils/AppError');

// validate({ query?, params?, body? }) with zod schemas.
// Parsed values land on req.valid.{query,params,body}. (Express 5 makes req.query read-only.)
module.exports = (schemas) => (req, res, next) => {
  req.valid = {};
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(req[part]);
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return next(new AppError('Invalid request', 400, 'VALIDATION_ERROR', details));
    }
    req.valid[part] = result.data;
  }
  return next();
};
