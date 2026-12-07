import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/exam.dart';
import '../data/repositories/content_source.dart';
import 'app_state.dart';
import 'progress_state.dart';

/// Pure scoring, kept free of UI so it can be unit-tested and later swapped
/// for server-side scoring.
abstract final class ExamScoring {
  static MockAttempt score({
    required MockExam exam,
    required AppContent content,
    required Map<String, int> answers,
    required Set<String> marked,
    required int secondsUsed,
    required String id,
    DateTime? now,
  }) {
    var correct = 0, wrong = 0, skipped = 0;
    var score = 0.0;
    final sections = <String, SectionScore>{};
    for (final sec in exam.sections) {
      var c = 0, w = 0, s = 0;
      for (final qid in sec.questionIds) {
        final q = content.question(qid);
        final a = answers[qid];
        if (q == null || a == null) {
          s++;
        } else if (a == q.answer) {
          c++;
        } else {
          w++;
        }
      }
      final sc = c * exam.correctMarks - w * exam.negativeMarks;
      sections[sec.name] = SectionScore(correct: c, wrong: w, skipped: s, score: sc, max: sec.questionIds.length * exam.correctMarks);
      correct += c;
      wrong += w;
      skipped += s;
      score += sc;
    }
    final ratio = exam.maxMarks == 0 ? 0.0 : (score / exam.maxMarks).clamp(0.0, 1.0);
    final percentile = (8 + ratio * 90).clamp(1.0, 99.0).roundToDouble();
    final rank = (exam.participants * (1 - percentile / 100)).round() + 1;
    return MockAttempt(
      id: id,
      examId: exam.id,
      title: exam.title,
      kind: exam.kind,
      finishedAt: now ?? DateTime.now(),
      answers: answers,
      marked: marked,
      secondsUsed: secondsUsed,
      correct: correct,
      wrong: wrong,
      skipped: skipped,
      score: score,
      maxScore: exam.maxMarks,
      rank: rank,
      percentile: percentile,
      sectionScores: sections,
      questionIds: exam.questionIds,
    );
  }
}

enum QStatus { notVisited, notAnswered, answered, marked, answeredMarked }

class ExamState {
  const ExamState({
    required this.exam,
    required this.order,
    this.answers = const {},
    this.marked = const {},
    this.visited = const {},
    this.index = 0,
    required this.remaining,
    this.attemptId,
    this.timedOut = false,
  });

  final MockExam exam;
  final List<String> order;
  final Map<String, int> answers;
  final Set<String> marked;
  final Set<String> visited;
  final int index;
  final int remaining;

  /// Set once submitted.
  final String? attemptId;
  final bool timedOut;

  String get currentId => order[index];
  int get total => order.length;
  int get answeredCount => answers.length;
  int get markedCount => marked.length;
  int get unansweredCount => total - answers.length;
  int get totalSeconds => exam.durationMin * 60;
  bool get submitted => attemptId != null;

  QStatus statusOf(String id) {
    final a = answers.containsKey(id);
    final m = marked.contains(id);
    if (a && m) return QStatus.answeredMarked;
    if (m) return QStatus.marked;
    if (a) return QStatus.answered;
    return visited.contains(id) ? QStatus.notAnswered : QStatus.notVisited;
  }

  ExamState copyWith({
    Map<String, int>? answers,
    Set<String>? marked,
    Set<String>? visited,
    int? index,
    int? remaining,
    String? attemptId,
    bool? timedOut,
  }) =>
      ExamState(
        exam: exam,
        order: order,
        answers: answers ?? this.answers,
        marked: marked ?? this.marked,
        visited: visited ?? this.visited,
        index: index ?? this.index,
        remaining: remaining ?? this.remaining,
        attemptId: attemptId ?? this.attemptId,
        timedOut: timedOut ?? this.timedOut,
      );
}

class ExamController extends Notifier<ExamState?> {
  Timer? _timer;

  @override
  ExamState? build() {
    ref.onDispose(() => _timer?.cancel());
    return null;
  }

  void start(MockExam exam) {
    _timer?.cancel();
    final order = exam.questionIds;
    state = ExamState(exam: exam, order: order, visited: {order.first}, remaining: exam.durationMin * 60);
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  void _tick() {
    final s = state;
    if (s == null || s.submitted) return;
    if (s.remaining <= 1) {
      state = s.copyWith(remaining: 0, timedOut: true);
      submit();
      return;
    }
    state = s.copyWith(remaining: s.remaining - 1);
  }

  void goTo(int i) {
    final s = state;
    if (s == null || i < 0 || i >= s.total) return;
    state = s.copyWith(index: i, visited: {...s.visited, s.order[i]});
  }

  void next() => goTo((state?.index ?? 0) + 1);
  void prev() => goTo((state?.index ?? 0) - 1);

  void answer(int option) {
    final s = state;
    if (s == null || s.submitted) return;
    state = s.copyWith(answers: {...s.answers, s.currentId: option});
  }

  void clearAnswer() {
    final s = state;
    if (s == null) return;
    final a = {...s.answers}..remove(s.currentId);
    state = s.copyWith(answers: a);
  }

  void toggleMark() {
    final s = state;
    if (s == null) return;
    final m = {...s.marked};
    if (!m.remove(s.currentId)) m.add(s.currentId);
    state = s.copyWith(marked: m);
  }

  /// Scores the attempt, stores it in history and stops the timer.
  String? submit() {
    final s = state;
    if (s == null || s.submitted) return s?.attemptId;
    _timer?.cancel();
    final id = 'att-${DateTime.now().millisecondsSinceEpoch}';
    final attempt = ExamScoring.score(
      exam: s.exam,
      content: ref.read(contentProvider),
      answers: s.answers,
      marked: s.marked,
      secondsUsed: s.totalSeconds - s.remaining,
      id: id,
    );
    ref.read(attemptsProvider.notifier).add(attempt);
    ref.read(progressProvider.notifier).finishQuiz(
          correct: attempt.correct,
          total: attempt.correct + attempt.wrong + attempt.skipped,
          xp: attempt.correct * 5,
          minutes: (attempt.secondsUsed / 60).ceil(),
        );
    state = s.copyWith(attemptId: id);
    return id;
  }

  void clear() {
    _timer?.cancel();
    state = null;
  }
}

final examProvider = NotifierProvider<ExamController, ExamState?>(ExamController.new);
