// Consistent JSON envelope:
//   success: { success: true,  data, meta? }
//   error:   { success: false, error: { code, message, details? } }
const success = (res, data = null, statusCode = 200, meta) => {
  const body = { success: true, data };
  if (meta) body.meta = meta;
  return res.status(statusCode).json(body);
};

const failure = (res, statusCode, code, message, details) => {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return res.status(statusCode).json({ success: false, error });
};

module.exports = { success, failure };
