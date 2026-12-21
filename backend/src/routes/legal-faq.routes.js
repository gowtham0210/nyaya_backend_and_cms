// Legal FAQs, public and read-only (no sign-in): published FAQs under active categories. Mounted at /legal-faqs.
const router = require('express').Router();
const c = require('../controllers/legal-faq.controller');
const validate = require('../middleware/validate');
const v = require('../validators/legal-faq.validator');

router.get('/categories', validate({ query: v.categoriesQuery }), c.categories); // before /:id
router.get('/', validate({ query: v.listQuery }), c.list);
router.get('/:id', validate({ params: v.idParam }), c.get);

module.exports = router;
