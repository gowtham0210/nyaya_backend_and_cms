// Public read of a learner's profile picture (leaderboards and battles show it to other learners). The address contains the learner's
// unguessable id and a version, so it can be cached for a long time and a new picture gets a new address.
const router = require('express').Router();
const { z } = require('zod');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const avatars = require('../services/avatar.service');

router.get('/:userId', validate({ params: z.object({ userId: z.string().uuid() }) }), asyncHandler(async (req, res) => {
  const a = await avatars.read(req.valid.params.userId);
  res.set({
    'Content-Type': a.contentType,
    'Cache-Control': 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin', // helmet's default would stop a web build from showing it
  });
  res.send(a.data);
}));

module.exports = router;
