import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import '../data/models/learning.dart';
import '../data/repositories/content_source.dart';
import 'app_state.dart';

class RoundResult {
  const RoundResult({required this.questionId, required this.me, required this.opp, required this.meCorrect, required this.oppCorrect});
  final String questionId;
  final int me;
  final int opp;
  final bool? meCorrect;
  final bool? oppCorrect;
}

enum BattlePhase { lobby, found, countdown, live, verdict }

class BattleState {
  const BattleState({
    required this.opponent,
    required this.topic,
    required this.questionIds,
    this.phase = BattlePhase.found,
    this.index = 0,
    this.secondsLeft = 15,
    this.selected,
    this.locked = false,
    this.oppLocked = false,
    this.revealed = false,
    this.results = const [],
    this.countdown = 3,
  });

  final Opponent opponent;
  final String topic;
  final List<String> questionIds;
  final BattlePhase phase;
  final int index;
  final int secondsLeft;
  final int? selected;
  final bool locked;
  final bool oppLocked;
  final bool revealed;
  final List<RoundResult> results;
  final int countdown;

  static const rounds = 5;
  static const roundSeconds = 15;

  int get myScore => results.fold(0, (a, r) => a + r.me);
  int get oppScore => results.fold(0, (a, r) => a + r.opp);
  bool get won => myScore >= oppScore;

  BattleState copyWith({
    BattlePhase? phase,
    int? index,
    int? secondsLeft,
    int? Function()? selected,
    bool? locked,
    bool? oppLocked,
    bool? revealed,
    List<RoundResult>? results,
    int? countdown,
  }) =>
      BattleState(
        opponent: opponent,
        topic: topic,
        questionIds: questionIds,
        phase: phase ?? this.phase,
        index: index ?? this.index,
        secondsLeft: secondsLeft ?? this.secondsLeft,
        selected: selected == null ? this.selected : selected(),
        locked: locked ?? this.locked,
        oppLocked: oppLocked ?? this.oppLocked,
        revealed: revealed ?? this.revealed,
        results: results ?? this.results,
        countdown: countdown ?? this.countdown,
      );
}

/// Local 1v1 battle: the opponent is simulated.
class BattleController extends Notifier<BattleState?> {
  Timer? _timer;
  final _rng = Random();
  late List<({bool correct, int at})> _oppPlan;
  int _tickOfRound = 0;

  @override
  BattleState? build() {
    ref.onDispose(() => _timer?.cancel());
    return null;
  }

  AppContent get _c => ref.read(contentProvider);

  /// Picks an opponent and questions for [topic] ("Mixed", "BNS and BNSS", ...).
  void findMatch(String topic) {
    _timer?.cancel();
    final opp = _c.opponents[_rng.nextInt(_c.opponents.length)];
    final subjects = switch (topic) {
      'BNS and BNSS' => ['bns', 'bnss'],
      'Constitution' => ['coi'],
      'Contract' => ['ica'],
      _ => ['bns', 'bnss', 'coi', 'ica', 'torts'],
    };
    final pool = <Question>[for (final q in _c.questions) if (subjects.contains(q.subjectId)) q]..shuffle(_rng);
    state = BattleState(opponent: opp, topic: topic, questionIds: [for (final q in pool.take(BattleState.rounds)) q.id]);
  }

  void startCountdown() {
    final s = state;
    if (s == null) return;
    _timer?.cancel();
    state = s.copyWith(phase: BattlePhase.countdown, countdown: 3);
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      final cur = state;
      if (cur == null) return t.cancel();
      if (cur.countdown <= 1) {
        t.cancel();
        _beginRound(0);
      } else {
        state = cur.copyWith(countdown: cur.countdown - 1);
      }
    });
  }

  void _beginRound(int i) {
    final s = state;
    if (s == null) return;
    final q = _c.question(s.questionIds[i]);
    _oppPlan = [(correct: _rng.nextDouble() < 0.62, at: 3 + _rng.nextInt(9))];
    _tickOfRound = 0;
    state = s.copyWith(
      phase: BattlePhase.live,
      index: i,
      secondsLeft: BattleState.roundSeconds,
      selected: () => null,
      locked: false,
      oppLocked: false,
      revealed: false,
    );
    assert(q != null);
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  void _tick() {
    final s = state;
    if (s == null || s.phase != BattlePhase.live || s.revealed) return;
    _tickOfRound++;
    final left = s.secondsLeft - 1;
    final oppLocked = s.oppLocked || _tickOfRound >= _oppPlan.first.at;
    state = s.copyWith(secondsLeft: left, oppLocked: oppLocked);
    if (left <= 0) _reveal();
  }

  void select(int i) {
    final s = state;
    if (s == null || s.locked || s.revealed || s.phase != BattlePhase.live) return;
    state = s.copyWith(selected: () => i, locked: true);
    _reveal();
  }

  void _reveal() {
    final s = state;
    if (s == null || s.revealed) return;
    _timer?.cancel();
    final q = _c.question(s.questionIds[s.index])!;
    final mine = s.selected;
    final meCorrect = mine == null ? null : mine == q.answer;
    final oppCorrect = _oppPlan.first.correct;
    final me = meCorrect == true ? 10 + (s.secondsLeft ~/ 3) : 0;
    final opp = oppCorrect ? 10 + ((BattleState.roundSeconds - _oppPlan.first.at) ~/ 3) : 0;
    state = s.copyWith(
      revealed: true,
      results: [...s.results, RoundResult(questionId: q.id, me: me, opp: opp, meCorrect: meCorrect, oppCorrect: oppCorrect)],
    );
    _timer = Timer(const Duration(milliseconds: 1600), () {
      final cur = state;
      if (cur == null) return;
      if (cur.index + 1 >= BattleState.rounds) {
        state = cur.copyWith(phase: BattlePhase.verdict);
      } else {
        _beginRound(cur.index + 1);
      }
    });
  }

  void clear() {
    _timer?.cancel();
    state = null;
  }
}

final battleProvider = NotifierProvider<BattleController, BattleState?>(BattleController.new);
