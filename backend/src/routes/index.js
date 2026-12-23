const router = require('express').Router();

router.use('/health', require('./health.routes'));

// Public content (no authentication). Phase 1.
router.use('/laws', require('./laws.routes'));
router.use('/search', require('./search.routes'));
// Legal FAQs: public, read-only (published FAQs under active categories).
router.use('/legal-faqs', require('./legal-faq.routes'));
router.use('/', require('./learning.routes'));
router.use('/', require('./discover.routes'));

// Public achievement catalogue (definitions only; per-user progress is under /me).
router.get('/achievements', require('../controllers/me.controller').achievementCatalogue);

// Backend-owned authentication (register, login, guest, refresh, logout, password reset). Public except where noted.
router.use('/auth', require('./auth.routes'));

// Authenticated learner APIs (access token required: backend-issued, or Supabase during the transition).
router.use('/me', require('./me.routes'));
router.use('/', require('./quiz.routes'));

// Mock exams: public catalogue + authenticated attempts. Phase 4.
router.use('/', require('./exam.routes'));

// Leaderboards, leagues and battles. Phase 5.
router.use('/', require('./arena.routes'));

// CMS: published content (public read), publish and learner administration (admin only).
router.use('/', require('./cms.routes'));

// CMS: individual content APIs per resource (admin only), on the normalized content tables. Phase 9 / B2.
router.use('/', require('./cms-items.routes'));

// CMS: Legal FAQ categories and FAQs (admin only). Migration 011.
router.use('/', require('./legal-faq-admin.routes'));

// Ask Senior: the learner chat API and its admin settings. Migration 014.
router.use('/', require('./chat.routes'));

// CMS: review and approve the Ask Senior legal library (admin only). Migration 013.
router.use('/', require('./legal-review.routes'));

module.exports = router;
