// Gamification: leaderboards, leagues and one-on-one battles. Every route needs a signed-in learner.
// Rankings come from the server-side reward ledger; scores and winners are decided here, never by the client.
const router = require('express').Router();
const c = require('../controllers/arena.controller');
const validate = require('../middleware/validate');
const { requireUser, requireRole } = require('../middleware/auth');
const v = require('../validators/arena.validator');

// Mounted at '/', so auth is attached per route (a blanket guard would turn unknown URLs into 401 instead of 404).
const auth = requireUser();

// Leaderboards
router.get('/leaderboards/league/:tier', auth, validate({ params: v.tierParams, query: v.paging }), c.leagueLeaderboard); // before :period
router.get('/leaderboards/:period', auth, validate({ params: v.periodParams, query: v.paging }), c.leaderboard);

// Leagues
router.get('/leagues', auth, c.leagues);
router.get('/leagues/seasons', auth, validate({ query: v.paging }), c.seasons); // before /leagues/:tier
router.get('/leagues/seasons/:id/standings', auth, validate({ params: v.seasonParams, query: v.seasonQuery }), c.seasonStandings);
router.get('/leagues/:tier', auth, validate({ params: v.tierParams }), c.league);
router.get('/leagues/:tier/members', auth, validate({ params: v.tierParams, query: v.paging }), c.leagueMembers);
router.get('/me/league', auth, c.myLeague);
router.get('/me/league/history', auth, validate({ query: v.paging }), c.myLeagueHistory);
router.post('/admin/league/seasons/close-due', auth, requireRole('admin'), c.closeSeasons);

// Battles
router.get('/battles/topics', auth, c.topics);
router.get('/battles', auth, validate({ query: v.openQuery }), c.openBattles);
router.post('/battles', auth, validate({ body: v.createBattleBody }), c.createBattle);
router.get('/battles/:id', auth, validate({ params: v.battleParams }), c.getBattle);
router.post('/battles/:id/join', auth, validate({ params: v.battleParams, body: v.joinBody }), c.join);
router.post('/battles/:id/cancel', auth, validate({ params: v.battleParams }), c.cancel);
router.get('/battles/:id/question', auth, validate({ params: v.battleParams }), c.question);
router.post('/battles/:id/answers', auth, validate({ params: v.battleParams, body: v.battleAnswerBody }), c.answer);
router.post('/battles/:id/complete', auth, validate({ params: v.battleParams }), c.complete);
router.get('/battles/:id/result', auth, validate({ params: v.battleParams }), c.result);
router.get('/me/battles', auth, validate({ query: v.battleHistoryQuery }), c.history);
router.get('/me/battle-stats', auth, c.stats);

module.exports = router;
