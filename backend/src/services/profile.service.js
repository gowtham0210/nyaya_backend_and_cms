const users = require('../repositories/users.repository');
const stats = require('../repositories/stats.repository');
const battles = require('../repositories/battle.repository');
const leagues = require('../repositories/league.repository');
const { contentRepository } = require('../repositories');
const AppError = require('../utils/AppError');
const config = require('../config/env');
const authRepo = require('../repositories/auth.repository');

// Shape follows Flutter's UserProfile. followers/following belong to a later phase (social features are undecided).
const view = (p, s, arena) => ({
  id: p.id, name: p.name, handle: p.handle, city: p.city, college: p.college, bio: p.bio, goalId: p.goalId,
  email: p.email, phone: p.phone, avatarUrl: p.avatarUrl, joined: p.joined, isPro: p.isPro,
  lifetimeXp: s.xpTotal, coins: s.coinsTotal, streak: s.currentStreak, bestStreak: s.longestStreak,
  // false while REWARDS_ENABLED is off: the server then pays nothing and its XP/coin/streak totals are not authoritative yet.
  rewardsEnabled: Boolean(config.rewards.enabled),
  battlesWon: arena.wins, battlesLost: arena.losses, leagueIndex: arena.tier,
  questionsAnswered: s.questionsAnswered, accuracy: s.questionsAnswered ? Number((s.correctAnswers / s.questionsAnswered).toFixed(3)) : 0,
});

async function getMe(userId) {
  const [p, s, b, tier] = await Promise.all([users.findProfile(userId), stats.getStats(userId), battles.statsFor(userId), leagues.currentTier(userId)]);
  return view(p, s, { wins: b.wins, losses: b.losses, tier });
}

async function updateMe(userId, patch) {
  // The sign-in e-mail is a credential and changes only through a verified flow, never through the profile. For a learner who has a login
  // account, the same address is accepted as "unchanged"; a different one is refused and nothing else in the request is applied.
  if (patch.email !== undefined) {
    const account = await authRepo.findById(userId);
    if (account && account.email) {
      if (String(patch.email).trim().toLowerCase() !== account.email) {
        throw new AppError('The sign-in e-mail cannot be changed here. It needs a verified e-mail change.', 409, 'EMAIL_CHANGE_REQUIRES_VERIFICATION');
      }
      patch = { ...patch };
      delete patch.email;
    }
  }
  if (patch.goalId) {
    const { goals } = await contentRepository.getSnapshot();
    if (!goals.some((g) => g.id === patch.goalId)) throw new AppError('Unknown goal', 400, 'VALIDATION_ERROR', [{ field: 'goalId', message: 'Unknown goal id' }]);
  }
  if (typeof patch.handle === 'string' && patch.handle && !patch.handle.startsWith('@')) patch.handle = `@${patch.handle}`;
  await users.updateProfile(userId, patch);
  return getMe(userId);
}

async function getAccount(user) {
  const p = await users.findProfile(user.id);
  return {
    id: user.id,
    status: p.status,
    isAnonymous: user.isAnonymous,
    roles: (await users.isAdmin(user.id)) ? ['learner', 'admin'] : ['learner'],
    joined: p.joined,
    isPro: p.isPro,
  };
}

// Deactivating ends every login session (the user signs in again to reach /me/reactivate). Deleting also removes the
// login itself, which revokes its tokens and frees the e-mail address for a new registration.
const deactivate = async (userId) => { await users.setStatus(userId, 'deactivated'); await authRepo.revokeAllForUser(userId, 'deactivated'); return { status: 'deactivated' }; };
const reactivate = async (userId) => { await users.setStatus(userId, 'active'); return { status: 'active' }; };
const deleteAccount = async (userId) => { await users.scrubAccount(userId); await authRepo.deleteAccount(userId); return { status: 'deleted' }; };

module.exports = { getMe, updateMe, getAccount, deactivate, reactivate, deleteAccount };
