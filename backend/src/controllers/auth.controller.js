const auth = require('../services/auth.service');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const body = (req) => req.valid.body;
exports.register = asyncHandler(async (req, res) => success(res, await auth.register(body(req)), 201));
exports.login = asyncHandler(async (req, res) => success(res, await auth.login(body(req))));
exports.guest = asyncHandler(async (req, res) => success(res, await auth.guest(body(req)), 201));
exports.refresh = asyncHandler(async (req, res) => success(res, await auth.refresh(body(req))));
exports.logout = asyncHandler(async (req, res) => success(res, await auth.logout(body(req))));
exports.logoutAll = asyncHandler(async (req, res) => success(res, await auth.logoutAll(req.user.id)));
exports.changePassword = asyncHandler(async (req, res) => success(res, await auth.changePassword(req.user.id, body(req))));
exports.upgrade = asyncHandler(async (req, res) => success(res, await auth.upgrade(req.user.id, body(req))));
exports.forgotPassword = asyncHandler(async (req, res) => success(res, await auth.forgotPassword(body(req)), 202));
exports.resetPassword = asyncHandler(async (req, res) => success(res, await auth.resetPassword(body(req))));
