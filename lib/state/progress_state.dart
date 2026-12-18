import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/exam.dart';
import '../data/remote/backend_auth.dart';
import 'app_state.dart';
import 'server_sync.dart';

class MistakeEntry {
  const MistakeEntry({required this.questionId, required this.status, required this.when});

  final String questionId;

  /// needsWork | checking | fixed
  final String status;
  final String when;

  MistakeEntry copyWith({String? status, String? when}) => MistakeEntry(questionId: questionId, status: status ?? this.status, when: when ?? this.when);
}

/// Learning progress for the current learner (local state only).
class Progress {
  const Progress({
    this.completedLessons = const {},
    this.dailyQuizDone = false,
    this.minutesToday = 0,
    this.xpToday = 0,
    this.activeToday = false,
    this.battleWinsToday = 0,
    this.questionsToday = 0,
    this.correctToday = 0,
    this.mistakes = const [],
    this.openedChest = false,
    this.firstWin = false,
    this.stayOrders = 1,
    this.leaguePromotedSeen = false,
    this.dailyLimit = 3,
    this.setsUsed = 0,
  });

  final Set<String> completedLessons;
  final bool dailyQuizDone;
  final int minutesToday;
  final int xpToday;

  /// True once a quiz has been completed today (extends the streak).
  final bool activeToday;
  final int battleWinsToday;
  final int questionsToday;
  final int correctToday;
  final List<MistakeEntry> mistakes;
  final bool openedChest;
  final bool firstWin;
  final int stayOrders;
  final bool leaguePromotedSeen;

  /// Free practice sets per day (Pro removes the limit).
  final int dailyLimit;
  final int setsUsed;

  int get toReview => mistakes.where((m) => m.status != 'fixed').length;

  Progress copyWith({
    Set<String>? completedLessons,
    bool? dailyQuizDone,
    int? minutesToday,
    int? xpToday,
    bool? activeToday,
    int? battleWinsToday,
    int? questionsToday,
    int? correctToday,
    List<MistakeEntry>? mistakes,
    bool? openedChest,
    bool? firstWin,
    int? stayOrders,
    bool? leaguePromotedSeen,
    int? setsUsed,
  }) =>
      Progress(
        completedLessons: completedLessons ?? this.completedLessons,
        dailyQuizDone: dailyQuizDone ?? this.dailyQuizDone,
        minutesToday: minutesToday ?? this.minutesToday,
        xpToday: xpToday ?? this.xpToday,
        activeToday: activeToday ?? this.activeToday,
        battleWinsToday: battleWinsToday ?? this.battleWinsToday,
        questionsToday: questionsToday ?? this.questionsToday,
        correctToday: correctToday ?? this.correctToday,
        mistakes: mistakes ?? this.mistakes,
        openedChest: openedChest ?? this.openedChest,
        firstWin: firstWin ?? this.firstWin,
        stayOrders: stayOrders ?? this.stayOrders,
        leaguePromotedSeen: leaguePromotedSeen ?? this.leaguePromotedSeen,
        dailyLimit: dailyLimit,
        setsUsed: setsUsed ?? this.setsUsed,
      );
}

class ProgressNotifier extends Notifier<Progress> {
  @override
  Progress build() => _initial().copyWith(xpToday: _cachedXpToday());

  static const _xpKey = 'xp_today_v1';

  /// Today's XP as the backend last reported it for THIS account (so it also shows right after an app restart,
  /// before the next sync). Nothing is stored for another account or another day.
  int _cachedXpToday() {
    try {
      final raw = ref.read(prefsProvider).getString(_xpKey);
      if (raw == null) return 0;
      final j = jsonDecode(raw) as Map<String, dynamic>;
      final t = DateTime.now();
      final today = '${t.year}-${t.month}-${t.day}';
      return j['userId'] == BackendAuth.instance.userId && j['day'] == today ? (j['xp'] as num).toInt() : 0;
    } catch (_) {
      return 0;
    }
  }

