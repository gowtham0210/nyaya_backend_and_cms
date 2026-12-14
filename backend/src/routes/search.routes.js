const router = require('express').Router();
const c = require('../controllers/search.controller');
const validate = require('../middleware/validate');
const v = require('../validators/search.validator');

router.get('/', validate({ query: v.searchQuery }), c.search);

module.exports = router;
