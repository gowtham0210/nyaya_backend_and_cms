import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/learner_api.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/progress_state.dart';
import 'package:nyaya_kural/state/reward_state.dart';
import 'package:nyaya_kural/state/server_sync.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response ok(Object data, [int status = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), status, headers: {'content-type': 'application/json'});

void main() {
  final content = const MockContentSource().loadSync();
  late List<http.Request> calls;
  late Map<String, dynamic> me;
  late Map<String, dynamic> library;
  late String guestId;
  var offline = false;

  Future<ProviderContainer> boot({Map<String, Object> prefs = const {}}) async {
    SharedPreferences.setMockInitialValues(prefs);
    final p = await SharedPreferences.getInstance();
    final client = MockClient((req) async {
      calls.add(req);
      if (offline) throw http.ClientException('offline');
      final path = req.url.path.replaceFirst('/api/v1', '');
      if (path == '/auth/guest') return ok({'user': {'id': guestId, 'role': 'learner', 'isAnonymous': true}, 'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}, 201);
      if (path == '/me') return ok(me);
      if (path == '/me/library') return ok(library);
      if (path == '/me/settings') return ok({'sound': false, 'dailyGoalMin': 25, 'lang': 'hi'});
      return ok({});
    });
    final auth = BackendAuth(client: client, store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    BackendAuth.instance = auth;
    await auth.ensureGuest();
    final c = ProviderContainer(overrides: [contentProvider.overrideWithValue(content), prefsProvider.overrideWithValue(p)]);
    c.read(serverSyncProvider.notifier).useApi(LearnerApi(auth: auth));
    return c;
  }

  setUp(() {
    calls = [];
    offline = false;
    guestId = 'u-1';
    me = {'rewardsEnabled': true, 'lifetimeXp': 120, 'coins': 40, 'streak': 3, 'bestStreak': 5, 'questionsAnswered': 12, 'accuracy': 0.75, 'battlesWon': 1, 'battlesLost': 2};
    library = {'saved': ['q:srv-1', 'law:x'], 'read': ['judg:j1']};
  });

  test('keys map to backend types', () {
    expect(LearnerApi.split('q:bns-1'), (type: 'question', id: 'bns-1'));
    expect(LearnerApi.split('judg:a:b'), (type: 'judgment', id: 'a:b'));
    expect(LearnerApi.split('zzz:1'), isNull);
    expect(LearnerApi.split('nocolon'), isNull);
  });

  test('before the first sync a learner sees zeros, not the app\'s demo numbers', () async {
    final c = await boot();
    addTearDown(c.dispose);
    final u = c.read(userProvider);
    expect([u.lifetimeXp, u.coins, u.streak, u.bestStreak, u.weeklyXp, u.questionsAnswered, u.battlesWon, u.leagueIndex], [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('the backend\'s totals replace the local ones (nothing is added)', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    final u = c.read(userProvider);
    expect([u.lifetimeXp, u.coins, u.streak, u.bestStreak, u.questionsAnswered], [120, 40, 3, 5, 12]);
    await c.read(serverSyncProvider.notifier).pull(); // pulling again never adds
    expect(c.read(userProvider).lifetimeXp, 120);
    expect(c.read(serverSyncProvider.notifier).serverRewards, isTrue);
  });

  test('while the backend pays nothing the totals are the backend\'s zeros (no local or demo values)', () async {
    me['rewardsEnabled'] = false;
    me['lifetimeXp'] = 0;
    me['coins'] = 0;
    me['streak'] = 0;
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    final u = c.read(userProvider);
    expect([u.lifetimeXp, u.coins, u.streak], [0, 0, 0]);
    expect(c.read(serverSyncProvider.notifier).serverRewards, isFalse);
  });

  test('offline: the last totals the backend gave this account are shown, never demo numbers', () async {
    final c = await boot();
    await c.read(serverSyncProvider.notifier).pull();
    c.dispose();
    offline = true;
    final prefs = await SharedPreferences.getInstance();
    final c2 = ProviderContainer(overrides: [contentProvider.overrideWithValue(content), prefsProvider.overrideWithValue(prefs)]);
    addTearDown(c2.dispose);
    expect([c2.read(userProvider).lifetimeXp, c2.read(userProvider).coins], [120, 40]);
  });

  test('switching accounts clears the previous learner\'s balance, streak and reward state first', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    expect(c.read(userProvider).coins, 40);
    // Another account signs in on this device and the backend cannot be reached yet.
    BackendAuth.instance = BackendAuth(client: MockClient((_) async => throw http.ClientException('offline')), store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    await c.read(prefsProvider).setString('synced_user_id_v1', 'someone-else');
    // The sync notices the owner changed. (Offline here, so only the clean-up can be seen.)
    await c.read(serverSyncProvider.notifier).clearAccountState();
    final u = c.read(userProvider);
    expect([u.lifetimeXp, u.coins, u.streak, u.bestStreak, u.weeklyXp], [0, 0, 0, 0, 0]);
    expect(c.read(prefsProvider).getString('server_totals_v1'), isNull);
    expect(c.read(rewardHistoryProvider).items, isEmpty);
    expect(c.read(rewardOutcomeProvider).status, RewardStatus.idle);
  });

  test('a different account signing in gets its own numbers, not the previous account\'s', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull(); // guest u-1: 120 XP
    guestId = 'u-2';
    me = {'rewardsEnabled': true, 'lifetimeXp': 5, 'coins': 1, 'streak': 1, 'bestStreak': 1, 'questionsAnswered': 1, 'accuracy': 1.0, 'battlesWon': 0, 'battlesLost': 0};
    await BackendAuth.instance.signOut();
    await BackendAuth.instance.ensureGuest(); // the next account on this device
    await c.read(serverSyncProvider.notifier).pull();
    expect([c.read(userProvider).lifetimeXp, c.read(userProvider).coins], [5, 1]);
  });

  test('saved and read items come from the server and persist; demo entries are dropped', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    final lib = c.read(libraryProvider);
    expect(lib.saved, {'q:srv-1', 'law:x'});
    expect(lib.read, {'judg:j1'});
    expect(c.read(prefsProvider).getStringList('library_saved_v1'), containsAll(['q:srv-1', 'law:x']));
  });

  test('first sync keeps items the learner really saved on this device and sends them up', () async {
    final c = await boot(prefs: {'library_saved_v1': ['q:mine'], 'library_read_v1': <String>[]});
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(c.read(libraryProvider).saved, {'q:srv-1', 'law:x', 'q:mine'});
    expect(calls.any((r) => r.method == 'PUT' && r.url.path.endsWith('/me/saved/question/mine')), isTrue);
  });

  test('a later sync does not resurrect an item removed elsewhere', () async {
    final c = await boot(prefs: {'synced_user_id_v1': 'u-1', 'library_saved_v1': ['q:old'], 'library_read_v1': <String>[]});
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    expect(c.read(libraryProvider).saved, {'q:srv-1', 'law:x'});
  });

  test('signing in as a different account drops the previous account\'s local library', () async {
    final c = await boot(prefs: {'synced_user_id_v1': 'someone-else', 'library_saved_v1': ['q:theirs'], 'library_read_v1': ['q:theirs']});
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    expect(c.read(libraryProvider).saved.contains('q:theirs'), isFalse);
    expect(c.read(libraryProvider).read.contains('q:theirs'), isFalse);
    expect(c.read(prefsProvider).getString('synced_user_id_v1'), 'u-1');
  });

  test('toggling saved and read is sent to the backend; a failure leaves the local choice in place', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    calls.clear();
    final lib = c.read(libraryProvider.notifier);
    expect(lib.toggleSaved('tip:t1'), isTrue);
    lib.markRead('feed:f1');
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(calls.any((r) => r.method == 'PUT' && r.url.path.endsWith('/me/saved/tip/t1')), isTrue);
    expect(calls.any((r) => r.method == 'PUT' && r.url.path.endsWith('/me/read/feed/f1')), isTrue);
    offline = true;
    expect(lib.toggleSaved('tip:t1'), isFalse);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(c.read(libraryProvider).isSaved('tip:t1'), isFalse);
  });

  test('settings are read from the server and only changed, synced fields are sent', () async {
    final c = await boot();
    addTearDown(c.dispose);
    await c.read(serverSyncProvider.notifier).pull();
    final s = c.read(settingsProvider);
    expect([s.sound, s.dailyGoalMin, s.lang], [false, 25, 'hi']);
    calls.clear();
    c.read(settingsProvider.notifier).update((s) => s.copyWith(haptics: false, onboarded: true));
    await Future<void>.delayed(const Duration(milliseconds: 20));
    final patch = calls.singleWhere((r) => r.method == 'PATCH' && r.url.path.endsWith('/me/settings'));
    expect(jsonDecode(patch.body), {'haptics': false});
  });

  test('offline: nothing is lost and nothing throws', () async {
    final c = await boot(prefs: {'library_saved_v1': ['q:mine'], 'library_read_v1': <String>[]});
    addTearDown(c.dispose);
    offline = true;
    final before = c.read(userProvider).lifetimeXp;
    await c.read(serverSyncProvider.notifier).pull();
    expect(c.read(userProvider).lifetimeXp, before);
    expect(c.read(libraryProvider).saved, {'q:mine'});
  });

  test('repeated pulls are safe', () async {
    final c = await boot();
    addTearDown(c.dispose);
    final n = c.read(serverSyncProvider.notifier);
    await Future.wait([n.pull(), n.pull(), n.pull()]);
    expect(calls.where((r) => r.url.path.endsWith('/me') && r.method == 'GET').length, 1, reason: 'concurrent pulls share one round trip');
    final u = c.read(userProvider);
    expect(u.lifetimeXp, 120);
  });
}
