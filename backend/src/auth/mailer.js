// Outgoing e-mail for password reset. MAIL_TRANSPORT selects the provider:
//   none     (default) no provider: NO e-mail is sent and the password-reset request answers 503 EMAIL_NOT_CONFIGURED
//   smtp     any SMTP provider (SES, SendGrid, Resend, Mailgun, Brevo, ...) through nodemailer. Needs SMTP_HOST and MAIL_FROM
//            (and SMTP_USER / SMTP_PASSWORD if the provider requires a login). Credentials come only from the environment.
//   console  prints the reset link to the server log. LOCAL DEVELOPMENT ONLY: the link is a secret. Refused in production.
// A provider is { isConfigured(), sendPasswordReset({ to, link, expiresMinutes }) }. The link and the SMTP password are
// never logged.
const nodemailer = require('nodemailer');
const config = require('../config/env');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function resetMessage({ from, to, link, expiresMinutes }) {
  const subject = 'Reset your Nyaya Kural password';
  const text = [
    'Hello,',
    '',
    'We received a request to reset the password of your Nyaya Kural account.',
    `Open this link within ${expiresMinutes} minutes to choose a new password:`,
    '',
    link,
    '',
    'The link works once. If you did not ask for this, you can ignore this e-mail: your password stays the same.',
    '',
    'Nyaya Kural',
  ].join('\n');
  const html = `<p>Hello,</p><p>We received a request to reset the password of your Nyaya Kural account.</p>`
    + `<p><a href="${esc(link)}">Choose a new password</a><br><small>This link works once and expires in ${esc(expiresMinutes)} minutes.</small></p>`
    + `<p>If you did not ask for this, you can ignore this e-mail: your password stays the same.</p><p>Nyaya Kural</p>`;
  return { from, to, subject, text, html };
}

/** SMTP provider. `transport` is injectable so tests can capture messages without any network. */
function createSmtpMailer({ cfg = config, transport } = {}) {
  const { smtp, from } = cfg.mail;
  let t = transport;
  const configured = Boolean(smtp.host && from);
  return {
    isConfigured: () => configured || Boolean(transport && from),
    async sendPasswordReset({ to, link, expiresMinutes }) {
      if (!t) {
        t = nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          requireTLS: !smtp.secure && cfg.nodeEnv === 'production', // never send a login or a reset link in clear text in production
          auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
          connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
        });
      }
      await t.sendMail(resetMessage({ from, to, link, expiresMinutes }));
    },
  };
}

function create(cfg = config) {
  const t = cfg.mail.transport;
  if (t === 'smtp') return createSmtpMailer({ cfg });
  if (t === 'console') {
    if (cfg.nodeEnv === 'production') return { isConfigured: () => false, sendPasswordReset: async () => { throw new Error('console mail transport is not allowed in production'); } };
    return {
      isConfigured: () => true,
      async sendPasswordReset({ to, link, expiresMinutes }) {
        console.log(`[mail:console] password reset for ${to} (valid ${expiresMinutes} min): ${link}`);
      },
    };
  }
  return { isConfigured: () => false, sendPasswordReset: async () => { throw new Error('no mail provider configured'); } };
}

let current = create();
module.exports = {
  create,
  createSmtpMailer,
  resetMessage,
  isConfigured: () => current.isConfigured(),
  sendPasswordReset: (msg) => current.sendPasswordReset(msg),
  setMailer: (m) => { current = m || create(); }, // tests inject a recording mailer
};
