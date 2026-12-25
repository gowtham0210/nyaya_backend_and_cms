const multer = require('multer');
const AppError = require('../utils/AppError');
const { MAX_BYTES } = require('../services/avatar.service');

// PUT /me/avatar: multipart/form-data with one picture in the field "file". Held in memory (the limit keeps it small) and stored in PostgreSQL.
const single = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 2 } }).single('file');

module.exports = (req, res, next) => single(req, res, (err) => {
  if (!err) return next();
  if (err.code === 'LIMIT_FILE_SIZE') return next(new AppError(`The picture is too large (${MAX_BYTES / 1024 / 1024} MB at most).`, 413, 'PAYLOAD_TOO_LARGE'));
  if (err.code === 'LIMIT_UNEXPECTED_FILE') return next(new AppError('Send one picture in the form-data field named exactly "file".', 400, 'VALIDATION_ERROR'));
  return next(new AppError('The upload could not be read. Send multipart/form-data with one picture in the field "file".', 400, 'VALIDATION_ERROR'));
});
