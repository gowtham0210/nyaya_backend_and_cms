import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';

/// One completed coin transaction. [id] is unique per transaction, so the
/// animation layer plays each reward exactly once.
class CoinReward {
  const CoinReward({required this.id, required this.amount, required this.balanceAfter});
  final int id;
  final int amount;
  final int balanceAfter;
}

class CoinRewardState {
  const CoinRewardState({this.latest, this.heldBack = 0, this.landTick = 0});

  /// The most recent transaction (the animation host listens for changes).
  final CoinReward? latest;

  /// Coins already in the balance but not yet "arrived" on screen. The header
  /// shows `balance - heldBack`, so the count rises as the coins land.
  final int heldBack;

  /// Increments every time a coin lands; the balance pulses on each tick.
  final int landTick;

  CoinRewardState copyWith({CoinReward? latest, int? heldBack, int? landTick}) =>
      CoinRewardState(latest: latest ?? this.latest, heldBack: heldBack ?? this.heldBack, landTick: landTick ?? this.landTick);
}

/// Announces coin transactions to the UI. It never changes the balance itself:
/// the balance is still owned by `UserNotifier.applyProgress`, which calls
/// [publish] only after the new balance has been stored.
class CoinRewardController extends Notifier<CoinRewardState> {
  int _serial = 0;
  bool _hostAttached = false;

  @override
  CoinRewardState build() => const CoinRewardState();

  /// The animation host sets this so a missing host never leaves the header
  /// showing a held-back (stale) balance.
  void attachHost(bool attached) {
    _hostAttached = attached;
    if (!attached && state.heldBack != 0) state = state.copyWith(heldBack: 0);
  }

  /// Called after a successful coin credit. Non-positive amounts are ignored.
  void publish({required int amount, required int balanceAfter}) {
    if (amount <= 0) return;
    state = state.copyWith(
      latest: CoinReward(id: ++_serial, amount: amount, balanceAfter: balanceAfter),
      heldBack: _hostAttached ? state.heldBack + amount : state.heldBack,
    );
  }

  /// A coin worth [share] has reached the balance.
  void land(int share) => state = state.copyWith(heldBack: math.max(0, state.heldBack - share), landTick: state.landTick + 1);

  /// Release anything still held back (animation skipped, interrupted or disposed).
  void release(int amount) {
    if (amount <= 0) return;
    state = state.copyWith(heldBack: math.max(0, state.heldBack - amount));
  }
}

final coinRewardProvider = NotifierProvider<CoinRewardController, CoinRewardState>(CoinRewardController.new);
