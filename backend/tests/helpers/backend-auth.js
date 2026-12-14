// Test setup for the backend-owned authentication. Everything is random or in memory: no real secret, mail provider
// or database is involved.
const crypto = require('node:crypto');
const config = require('../../src/config/env');
const mailer = require('../../src/auth/mailer');
const { resetRateLimits, setClock } = require('../../src/auth/rate-limit');

const JWT_SECRET = crypto.randomBytes(32).toString('hex');
config.jwt.secret = JWT_SECRET;

const sent = []; // password-reset messages the fake mail provider "sent"
const tokenOf = (m) => new URL(m.link).searchParams.get('token');

function enableMail() {
  config.mail.appBaseUrl = 'https://app.example.test';
  mailer.setMailer({ isConfigured: () => true, sendPasswordReset: async (m) => { sent.push(m); } });
}
function disableMail() { mailer.setMailer(null); }

/** Fresh state for a test: generous limits, no recorded mail, default lockout and grace settings. */
function resetState() {
  resetRateLimits();
  setClock(null);
  sent.length = 0;
  for (const k of Object.keys(config.security.rateLimits)) config.security.rateLimits[k].max = 100000;
  config.security.lockout.maxAttempts = 5;
  config.security.lockout.minutes = 15;
  config.security.refreshReuseGraceSeconds = 10;
  config.auth.allowSupabase = true;
  config.jwt.secret = JWT_SECRET;
  config.jwt.accessTtlSeconds = 900;
}

let n = 0;
const uniqueEmail = () => `learner${++n}-${crypto.randomBytes(3).toString('hex')}@example.com`;
const PASSWORD = 'Correct-Horse-Battery-9';

module.exports = { JWT_SECRET, sent, tokenOf, enableMail, disableMail, resetState, uniqueEmail, PASSWORD };
