const quiz = require('../services/quiz.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const paged = (res, { items, meta }) => success(res, items, 200, meta);

exports.dailyQuiz = asyncHandler(async (req, res) => success(res, await quiz.getDailyQuiz(req.user.id)));
exports.start = asyncHandler(async (req, res) => success(res, await quiz.startSession(req.user, req.valid.body), 201));
exports.getSession = asyncHandler(async (req, res) => success(res, await quiz.getSession(req.user.id, req.valid.params.id)));
exports.getQuestions = asyncHandler(async (req, res) => success(res, await quiz.getQuestions(req.user.id, req.valid.params.id)));
exports.answer = asyncHandler(async (req, res) => success(res, await quiz.submitAnswer(req.user.id, req.valid.params.id, req.valid.body)));
exports.fiftyFifty = asyncHandler(async (req, res) => success(res, await quiz.useFiftyFifty(req.user.id, req.valid.params.id, req.valid.body)));
exports.poll = asyncHandler(async (req, res) => success(res, await quiz.usePoll(req.user.id, req.valid.params.id, req.valid.body)));
exports.complete = asyncHandler(async (req, res) => success(res, await quiz.complete(req.user.id, req.valid.params.id)));
exports.result = asyncHandler(async (req, res) => success(res, await quiz.getResult(req.user.id, req.valid.params.id)));
exports.history = asyncHandler(async (req, res) => paged(res, await quiz.history(req.user.id, req.valid.query)));
exports.stats = asyncHandler(async (req, res) => success(res, await quiz.quizStats(req.user)));
exports.rewards = asyncHandler(async (req, res) => paged(res, await quiz.rewardHistory(req.user.id, req.valid.query)));
exports.learningProgress = asyncHandler(async (req, res) => success(res, await quiz.learningProgress(req.user.id)));
