// Password hashing with Argon2id, using Node's built-in crypto.argon2 (Node 24.7 or newer), so there is no native
// add-on to install. Output is the standard PHC string ($argon2id$v=19$m=..,t=..,p=..$salt$hash), which is exactly
// the format migration 007 accepts. Parameters follow the OWASP minimum for Argon2id (19 MiB, 2 passes, 1 lane).
// Plaintext passwords are never stored or logged; only the encoded hash leaves this module.
const { argon2, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const bcrypt = require('bcryptjs');

const argon2Async = promisify(argon2);
const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }; // memory in KiB
const MAX_MEMORY_KIB = 262144; // upper bounds when verifying, so a crafted stored hash cannot exhaust the server
const MAX_PASSES = 10;
const MAX_LANES = 16;
const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

// bcrypt ($2a$/$2b$/$2y$) is accepted ONLY so that accounts imported from Supabase keep their password. New hashes are
// always Argon2id, and an imported bcrypt hash is replaced by Argon2id at the user's next successful login.
const BCRYPT = /^\$2[abxy]\$(\d{2})\$[./A-Za-z0-9]{53}$/;
const MAX_BCRYPT_COST = 14; // bound the work a crafted stored hash can demand

const b64 = (buf) => buf.toString('base64').replace(/=+$/, '');
const fromB64 = (s) => Buffer.from(s, 'base64');

async function hashPassword(password) {
  const salt = randomBytes(16);
  const tag = await argon2Async('argon2id', { message: Buffer.from(password, 'utf8'), nonce: salt, ...PARAMS });
  return `$argon2id$v=19$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${b64(salt)}$${b64(tag)}`;
}

/** True only if `password` produces the stored hash. Any malformed or unsupported hash simply returns false. */
async function verifyPassword(password, stored) {
  const bc = BCRYPT.exec(typeof stored === 'string' ? stored : '');
  if (bc) {
    if (Number(bc[1]) < 4 || Number(bc[1]) > MAX_BCRYPT_COST) return false;
    try { return await bcrypt.compare(password, stored.replace(/^\$2[xy]\$/, '$2b$')); } catch { return false; }
  }
  const m = PHC.exec(typeof stored === 'string' ? stored : '');
  if (!m) return false;
  const [memory, passes, parallelism] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (memory < 8 || memory > MAX_MEMORY_KIB || passes < 1 || passes > MAX_PASSES || parallelism < 1 || parallelism > MAX_LANES) return false;
  const expected = fromB64(m[5]);
  if (expected.length < 4 || expected.length > 128) return false;
  let actual;
  try {
    actual = await argon2Async('argon2id', { message: Buffer.from(password, 'utf8'), nonce: fromB64(m[4]), memory, passes, parallelism, tagLength: expected.length });
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** True when the stored hash should be replaced by a fresh Argon2id hash (bcrypt import, or weaker Argon2 settings). */
function needsRehash(stored) {
  if (typeof stored !== 'string') return false;
  if (BCRYPT.test(stored)) return true;
  const m = PHC.exec(stored);
  return Boolean(m) && (Number(m[1]) < PARAMS.memory || Number(m[2]) < PARAMS.passes);
}

// A real hash of a random value, computed once. Verifying against it when the e-mail is unknown makes a login for a
// missing account take about as long as one for an existing account.
let dummy;
async function burnTime(password) {
  dummy = dummy || hashPassword(randomBytes(24).toString('hex'));
  await verifyPassword(password, await dummy);
}

module.exports = { hashPassword, verifyPassword, needsRehash, burnTime, PARAMS };
