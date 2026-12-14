import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/learning.dart';
import '../data/remote/quiz_server.dart';
import '../data/repositories/content_source.dart';
import 'app_state.dart';
import 'progress_state.dart';
import 'server_sync.dart';

enum QuizKind { daily, lesson, practice, review, warmup, subject, weak, passage }

/// What to play. Created by whoever launches a quiz and passed to `/quiz`.
class QuizConfig {
  const QuizConfig({
    required this.kind,
    required this.title,
    required this.chip,
    required this.questionIds,
    this.lessonId,
    this.backRoute = '/home',
    this.xpPerCorrect = 10,
    this.mixed = false,
    this.minutes = 3,
  });

  final QuizKind kind;
  final String title;

  /// Small label above each question ("BNS · Murder vs culpable homicide").
  final String chip;
  final List<String> questionIds;
  final String? lessonId;
  final String backRoute;
  final int xpPerCorrect;
  final bool mixed;
  final int minutes;
}

class AnswerRecord {
  const AnswerRecord({required this.questionId, required this.chosen, required this.correct, required this.xp});
  final String questionId;
  final int chosen;
  final bool correct;
  final int xp;
}

class QuizState {
  const QuizState({
    required this.config,
    this.index = 0,
    this.selected,
    this.checked = false,
    this.records = const [],
    this.combo = 0,
    this.hidden = const {},
    this.fifty = 2,
    this.adjourn = 1,
    this.poll = 1,
    this.pollPct,
    this.finished = false,
    this.revealed = const {},
    this.checking = false,
    this.notice,
  });

  final QuizConfig config;
  final int index;
  final int? selected;
  final bool checked;
  final List<AnswerRecord> records;
  final int combo;

  /// Options removed by 50-50 for the current question.
  final Set<int> hidden;
  final int fifty;
  final int adjourn;
  final int poll;
  final List<int>? pollPct;
  final bool finished;

  /// Feedback the backend gave for questions this device holds no answer for (question id to feedback).
  final Map<String, ServerFeedback> revealed;

  /// True while the backend is scoring the selected option.
  final bool checking;

  /// A one-off message for the screen (for example "could not check the answer"); cleared by the next action.
  final String? notice;

  /// The right option for [q]: the backend's if it revealed one, else the one this device knows (-1 if neither).
  int answerOf(Question q) => revealed[q.id]?.correctIndex ?? q.answer;
  String explanationOf(Question q) => revealed[q.id]?.explanation ?? q.explanation;
  List<String> refsOf(Question q) => revealed[q.id]?.refs ?? q.refs;
  String? memoryTrickOf(Question q) => revealed[q.id] != null ? revealed[q.id]!.memoryTrick : q.memoryTrick;

  int get total => config.questionIds.length;
  int get correct => records.where((r) => r.correct).length;
  int get wrong => records.where((r) => !r.correct).length;
  int get maxCombo {
    var best = 0, run = 0;
    for (final r in records) {
      run = r.correct ? run + 1 : 0;
      if (run > best) best = run;
    }
    return best;
  }

  int get baseXp => records.fold(0, (a, r) => a + config.xpPerCorrect * (r.correct ? 1 : 0));
  int get comboXp => records.fold(0, (a, r) => a + (r.xp - (r.correct ? config.xpPerCorrect : 0)));
  int get dailyBonus => config.kind == QuizKind.daily ? 10 : 0;
  int get totalXp => baseXp + comboXp + dailyBonus;

  QuizState copyWith({
    int? index,
    int? Function()? selected,
    bool? checked,
    List<AnswerRecord>? records,
    int? combo,
    Set<int>? hidden,
    int? fifty,
    int? adjourn,
    int? poll,
    List<int>? Function()? pollPct,
    bool? finished,
    Map<String, ServerFeedback>? revealed,
    bool? checking,
    String? Function()? notice,
  }) =>
      QuizState(
        config: config,
        index: index ?? this.index,
        selected: selected == null ? this.selected : selected(),
        checked: checked ?? this.checked,
        records: records ?? this.records,
        combo: combo ?? this.combo,
        hidden: hidden ?? this.hidden,
        fifty: fifty ?? this.fifty,
        adjourn: adjourn ?? this.adjourn,
        poll: poll ?? this.poll,
        pollPct: pollPct == null ? this.pollPct : pollPct(),
        finished: finished ?? this.finished,
        revealed: revealed ?? this.revealed,
        checking: checking ?? this.checking,
        notice: notice == null ? this.notice : notice(),
      );
}

class QuizController extends Notifier<QuizState?> {
  @override
  QuizState? build() => null;

  AppContent get _c => ref.read(contentProvider);

  QuizServer _server = QuizServer();

  /// Replaces the backend connection (tests).
  void useServer(QuizServer s) => _server = s;

  void start(QuizConfig config) {
    _server = QuizServer();
    state = QuizState(config: config);
  }

  void clear() => state = null;

  String get _kind => switch (state?.config.kind) {
        QuizKind.daily => 'daily',
        QuizKind.lesson => 'lesson',
        _ => 'other',
      };

  Future<ServerFeedback?> _submit(Question q, int chosen) {
    final cfg = state!.config;
    return _server.answer(
      kind: _kind,
      lessonId: cfg.lessonId,
      subjectId: q.subjectId,
      questionIds: cfg.questionIds,
      questionId: q.id,
      chosenIndex: chosen,
    );
  }

