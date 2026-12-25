const profile = require('../services/profile.service');
const settings = require('../services/settings.service');
const library = require('../services/library.service');
const streaks = require('../services/streak.service');
const achievements = require('../services/achievement.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const uid = (req) => req.user.id;

exports.getMe = asyncHandler(async (req, res) => success(res, await profile.getMe(uid(req))));
exports.updateMe = asyncHandler(async (req, res) => success(res, await profile.updateMe(uid(req), req.valid.body)));
exports.getAccount = asyncHandler(async (req, res) => success(res, await profile.getAccount(req.user)));
exports.deactivate = asyncHandler(async (req, res) => success(res, await profile.deactivate(uid(req))));
exports.reactivate = asyncHandler(async (req, res) => success(res, await profile.reactivate(uid(req))));
exports.deleteAccount = asyncHandler(async (req, res) => success(res, await profile.deleteAccount(uid(req))));

exports.getSettings = asyncHandler(async (req, res) => success(res, await settings.get(uid(req))));
exports.updateSettings = asyncHandler(async (req, res) => success(res, await settings.update(uid(req), req.valid.body)));

const paged = (res, { items, meta }) => success(res, items, 200, meta);
exports.libraryState = asyncHandler(async (req, res) => success(res, await library.state(uid(req))));
exports.listSaved = asyncHandler(async (req, res) => paged(res, await library.list('saved', uid(req), req.valid.query)));
exports.save = asyncHandler(async (req, res) => success(res, await library.save(uid(req), req.valid.params.type, req.valid.params.id)));
exports.unsave = asyncHandler(async (req, res) => success(res, await library.unsave(uid(req), req.valid.params.type, req.valid.params.id)));
exports.listRead = asyncHandler(async (req, res) => paged(res, await library.list('read', uid(req), req.valid.query)));
exports.markRead = asyncHandler(async (req, res) => success(res, await library.markRead(uid(req), [req.valid.params])));
exports.markUnread = asyncHandler(async (req, res) => success(res, await library.markUnread(uid(req), req.valid.params.type, req.valid.params.id)));
exports.markReadBulk = asyncHandler(async (req, res) => success(res, await library.markRead(uid(req), req.valid.body.items)));

const chests = require('../services/chest.service');
const avatars = require('../services/avatar.service');
exports.claimChapterChest = asyncHandler(async (req, res) => success(res, await chests.claim(uid(req), req.valid.params.chapterId)));
exports.uploadAvatar = asyncHandler(async (req, res) => success(res, await avatars.upload(uid(req), req.file)));
exports.removeAvatar = asyncHandler(async (req, res) => success(res, await avatars.remove(uid(req))));
exports.dailyChest = asyncHandler(async (req, res) => success(res, await chests.dailyStatus(uid(req))));
exports.claimDailyChest = asyncHandler(async (req, res) => success(res, await chests.claimDaily(uid(req))));

exports.getStreak = asyncHandler(async (req, res) => success(res, await streaks.getStreak(uid(req))));
exports.myAchievements = asyncHandler(async (req, res) => success(res, await achievements.listForUser(uid(req))));
exports.achievementCatalogue = asyncHandler(async (req, res) => success(res, await achievements.catalogue()));
