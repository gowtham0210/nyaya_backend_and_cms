import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import '../data/models/user.dart';
import 'app_state.dart';

/// This week's league as the backend ranks it. Only real learners are in [entries]; the rank and the zone are the
/// backend's. Nothing here is ever sent back to the backend.
class ServerLeague {
  const ServerLeague({required this.tierIndex, required this.rank, required this.points, required this.participants, required this.secondsLeft, required this.zone, required this.entries});
  final int tierIndex;

  /// Null while the learner has no points this week (the backend leaves them unranked).
  final int? rank;
  final int points;
  final int participants;
  final int secondsLeft;

  /// promotion | safe | demotion
  final String zone;
  final List<LeagueEntry> entries;
}

class ServerLeagueNotifier extends Notifier<ServerLeague?> {
  @override
  ServerLeague? build() => null;
  void set(ServerLeague? v) => state = v;
}

final serverLeagueProvider = NotifierProvider<ServerLeagueNotifier, ServerLeague?>(ServerLeagueNotifier.new);

/// Achievement progress as the backend calculated it (id to progress/earned). Null until loaded.
class ServerAchievementsNotifier extends Notifier<Map<String, ({int progress, bool earned})>?> {
  @override
  Map<String, ({int progress, bool earned})>? build() => null;
  void set(Map<String, ({int progress, bool earned})>? v) => state = v;
}

final serverAchievementsProvider = NotifierProvider<ServerAchievementsNotifier, Map<String, ({int progress, bool earned})>?>(ServerAchievementsNotifier.new);

/// The achievements to show: the backend's progress when it is available, otherwise the app's built-in list.
final achievementsProvider = Provider<List<Achievement>>((ref) {
  final base = ref.watch(contentProvider).achievements;
  final server = ref.watch(serverAchievementsProvider);
  if (server == null) return base;
  return [
    for (final a in base)
      Achievement(
        id: a.id,
        title: a.title,
        hint: a.hint,
        icon: a.icon,
        progress: server[a.id] == null ? 0 : (server[a.id]!.earned ? a.target : server[a.id]!.progress.clamp(0, a.target)),
        target: a.target,
        asset: a.asset,
      )
  ];
});
