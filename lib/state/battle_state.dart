import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import '../data/models/learning.dart';
import '../data/remote/arena_api.dart';
import '../data/repositories/content_source.dart';
import 'app_state.dart';
import 'server_sync.dart';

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
    this.online = false,
    this.battleId,
    this.current,
    this.correctIndex,
    this.waiting = false,
    this.outcome,
    this.notice,
    this.earnedXp = 0,
    this.earnedCoins = 0,
  });

  final Opponent opponent;

  /// True for a real match against another learner, scored by the backend. False for a practice match against a
  /// sample opponent: that one is local, pays nothing and never touches rankings.
  final bool online;
  final String? battleId;

  /// Online: the question the backend served for this round (no answer in it).
  final Question? current;

  /// Online: the right option, known only after this round was answered.
  final int? correctIndex;

  /// Online: every round answered, waiting for the opponent to finish.
  final bool waiting;

  /// Online: win | draw | loss once the backend has decided.
  final String? outcome;
  final String? notice;
  final int earnedXp;
  final int earnedCoins;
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
  bool get won => online ? outcome == 'win' : myScore >= oppScore;

  /// The right option for [q] in this round.
  int answerOf(Question q) => online ? (correctIndex ?? -1) : q.answer;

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
    Opponent? opponent,
    List<String>? questionIds,
    String? battleId,
    Question? Function()? current,
    int? Function()? correctIndex,
    bool? waiting,
    String? outcome,
    String? Function()? notice,
    int? earnedXp,
    int? earnedCoins,
  }) =>
      BattleState(
        online: online,
        battleId: battleId ?? this.battleId,
        current: current == null ? this.current : current(),
        correctIndex: correctIndex == null ? this.correctIndex : correctIndex(),
        waiting: waiting ?? this.waiting,
        outcome: outcome ?? this.outcome,
        notice: notice == null ? this.notice : notice(),
        earnedXp: earnedXp ?? this.earnedXp,
        earnedCoins: earnedCoins ?? this.earnedCoins,
        opponent: opponent ?? this.opponent,
        topic: topic,
        questionIds: questionIds ?? this.questionIds,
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

/// 1v1 battles. Two modes share the screens:
///  * practice: local, against a sample opponent, pays nothing and never touches rankings (findMatch);
///  * online: a real learner, every question, answer, score and reward decided by the backend (findOnline).
class BattleController extends Notifier<BattleState?> {
  Timer? _timer;
  ArenaApi _api = ArenaApi();
  int _ticket = 0;
  Duration pollEvery = const Duration(seconds: 2);
  int maxSearchPolls = 30;

  /// Tests.
  void useApi(ArenaApi a) => _api = a;
  ArenaApi get api => _api;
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
    _ticket++; // stops any online search still running
    final opp = _c.opponents[_rng.nextInt(_c.opponents.length)];
    final subjects = switch (topic) {
      'BNS and BNSS' => ['bns', 'bnss'],
      'Constitution' => ['coi'],
      'Contract' => ['ica'],
      _ => ['bns', 'bnss', 'coi', 'ica', 'torts'],
    };
    final pool = <Question>[for (final q in _c.questions) if (q.hasAnswer && subjects.contains(q.subjectId)) q]..shuffle(_rng);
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
        if (cur.online) {
          _beginOnlineRound();
        } else {
          _beginRound(0);
        }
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
    if (s.online) {
      unawaited(_submitOnline(i));
      return;
    }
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

  // ---------------------------------------------------------------- online

  bool _alive(int t) => t == _ticket && state != null && state!.online;

  /// Finds a real opponent: joins an open battle on the topic, or opens one and waits for somebody to join.
  Future<void> findOnline(String topicLabel) async {
    _timer?.cancel();
    final ticket = ++_ticket;
    final topic = ArenaApi.topicIds[topicLabel] ?? 'mixed';
    state = BattleState(
      opponent: const Opponent(name: 'Looking for an opponent…', city: '', xp: 0, won: 0, lost: 0),
      topic: topicLabel,
      questionIds: const [],
      phase: BattlePhase.lobby,
      online: true,
    );
    final open = await _api.openBattles(topic);
    if (!_alive(ticket)) return;
    if (open == null) return _fail(ticket);
    for (final b in open) {
      final joined = await _api.joinBattle(b['id'] as String);
      if (!_alive(ticket)) return;
      if (joined != null) return _matched(ticket, joined);
      if (_api.lastCode == 'ACCOUNT_REQUIRED' || _api.lastCode == 'NETWORK') return _fail(ticket);
    }
    final created = await _api.createBattle(topic);
    if (!_alive(ticket)) return;
    if (created == null) return _fail(ticket);
    final id = created['id'] as String;
    state = state!.copyWith(battleId: id);
    for (var i = 0; i < maxSearchPolls; i++) {
      await Future<void>.delayed(pollEvery);
      if (!_alive(ticket)) return;
      final b = await _api.battle(id);
      if (!_alive(ticket)) return;
      if (b == null) continue; // a dropped request: keep looking
      if (b['status'] == 'active') return _matched(ticket, b);
      if (b['status'] != 'open') return _fail(ticket, 'No opponent was available. Try again, or play a practice match.');
    }
    await _api.cancelBattle(id);
    if (_alive(ticket)) _fail(ticket, 'No opponent was available right now. Try again, or play a practice match.');
  }

  void _fail(int ticket, [String? message]) {
    if (!_alive(ticket)) return;
    final code = _api.lastCode;
    final text = message ??
        switch (code) {
          'ACCOUNT_REQUIRED' => 'Create an account to play real opponents. Practice matches are open to everyone.',
          'NETWORK' => 'Cannot reach the server. Check your connection, or play a practice match.',
          'UNAUTHORIZED' || 'NO_SESSION' => 'Sign in to play real opponents.',
          _ => 'Could not start a battle. Try again, or play a practice match.',
        };
    state = state!.copyWith(notice: () => text);
  }

  void _matched(int ticket, Map<String, dynamic> b) {
    if (!_alive(ticket)) return;
    final o = (b['opponent'] as Map?)?.cast<String, dynamic>() ?? (b['creator'] as Map?)?.cast<String, dynamic>() ?? const {};
    state = state!.copyWith(
      phase: BattlePhase.found,
      battleId: b['id'] as String?,
      opponent: Opponent(name: o['name'] as String? ?? 'Opponent', city: o['city'] as String? ?? '', xp: 0, won: 0, lost: 0),
    );
    _timer = Timer(const Duration(milliseconds: 1400), () {
      if (_alive(ticket) && state!.phase == BattlePhase.found) startCountdown();
    });
  }

  Future<void> _beginOnlineRound() async {
    final ticket = _ticket;
    final s = state;
    if (s == null || !s.online || s.battleId == null) return;
    final q = await _api.currentQuestion(s.battleId!);
    if (!_alive(ticket)) return;
    if (q == null) {
      // A failed request must not strand the learner: try again shortly, the backend keeps the clock.
      _timer = Timer(const Duration(seconds: 1), _beginOnlineRound);
      return;
    }
    if (q['finished'] == true) return _awaitFinish(ticket);
    final raw = (q['question'] as Map).cast<String, dynamic>();
    final question = Question(
      id: raw['id'] as String,
      subjectId: raw['subjectId'] as String? ?? '',
      topic: raw['topic'] as String? ?? '',
      stem: raw['stem'] as String? ?? '',
      options: [for (final o in (raw['options'] as List? ?? const [])) '$o'],
      answer: -1,
      explanation: '',
    );
    final round = (q['round'] as num).toInt();
    state = state!.copyWith(
      phase: BattlePhase.live,
      index: round - 1,
      secondsLeft: ((q['secondsLeft'] as num?)?.toInt() ?? BattleState.roundSeconds).clamp(1, BattleState.roundSeconds),
      selected: () => null,
      locked: false,
      oppLocked: false,
      revealed: false,
      current: () => question,
      correctIndex: () => null,
      notice: () => null,
    );
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => _onlineTick());
  }

  void _onlineTick() {
    final s = state;
    if (s == null || !s.online || s.phase != BattlePhase.live || s.revealed || s.locked) return;
    final left = s.secondsLeft - 1;
    state = s.copyWith(secondsLeft: left < 0 ? 0 : left);
    if (left <= 0) _onlineTimeout();
  }

  /// No answer in time: the backend records the round as a timeout; asking for the question again moves on.
  Future<void> _onlineTimeout() async {
    final s = state;
    if (s == null || s.revealed) return;
    _timer?.cancel();
    state = s.copyWith(
      locked: true,
      revealed: true,
      results: [...s.results, RoundResult(questionId: s.current?.id ?? '', me: 0, opp: 0, meCorrect: null, oppCorrect: null)],
    );
    _timer = Timer(const Duration(milliseconds: 1600), _beginOnlineRound);
  }

  Future<void> _submitOnline(int i) async {
    final ticket = _ticket;
    final s = state!;
    final q = s.current;
    if (q == null || s.battleId == null) return;
    state = s.copyWith(selected: () => i, locked: true, notice: () => null);
    _timer?.cancel();
    final r = await _api.answer(s.battleId!, q.id, i);
    if (!_alive(ticket)) return;
    if (r == null) {
      final code = _api.lastCode;
      if (code == 'NOT_CURRENT_QUESTION' || code == 'BATTLE_COMPLETED' || code == 'ALREADY_FINISHED') return _beginOnlineRound(); // the backend moved on without us
      // A dropped request: let the learner tap again while there is time left.
      state = state!.copyWith(selected: () => null, locked: false, notice: () => 'Connection problem. Tap your answer again.');
      _timer = Timer.periodic(const Duration(seconds: 1), (_) => _onlineTick());
      return;
    }
    final correct = r['correct'] == true;
    state = state!.copyWith(
      revealed: true,
      correctIndex: () => (r['correctIndex'] as num?)?.toInt(),
      results: [...state!.results, RoundResult(questionId: q.id, me: (r['points'] as num?)?.toInt() ?? 0, opp: 0, meCorrect: correct, oppCorrect: null)],
    );
    final finished = r['finished'] == true;
    _timer = Timer(const Duration(milliseconds: 1600), () => finished ? _awaitFinish(ticket) : _beginOnlineRound());
  }

  /// Every round answered. The backend ends the battle once the opponent has finished (or their rounds have timed out).
  Future<void> _awaitFinish(int ticket) async {
    if (!_alive(ticket)) return;
    state = state!.copyWith(waiting: true);
    final id = state!.battleId!;
    for (var i = 0; i < 40; i++) {
      final b = await _api.battle(id);
      if (!_alive(ticket)) return;
      if (b != null && b['status'] == 'completed') break;
      await Future<void>.delayed(pollEvery);
      if (!_alive(ticket)) return;
    }
    final r = await _api.result(id);
    if (!_alive(ticket)) return;
    if (r == null) {
      state = state!.copyWith(notice: () => 'The result is not ready yet. Check your battle history in a moment.');
      return;
    }
    final rounds = [for (final x in (r['rounds'] as List? ?? const [])) (x as Map).cast<String, dynamic>()];
    final rewards = (r['rewards'] as Map?)?.cast<String, dynamic>() ?? const {};
    final results = [
      for (final x in rounds)
        RoundResult(
          questionId: x['questionId'] as String,
          me: ((x['me'] as Map?)?['points'] as num?)?.toInt() ?? 0,
          opp: ((x['opponent'] as Map?)?['points'] as num?)?.toInt() ?? 0,
          meCorrect: (x['me'] as Map?)?['timedOut'] == true ? null : (x['me'] as Map?)?['correct'] as bool?,
          oppCorrect: (x['opponent'] as Map?)?['correct'] as bool?,
        )
    ];
    state = state!.copyWith(
      phase: BattlePhase.verdict,
      waiting: false,
      results: results,
      outcome: r['outcome'] as String? ?? 'loss',
      earnedXp: (rewards['xp'] as num?)?.toInt() ?? 0,
      earnedCoins: (rewards['coins'] as num?)?.toInt() ?? 0,
    );
    unawaited(ref.read(serverSyncProvider.notifier).afterQuiz()); // totals, league points and achievements come from the backend
  }

  void clear() {
    _timer?.cancel();
    final s = state;
    _ticket++;
    // Leaving a search cancels the open battle. Leaving a running one forfeits it: the backend times the rounds out.
    if (s != null && s.online && s.battleId != null && s.phase != BattlePhase.verdict) unawaited(_api.cancelBattle(s.battleId!));
    state = null;
  }
}

final battleProvider = NotifierProvider<BattleController, BattleState?>(BattleController.new);
