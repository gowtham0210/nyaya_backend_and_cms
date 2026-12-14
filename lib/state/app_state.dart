import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/models/user.dart';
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
class UserNotifier extends Notifier<UserProfile> {
  static const _key = 'profile_v1';

  @override
  UserProfile build() {
    final base = ref.read(contentProvider).user;
    final raw = ref.read(prefsProvider).getString(_key);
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
  void setPro(bool v) => state = state.copyWith(isPro: v);
  void addFollowing(int n) => state = state.copyWith(following: state.following + n);
  /// Totals as the backend holds them. When the backend pays rewards they replace the local figures (no adding);
  /// otherwise the local totals are left alone.
  void syncFromServer(Map<String, dynamic> j, {bool announceCoins = false}) {
    if (j['rewardsEnabled'] != true) return;
    int? n(String k) => (j[k] as num?)?.toInt();
    final before = state;
    final coins = n('coins');
    state = state.copyWith(
      lifetimeXp: n('lifetimeXp'),
      coins: coins,
      streak: n('streak'),
      bestStreak: n('bestStreak'),
      questionsAnswered: n('questionsAnswered'),
      accuracy: (j['accuracy'] as num?)?.toDouble(),
      battlesWon: n('battlesWon'),
      battlesLost: n('battlesLost'),
      leagueIndex: n('leagueIndex'),
    );
    if (announceCoins && coins != null && coins > before.coins) {
      ref.read(coinRewardProvider.notifier).publish(amount: coins - before.coins, balanceAfter: coins);
    }
  }

  /// This week's points as the backend ranks them (league standings).
  void setWeeklyXp(int v) => state = state.copyWith(weeklyXp: v);

  void applyProgress({int? xp, int? weeklyXp, int? streak, int? coins}) {
    final before = state;
    state = state.copyWith(
      lifetimeXp: xp == null ? null : state.lifetimeXp + xp,
      weeklyXp: weeklyXp == null ? null : state.weeklyXp + weeklyXp,
      streak: streak,
      bestStreak: streak != null && streak > state.bestStreak ? streak : null,
      coins: coins == null ? null : state.coins + coins,
    );
    // Announce the credit only after the new balance is stored.
    if (coins != null && coins > 0) {
      ref.read(coinRewardProvider.notifier).publish(amount: coins, balanceAfter: state.coins);
    }
    // Achievements tied to real progress: unlock when a threshold is crossed.
    final ach = ref.read(achievementUnlockProvider.notifier);
    if (before.streak < 7 && state.streak >= 7) ach.unlock('a1'); // Week warrior
    if (before.coins < 1000 && state.coins >= 1000) ach.unlock('a8'); // Coin collector
  }
}

final userProvider = NotifierProvider<UserNotifier, UserProfile>(UserNotifier.new);
