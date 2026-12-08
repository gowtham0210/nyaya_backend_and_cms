import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app_state.dart';

/// One newly earned achievement. [serial] is unique per unlock.
class AchievementUnlock {
  const AchievementUnlock(this.serial, this.id);
  final int serial;
  final String id;
}

/// Announces achievements the moment real progress crosses their threshold
/// (see `UserNotifier.applyProgress`). Each achievement is announced once, and
/// remembered across launches so it never plays again.
class AchievementUnlockController extends Notifier<AchievementUnlock?> {
  static const _key = 'achievements_announced_v1';
  int _serial = 0;
  late final Set<String> _announced;

  @override
  AchievementUnlock? build() {
    _announced = (ref.read(prefsProvider).getStringList(_key) ?? const <String>[]).toSet();
    return null;
  }

  void unlock(String id) {
    if (!_announced.add(id)) return;
    ref.read(prefsProvider).setStringList(_key, _announced.toList());
    state = AchievementUnlock(++_serial, id);
  }
}

final achievementUnlockProvider = NotifierProvider<AchievementUnlockController, AchievementUnlock?>(AchievementUnlockController.new);
