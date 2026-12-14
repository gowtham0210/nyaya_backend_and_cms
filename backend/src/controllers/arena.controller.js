const league = require('../services/league.service');
const battles = require('../services/battle.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const paged = (res, { items, meta }) => success(res, items, 200, meta);
const uid = (req) => req.user.id;

// leaderboards and leagues
exports.leaderboard = asyncHandler(async (req, res) => paged(res, await league.leaderboard(uid(req), req.valid.params.period, req.valid.query)));
exports.leagueLeaderboard = asyncHandler(async (req, res) => paged(res, await league.leagueLeaderboard(uid(req), req.valid.params.tier, req.valid.query)));
exports.leagueMembers = asyncHandler(async (req, res) => paged(res, await league.leagueMembers(uid(req), req.valid.params.tier, req.valid.query)));
exports.leagues = asyncHandler(async (req, res) => success(res, await league.listLeagues(uid(req))));
exports.league = asyncHandler(async (req, res) => success(res, await league.getLeague(uid(req), req.valid.params.tier)));
exports.myLeague = asyncHandler(async (req, res) => success(res, await league.myLeague(uid(req))));
exports.myLeagueHistory = asyncHandler(async (req, res) => paged(res, await league.myHistory(uid(req), req.valid.query)));
exports.seasons = asyncHandler(async (req, res) => paged(res, await league.seasons(req.valid.query)));
exports.seasonStandings = asyncHandler(async (req, res) => paged(res, await league.seasonStandings(uid(req), req.valid.params.id, req.valid.query)));
exports.closeSeasons = asyncHandler(async (req, res) => success(res, await league.maintain().then((r) => ({ currentSeasonId: r.current.id, closedSeasonIds: r.closed }))));

// battles
exports.topics = asyncHandler(async (req, res) => success(res, battles.listTopics()));
exports.createBattle = asyncHandler(async (req, res) => success(res, await battles.create(req.user, req.valid.body), 201));
exports.openBattles = asyncHandler(async (req, res) => paged(res, await battles.listOpen(req.user, req.valid.query)));
exports.getBattle = asyncHandler(async (req, res) => success(res, await battles.getBattle(uid(req), req.valid.params.id)));
exports.join = asyncHandler(async (req, res) => success(res, await battles.join(req.user, req.valid.params.id, req.valid.body || {})));
exports.cancel = asyncHandler(async (req, res) => success(res, await battles.cancel(req.user, req.valid.params.id)));
exports.question = asyncHandler(async (req, res) => success(res, await battles.currentQuestion(uid(req), req.valid.params.id)));
exports.answer = asyncHandler(async (req, res) => success(res, await battles.submitAnswer(uid(req), req.valid.params.id, req.valid.body)));
exports.complete = asyncHandler(async (req, res) => success(res, await battles.complete(uid(req), req.valid.params.id)));
exports.result = asyncHandler(async (req, res) => success(res, await battles.result(uid(req), req.valid.params.id)));
exports.history = asyncHandler(async (req, res) => paged(res, await battles.history(uid(req), req.valid.query)));
exports.stats = asyncHandler(async (req, res) => success(res, await battles.battleStats(uid(req))));
