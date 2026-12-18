import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/models/user.dart';
import '../data/remote/backend_auth.dart';
import '../data/repositories/content_source.dart';
import 'achievement_state.dart';
import 'coin_reward_state.dart';
import 'server_sync.dart';

/// Overridden in main.dart once content and preferences are loaded.
final contentProvider = Provider<AppContent>((ref) => throw UnimplementedError('contentProvider must be overridden'));
final prefsProvider = Provider<SharedPreferences>((ref) => throw UnimplementedError('prefsProvider must be overridden'));

/// Which Home variant to show. `auto` picks one from the user's progress.
enum HomeDemo { auto, day1, streakRisk, goalDone, normal }

class AppSettings {
  const AppSettings({
    this.themeMode = 0,
    this.lang = 'en',
    this.sound = true,
    this.haptics = true,
    this.streakReminder = true,
    this.leagueUpdates = true,
    this.judgmentOfDay = true,
    this.friendChallenges = false,
    this.examAlerts = true,
    this.reminderHour = 20,
    this.reminderMinute = 0,
    this.dailyGoalMin = 10,
    this.examDays = 52,
    this.explanation = 'exam',
    this.goalId = 'clat',
    this.homeDemo = HomeDemo.auto,
    this.onboarded = false,
    this.signedIn = false,
    this.hindiRights = false,
  });

  /// 0 system, 1 light, 2 dark.
  final int themeMode;
  final String lang;
  final bool sound;
  final bool haptics;
  final bool streakReminder;
  final bool leagueUpdates;
  final bool judgmentOfDay;
  final bool friendChallenges;
  final bool examAlerts;
  final int reminderHour;
  final int reminderMinute;
  final int dailyGoalMin;
  final int examDays;
  final String explanation;
  final String goalId;
  final HomeDemo homeDemo;
  final bool onboarded;
  final bool signedIn;
  final bool hindiRights;

  AppSettings copyWith({
    int? themeMode,
    String? lang,
    bool? sound,
    bool? haptics,
    bool? streakReminder,
    bool? leagueUpdates,
    bool? judgmentOfDay,
    bool? friendChallenges,
    bool? examAlerts,
    int? reminderHour,
    int? reminderMinute,
    int? dailyGoalMin,
    int? examDays,
    String? explanation,
    String? goalId,
    HomeDemo? homeDemo,
    bool? onboarded,
    bool? signedIn,
    bool? hindiRights,
  }) =>
      AppSettings(
        themeMode: themeMode ?? this.themeMode,
        lang: lang ?? this.lang,
        sound: sound ?? this.sound,
        haptics: haptics ?? this.haptics,
        streakReminder: streakReminder ?? this.streakReminder,
        leagueUpdates: leagueUpdates ?? this.leagueUpdates,
        judgmentOfDay: judgmentOfDay ?? this.judgmentOfDay,
        friendChallenges: friendChallenges ?? this.friendChallenges,
        examAlerts: examAlerts ?? this.examAlerts,
        reminderHour: reminderHour ?? this.reminderHour,
        reminderMinute: reminderMinute ?? this.reminderMinute,
        dailyGoalMin: dailyGoalMin ?? this.dailyGoalMin,
        examDays: examDays ?? this.examDays,
        explanation: explanation ?? this.explanation,
        goalId: goalId ?? this.goalId,
        homeDemo: homeDemo ?? this.homeDemo,
        onboarded: onboarded ?? this.onboarded,
        signedIn: signedIn ?? this.signedIn,
        hindiRights: hindiRights ?? this.hindiRights,
      );

  Map<String, Object?> toJson() => {
        'themeMode': themeMode,
        'lang': lang,
        'sound': sound,
        'haptics': haptics,
        'streakReminder': streakReminder,
        'leagueUpdates': leagueUpdates,
        'judgmentOfDay': judgmentOfDay,
        'friendChallenges': friendChallenges,
        'examAlerts': examAlerts,
        'reminderHour': reminderHour,
        'reminderMinute': reminderMinute,
        'dailyGoalMin': dailyGoalMin,
        'examDays': examDays,
        'explanation': explanation,
        'goalId': goalId,
        'homeDemo': homeDemo.index,
        'onboarded': onboarded,
        'signedIn': signedIn,
        'hindiRights': hindiRights,
      };