  static Progress _initial() => const Progress(
        completedLessons: {'bns-body-1', 'bns-body-2'},
        mistakes: [
          MistakeEntry(questionId: 'bns-1', status: 'needsWork', when: 'today'),
          MistakeEntry(questionId: 'bns-2', status: 'needsWork', when: 'today'),
          MistakeEntry(questionId: 'bns-3', status: 'needsWork', when: 'today'),
          MistakeEntry(questionId: 'bns-4', status: 'needsWork', when: '4 days ago'),
          MistakeEntry(questionId: 'bnss-6', status: 'needsWork', when: '4 days ago'),
          MistakeEntry(questionId: 'coi-14', status: 'needsWork', when: '5 days ago'),
          MistakeEntry(questionId: 'ica-3', status: 'needsWork', when: '5 days ago'),
          MistakeEntry(questionId: 'tort-2', status: 'checking', when: '3 days ago'),
          MistakeEntry(questionId: 'bns-9', status: 'checking', when: '3 days ago'),
          MistakeEntry(questionId: 'coi-11', status: 'checking', when: '3 days ago'),
          MistakeEntry(questionId: 'bnss-5', status: 'fixed', when: '1 week ago'),
          MistakeEntry(questionId: 'ica-9', status: 'fixed', when: '1 week ago'),
        ],
      );

  /// Records a finished quiz in the learner's local study progress (lessons done, questions today, sets used).
  /// It never touches XP, coins or the streak: those are paid and counted by the backend (see RewardOutcomeNotifier).
  void finishQuiz({
    required int correct,
    required int total,
    String? lessonId,
    bool daily = false,
    int minutes = 3,
  }) {
    final p = state;
    state = p.copyWith(
      completedLessons: lessonId == null ? null : {...p.completedLessons, lessonId},
      dailyQuizDone: daily ? true : p.dailyQuizDone,
      minutesToday: p.minutesToday + minutes,
      activeToday: true,
      questionsToday: p.questionsToday + total,
      correctToday: p.correctToday + correct,
      firstWin: true,
      setsUsed: p.setsUsed + 1,
    );
  }

  /// Today's XP from the backend's ledger (replaces, never adds). Shown as "XP today".
  void setXpToday(int xp) {
    state = state.copyWith(xpToday: xp);
    final uid = BackendAuth.instance.userId;
    final t = DateTime.now();
    if (uid != null) ref.read(prefsProvider).setString(_xpKey, jsonEncode({'userId': uid, 'day': '${t.year}-${t.month}-${t.day}', 'xp': xp}));
  }

  void recordMistake(String qid) {
    final list = [...state.mistakes];
    final i = list.indexWhere((m) => m.questionId == qid);
    if (i >= 0) {
      list[i] = list[i].copyWith(status: 'needsWork', when: 'today');
    } else {
      list.insert(0, MistakeEntry(questionId: qid, status: 'needsWork', when: 'today'));
    }
    state = state.copyWith(mistakes: list);
  }

  void setMistakeStatus(String qid, String status) {
    state = state.copyWith(
      mistakes: [for (final m in state.mistakes) m.questionId == qid ? m.copyWith(status: status) : m],
    );
  }

  void removeMistake(String qid) => state = state.copyWith(mistakes: [for (final m in state.mistakes) if (m.questionId != qid) m]);
  void openChest() => state = state.copyWith(openedChest: true);
  void promotedSeen() => state = state.copyWith(leaguePromotedSeen: true);
  void useStayOrder() => state = state.copyWith(stayOrders: (state.stayOrders - 1).clamp(0, 9));
  void resetDay() => state = state.copyWith(dailyQuizDone: false, xpToday: 0, activeToday: false, battleWinsToday: 0, minutesToday: 0, questionsToday: 0, correctToday: 0, setsUsed: 0);
  void battleWon() => state = state.copyWith(battleWinsToday: state.battleWinsToday + 1);
  void resetAll() => state = _initial();
}

final progressProvider = NotifierProvider<ProgressNotifier, Progress>(ProgressNotifier.new);

/// Bookmarks (questions, laws, feed items, judgments, tips) and read/unread state.
class LibraryState {
  const LibraryState({this.saved = const {}, this.read = const {}});

  /// Keys look like `q:bns-1`, `law:bns-103`, `feed:hc-1`, `judg:puttaswamy`, `tip:tip-1`.
  final Set<String> saved;
  final Set<String> read;

  bool isSaved(String key) => saved.contains(key);
  bool isRead(String key) => read.contains(key);
  Iterable<String> ofType(String prefix) => saved.where((k) => k.startsWith('$prefix:')).map((k) => k.substring(prefix.length + 1));
}

class LibraryNotifier extends Notifier<LibraryState> {
  static const _kSaved = 'library_saved_v1';
  static const _kRead = 'library_read_v1';

