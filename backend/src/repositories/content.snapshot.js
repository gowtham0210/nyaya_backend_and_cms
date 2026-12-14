// Combines the two content inputs into one snapshot, mirroring how the Flutter app
// overlays the CMS document on its built-in content (AppContent.withCms):
//   builtin  = content the CMS does not edit (goals, subjects, chapters, rights packs, ...)
//   cms      = the document the CMS publishes (questions, laws, tips, feed, judgments, ...)
const AppError = require('../utils/AppError');

const arr = (v) => (Array.isArray(v) ? v : []);

function buildSnapshot(builtin, cms) {
  if (!cms || typeof cms !== 'object' || Array.isArray(cms)) {
    throw new AppError('Content document is not a JSON object', 502, 'CONTENT_SOURCE_INVALID');
  }
  return {
    goals: arr(builtin.goals),
    subjects: arr(builtin.subjects),
    chapters: arr(builtin.chapters),
    rightsPacks: arr(builtin.rightsPacks),
    caseStories: arr(builtin.caseStories),
    maxims: arr(builtin.maxims),
    passages: arr(builtin.passages),
    achievements: arr(builtin.achievements),
    questions: arr(cms.questions),
    flashcards: arr(cms.flashcards),
    tips: arr(cms.tips),
    oldNew: arr(cms.oldNew),
    acts: arr(cms.acts),
    feed: arr(cms.feed),
    judgments: arr(cms.judgments),
    featuredJudgmentId: typeof cms.featuredJudgmentId === 'string' ? cms.featuredJudgmentId : '',
    exams: arr(cms.exams),
    dailyQuizzes: arr(cms.dailyQuizzes),
  };
}

module.exports = { buildSnapshot };
