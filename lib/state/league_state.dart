import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/arena.dart';
import 'app_state.dart';

/// Weekly table with the learner's live XP slotted into the right rank.
final leagueTableProvider = Provider<List<LeagueEntry>>((ref) {
  final c = ref.watch(contentProvider);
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

final myRankProvider = Provider<int>((ref) => ref.watch(leagueTableProvider).firstWhere((e) => e.you).rank);
