const svc = require('../services/learning.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const paged = (res, { items, meta }) => success(res, items, 200, meta);
const paging = (q) => ({ page: q.page, limit: q.limit });

exports.listGoals = asyncHandler(async (req, res) => success(res, await svc.listGoals()));
exports.listSubjects = asyncHandler(async (req, res) => success(res, await svc.listSubjects(req.valid.query)));
exports.getSubject = asyncHandler(async (req, res) => success(res, await svc.getSubject(req.valid.params.id)));
exports.listChapters = asyncHandler(async (req, res) => success(res, await svc.listChapters(req.valid.query)));
exports.getChapter = asyncHandler(async (req, res) => success(res, await svc.getChapter(req.valid.params.id)));
exports.getLesson = asyncHandler(async (req, res) => success(res, await svc.getLesson(req.valid.params.id)));
exports.listFlashcards = asyncHandler(async (req, res) => paged(res, await svc.listFlashcards(req.valid.query, paging(req.valid.query))));
exports.listOldNew = asyncHandler(async (req, res) => paged(res, await svc.listOldNew(req.valid.query, paging(req.valid.query))));
exports.listTips = asyncHandler(async (req, res) => paged(res, await svc.listTips(req.valid.query, paging(req.valid.query))));
exports.getTip = asyncHandler(async (req, res) => success(res, await svc.getTip(req.valid.params.id)));