  @override
  LibraryState build() {
    final p = ref.read(prefsProvider);
    final saved = p.getStringList(_kSaved);
    final read = p.getStringList(_kRead);
    return LibraryState(
      saved: saved == null ? {'q:bns-1', 'q:coi-3', 'feed:art-1', 'judg:puttaswamy', 'law:bns-103'} : saved.toSet(),
      read: read?.toSet() ?? {'feed:art-2', 'judg:maneka'},
    );
  }

  /// Returns true when the item is now saved.
  bool toggleSaved(String key) {
    final s = {...state.saved};
    final nowSaved = !s.remove(key);
    if (nowSaved) s.add(key);
    state = LibraryState(saved: s, read: state.read);
    ref.read(prefsProvider).setStringList(_kSaved, s.toList());
    ref.read(serverSyncProvider.notifier).pushSaved(key, nowSaved);
    return nowSaved;
  }

  void markRead(String key) {
    if (state.read.contains(key)) return;
    final r = {...state.read, key};
    state = LibraryState(saved: state.saved, read: r);
    ref.read(prefsProvider).setStringList(_kRead, r.toList());
    ref.read(serverSyncProvider.notifier).pushRead(key, true);
  }

  void toggleRead(String key) {
    final r = {...state.read};
    final nowRead = !r.remove(key);
    if (nowRead) r.add(key);
    state = LibraryState(saved: state.saved, read: r);
    ref.read(prefsProvider).setStringList(_kRead, r.toList());
    ref.read(serverSyncProvider.notifier).pushRead(key, nowRead);
  }

  void markAllRead(Iterable<String> keys) {
    final r = {...state.read, ...keys};
    state = LibraryState(saved: state.saved, read: r);
    ref.read(prefsProvider).setStringList(_kRead, r.toList());
    ref.read(serverSyncProvider.notifier).pushReadAll(keys);
  }

  /// The backend's lists replace what is shown (after sign-in or on a new device).
  void replaceFromServer({required Set<String> saved, required Set<String> read}) {
    state = LibraryState(saved: saved, read: read);
    final p = ref.read(prefsProvider);
    p.setStringList(_kSaved, saved.toList());
    p.setStringList(_kRead, read.toList());
  }

  /// Another account signed in: forget the previous one's saved and read items.
  Future<void> clearLocal() async {
    final p = ref.read(prefsProvider);
    await p.remove(_kSaved);
    await p.remove(_kRead);
    state = const LibraryState();
  }
}

final libraryProvider = NotifierProvider<LibraryNotifier, LibraryState>(LibraryNotifier.new);

/// Notification inbox read state.
class InboxNotifier extends Notifier<Set<String>> {
  @override
  Set<String> build() => {'n4', 'n5', 'n6', 'n7'};
  void markRead(String id) => state = {...state, id};
  void markAll(Iterable<String> ids) => state = {...state, ...ids};
}

final inboxReadProvider = NotifierProvider<InboxNotifier, Set<String>>(InboxNotifier.new);

/// Mock exam attempts (history).
class AttemptsNotifier extends Notifier<List<MockAttempt>> {
  @override
  List<MockAttempt> build() => ref.read(contentProvider).seedAttempts;

  void add(MockAttempt a) => state = [a, ...state];
  MockAttempt? byId(String id) {
    for (final a in state) {
      if (a.id == id) return a;
    }
    return null;
  }

  /// Swaps in the backend's graded copy of an attempt (same id).
  void replace(MockAttempt a) => state = [for (final x in state) x.id == a.id ? a : x];

  /// The learner's real history from the backend replaces the app's sample attempts. Attempts made offline on this
  /// device (ids starting `att-`) are kept until the backend has them.
  void mergeServer(List<MockAttempt> server, {required Set<String> sampleIds}) {
    final ids = {for (final a in server) a.id};
    state = [...server, for (final a in state) if (!ids.contains(a.id) && !sampleIds.contains(a.id) && a.id.startsWith('att-')) a]
      ..sort((x, y) => y.finishedAt.compareTo(x.finishedAt));
  }

  void clear() => state = [];
}

final attemptsProvider = NotifierProvider<AttemptsNotifier, List<MockAttempt>>(AttemptsNotifier.new);

String encodeJson(Object o) => jsonEncode(o);
