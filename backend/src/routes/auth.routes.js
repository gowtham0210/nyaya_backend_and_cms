// Backend-owned authentication. Public routes are rate limited per client IP (forgot-password also per e-mail).
const router = require('express').Router();
const c = require('../controllers/auth.controller');
const validate = require('../middleware/validate');
const { requireUser } = require('../middleware/auth');
const { rateLimit } = require('../auth/rate-limit');
const v = require('../validators/auth.validator');

const emailKey = (req) => [`email:${String((req.body && req.body.email) || '').trim().toLowerCase().slice(0, 254)}`];

router.post('/register', rateLimit('register'), validate({ body: v.registerBody }), c.register);
router.post('/login', rateLimit('login', emailKey), validate({ body: v.loginBody }), c.login);
router.post('/guest', rateLimit('guest'), validate({ body: v.guestBody }), c.guest);
router.post('/refresh', rateLimit('refresh'), validate({ body: v.refreshBody }), c.refresh);
router.post('/logout', rateLimit('refresh'), validate({ body: v.logoutBody }), c.logout);
router.post('/forgot-password', rateLimit('forgot', emailKey), validate({ body: v.forgotBody }), c.forgotPassword);
router.post('/reset-password', rateLimit('reset'), validate({ body: v.resetBody }), c.resetPassword);

// Signed-in routes
router.post('/logout-all', requireUser(), c.logoutAll);
router.post('/change-password', requireUser(), rateLimit('password'), validate({ body: v.changePasswordBody }), c.changePassword);
router.post('/upgrade', requireUser(), rateLimit('register'), validate({ body: v.upgradeBody }), c.upgrade);

module.exports = router;
