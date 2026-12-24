// Practice tools: the quiz question the learner is looking at, practice questions on a topic, and flashcards. READ ONLY, from the published CMS content.
// Quiz questions and flashcards are STUDY MATERIAL, not law: they are returned as passages so the model can say "this question is about ..." and
// the answer checker can see what they said, but they never prove a legal point. Legal points still need a section or judgment from the other tools.
const { z } = require('zod');
const defaultDb = require('../../config/database');
const ids = require('../ids');
const L = require('./lookup');

const LETTERS = 'ABCDEFGH';
const qText = (q, { reveal }) => {
  const options = (q.options || []).map((o, i) => `${LETTERS[i]}. ${o}`).join('\n');
  const answer = q.answer == null ? null : `${LETTERS[q.answer]}. ${(q.options || [])[q.answer]}`;
  return [
    `Question: ${q.stem}`, options,
    reveal ? `Correct answer: ${answer ?? 'not recorded'}` : `(Correct answer: ${answer ?? 'not recorded'}. Do NOT tell the learner until they have answered.)`,
    q.explanation ? `Explanation: ${q.explanation}` : '',
    q.refs && q.refs.length ? `References named by the question: ${q.refs.join(', ')} (check them with get_section before relying on them)` : '',
  ].filter(Boolean).join('\n');
};
const qPassage = (q, opts) => ({
  id: ids.quizId(q.id), kind: 'quiz', label: `Quiz question${q.topic ? ` · ${q.topic}` : ''}`, text: L.cap(qText(q, opts), 1400).text, canQuoteAsHeld: false,
  meta: { topic: q.topic || null, section: q.section || null, note: 'Study material from the app, not law. Do not cite it for a legal point.' },
});

async function getQuizQuestion(db, ctx, { questionId }) {
  const id = questionId || (ctx.entry && ctx.entry.type === 'quiz' ? ctx.entry.id : null);
  if (!id) return { notFound: { reason: 'no_question', message: 'No quiz question is open. Ask the learner which question they mean.' } };
  const q = (await db.query('select id, stem, options, answer, explanation, refs, topic, section from public.cms_questions where id = $1', [id])).rows[0];
  if (!q) return { notFound: { reason: 'no_match', message: 'That quiz question does not exist. Say you could not find it.' } };
  return { passages: [qPassage(q, { reveal: true })], notes: ['Explain WHY the answer is right and the others are wrong, using get_section for any section it names. The explanation field is a study note: verify its law with the tools.'] };
}

async function practiceQuestions(db, ctx, { topic, count }) {
  const like = `%${String(topic).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const rows = (await db.query(
    `select id, stem, options, answer, explanation, refs, topic, section from public.cms_questions
      where options is not null and answer is not null and (topic ilike $1 or section ilike $1 or stem ilike $1) order by random() limit $2`, [like, count])).rows;
  if (!rows.length) return { notFound: { reason: 'no_match', message: 'No practice questions on this topic yet. Say so and offer to explain the topic instead.' } };
  return { passages: rows.map((q) => qPassage(q, { reveal: false })), notes: ['Ask ONE question at a time, show only the options, and wait for the learner. Reveal the answer after they reply.'] };
}

async function findFlashcards(db, ctx, { topic, count }) {
  const like = `%${String(topic).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const rows = (await db.query('select id, front, back, ref from public.cms_flashcards where front ilike $1 or back ilike $1 or ref ilike $1 order by position limit $2', [like, count])).rows;
  if (!rows.length) return { notFound: { reason: 'no_match', message: 'No flashcards on this topic yet. Say so.' } };
  return {
    passages: rows.map((c) => ({ id: ids.cardId(c.id), kind: 'flashcard', label: `Flashcard${c.ref ? ` · ${c.ref}` : ''}`, text: `Front: ${c.front}\nBack: ${c.back}`, canQuoteAsHeld: false, meta: { note: 'Study material from the app, not law.' } })),
    notes: ['Show the front first, then the back when the learner is ready. Verify any section a card names with get_section before stating it as law.'],
  };
}

const topic = z.string().trim().min(2).max(100);
const count = (max, dflt) => z.number().int().min(1).max(max).default(dflt);
const tools = [
  {
    name: 'get_quiz_question',
    description: 'Read a quiz question from the app with its options, correct answer and written explanation, to explain why an answer is right. Without an input it reads the question the learner has open. It is study material, not law: check every section it names with get_section.',
    schema: z.object({ questionId: z.string().trim().min(1).max(200).optional() }).strict(),
    run: (input, ctx) => getQuizQuestion(ctx.db || defaultDb, ctx, input),
  },
  {
    name: 'practice_questions',
    description: 'Find practice quiz questions on a topic ("bail", "cheating", "Article 21") when the learner asks to be quizzed. Ask one question at a time and do not reveal the answer before the learner replies.',
    schema: z.object({ topic, count: count(3, 1) }).strict(),
    run: (input, ctx) => practiceQuestions(ctx.db || defaultDb, ctx, input),
  },
  {
    name: 'find_flashcards',
    description: 'Find flashcards on a topic for revision. Flashcards are study material, not law: verify any section they name with get_section.',
    schema: z.object({ topic, count: count(5, 3) }).strict(),
    run: (input, ctx) => findFlashcards(ctx.db || defaultDb, ctx, input),
  },
];

module.exports = { tools, getQuizQuestion, practiceQuestions, findFlashcards };