  static AppSettings fromJson(Map<String, dynamic> j) {
    const d = AppSettings();
    return AppSettings(
      themeMode: j['themeMode'] as int? ?? d.themeMode,
      lang: j['lang'] as String? ?? d.lang,
      sound: j['sound'] as bool? ?? d.sound,
      haptics: j['haptics'] as bool? ?? d.haptics,
      streakReminder: j['streakReminder'] as bool? ?? d.streakReminder,
      leagueUpdates: j['leagueUpdates'] as bool? ?? d.leagueUpdates,
      judgmentOfDay: j['judgmentOfDay'] as bool? ?? d.judgmentOfDay,
      friendChallenges: j['friendChallenges'] as bool? ?? d.friendChallenges,
      examAlerts: j['examAlerts'] as bool? ?? d.examAlerts,
      reminderHour: j['reminderHour'] as int? ?? d.reminderHour,
      reminderMinute: j['reminderMinute'] as int? ?? d.reminderMinute,
      dailyGoalMin: j['dailyGoalMin'] as int? ?? d.dailyGoalMin,
      examDays: j['examDays'] as int? ?? d.examDays,
      explanation: j['explanation'] as String? ?? d.explanation,
      goalId: j['goalId'] as String? ?? d.goalId,
      homeDemo: HomeDemo.values[(j['homeDemo'] as int? ?? 0).clamp(0, HomeDemo.values.length - 1)],
      onboarded: j['onboarded'] as bool? ?? d.onboarded,
      signedIn: j['signedIn'] as bool? ?? d.signedIn,
      hindiRights: j['hindiRights'] as bool? ?? d.hindiRights,
    );
  }
}

class SettingsNotifier extends Notifier<AppSettings> {
  static const _key = 'settings_v1';

  @override
  AppSettings build() {
    final raw = ref.read(prefsProvider).getString(_key);
    if (raw == null) return const AppSettings();
    try {
      return AppSettings.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      return const AppSettings();
    }
  }

  /// Settings the backend stores. The rest (home demo, onboarding, sign-in flag) stay on the device.
  static const synced = ['themeMode', 'lang', 'sound', 'haptics', 'streakReminder', 'leagueUpdates', 'judgmentOfDay', 'friendChallenges', 'examAlerts', 'hindiRights', 'reminderHour', 'reminderMinute', 'dailyGoalMin', 'examDays', 'explanation', 'goalId'];

  void update(AppSettings Function(AppSettings s) f) {
    final before = state.toJson();
    state = f(state);
    ref.read(prefsProvider).setString(_key, jsonEncode(state.toJson()));
    final after = state.toJson();
    final changed = {for (final k in synced) if (before[k] != after[k]) k: after[k]};
    if (changed.isNotEmpty) ref.read(serverSyncProvider.notifier).pushSettings(changed);
  }

  /// Adopts the backend's copy (after sign-in, on another device).
  void applyServer(Map<String, dynamic> j) {
    final merged = {...state.toJson(), for (final k in synced) if (j[k] != null) k: j[k]};
    state = AppSettings.fromJson(merged.cast<String, dynamic>());
    ref.read(prefsProvider).setString(_key, jsonEncode(state.toJson()));
  }
}

final settingsProvider = NotifierProvider<SettingsNotifier, AppSettings>(SettingsNotifier.new);

/// The signed-in learner's profile (editable in Edit profile).
///
/// XP, coins, streak, accuracy and the other totals are NOT owned by this device. They start at zero and are only
/// ever replaced by the backend's numbers ([syncFromServer]); nothing here adds to them.
class UserNotifier extends Notifier<UserProfile> {
  static const _key = 'profile_v1';
  static const _totalsKey = 'server_totals_v1';

  /// A profile with every reward-owned figure at zero (the app's built-in sample learner has demo numbers).
  static UserProfile withoutTotals(UserProfile u) => u.copyWith(
        lifetimeXp: 0, weeklyXp: 0, streak: 0, bestStreak: 0, coins: 0, accuracy: 0, questionsAnswered: 0, battlesWon: 0, battlesLost: 0, leagueIndex: 0, isPro: false);

