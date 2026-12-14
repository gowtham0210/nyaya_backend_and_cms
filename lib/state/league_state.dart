import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import 'app_state.dart';
import 'arena_server_state.dart';

/// Weekly table with the learner's live XP slotted into the right rank.
///
/// When the backend ranks the league (it pays rewards) the real learners come first with the backend's ranks. Sample
/// profiles only fill an empty table: they are marked `sample`, have no rank and are never counted as learners.
const int leagueTableSize = 12;

final leagueTableProvider = Provider<List<LeagueEntry>>((ref) {
  final c = ref.watch(contentProvider);
  final server = ref.watch(serverLeagueProvider);
  if (server != null) {
    final real = server.entries;
    final samples = [for (final e in c.league) if (!e.you) e];
    return [
      ...real,
      for (final e in samples.take((leagueTableSize - real.length).clamp(0, samples.length))) LeagueEntry(rank: 0, name: e.name, city: e.city, xp: e.xp, sample: true),
    ];
  }
  final myXp = ref.watch(userProvider.select((u) => u.weeklyXp));
  final others = [for (final e in c.league) if (!e.you) e];
  final all = <({String name, String city, int xp, bool you})>[
    for (final e in others) (name: e.name, city: e.city, xp: e.xp, you: false),
    (name: 'You', city: ref.watch(userProvider.select((u) => u.city)), xp: myXp, you: true),
  ]..sort((a, b) => b.xp.compareTo(a.xp));
  return [for (var i = 0; i < all.length; i++) LeagueEntry(rank: i + 1, name: all[i].name, city: all[i].city, xp: all[i].xp, you: all[i].you)];
});

const int promotionZoneSize = 7;
const int demotionZoneSize = 5;

final myRankProvider = Provider<int>((ref) {
  final server = ref.watch(serverLeagueProvider);
  if (server != null) return server.rank ?? server.participants + 1;
  return ref.watch(leagueTableProvider).firstWhere((e) => e.you).rank;
});

/// Real learners in this week's table (sample profiles excluded).
final realLeagueCountProvider = Provider<int>((ref) => ref.watch(leagueTableProvider).where((e) => !e.sample).length);
