import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/remote/backend_auth.dart';
import 'server_sync.dart';

/// Where the reward for the quiz or exam that just finished stands. The numbers always come from the backend's
/// completion response; this device never works out XP or coins itself.
enum RewardStatus { idle, loading, ready, unavailable }

class RewardOutcome {
  const RewardOutcome({this.status = RewardStatus.idle, this.xp = 0, this.coins = 0, this.enabled = true});
  final RewardStatus status;
  final int xp;
  final int coins;

  /// False while the backend is not paying rewards (the response then says 0 and `enabled: false`).
  final bool enabled;
}

class RewardOutcomeNotifier extends Notifier<RewardOutcome> {
  int _gen = 0;
  Timer? _wait;

  /// Waits between automatic retries. Tests shorten it.
  List<Duration> retryDelays = const [Duration(seconds: 2), Duration(seconds: 6)];

  @override
  RewardOutcome build() {
    ref.onDispose(() => _wait?.cancel());
    return const RewardOutcome();
  }

  /// Runs [complete] (a request that is safe to repeat: the backend pays a quiz session or exam attempt only once),
  /// retrying on failure, then publishes what the backend paid and re-reads the account totals.
  /// Returns the backend's result, or null if it could not be reached (the state is then `unavailable`).
  Future<Map<String, dynamic>?> run(Future<Map<String, dynamic>?> Function() complete) async {
    if (state.status == RewardStatus.loading) return null; // one completion at a time: no double submit
    final gen = ++_gen;
    state = const RewardOutcome(status: RewardStatus.loading);
    Map<String, dynamic>? r = await complete();
    // Retrying only helps when there is an account to retry for (a failure with no session cannot recover by waiting).
    for (final d in retryDelays) {
      if (r != null || !ref.mounted || gen != _gen || !BackendAuth.instance.signedIn) break;
      final done = Completer<void>();
      _wait = Timer(d, done.complete);
      await done.future;
      if (!ref.mounted || gen != _gen) break;
      r = await complete();
    }
    if (!ref.mounted || gen != _gen) return r;
    if (r == null) {
      state = const RewardOutcome(status: RewardStatus.unavailable);
      return null;
    }
    final rw = r['rewards'];
    final m = rw is Map ? rw : const {};
    final xp = (m['xp'] as num?)?.toInt() ?? 0;
    state = RewardOutcome(status: RewardStatus.ready, xp: xp, coins: (m['coins'] as num?)?.toInt() ?? 0, enabled: m['enabled'] == true);
    await ref.read(serverSyncProvider.notifier).afterQuiz();
    return r;
  }

  void clear() {
    _gen++;
    _wait?.cancel();
    state = const RewardOutcome();
  }
}

final rewardOutcomeProvider = NotifierProvider<RewardOutcomeNotifier, RewardOutcome>(RewardOutcomeNotifier.new);

/// The reward ledger as the backend holds it (`GET /me/rewards`), newest first.
class RewardHistoryState {
  const RewardHistoryState({this.items = const [], this.loading = false, this.failed = false, this.hasMore = false, this.page = 0});
  final List<Map<String, dynamic>> items;
  final bool loading;
  final bool failed;
  final bool hasMore;
  final int page;
}

class RewardHistoryNotifier extends Notifier<RewardHistoryState> {
  static const pageSize = 20;

  @override
  RewardHistoryState build() => const RewardHistoryState();

  Future<void> refresh() => _load(1);
  Future<void> more() => state.hasMore && !state.loading ? _load(state.page + 1) : Future.value();

  Future<void> _load(int page) async {
    if (state.loading) return;
    state = RewardHistoryState(items: page == 1 ? const [] : state.items, loading: true, page: state.page, hasMore: state.hasMore);
    final r = await ref.read(serverSyncProvider.notifier).api.rewards(page: page, limit: pageSize);
    if (!ref.mounted) return;
    if (r == null) {
      state = RewardHistoryState(items: state.items, failed: true, page: state.page, hasMore: false);
      return;
    }
    state = RewardHistoryState(items: [...state.items, ...r], page: page, hasMore: r.length >= pageSize);
  }

  void clear() => state = const RewardHistoryState();
}

final rewardHistoryProvider = NotifierProvider<RewardHistoryNotifier, RewardHistoryState>(RewardHistoryNotifier.new);
