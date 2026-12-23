// learner_context: what the signed-in learner is looking at and struggling with. READ ONLY and ONLY the caller's own data:
// the user id comes from the verified login (ctx.userId), never from the model's input (the tool takes no input at all).
// Returns context, not citable law: it has no passages.
const { z } = require('zod');
const defaultDb = require('../../config/database');
const L = require('./lookup');

async function learnerContext(db, ctx) {
  if (!ctx.userId) return { notFound: { reason: 'no_user', message: 'No signed-in learner. Continue without personal context.' } };
  const settings = (await db.query('select lang, goal_id, explanation, exam_days, daily_goal_min from public.user_settings where user_id = $1', [ctx.userId])).rows[0] || {};
  const mistakes = (await db.query(
    `select a.question_id, a.answered_at, q.stem, q.topic, q.section
       from public.quiz_session_answers a
       join public.quiz_sessions s on s.id = a.session_id
       left join public.cms_questions q on q.id = a.question_id
      where s.user_id = $1 and not a.is_correct order by a.answered_at desc limit 5`, [ctx.userId])).rows;
  const weak = (await db.query(
    `select q.topic, count(*)::int as wrong
       from public.quiz_session_answers a
       join public.quiz_sessions s on s.id = a.session_id
       join public.cms_questions q on q.id = a.question_id
      where s.user_id = $1 and not a.is_correct and a.answered_at > now() - interval '30 days' and q.topic is not null
      group by q.topic order by wrong desc, q.topic limit 3`, [ctx.userId])).rows;
  return {
    passages: [],
    context: {
      language: settings.lang || 'en',
      examGoal: settings.goal_id || null,
      explanationStyle: settings.explanation || null,
      daysToExam: settings.exam_days ?? null,
      lookingAt: ctx.entry || null, // { type: 'quiz'|'section'|'judgment'|'news', id } set by the chat layer from the app's request
      recentMistakes: mistakes.map((m) => ({ questionId: m.question_id, question: m.stem ? String(m.stem).slice(0, 240) : null, topic: m.topic, section: m.section, at: L.dateOf(m.answered_at) })),
      weakTopics: weak.map((w) => ({ topic: w.topic, wrongAnswers: w.wrong })),
    },
  };
}

const tools = [{
  name: 'learner_context',
  description: 'Read what this learner is looking at in the app (a quiz question, section or judgment), their language, exam goal, recent mistakes and weak topics. Takes no input; it only ever returns the signed-in learner\'s own data. Use it for "why is this answer right?" and to pitch the explanation. It is context, not law: never cite it.',
  schema: z.object({}).strict(),
  run: (input, ctx) => learnerContext(ctx.db || defaultDb, ctx),
}];

module.exports = { tools, learnerContext };
