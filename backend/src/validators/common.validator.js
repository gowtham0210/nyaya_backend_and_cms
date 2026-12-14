const { z, text } = require('../utils/query');

// Content ids in the Flutter app are lowercase slugs such as "bns-103" or "puttaswamy".
const id = z.string().trim().min(1).max(100);
const idParam = z.object({ id });

module.exports = { id, idParam, text, z };
