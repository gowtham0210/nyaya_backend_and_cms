require('dotenv').config({ quiet: true });
const { resolveDbConfig } = require('./db-env');

const intOrNull = (v) => { const n = parseInt(v, 10); return Number.isInteger(n) && n >= 0 ? n : null; };
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

module.exports = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 5000,
  apiPrefix: '/api/v1',
  corsOrigins: list(process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5173,http://localhost:5174,http://localhost:8100'),
  // Where public content (the CMS-published document) is read from.
  //   mock     -> src/data/seed/*.json (temporary, generated from the Flutter mock data)
  //   postgres -> public.cms_content in this application's PostgreSQL database (the target; seed it with scripts/seed-content.js)
  //   supabase -> LEGACY: the CMS developer's Supabase project (needs SUPABASE_URL + SUPABASE_KEY; to be removed)
  content: {
    source: (process.env.CONTENT_SOURCE || 'mock').toLowerCase(),
    supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    supabaseKey: process.env.SUPABASE_KEY || '',
    cacheSeconds: parseInt(process.env.CONTENT_CACHE_SECONDS, 10) || 60,
  },
  // Identity provider: Supabase Auth (already used by the CMS). The backend only VERIFIES its tokens.
  // Provide SUPABASE_JWT_SECRET (HS256 projects) or SUPABASE_URL (asymmetric keys, verified via JWKS).
  auth: {
    jwtSecret: process.env.SUPABASE_JWT_SECRET || '',
    jwksUrl: process.env.SUPABASE_URL ? `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json` : '',
    audience: 'authenticated',
    // LEGACY transition switch: while true, Supabase access tokens are still accepted next to the backend's own.
    allowSupabase: process.env.AUTH_ALLOW_SUPABASE !== 'false',
  },
  // Ask Senior (AI study helper). provider: 'stub' (no AWS, deterministic, for development and tests) or 'bedrock'.
  chat: {
    provider: (process.env.CHAT_PROVIDER || 'stub').toLowerCase(),
    maxSteps: parseInt(process.env.CHAT_MAX_STEPS, 10) || 6, // model calls per question
    maxToolCalls: parseInt(process.env.CHAT_MAX_TOOL_CALLS, 10) || 8,
    // Price of the model in US dollars per million tokens. Set both from the AWS price list: the daily spending cap is counted from them (0 = unknown).
    pricing: { inputUsdPerMTok: parseFloat(process.env.CHAT_PRICE_INPUT_USD_PER_MTOK) || 0, outputUsdPerMTok: parseFloat(process.env.CHAT_PRICE_OUTPUT_USD_PER_MTOK) || 0 },
    // The Guardrails contextual-grounding score is advisory only (it is traced, never withholds an answer; our own local check decides).
    // It costs one extra Bedrock request per answer, so it is OFF unless CHAT_REMOTE_GROUNDING=true.
    remoteGrounding: String(process.env.CHAT_REMOTE_GROUNDING || '').toLowerCase() === 'true',
    // Web search for recent news (empty provider = off). tavily or brave; the key stays on the server.
    // Daily judgment intake (drafts only). Empty url = off.
    judgmentFeed: { url: process.env.CHAT_JUDGMENT_FEED_URL || '', key: process.env.CHAT_JUDGMENT_FEED_KEY || '' },
    webSearch: { provider: (process.env.CHAT_WEB_SEARCH_PROVIDER || '').toLowerCase(), apiKey: process.env.CHAT_WEB_SEARCH_API_KEY || '' },
    bedrock: {
      region: process.env.AWS_REGION || 'ap-south-1',
      modelId: process.env.BEDROCK_MODEL_ID || '',
      embeddingModelId: process.env.BEDROCK_EMBEDDING_MODEL_ID || '',
      guardrailId: process.env.BEDROCK_GUARDRAIL_ID || '',
      guardrailVersion: process.env.BEDROCK_GUARDRAIL_VERSION || 'DRAFT',
      maxTokens: parseInt(process.env.BEDROCK_MAX_TOKENS, 10) || 4096,
    },
  },
  // Backend-owned authentication (replaces Supabase Auth). The JWT secret must be a random string of at least
  // 32 characters, different for every environment. Without it the sign-in endpoints answer 503 AUTH_NOT_CONFIGURED.
  jwt: {
    secret: process.env.JWT_SECRET || '',
    issuer: process.env.JWT_ISSUER || 'nyaya-kural',
    audience: process.env.JWT_AUDIENCE || 'nyaya-kural-api',
    accessTtlSeconds: parseInt(process.env.JWT_ACCESS_TTL_SECONDS, 10) || 15 * 60,
    refreshTtlDays: parseInt(process.env.JWT_REFRESH_TTL_DAYS, 10) || 30,
  },
  // Security limits. All values are defaults pending team approval and can be tuned through the environment.
  security: {
    trustProxy: process.env.TRUST_PROXY || '', // set to the number of proxy hops (for example 1) when behind a load balancer
    password: { minLength: 8, maxLength: 128 },
    lockout: { maxAttempts: parseInt(process.env.LOGIN_MAX_ATTEMPTS, 10) || 5, minutes: parseInt(process.env.LOGIN_LOCKOUT_MINUTES, 10) || 15 },
    // A just-rotated refresh token that is presented again within this many seconds is treated as a client retry
    // (rejected, but the session is kept). After that it is treated as theft and the whole session family is revoked.
    refreshReuseGraceSeconds: parseInt(process.env.REFRESH_REUSE_GRACE_SECONDS, 10) || 10,
    // Expired refresh tokens are deleted by a background job (never per request) once they are this many days past expiry.
    refreshCleanup: {
      intervalHours: parseFloat(process.env.REFRESH_CLEANUP_INTERVAL_HOURS) || 6,
      retentionDays: parseInt(process.env.REFRESH_CLEANUP_RETENTION_DAYS, 10) || 7,
      batchSize: 1000,
    },
    resetTtlMinutes: parseInt(process.env.PASSWORD_RESET_TTL_MINUTES, 10) || 30,
    // Per client IP (and per e-mail for forgot-password), in-memory per server process.
    rateLimits: {
      login: { windowMs: 15 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_LOGIN, 10) || 20 },
      register: { windowMs: 60 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_REGISTER, 10) || 10 },
      guest: { windowMs: 60 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_GUEST, 10) || 30 },
      refresh: { windowMs: 15 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_REFRESH, 10) || 120 },
      forgot: { windowMs: 60 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_FORGOT, 10) || 5 },
      reset: { windowMs: 60 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_RESET, 10) || 10 },
      password: { windowMs: 60 * 60 * 1000, max: parseInt(process.env.RATE_LIMIT_PASSWORD, 10) || 10 },
    },
  },
  // Outgoing e-mail (password reset). 'none' = no provider: password reset answers 503 EMAIL_NOT_CONFIGURED.
  // 'console' prints the reset link to the server log for local development only and is refused in production.
  mail: {
    transport: (process.env.MAIL_TRANSPORT || 'none').toLowerCase(),
    from: process.env.MAIL_FROM || '',
    appBaseUrl: (process.env.APP_BASE_URL || '').replace(/\/+$/, ''),
    // 'smtp' transport: any provider that offers SMTP (SES, SendGrid, Resend, Mailgun, Brevo, Gmail workspace, ...).
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: parseInt(process.env.SMTP_PORT, 10) || 587,
      secure: process.env.SMTP_SECURE === 'true', // true = implicit TLS (port 465); false = STARTTLS (port 587)
      user: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASSWORD || '',
    },
  },
  // Calendar-day boundary for streaks and "today". PLACEHOLDER pending approval.
  app: { timezone: process.env.APP_TIMEZONE || 'Asia/Kolkata' },
  quiz: {
    sessionTtlMinutes: parseInt(process.env.QUIZ_SESSION_TTL_MINUTES, 10) || 120, // PLACEHOLDER pending approval
    maxSubjectQuestions: 20,
    // Lifelines (50-50 and Poll). Approved: 2 uses of each per session; a Poll needs 20 distinct other users' real votes.
    lifelineLimit: 2,
    pollMinVotes: 20,
  },
  // Seconds after expiry during which a submit still counts as on time (network delay). 0 = strict.
  exams: { submitGraceSeconds: parseInt(process.env.EXAM_SUBMIT_GRACE_SECONDS, 10) || 0 },
  // Arena (leagues and battles). Values marked FLUTTER are the client's constants; PLACEHOLDER values are mine. None is approved.
  arena: {
    allowAnonymous: process.env.ARENA_ALLOW_ANONYMOUS === 'true', // anonymous Supabase sessions may not battle unless allowed
    battle: {
      rounds: parseInt(process.env.BATTLE_ROUNDS, 10) || 5, // FLUTTER BattleState.rounds
      roundSeconds: parseInt(process.env.BATTLE_ROUND_SECONDS, 10) || 15, // FLUTTER BattleState.roundSeconds
      pointsPerCorrect: parseInt(process.env.BATTLE_POINTS_PER_CORRECT, 10) || 10, // FLUTTER base round score (speed bonus not adopted)
      answerGraceSeconds: parseInt(process.env.BATTLE_ANSWER_GRACE_SECONDS, 10) || 0,
      openMinutes: parseInt(process.env.BATTLE_OPEN_MINUTES, 10) || 10, // PLACEHOLDER: how long a battle waits for an opponent
      maxOpenPerUser: parseInt(process.env.BATTLE_MAX_OPEN_PER_USER, 10) || 3, // PLACEHOLDER: anti-spam cap on waiting battles
    },
    league: {
      promotionZone: parseInt(process.env.LEAGUE_PROMOTION_ZONE, 10) || 7, // FLUTTER promotionZoneSize
      demotionZone: parseInt(process.env.LEAGUE_DEMOTION_ZONE, 10) || 5, // FLUTTER demotionZoneSize
      // Seasons are always recorded and ranked. Moving users between tiers stays OFF until the rule is approved.
      promotionEnabled: process.env.LEAGUE_PROMOTION_ENABLED === 'true',
    },
  },
  // Reward values below are the numbers hard-coded in the Flutter client. They are NOT approved
  // business rules, so rewards are OFF by default (REWARDS_ENABLED=true turns them on).
  rewards: {
    enabled: process.env.REWARDS_ENABLED === 'true',
    xpPerCorrect: parseInt(process.env.REWARD_XP_PER_CORRECT, 10) || 10,
    comboThreshold: parseInt(process.env.REWARD_COMBO_THRESHOLD, 10) || 3,
    comboBonusXp: parseInt(process.env.REWARD_COMBO_BONUS_XP, 10) || 5,
    dailyBonusXp: parseInt(process.env.REWARD_DAILY_BONUS_XP, 10) || 10,
    coinsPerCorrect: parseInt(process.env.REWARD_COINS_PER_CORRECT, 10) || 2,
    // Anti-farming: the most quiz-session XP / coins one user can earn per calendar day (application timezone).
    // null = no cap (current behaviour). Exams, battles, the daily bonus and achievements are not counted.
    dailyXpCap: intOrNull(process.env.REWARD_DAILY_XP_CAP),
    dailyCoinCap: intOrNull(process.env.REWARD_DAILY_COIN_CAP),
    // Exam and battle rewards: NO values are approved, so every amount is null (= pays nothing) until configured.
    // The Flutter client currently gives 5 XP per correct exam answer; that number is not adopted here.
    // APPROVED exam schedule: a completed (submitted in time, at least one answer) attempt pays `completionXp`, plus a
    // bonus by score percentage: 50-69 -> +10, 70-84 -> +20, 85-100 -> +30. No coins. Paid once per attempt.
    exam: {
      completionXp: process.env.REWARD_EXAM_COMPLETION_XP ? intOrNull(process.env.REWARD_EXAM_COMPLETION_XP) : 50,
      bonusTiers: [{ minPercent: 85, xp: 30 }, { minPercent: 70, xp: 20 }, { minPercent: 50, xp: 10 }], // highest first
      coinsPerExam: 0,
    },
    battle: {
      winXp: intOrNull(process.env.REWARD_BATTLE_WIN_XP), drawXp: intOrNull(process.env.REWARD_BATTLE_DRAW_XP), lossXp: intOrNull(process.env.REWARD_BATTLE_LOSS_XP),
      winCoins: intOrNull(process.env.REWARD_BATTLE_WIN_COINS), drawCoins: intOrNull(process.env.REWARD_BATTLE_DRAW_COINS), lossCoins: intOrNull(process.env.REWARD_BATTLE_LOSS_COINS),
    },
    achievementRewards: {}, // e.g. { a1: { coins: 50 } } once approved. Empty = none.
  },
  // 'any' = any completed quiz counts as the day's activity (Flutter behaviour); 'daily' = only the daily quiz.
  streak: { enabled: process.env.STREAK_ENABLED !== 'false', counts: process.env.STREAK_COUNTS === 'daily' ? 'daily' : 'any' },
  // Free-tier limit on quiz sessions per day. null = unlimited (no limit decided yet).
  // The Flutter client uses 3 and exempts daily/review/warmup quizzes.
  limits: {
    freeDailySessionLimit: process.env.FREE_DAILY_SESSION_LIMIT ? parseInt(process.env.FREE_DAILY_SESSION_LIMIT, 10) : null,
    exemptKinds: (process.env.FREE_LIMIT_EXEMPT_KINDS || 'daily').split(',').map((k) => k.trim()).filter(Boolean),
  },
  // DATABASE_URL > DB_* > PG* (see db-env.js).
  db: resolveDbConfig(process.env),
};
