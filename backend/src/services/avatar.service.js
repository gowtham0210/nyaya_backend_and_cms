const repo = require('../repositories/avatar.repository');
const AppError = require('../utils/AppError');

const MAX_BYTES = 2 * 1024 * 1024;

/** The real image type from the file's first bytes (the name and the declared type are never trusted). Null when it is not a JPEG, PNG or WebP. */
function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

async function upload(userId, file) {
  if (!file || !file.buffer || !file.buffer.length) throw new AppError('Choose an image to upload (form-data field "file").', 400, 'VALIDATION_ERROR');
  if (file.buffer.length > MAX_BYTES) throw new AppError(`The picture is too large (${MAX_BYTES / 1024 / 1024} MB at most).`, 413, 'PAYLOAD_TOO_LARGE');
  const type = sniff(file.buffer);
  if (!type) throw new AppError('Use a JPEG, PNG or WebP picture.', 415, 'UNSUPPORTED_IMAGE');
  return { avatarUrl: await repo.save(userId, type, file.buffer) };
}

async function remove(userId) { await repo.remove(userId); return { avatarUrl: null }; }

async function read(userId) {
  const a = await repo.find(userId);
  if (!a) throw new AppError('No picture', 404, 'NOT_FOUND');
  return a;
}

module.exports = { MAX_BYTES, sniff, upload, remove, read };