  Question? get current {
    final s = state;
    if (s == null || s.index >= s.total) return null;
    return _c.question(s.config.questionIds[s.index]);
  }

  void select(int i) {
    final s = state;
    if (s == null || s.checked || s.hidden.contains(i)) return;
    state = s.copyWith(selected: () => i);
  }

  /// Locks in the selected option and records the result.
  void check() {
    final s = state;
    final q = current;
    if (s == null || q == null || s.selected == null || s.checked || s.checking) return;
    if (!q.hasAnswer) {
      unawaited(_checkOnServer(q, s.selected!));
      return;
    }
    unawaited(_submit(q, s.selected!)); // known answer: score now, and let the backend record it too
    _record(q, s.selected!, s.selected == q.answer);
  }

  /// A question this device holds no answer for: the backend scores it. Nothing is recorded if it cannot.
  Future<void> _checkOnServer(Question q, int chosen) async {
    state = state!.copyWith(checking: true, notice: () => null);
    final fb = await _submit(q, chosen);
    final s = state;
    if (s == null || s.finished || current?.id != q.id || s.checked) return;
    if (fb == null) {
      state = s.copyWith(checking: false, notice: () => 'Could not check this answer. Check your connection and try again.');
      return;
    }
    state = s.copyWith(revealed: {...s.revealed, q.id: fb}, checking: false);
    _record(q, chosen, fb.correct);
  }

  void _record(Question q, int chosen, bool ok) {
    final s = state;
    if (s == null) return;
    final combo = ok ? s.combo + 1 : 0;
    final xp = ok ? s.config.xpPerCorrect + (combo >= 3 ? 5 : 0) : 0;
    state = s.copyWith(
      checked: true,
      combo: combo,
      records: [...s.records, AnswerRecord(questionId: q.id, chosen: chosen, correct: ok, xp: xp)],
    );
    if (!ok && q.hasAnswer) ref.read(progressProvider.notifier).recordMistake(q.id);
  }

  /// Moves to the next question, or finishes the quiz.
  void next() {
    final s = state;
    if (s == null) return;
    if (s.index + 1 >= s.total) {
      state = s.copyWith(finished: true);
      return;
    }
    state = s.copyWith(index: s.index + 1, selected: () => null, checked: false, hidden: {}, pollPct: () => null, notice: () => null);
  }

  void useFifty() {
    final s = state;
    final q = current;
    if (s == null || q == null || !q.hasAnswer || s.fifty <= 0 || s.checked || s.hidden.isNotEmpty) return;
    final wrong = [for (var i = 0; i < q.options.length; i++) if (i != q.answer) i]..shuffle();
    state = s.copyWith(hidden: wrong.take(2).toSet(), fifty: s.fifty - 1, selected: () => s.selected != null && wrong.take(2).contains(s.selected) ? null : s.selected);
  }

  /// "Adjourn" skips the question without penalty; it returns later in the quiz.
  void useAdjourn() {
    final s = state;
    final q = current;
    if (s == null || q == null || s.adjourn <= 0 || s.checked) return;
    final ids = [...s.config.questionIds];
    final id = ids.removeAt(s.index);
    ids.add(id);
    final cfg = QuizConfig(
      kind: s.config.kind,
      title: s.config.title,
      chip: s.config.chip,
      questionIds: ids,
      lessonId: s.config.lessonId,
      backRoute: s.config.backRoute,
      xpPerCorrect: s.config.xpPerCorrect,
      mixed: s.config.mixed,
      minutes: s.config.minutes,
    );
    state = QuizState(
      config: cfg,
      index: s.index,
      records: s.records,
      combo: s.combo,
      fifty: s.fifty,
      adjourn: s.adjourn - 1,
      poll: s.poll,
      revealed: s.revealed,
    );
  }

  void usePoll() {
    final s = state;
    final q = current;
    if (s == null || q == null || !q.hasAnswer || s.poll <= 0 || s.checked) return;
    final n = q.options.length;
    final base = q.chosenPct.clamp(35, 80);
    final rest = (100 - base) ~/ (n - 1);
    final pct = [for (var i = 0; i < n; i++) i == q.answer ? base : rest];
    state = s.copyWith(poll: s.poll - 1, pollPct: () => pct);
  }

  /// The backend records the quiz and pays XP, coins and streak. Its totals are then read back (once, even if this
  /// is retried: the backend never pays a session twice).
  Future<void> _finishOnServer(bool serverPays) async {
    final result = await _server.complete();
    if (result != null && serverPays) await ref.read(serverSyncProvider.notifier).afterQuiz();
  }

  /// Commits XP/streak/lesson progress. Call once from the result screen.
  int commit() {
    final s = state;
    if (s == null) return 0;
    final serverPays = ref.read(serverSyncProvider.notifier).serverRewards;
    unawaited(_finishOnServer(serverPays));
    return ref.read(progressProvider.notifier).finishQuiz(
          correct: s.correct,
          total: s.total,
          xp: s.totalXp,
          lessonId: s.config.lessonId,
          daily: s.config.kind == QuizKind.daily,
          minutes: s.config.minutes,
          applyTotals: !serverPays,
        );
  }
}

final quizProvider = NotifierProvider<QuizController, QuizState?>(QuizController.new);
