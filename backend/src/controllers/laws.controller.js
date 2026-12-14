const svc = require('../services/laws.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

exports.listActs = asyncHandler(async (req, res) => success(res, await svc.listActs(req.valid.query)));
exports.getAct = asyncHandler(async (req, res) => success(res, await svc.getAct(req.valid.params.actId)));
exports.listSections = asyncHandler(async (req, res) => {
  const q = req.valid.query;
  const { items, meta } = await svc.listSections(req.valid.params.actId, q, { page: q.page, limit: q.limit });
  success(res, items, 200, meta);
});
exports.getSection = asyncHandler(async (req, res) => {
  const { actId, sectionId } = req.valid.params;
  success(res, await svc.getSection(actId, sectionId));
});
