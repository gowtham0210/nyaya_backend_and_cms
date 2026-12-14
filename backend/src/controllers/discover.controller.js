const svc = require('../services/discover.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const paging = (q) => ({ page: q.page, limit: q.limit });
const paged = (res, { items, meta }) => success(res, items, 200, meta);

exports.listFeed = asyncHandler(async (req, res) => paged(res, await svc.listFeed(req.valid.query, paging(req.valid.query))));
exports.getFeedItem = asyncHandler(async (req, res) => success(res, await svc.getFeedItem(req.valid.params.id)));
exports.listJudgments = asyncHandler(async (req, res) => paged(res, await svc.listJudgments(req.valid.query, paging(req.valid.query))));
exports.getJudgmentOfTheDay = asyncHandler(async (req, res) => success(res, await svc.getJudgmentOfTheDay()));
exports.getJudgment = asyncHandler(async (req, res) => success(res, await svc.getJudgment(req.valid.params.id)));
exports.listRightsPacks = asyncHandler(async (req, res) => success(res, await svc.listRightsPacks()));
exports.getRightsPack = asyncHandler(async (req, res) => success(res, await svc.getRightsPack(req.valid.params.id)));
exports.listCaseStories = asyncHandler(async (req, res) => success(res, await svc.listCaseStories()));
exports.listMaxims = asyncHandler(async (req, res) => success(res, await svc.listMaxims()));
