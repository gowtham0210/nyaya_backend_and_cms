const router = require('express').Router();
const c = require('../controllers/laws.controller');
const validate = require('../middleware/validate');
const v = require('../validators/laws.validator');

router.get('/', validate({ query: v.actsQuery }), c.listActs);
router.get('/:actId', validate({ params: v.actParam }), c.getAct);
router.get('/:actId/sections', validate({ params: v.actParam, query: v.sectionsQuery }), c.listSections);
router.get('/:actId/sections/:sectionId', validate({ params: v.sectionParams }), c.getSection);

module.exports = router;
