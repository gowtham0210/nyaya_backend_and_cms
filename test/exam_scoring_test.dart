import 'package:flutter_test/flutter_test.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/exam_state.dart';

void main() {
  final content = const MockContentSource().loadSync();

  test('every exam question exists', () {
    for (final e in content.exams) {
      for (final id in e.questionIds) {
        expect(content.question(id), isNotNull, reason: '${e.id} -> $id');
      }
    }
  });

  test('scores correct, wrong and skipped with negative marking', () {
    final exam = content.exams.first;
    final ids = exam.questionIds;
    final answers = <String, int>{};
    // First: correct. Second: wrong. Rest: skipped.
    final q0 = content.question(ids[0])!;
    final q1 = content.question(ids[1])!;
    answers[ids[0]] = q0.answer;
    answers[ids[1]] = (q1.answer + 1) % q1.options.length;
    final a = ExamScoring.score(exam: exam, content: content, answers: answers, marked: {}, secondsUsed: 100, id: 't');
    expect(a.correct, 1);
    expect(a.wrong, 1);
    expect(a.skipped, ids.length - 2);
    expect(a.score, closeTo(exam.correctMarks - exam.negativeMarks, 1e-9));
    expect(a.maxScore, exam.maxMarks);
    expect(a.sectionScores.length, exam.sections.length);
  });

  test('all correct gives full marks', () {
    final exam = content.exams.first;
    final answers = {for (final id in exam.questionIds) id: content.question(id)!.answer};
    final a = ExamScoring.score(exam: exam, content: content, answers: answers, marked: {}, secondsUsed: 1, id: 'full');
    expect(a.score, exam.maxMarks);
    expect(a.wrong, 0);
    expect(a.percentile, greaterThan(90));
  });

  test('every question has a valid answer index', () {
    for (final q in content.questions) {
      expect(q.answer, inInclusiveRange(0, q.options.length - 1), reason: q.id);
    }
  });
}
