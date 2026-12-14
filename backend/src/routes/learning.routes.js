const router = require('express').Router();
const c = require('../controllers/learning.controller');
const validate = require('../middleware/validate');
const v = require('../validators/learning.validator');

router.get('/goals', c.listGoals);
router.get('/subjects', validate({ query: v.subjectsQuery }), c.listSubjects);
router.get('/subjects/:id', validate({ params: v.idParam }), c.getSubject);
router.get('/chapters', validate({ query: v.chaptersQuery }), c.listChapters);
router.get('/chapters/:id', validate({ params: v.idParam }), c.getChapter);
router.get('/lessons/:id', validate({ params: v.idParam }), c.getLesson);
router.get('/flashcards', validate({ query: v.flashcardsQuery }), c.listFlashcards);
router.get('/old-new', validate({ query: v.oldNewQuery }), c.listOldNew);
router.get('/tips', validate({ query: v.tipsQuery }), c.listTips);
router.get('/tips/:id', validate({ params: v.idParam }), c.getTip);

module.exports = router;
