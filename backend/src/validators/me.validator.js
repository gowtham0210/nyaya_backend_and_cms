const { z, pagination } = require('../utils/query');

const str = (max) => z.string().trim().max(max);
const TYPES = ['question', 'law', 'feed', 'judgment', 'tip'];
const itemId = z.string().trim().min(1).max(100);

module.exports = {
  chestParams: z.object({ chapterId: itemId }),
  // strict(): unknown fields (e.g. isPro, coins, xp, streak) are rejected, never silently stored.
  profileBody: z.object({
    name: str(60).min(2),
    handle: str(40).regex(/^@?[A-Za-z0-9._]+$/, 'Letters, numbers, dot and underscore only'),
    city: str(100),
    college: str(120),
    bio: str(80),
    goalId: str(40).min(1),
    email: z.union([z.literal(''), z.string().trim().max(254).email()]),
    phone: z.union([z.literal(''), z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Invalid phone number')]),
    avatarUrl: z.union([z.null(), z.string().trim().url().max(500).refine((u) => u.startsWith('https://'), 'Must be an https URL')]),
  }).partial().strict().refine((o) => Object.keys(o).length > 0, 'Send at least one field'),

  settingsBody: z.object({
    themeMode: z.number().int().min(0).max(2),
    lang: z.enum(['en', 'hi']),
    sound: z.boolean(), haptics: z.boolean(), streakReminder: z.boolean(), leagueUpdates: z.boolean(),
    judgmentOfDay: z.boolean(), friendChallenges: z.boolean(), examAlerts: z.boolean(), hindiRights: z.boolean(),
    reminderHour: z.number().int().min(0).max(23),
    reminderMinute: z.number().int().min(0).max(59),
    dailyGoalMin: z.number().int().min(1).max(240),
    examDays: z.number().int().min(0).max(365),
    explanation: z.enum(['exam', 'simple']),
    goalId: str(40).min(1),
  }).partial().strict().refine((o) => Object.keys(o).length > 0, 'Send at least one field'),

  deleteBody: z.object({ confirm: z.literal('DELETE') }).strict(),

  itemParams: z.object({ type: z.enum(TYPES), id: itemId }),
  listQuery: z.object({ ...pagination, type: z.enum(TYPES).optional() }),
  bulkReadBody: z.object({ items: z.array(z.object({ type: z.enum(TYPES), id: itemId }).strict()).min(1).max(100) }).strict(),
};
