// Mock exams (CLAT, AIBE, judiciary). The catalogue is public; attempts need a signed-in learner.
// Correct answers are checked on the server and are only revealed after the attempt is submitted.
const router = require('express').Router();
const c = require('../controllers/exam.controller');
const validate = require('../middleware/validate');
const { requireUser } = require('../middleware/auth');
const v = require('../validators/exam.validator');

// Auth is attached per route (not router.use): this router is mounted at '/', and a blanket guard would turn unknown URLs into 401.
const auth = requireUser();

// Public catalogue
router.get('/exams', validate({ query: v.listQuery }), c.list);
router.get('/exams/kinds', c.kinds); // before /exams/:id
router.get('/exams/:id', validate({ params: v.examParams }), c.get);

// Attempts
router.post('/exams/:id/attempts', auth, validate({ params: v.examParams }), c.start);
router.get('/exam-attempts/:id', auth, validate({ params: v.attemptParams }), c.getAttempt);
router.get('/exam-attempts/:id/questions', auth, validate({ params: v.attemptParams }), c.questions);
router.get('/exam-attempts/:id/questions/:questionId', auth, validate({ params: v.attemptQuestionParams }), c.question);
router.put('/exam-attempts/:id/answers', auth, validate({ params: v.attemptParams, body: v.bulkAnswerBody }), c.saveAnswers);
router.put('/exam-attempts/:id/answers/:questionId', auth, validate({ params: v.attemptQuestionParams, body: v.answerBody }), c.saveAnswer);
router.post('/exam-attempts/:id/submit', auth, validate({ params: v.attemptParams }), c.submit);
router.get('/exam-attempts/:id/result', auth, validate({ params: v.attemptParams, query: v.resultQuery }), c.result);

// History and analytics (mounted under /me by path, kept here with the other exam routes)
router.get('/me/exam-attempts', auth, validate({ query: v.historyQuery }), c.history);
router.get('/me/exam-stats', auth, validate({ query: v.statsQuery }), c.stats);

module.exports = router;
