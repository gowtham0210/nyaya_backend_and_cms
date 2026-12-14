const svc = require('../services/search.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

exports.search = asyncHandler(async (req, res) => success(res, await svc.search(req.valid.query)));
