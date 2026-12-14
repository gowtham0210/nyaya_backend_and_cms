const healthService = require('../services/health.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

exports.getHealth = asyncHandler(async (req, res) => success(res, await healthService.getHealth()));
