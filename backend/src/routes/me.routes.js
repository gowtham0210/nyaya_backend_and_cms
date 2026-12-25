// Authenticated learner APIs. Every route here requires a valid access token (backend-issued; Supabase tokens only while AUTH_ALLOW_SUPABASE is not false).
const router = require('express').Router();
const c = require('../controllers/me.controller');
const quiz = require('../controllers/quiz.controller');
const validate = require('../middleware/validate');
const { requireUser } = require('../middleware/auth');
const v = require('../validators/me.validator');
const qv = require('../validators/quiz.validator');
const avatarUpload = require('../middleware/avatar-upload');

// Deactivated accounts may only look at their account and reactivate it.
router.get('/account', requireUser({ allowDeactivated: true }), c.getAccount);
router.post('/reactivate', requireUser({ allowDeactivated: true }), c.reactivate);

router.use(requireUser());

router.get('/', c.getMe);
router.patch('/', validate({ body: v.profileBody }), c.updateMe);
router.delete('/', validate({ body: v.deleteBody }), c.deleteAccount);
router.post('/deactivate', c.deactivate);

router.get('/settings', c.getSettings);
router.patch('/settings', validate({ body: v.settingsBody }), c.updateSettings);

router.get('/library', c.libraryState);
router.get('/saved', validate({ query: v.listQuery }), c.listSaved);
router.put('/saved/:type/:id', validate({ params: v.itemParams }), c.save);
router.delete('/saved/:type/:id', validate({ params: v.itemParams }), c.unsave);
router.get('/read', validate({ query: v.listQuery }), c.listRead);
router.post('/read/bulk', validate({ body: v.bulkReadBody }), c.markReadBulk);
router.put('/read/:type/:id', validate({ params: v.itemParams }), c.markRead);
router.delete('/read/:type/:id', validate({ params: v.itemParams }), c.markUnread);

router.get('/quiz-sessions', validate({ query: qv.historyQuery }), quiz.history);
router.get('/quiz-stats', quiz.stats);
router.get('/learning-progress', quiz.learningProgress);
router.get('/rewards', validate({ query: qv.rewardsQuery }), quiz.rewards);
router.post('/chapter-chests/:chapterId/claim', validate({ params: v.chestParams }), c.claimChapterChest);
router.get('/daily-chest', c.dailyChest);
router.post('/daily-chest/claim', c.claimDailyChest);
router.put('/avatar', avatarUpload, c.uploadAvatar);
router.delete('/avatar', c.removeAvatar);
router.get('/streak', c.getStreak);
router.get('/achievements', c.myAchievements);

module.exports = router;
