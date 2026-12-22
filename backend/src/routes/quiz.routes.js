// Quiz sessions. Correct answers are checked here, on the server, and only revealed after an answer is locked in.
const router = require('express').Router();
const c = require('../controllers/quiz.controller');
const validate = require('../middleware/validate');
const { requireUser } = require('../middleware/auth');
const v = require('../validators/quiz.validator');

// Auth is attached per route (not router.use) because this router is mounted at '/': a blanket guard
// would turn unknown URLs into 401 instead of 404.
const auth = requireUser();

router.get('/quizzes/daily', auth, c.dailyQuiz);
router.post('/quiz-sessions', auth, validate({ body: v.startBody }), c.start);
router.get('/quiz-sessions/:id', auth, validate({ params: v.sessionParams }), c.getSession);
router.get('/quiz-sessions/:id/questions', auth, validate({ params: v.sessionParams }), c.getQuestions);
router.post('/quiz-sessions/:id/answers', auth, validate({ params: v.sessionParams, body: v.answerBody }), c.answer);
router.post('/quiz-sessions/:id/lifelines/fifty-fifty', auth, validate({ params: v.sessionParams, body: v.lifelineBody }), c.fiftyFifty);
router.post('/quiz-sessions/:id/lifelines/poll', auth, validate({ params: v.sessionParams, body: v.lifelineBody }), c.poll);
router.post('/quiz-sessions/:id/complete', auth, validate({ params: v.sessionParams }), c.complete);
router.get('/quiz-sessions/:id/result', auth, validate({ params: v.sessionParams }), c.result);

module.exports = router;
