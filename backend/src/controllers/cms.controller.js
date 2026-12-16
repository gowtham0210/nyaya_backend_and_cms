const cms = require('../services/cms.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

exports.published = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-cache'); // the app revalidates on start-up
  return success(res, await cms.getPublishedPublic());
});
// Admin only: the full document including answers, for the CMS editor.
exports.publishedFull = asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return success(res, await cms.getPublished());
});
exports.publish = asyncHandler(async (req, res) => success(res, await cms.publish(req.user, req.valid.body)));
exports.learners = asyncHandler(async (req, res) => {
  const q = req.valid.query;
  const { items, total } = await cms.listLearners({ limit: q.limit, offset: q.offset, includeGuests: q.includeGuests === 'true', q: q.q, status: q.status, sort: q.sort });
  return success(res, items, 200, { total, limit: q.limit, offset: q.offset });
});
exports.removeLearner = asyncHandler(async (req, res) => success(res, await cms.removeLearner(req.user.id, req.valid.params.id, { permanent: req.valid.query.permanent === 'true' })));
exports.history = asyncHandler(async (req, res) => {
  const q = req.valid.query;
  const { items, total } = await cms.listHistory(q);
  return success(res, items, 200, { total, limit: q.limit, offset: q.offset });
});
exports.historyVersion = asyncHandler(async (req, res) => success(res, await cms.getHistoryVersion(req.valid.params.version)));
exports.restore = asyncHandler(async (req, res) => success(res, await cms.restore(req.user, req.valid.body)));
exports.learner = asyncHandler(async (req, res) => success(res, await cms.getLearner(req.valid.params.id)));
exports.setLearnerStatus = asyncHandler(async (req, res) => success(res, await cms.setLearnerStatus(req.user.id, req.valid.params.id, req.valid.body.status)));
