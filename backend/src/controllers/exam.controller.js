const exams = require('../services/exam.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const paged = (res, { items, meta }) => success(res, items, 200, meta);

exports.list = asyncHandler(async (req, res) => paged(res, await exams.listExams(req.valid.query)));
exports.kinds = asyncHandler(async (req, res) => success(res, await exams.listKinds()));
exports.get = asyncHandler(async (req, res) => success(res, await exams.getExam(req.valid.params.id)));
exports.start = asyncHandler(async (req, res) => {
  const out = await exams.startAttempt(req.user, req.valid.params.id);
  success(res, out.attempt, out.resumed ? 200 : 201, { resumed: out.resumed });
});
exports.getAttempt = asyncHandler(async (req, res) => success(res, await exams.getAttempt(req.user.id, req.valid.params.id)));
exports.questions = asyncHandler(async (req, res) => success(res, await exams.getQuestions(req.user.id, req.valid.params.id)));
exports.question = asyncHandler(async (req, res) => success(res, await exams.getQuestion(req.user.id, req.valid.params.id, req.valid.params.questionId)));
exports.saveAnswer = asyncHandler(async (req, res) => {
  const out = await exams.saveAnswers(req.user.id, req.valid.params.id, [{ questionId: req.valid.params.questionId, ...req.valid.body }]);
  success(res, { ...out.saved[0], attempt: out.attempt });
});
exports.saveAnswers = asyncHandler(async (req, res) => success(res, await exams.saveAnswers(req.user.id, req.valid.params.id, req.valid.body.answers)));
exports.submit = asyncHandler(async (req, res) => success(res, await exams.submit(req.user.id, req.valid.params.id)));
exports.result = asyncHandler(async (req, res) => success(res, await exams.getResult(req.user.id, req.valid.params.id, { review: req.valid.query.review !== false })));
exports.history = asyncHandler(async (req, res) => paged(res, await exams.history(req.user.id, req.valid.query)));
exports.stats = asyncHandler(async (req, res) => success(res, await exams.examStats(req.user.id, req.valid.query)));
