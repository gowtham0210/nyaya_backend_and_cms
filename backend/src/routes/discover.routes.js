const router = require('express').Router();
const c = require('../controllers/discover.controller');
const validate = require('../middleware/validate');
const v = require('../validators/discover.validator');
const { idParam } = require('../validators/common.validator');

router.get('/feed', validate({ query: v.feedQuery }), c.listFeed);
router.get('/feed/:id', validate({ params: idParam }), c.getFeedItem);
router.get('/judgments', validate({ query: v.judgmentsQuery }), c.listJudgments);
router.get('/judgments/today', c.getJudgmentOfTheDay); // must stay before /judgments/:id
router.get('/judgments/:id', validate({ params: idParam }), c.getJudgment);
router.get('/rights-packs', c.listRightsPacks);
router.get('/rights-packs/:id', validate({ params: idParam }), c.getRightsPack);
router.get('/case-stories', c.listCaseStories);
router.get('/maxims', c.listMaxims);

module.exports = router;
