import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import '../data/remote/arena_api.dart';
import '../data/remote/backend_auth.dart';
import '../data/remote/exam_server.dart';
import '../data/remote/learner_api.dart';
import '../data/models/exam.dart';
import 'achievement_state.dart';
import 'app_state.dart';
import 'arena_server_state.dart';
import 'exam_state.dart';
import 'progress_state.dart';
import 'reward_state.dart';

/// Keeps the learner's server-owned data and this device in step.
///
/// * Totals (XP, coins, streak, accuracy), the league table and achievements come from the backend, always. This
///   device never adds to them. While the backend is not paying rewards (`rewardsEnabled` false in `GET /me`) its
///   totals are simply zero and the app shows that.
/// * Saved and read items and settings are written to the backend as they change and read back after sign-in, so
///   they survive logout, reinstall and a login on another device.
/// * When a different account signs in on this device, the previous account's local library is dropped first.
class ServerSync extends Notifier<int> {
  static const _kOwner = 'synced_user_id_v1';

  LearnerApi _api = LearnerApi();
  ExamServer _exams = ExamServer();
  ArenaApi _arena = ArenaApi();
  ArenaApi get arena => _arena;
  Future<void>? _running;

  /// What the backend last said about paying rewards (`rewardsEnabled` in `GET /me`). Informational only: totals are
  /// taken from the backend either way, and nothing on this device decides whether a reward is paid.
  bool serverRewards = false;

  @override
  int build() => 0;

  /// Tests.
  // ignore: use_setters_to_change_properties
  void useApi(LearnerApi api, {ExamServer? exams, ArenaApi? arena}) {
    _api = api;
    if (arena != null) _arena = arena;
    if (exams != null) _exams = exams;
  }
  LearnerApi get api => _api;

  bool get _hasSession => BackendAuth.instance.signedIn;

  /// Reads everything back (single-flight). Safe to call often.
  Future<void> pull() => _running ??= _pull().whenComplete(() => _running = null);

  Future<void> _pull() async {
    final uid = BackendAuth.instance.userId;
    if (uid == null) return;
    final prefs = ref.read(prefsProvider);
    final previous = prefs.getString(_kOwner);
    final newAccount = previous != null && previous != uid;
    // First sync on this install: items the learner really saved here (the key exists only after a tap) are kept and
    // sent up. Without it the list is just the app's demo entries, which are not theirs. After that the server wins,
    // so an item removed on another device is not brought back.
    final hadOwnLocal = previous == null && prefs.containsKey('library_saved_v1');
    if (newAccount) {
      await ref.read(libraryProvider.notifier).clearLocal();
      await clearAccountState();
    }

    final me = await _api.me();
    if (me == null) return; // offline: keep what is on the device
    serverRewards = me['rewardsEnabled'] == true;
    ref.read(userProvider.notifier).syncFromServer(me);

    await refreshXpToday();
    final lib = await _api.library();
    if (lib != null) {
      final notifier = ref.read(libraryProvider.notifier);
      if (hadOwnLocal) {
        // Items saved on this device that the server does not know yet are sent up (idempotent), not lost.
        final local = ref.read(libraryProvider);
        for (final k in local.saved.difference(lib.saved)) {
          unawaited(_api.setSaved(k, true));
        }
        unawaited(_api.readBulk(local.read.difference(lib.read)));
        notifier.replaceFromServer(saved: {...lib.saved, ...local.saved}, read: {...lib.read, ...local.read});
      } else {
        notifier.replaceFromServer(saved: lib.saved, read: lib.read);
      }
    }

    final st = await _api.settings();
    if (st != null) ref.read(settingsProvider.notifier).applyServer(st);
    await _pullExamHistory();
    await pullArena(firstLoad: true);
    await prefs.setString(_kOwner, uid);
    state++;
  }

  /// Forgets everything reward-related that belongs to the previous account: totals, weekly points, league table,
  /// achievements, the last quiz/exam reward and the reward history. Called when another account signs in and on
  /// sign-out, so one learner's balance is never shown to the next.
  Future<void> clearAccountState() async {
    serverRewards = false;
    await ref.read(userProvider.notifier).clearTotals();
    ref.read(progressProvider.notifier).resetDay();
    await ref.read(prefsProvider).remove('xp_today_v1');
    ref.read(serverLeagueProvider.notifier).set(null);
    ref.read(serverAchievementsProvider.notifier).set(null);
    ref.read(rewardOutcomeProvider.notifier).clear();
    ref.read(rewardHistoryProvider.notifier).clear();
  }

