import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/widgets/feedback.dart';
import '../../data/mock/mock_exams.dart';
import '../../data/models/discover.dart';
import '../../data/models/learning.dart';
import '../../data/repositories/content_source.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../../state/quiz_state.dart';

/// Builds [QuizConfig]s and launches the quiz screen.
abstract final class QuizPlans {
  static const _dailyIds = ['bns-5', 'coi-2', 'bns-1', 'coi-3', 'bns-8'];

  /// Today's quiz as set in the CMS, or the built-in five if none is usable.
  static QuizConfig daily(AppContent c) {
    final d = c.todaysDailyQuiz();
    final ids = [for (final id in d?.questionIds ?? const <String>[]) if (c.question(id) != null) id];
    if (d == null || ids.isEmpty) {
      return const QuizConfig(
        kind: QuizKind.daily,
        title: 'Daily quiz',
        chip: 'Daily quiz · BNS and Constitution',
        questionIds: _dailyIds,
        minutes: 4,
      );
    }
    return QuizConfig(
      kind: QuizKind.daily,
      title: 'Daily quiz',
      chip: d.chip.isEmpty ? 'Daily quiz' : d.chip,
      questionIds: ids,
      minutes: d.minutes,
      xpPerCorrect: (d.xp / ids.length).round().clamp(1, 1000),
    );
  }

  static QuizConfig lesson(AppContent c, Lesson l) {
    final ch = c.chapter(l.chapterId)!;
    final sub = c.subject(ch.subjectId);
    return QuizConfig(
      kind: QuizKind.lesson,
      title: l.title,
      chip: '${sub?.code ?? ''} · ${l.title}',
      questionIds: l.questionIds,
      lessonId: l.id,
      xpPerCorrect: (l.xp / 5).round(),
      minutes: l.minutes,
      backRoute: R.chapter(ch.id),
    );
  }

  static QuizConfig subject(AppContent c, Subject s, {int count = 10, bool weak = false, String? label}) {
    var qs = c.subjectQuestions(s.id);
    if (weak) {
      final prog = [for (final q in qs) q]..sort((a, b) => a.chosenPct.compareTo(b.chosenPct));
      qs = prog;
    } else {
      qs = [...qs]..shuffle();
    }
    return QuizConfig(
      kind: weak ? QuizKind.weak : QuizKind.subject,
      title: label ?? '${s.title} practice',
      chip: '${s.code} · ${label ?? 'Practice'}',
      questionIds: [for (final q in qs.take(count)) q.id],
      backRoute: R.subject(s.id),
      minutes: (count * 0.4).ceil(),
    );
  }

  static QuizConfig fromSet(PracticeSet s, {String back = R.practice}) => QuizConfig(
        kind: s.passage ? QuizKind.passage : QuizKind.practice,
        title: s.title,
        chip: s.title,
        questionIds: s.questionIds,
        minutes: s.minutes,
        backRoute: back,
      );

  static const _judgmentQs = {
    'puttaswamy': ['coi-3', 'coi-11'],
    'kesavananda': ['coi-4', 'coi-1'],
    'maneka': ['coi-11', 'coi-6'],
    'vishaka': ['coi-2', 'coi-16'],
    'navtej': ['coi-3', 'coi-2'],
    'dkbasu': ['bnss-2', 'coi-6'],
  };

  static QuizConfig judgment(Judgment j) => QuizConfig(
        kind: QuizKind.practice,
        title: j.title,
        chip: 'Judgment · ${j.title.split(' v.').first}',
        questionIds: j.questionIds.isNotEmpty ? j.questionIds : (_judgmentQs[j.id] ?? const ['coi-3', 'coi-11']),
        minutes: 2,
        backRoute: R.judgment(j.id),
      );

  static QuizConfig mixed(AppContent c, {int count = 10, String title = 'Quick 10'}) {
    final all = [...c.subjectQuestionsAll]..shuffle();
    return QuizConfig(
      kind: QuizKind.practice,
      title: title,
      chip: 'Mixed topics',
      questionIds: [for (final q in all.take(count)) q.id],
      mixed: true,
      minutes: (count * 0.4).ceil(),
    );
  }
}

extension on AppContent {
  List<Question> get subjectQuestionsAll => [for (final q in questions) if (q.subjectId != 'clat') q];
}

/// Starts [config] and opens the quiz, checking the free daily limit first.
void launchQuiz(BuildContext context, WidgetRef ref, QuizConfig config, {bool replace = false}) {
  final prog = ref.read(progressProvider);
  final isPro = ref.read(userProvider).isPro;
  final limited = !isPro && prog.setsUsed >= prog.dailyLimit && config.kind != QuizKind.daily && config.kind != QuizKind.review && config.kind != QuizKind.warmup;
  if (limited) {
    context.push(R.pro, extra: 'limit');
    return;
  }
  if (config.questionIds.isEmpty) {
    showToast(context, 'No questions available here yet', icon: 'info');
    return;
  }
  ref.read(quizProvider.notifier).start(config);
  replace ? context.pushReplacement(R.quiz) : context.push(R.quiz);
}
