/// Exam / learner goal chosen in onboarding.
class ExamGoal {
  const ExamGoal(this.id, this.code, this.title, this.subtitle);
  final String id;
  final String code;
  final String title;
  final String subtitle;
}

class UserProfile {
  const UserProfile({
    required this.name,
    required this.handle,
    required this.city,
    required this.goalId,
    required this.joined,
    this.bio = '',
    this.college = '',
    this.following = 0,
    this.followers = 0,
    this.lifetimeXp = 0,
    this.weeklyXp = 0,
    this.streak = 0,
    this.bestStreak = 0,
    this.coins = 0,
    this.accuracy = 0,
    this.questionsAnswered = 0,
    this.battlesWon = 0,
    this.battlesLost = 0,
    this.isPro = false,
    this.leagueIndex = 3,
    this.email = '',
    this.phone = '',
  });

  final String name;
  final String handle;
  final String city;
  final String goalId;
  final String joined;
  final String bio;
  final String college;
  final int following;
  final int followers;
  final int lifetimeXp;
  final int weeklyXp;
  final int streak;
  final int bestStreak;
  final int coins;
  final double accuracy;
  final int questionsAnswered;
  final int battlesWon;
  final int battlesLost;
  final bool isPro;
  final int leagueIndex;
  final String email;
  final String phone;

  String get firstName => name.split(' ').first;

  UserProfile copyWith({
    String? name,
    String? handle,
    String? city,
    String? goalId,
    String? bio,
    String? college,
    int? following,
    int? lifetimeXp,
    int? weeklyXp,
    int? streak,
    int? bestStreak,
    int? coins,
    double? accuracy,
    int? questionsAnswered,
    int? battlesWon,
    int? battlesLost,
    bool? isPro,
    int? leagueIndex,
    String? email,
    String? phone,
  }) =>
      UserProfile(
        name: name ?? this.name,
        handle: handle ?? this.handle,
        city: city ?? this.city,
        goalId: goalId ?? this.goalId,
        joined: joined,
        bio: bio ?? this.bio,
        college: college ?? this.college,
        following: following ?? this.following,
        followers: followers,
        lifetimeXp: lifetimeXp ?? this.lifetimeXp,
        weeklyXp: weeklyXp ?? this.weeklyXp,
        streak: streak ?? this.streak,
        bestStreak: bestStreak ?? this.bestStreak,
        coins: coins ?? this.coins,
        accuracy: accuracy ?? this.accuracy,
        questionsAnswered: questionsAnswered ?? this.questionsAnswered,
        battlesWon: battlesWon ?? this.battlesWon,
        battlesLost: battlesLost ?? this.battlesLost,
        isPro: isPro ?? this.isPro,
        leagueIndex: leagueIndex ?? this.leagueIndex,
        email: email ?? this.email,
        phone: phone ?? this.phone,
      );
}

class AppNotification {
  const AppNotification({
    required this.id,
    required this.kind,
    required this.title,
    required this.body,
    required this.when,
    this.route,
  });

  final String id;

  /// streak | league | news | exam | tip | battle
  final String kind;
  final String title;
  final String body;
  final String when;
  final String? route;
}

class Achievement {
  const Achievement({
    required this.id,
    required this.title,
    required this.hint,
    required this.icon,
    required this.progress,
    required this.target,
    this.asset,
  });

  final String id;
  final String title;
  final String hint;
  final String icon;
  final int progress;
  final int target;
  final String? asset;
  bool get earned => progress >= target;
}

class CaseCard {
  const CaseCard({
    required this.id,
    required this.year,
    required this.title,
    required this.line,
    required this.collected,
    this.rare = false,
    this.unlockHint = '',
  });

  final String id;
  final int year;
  final String title;
  final String line;
  final bool collected;
  final bool rare;
  final String unlockHint;
}

class LocalText {
  const LocalText(this.en, [this.hi]);
  final String en;
  final String? hi;
  String of(String lang) => lang == 'hi' && hi != null ? hi! : en;
}