  @override
  UserProfile build() {
    var base = withoutTotals(ref.read(contentProvider).user);
    final prefs = ref.read(prefsProvider);
    // The last totals the backend gave THIS account, so an offline start still shows real (not demo) numbers.
    try {
      final t = prefs.getString(_totalsKey);
      if (t != null) {
        final j = jsonDecode(t) as Map<String, dynamic>;
        if (j['userId'] != null && j['userId'] == BackendAuth.instance.userId) base = _applyTotals(base, j);
      }
    } catch (_) {}
    final raw = prefs.getString(_key);
    if (raw == null) return base;
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      return base.copyWith(
        name: j['name'] as String?,
        handle: j['handle'] as String?,
        city: j['city'] as String?,
        bio: j['bio'] as String?,
        college: j['college'] as String?,
        email: j['email'] as String?,
        phone: j['phone'] as String?,
      );
    } catch (_) {
      return base;
    }
  }

  static UserProfile _applyTotals(UserProfile u, Map<String, dynamic> j) {
    int? n(String k) => (j[k] as num?)?.toInt();
    return u.copyWith(
      lifetimeXp: n('lifetimeXp'),
      coins: n('coins'),
      streak: n('streak'),
      bestStreak: n('bestStreak'),
      questionsAnswered: n('questionsAnswered'),
      accuracy: (j['accuracy'] as num?)?.toDouble(),
      battlesWon: n('battlesWon'),
      battlesLost: n('battlesLost'),
      leagueIndex: n('leagueIndex'),
    );
  }

  void _persist() {
    ref.read(prefsProvider).setString(
          _key,
          jsonEncode({
            'name': state.name,
            'handle': state.handle,
            'city': state.city,
            'bio': state.bio,
            'college': state.college,
            'email': state.email,
            'phone': state.phone,
          }),
        );
  }

  void edit({String? name, String? handle, String? city, String? bio, String? college, String? email, String? phone}) {
    state = state.copyWith(name: name, handle: handle, city: city, bio: bio, college: college, email: email, phone: phone);
    _persist();
  }

  void rename(String name) => edit(name: name);
  /// Local display flag only (the Pro plan screens). The backend never reads it and no reward rule depends on it.
  void setPro(bool v) => state = state.copyWith(isPro: v);
  void addFollowing(int n) => state = state.copyWith(following: state.following + n);

  /// Totals exactly as the backend holds them (`GET /me`). They replace the local figures; nothing is added.
  /// The Pro flag in the response is not used (subscriptions are not part of this app yet).
  void syncFromServer(Map<String, dynamic> j, {bool announceCoins = false}) {
    final before = state;
    state = _applyTotals(state, j);
    final uid = BackendAuth.instance.userId;
    if (uid != null) {
      ref.read(prefsProvider).setString(_totalsKey, jsonEncode({
            'userId': uid,
            'lifetimeXp': state.lifetimeXp,
            'coins': state.coins,
            'streak': state.streak,
            'bestStreak': state.bestStreak,
            'questionsAnswered': state.questionsAnswered,
            'accuracy': state.accuracy,
            'battlesWon': state.battlesWon,
            'battlesLost': state.battlesLost,
            'leagueIndex': state.leagueIndex,
          }));
    }
    if (announceCoins && state.coins > before.coins) {
      ref.read(coinRewardProvider.notifier).publish(amount: state.coins - before.coins, balanceAfter: state.coins);
    }
    // Achievements that follow server totals: announced when the backend's numbers cross the threshold.
    final ach = ref.read(achievementUnlockProvider.notifier);
    if (announceCoins && before.streak < 7 && state.streak >= 7) ach.unlock('a1'); // Week warrior
    if (announceCoins && before.coins < 1000 && state.coins >= 1000) ach.unlock('a8'); // Coin collector
  }

  /// Another account is signing in (or this one signed out): forget the previous account's totals and weekly points.
  Future<void> clearTotals() async {
    state = withoutTotals(state);
    await ref.read(prefsProvider).remove(_totalsKey);
  }

  /// This week's points as the backend ranks them (league standings).
  void setWeeklyXp(int v) => state = state.copyWith(weeklyXp: v);
}

final userProvider = NotifierProvider<UserNotifier, UserProfile>(UserNotifier.new);
