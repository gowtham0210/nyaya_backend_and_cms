const { z } = require('../utils/query');
const config = require('../config/env');

// Mirrors the CHECK constraint auth_accounts_email_valid (migration 007): ASCII, lower-case, one @, a dotted domain.
const EMAIL = /^[a-z0-9!#$%&'*+/=?^_{|}~.-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const validEmail = (e) => EMAIL.test(e) && e.split('@')[0].length <= 64 && !/^\.|\.\.|\.@/.test(e);

const email = z.string().trim().toLowerCase().max(254).refine(validEmail, 'Enter a valid email address');
const device = z.string().trim().max(200).optional();
const refreshToken = z.string().trim().min(20).max(200);

// New passwords must meet the policy. Existing passwords (login, current password) are only length-capped, so the
// policy is never revealed through login errors.
const newPassword = z.string().min(config.security.password.minLength, `Use at least ${config.security.password.minLength} characters`)
  .max(config.security.password.maxLength, `Use at most ${config.security.password.maxLength} characters`)
  .refine((p) => p.trim().length > 0, 'Password cannot be only spaces');
const anyPassword = z.string().min(1).max(config.security.password.maxLength);

module.exports = {
  validEmail,
  registerBody: z.object({ email, password: newPassword, name: z.string().trim().min(2).max(60).optional(), device }).strict(),
  loginBody: z.object({ email, password: anyPassword, device }).strict(),
  guestBody: z.object({ device }).strict(),
  refreshBody: z.object({ refreshToken, device }).strict(),
  logoutBody: z.object({ refreshToken }).strict(),
  changePasswordBody: z.object({ currentPassword: anyPassword, newPassword, device }).strict(),
  upgradeBody: z.object({ email, password: newPassword, device }).strict(),
  forgotBody: z.object({ email }).strict(),
  resetBody: z.object({ token: z.string().trim().min(20).max(200), newPassword }).strict(),
};
