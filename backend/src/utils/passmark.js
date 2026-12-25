// The pass mark of a lesson ("level") quiz. Every question is worth one mark, so the marks available are the number of questions the
// session served. The learner passes with at least `percent` of them (default 50, `quiz.lessonPassPercent`). The requirement is always
// derived from the questions of that lesson, never a fixed number of marks, and rounds up: 3 questions need 2 marks, 5 need 3.

const MARK_PER_QUESTION = 1;

/** Marks available for a session that served `questionCount` questions. */
const totalMarks = (questionCount) => questionCount * MARK_PER_QUESTION;

/** The least marks that pass, for `marks` available. */
const requiredMarks = (marks, percent) => Math.ceil((marks * percent) / 100);

/** True when `scored` marks out of `marks` reach the pass mark. A session with nothing to answer never passes. */
const isPassed = (scored, marks, percent) => marks > 0 && scored >= requiredMarks(marks, percent);

module.exports = { MARK_PER_QUESTION, totalMarks, requiredMarks, isPassed };