  /// League standings and achievements, from the backend (also while rewards are off: the table then shows everyone
  /// at zero, which is the truth).
  Future<void> pullArena({bool firstLoad = false}) async {
    if (!_hasSession) return;
    final list = await _arena.achievements();
    if (list != null) {
      final next = {for (final a in list) a['id'] as String: (progress: (a['progress'] as num?)?.toInt() ?? 0, earned: a['earned'] == true)};
      final announce = ref.read(achievementUnlockProvider.notifier);
      final fresh = [for (final e in next.entries) if (e.value.earned) e.key];
      // The first time this install sees the account, what is already earned is not announced again.
      if (firstLoad || ref.read(serverAchievementsProvider) == null) {
        announce.markKnown(fresh);
      } else {
        for (final id in fresh) {
          announce.unlock(id);
        }
      }
      ref.read(serverAchievementsProvider.notifier).set(next);
    }
    final mine = await _arena.myLeague();
    if (mine == null) return;
    final tier = ((mine['league'] as Map?)?['index'] as num?)?.toInt() ?? 0;
    ref.read(userProvider.notifier).setWeeklyXp((mine['points'] as num?)?.toInt() ?? 0);
    final board = await _arena.leagueBoard(tier);
    ref.read(serverLeagueProvider.notifier).set(ServerLeague(
          tierIndex: tier,
          rank: (mine['rank'] as num?)?.toInt(),
          points: (mine['points'] as num?)?.toInt() ?? 0,
          participants: (mine['participants'] as num?)?.toInt() ?? 0,
          secondsLeft: (((mine['season'] as Map?)?['secondsLeft']) as num?)?.toInt() ?? 0,
          zone: mine['zone'] as String? ?? 'safe',
          entries: [
            for (final x in board?.items ?? const <Map<String, dynamic>>[])
              LeagueEntry(rank: (x['rank'] as num?)?.toInt() ?? 0, name: x['name'] as String? ?? 'Learner', city: x['city'] as String? ?? '', xp: (x['points'] as num?)?.toInt() ?? 0, you: x['isMe'] == true)
          ],
        ));
  }

  Future<void> _pullExamHistory() async {
    final list = await _exams.history();
    if (list == null) return;
    final content = ref.read(contentProvider);
    final attempts = ref.read(attemptsProvider.notifier);
    final known = {for (final a in ref.read(attemptsProvider)) a.id: a};
    final fetched = <MockAttempt>[];
    for (final item in list) {
      final id = item['attemptId'] as String;
      final r = await _exams.result(id);
      if (r == null) {
        if (known[id] != null) fetched.add(known[id]!); // keep what is already shown
        continue;
      }
      MockExam? exam;
      for (final e in content.exams) {
        if (e.id == r['examId']) exam = e;
      }
      fetched.add(ExamScoring.fromServer(r, exam: exam));
    }
    attempts.mergeServer(fetched, sampleIds: {for (final a in content.seedAttempts) a.id});
  }

  // ---- changes made on this device, sent to the backend (fire and forget; the next pull repairs any gap) ----
  void pushSaved(String key, bool saved) {
    if (_hasSession) unawaited(_api.setSaved(key, saved));
  }

  void pushRead(String key, bool read) {
    if (_hasSession) unawaited(_api.setRead(key, read));
  }

  void pushReadAll(Iterable<String> keys) {
    if (_hasSession) unawaited(_api.readBulk(keys));
  }

  void pushSettings(Map<String, Object?> body) {
    if (_hasSession) unawaited(_api.patchSettings(body));
  }

  /// "XP today" from the backend's ledger. Unchanged when the backend cannot be reached.
  Future<void> refreshXpToday() async {
    final xp = await _api.xpToday();
    if (xp != null) ref.read(progressProvider.notifier).setXpToday(xp);
  }

  /// After a quiz has been completed on the backend: re-read the totals.
  Future<void> afterQuiz() async {
    if (!_hasSession) return;
    final me = await _api.me();
    if (me == null) return;
    serverRewards = me['rewardsEnabled'] == true;
    ref.read(userProvider.notifier).syncFromServer(me, announceCoins: true);
    await refreshXpToday();
    await pullArena();
  }
}

final serverSyncProvider = NotifierProvider<ServerSync, int>(ServerSync.new);
