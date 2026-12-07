class LeagueEntry {
  const LeagueEntry({required this.rank, required this.name, required this.city, required this.xp, this.you = false});
  final int rank;
  final String name;
  final String city;
  final int xp;
  final bool you;
}

class Opponent {
  const Opponent({required this.name, required this.city, required this.xp, required this.won, required this.lost});
  final String name;
  final String city;
  final int xp;
  final int won;
  final int lost;
}
