// CMS APIs. Reading the published document is public; everything else needs an admin (role read from the database).
const router = require('express').Router();
const c = require('../controllers/cms.controller');
const v = require('../validators/cms.validator');
const validate = require('../middleware/validate');
const { requireUser, requireRole } = require('../middleware/auth');

const admin = [requireUser(), requireRole('admin')];

router.get('/cms/content', c.published);
router.get('/admin/cms/content', ...admin, c.publishedFull);
router.put('/admin/cms/content', ...admin, validate({ body: v.publishBody }), c.publish);
router.get('/admin/cms/content/history', ...admin, validate({ query: v.historyQuery }), c.history);
router.get('/admin/cms/content/history/:version', ...admin, validate({ params: v.versionParams }), c.historyVersion);
router.post('/admin/cms/content/restore', ...admin, validate({ body: v.restoreBody }), c.restore);
router.get('/admin/learners', ...admin, validate({ query: v.learnersQuery }), c.learners);
router.get('/admin/learners/:id', ...admin, validate({ params: v.learnerParams }), c.learner);
router.patch('/admin/learners/:id/status', ...admin, validate({ params: v.learnerParams, body: v.statusBody }), c.setLearnerStatus);
router.delete('/admin/learners/:id', ...admin, validate({ params: v.learnerParams, query: v.learnerDeleteQuery }), c.removeLearner);

module.exports = router;
