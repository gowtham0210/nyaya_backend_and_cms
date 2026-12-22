const service = require('../services/legal-faq.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

exports.categories = asyncHandler(async (req, res) => success(res, await service.categories()));
exports.list = asyncHandler(async (req, res) => {
  const out = await service.list(req.valid.query);
  return success(res, out.items, 200, out.meta);
});
exports.get = asyncHandler(async (req, res) => success(res, await service.get(req.valid.params.id)));
