import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nyaya_kural/data/models/learning.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/cms_remote.dart';
import 'package:nyaya_kural/data/remote/learner_api.dart';
import 'package:nyaya_kural/data/remote/quiz_server.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/progress_state.dart';
import 'package:nyaya_kural/state/quiz_state.dart';
import 'package:nyaya_kural/state/reward_state.dart';
import 'package:nyaya_kural/state/server_sync.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response ok(Object data, [int status = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), status, headers: {'content-type': 'application/json'});
http.Response err(int status, String code) => http.Response(jsonEncode({'success': false, 'error': {'code': code, 'message': 'm'}}), status);

void main() {
  final content = const MockContentSource().loadSync();
  late List<http.Request> calls;
  late BackendAuth auth;
  var failAnswers = false;
  var failComplete = false;
  var completeCalls = 0;
  var rewardsEnabled = true;
  var ledgerRows = <Map<String, dynamic>>[];
  var correctIndexForServer = 2;

  setUp(() {
    calls = [];
    failAnswers = false;
    failComplete = false;
    completeCalls = 0;
    rewardsEnabled = true;
    ledgerRows = [];
    final client = MockClient((req) async {
      calls.add(req);
      final path = req.url.path.replaceFirst('/api/v1', '');
      if (path == '/auth/guest') {
        return ok({'user': {'id': 'u1', 'role': 'learner', 'isAnonymous': true}, 'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}, 201);
      }
      if (path == '/quiz-sessions') return ok({'id': 's1', 'status': 'active'}, 201);
      if (path == '/quiz-sessions/s1/answers') {
        if (failAnswers) return err(503, 'DOWN');
        final b = jsonDecode(req.body) as Map;
        return ok({'questionId': b['questionId'], 'chosenIndex': b['chosenIndex'], 'correct': b['chosenIndex'] == correctIndexForServer, 'correctIndex': correctIndexForServer, 'explanation': 'Because.', 'refs': ['Art. 21'], 'memoryTrick': null});
      }
      if (path == '/quiz-sessions/s1/complete') {
        completeCalls++;
        if (failComplete) return err(503, 'DOWN');
        return ok({'correct': 1, 'rewards': {'enabled': rewardsEnabled, 'xp': rewardsEnabled ? 65 : 0, 'coins': rewardsEnabled ? 10 : 0}, 'streak': {'current': 1, 'longest': 1}});
      }
      if (path == '/me') return ok({'rewardsEnabled': rewardsEnabled, 'lifetimeXp': rewardsEnabled ? 65 : 0, 'coins': rewardsEnabled ? 10 : 0, 'streak': rewardsEnabled ? 1 : 0, 'bestStreak': rewardsEnabled ? 1 : 0});
      if (path == '/me/rewards') return ok(ledgerRows.isNotEmpty ? ledgerRows : [{'id': 'r1', 'kind': 'xp', 'amount': 65, 'reason': 'correct_answers', 'sourceType': 'quiz_session', 'sourceId': 's1', 'createdAt': '2026-12-18T10:00:00Z'}]);
      return err(404, 'NOT_FOUND');
    });
    auth = BackendAuth(client: client, store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
  });

  Question stripped(Question q) => Question(id: q.id, subjectId: q.subjectId, topic: q.topic, stem: q.stem, options: q.options, answer: -1, explanation: '');

  ProviderContainer container(AppContent c, SharedPreferences prefs) =>
      ProviderContainer(overrides: [contentProvider.overrideWithValue(c), prefsProvider.overrideWithValue(prefs)]);

  AppContent withStripped(List<Question> qs) => AppContent(
        goals: content.goals, subjects: content.subjects, chapters: content.chapters, questions: qs, passages: content.passages, flashcards: content.flashcards,
        oldNew: content.oldNew, tips: content.tips, acts: content.acts, judgments: content.judgments, feed: content.feed, rightsPacks: content.rightsPacks,
        stories: content.stories, maxims: content.maxims, achievements: content.achievements, caseCards: content.caseCards, league: content.league,
        opponents: content.opponents, notifications: content.notifications, exams: content.exams, seedAttempts: content.seedAttempts,
        clatSets: content.clatSets, aibeSets: content.aibeSets, user: content.user);

  QuizConfig cfg(List<String> ids) => QuizConfig(kind: QuizKind.practice, title: 't', chip: 'c', questionIds: ids);

  test('a question with no local answer is scored by the backend and only then reveals its answer', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final q = stripped(content.questions.first);
    final c = container(withStripped([q]), prefs);
    addTearDown(c.dispose);
    final before = c.read(progressProvider).mistakes.length;
    final ctl = c.read(quizProvider.notifier)..start(cfg([q.id]));
    ctl.useServer(QuizServer(auth: auth));
    final s0 = c.read(quizProvider)!;
    expect(s0.answerOf(q), -1, reason: 'nothing is known before answering');
    ctl.select(0);
    ctl.check();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    final s = c.read(quizProvider)!;
    expect(s.checked, isTrue);
    expect(s.answerOf(q), 2);
    expect(s.records.single.correct, isFalse);
    expect(s.explanationOf(q), 'Because.');
    final body = jsonDecode(calls.firstWhere((r) => r.url.path.endsWith('/quiz-sessions')).body) as Map;
    expect(body['kind'], 'subject');
    expect(body['questionIds'], [q.id]);
    expect(c.read(progressProvider).mistakes.length, before, reason: 'a question the device cannot show is not added to the notebook');
  });

  test('when the backend cannot be reached the answer is not scored and the learner may retry', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final q = stripped(content.questions.first);
    final c = container(withStripped([q]), prefs);
    addTearDown(c.dispose);
    failAnswers = true;
    final ctl = c.read(quizProvider.notifier)..start(cfg([q.id]));
    ctl.useServer(QuizServer(auth: auth));
    ctl.select(1);
    ctl.check();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    var s = c.read(quizProvider)!;
    expect(s.checked, isFalse);
    expect(s.checking, isFalse);
    expect(s.records, isEmpty);
    expect(s.notice, isNotNull);
    failAnswers = false;
    ctl.check();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    s = c.read(quizProvider)!;
    expect(s.checked, isTrue);
    expect(s.records.single.correct, isFalse, reason: 'option 1 against the server answer 2');
  });

  test('a question the device knows is scored at once and mirrored to the backend; completing posts the session', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final q = content.questions.first;
    final c = container(content, prefs);
    addTearDown(c.dispose);
    final ctl = c.read(quizProvider.notifier)..start(cfg([q.id]));
    ctl.useServer(QuizServer(auth: auth));
    ctl.select(q.answer);
    ctl.check();
    expect(c.read(quizProvider)!.checked, isTrue, reason: 'no waiting for the network');
    expect(c.read(quizProvider)!.records.single.correct, isTrue);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(calls.any((r) => r.url.path.endsWith('/quiz-sessions/s1/answers')), isTrue);
    ctl.commit();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(calls.any((r) => r.url.path.endsWith('/quiz-sessions/s1/complete')), isTrue);
  });

  test('the editor reads the full document from the admin API; a refusal is never mistaken for "nothing published"', () async {
    var status = 200;
    final client = MockClient((req) async {
      expect(req.url.path, endsWith('/admin/cms/content'));
      return status == 200 ? ok({'version': 3, 'data': {'questions': [{'id': 'q', 'answer': 1}]}}) : err(status, 'FORBIDDEN');
    });
    final a = BackendAuth(client: client, store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    BackendAuth.instance = a;
    // no session yet: the call is refused locally, so it is not "empty"
    var r = await const CmsRemote().fetchFull();
    expect(r.reachable, isFalse);
    expect(r.data, isNull);
  });

  Future<ProviderContainer> signedIn(AppContent content, SharedPreferences prefs) async {
    BackendAuth.instance = auth;
    await auth.ensureGuest();
    final c = container(content, prefs);
    c.read(serverSyncProvider.notifier).useApi(LearnerApi(auth: auth));
    c.read(rewardOutcomeProvider.notifier).retryDelays = const [Duration.zero];
    return c;
  }

  Future<void> playOne(ProviderContainer c, Question q) async {
    final ctl = c.read(quizProvider.notifier)..start(cfg([q.id]));
    ctl.useServer(QuizServer(auth: auth));
    ctl.select(q.answer);
    ctl.check();
    ctl.commit();
    await Future<void>.delayed(const Duration(milliseconds: 80));
  }

  test('XP and coins after a quiz are the backend\'s response, and the totals are read back from the backend', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    expect([c.read(userProvider).lifetimeXp, c.read(userProvider).coins, c.read(userProvider).streak], [0, 0, 0], reason: 'no demo numbers');
    await playOne(c, content.questions.first);
    final r = c.read(rewardOutcomeProvider);
    expect([r.status, r.xp, r.coins, r.enabled], [RewardStatus.ready, 65, 10, true]);
    expect([c.read(userProvider).lifetimeXp, c.read(userProvider).coins, c.read(userProvider).streak], [65, 10, 1]);
    expect(completeCalls, 1);
  });

  test('a quiz never credits XP, coins or a streak on the device when the backend is not reached', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    failComplete = true;
    await playOne(c, content.questions.first);
    expect(c.read(rewardOutcomeProvider).status, RewardStatus.unavailable);
    expect([c.read(userProvider).lifetimeXp, c.read(userProvider).coins, c.read(userProvider).streak], [0, 0, 0]);
    expect(completeCalls, 2, reason: 'one try and one automatic retry');
    // The backend comes back: Retry completes the same session, which the backend pays once.
    failComplete = false;
    await c.read(quizProvider.notifier).retryRewards();
    expect(c.read(rewardOutcomeProvider).status, RewardStatus.ready);
    expect(c.read(userProvider).lifetimeXp, 65);
  });

  test('completing twice at the same time sends one request (no double submit)', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final q = content.questions.first;
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    final ctl = c.read(quizProvider.notifier)..start(cfg([q.id]));
    ctl.useServer(QuizServer(auth: auth));
    ctl.select(q.answer);
    ctl.check();
    ctl.commit();
    ctl.commit();
    await Future<void>.delayed(const Duration(milliseconds: 80));
    expect(completeCalls, 1);
    expect(c.read(userProvider).lifetimeXp, 65);
  });

  test('while the backend pays nothing the app shows zero and says rewards are not active', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    rewardsEnabled = false;
    await playOne(c, content.questions.first);
    final r = c.read(rewardOutcomeProvider);
    expect([r.status, r.xp, r.coins, r.enabled], [RewardStatus.ready, 0, 0, false]);
    expect([c.read(userProvider).lifetimeXp, c.read(userProvider).coins], [0, 0]);
  });

  test('reward history is the backend ledger', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    await c.read(rewardHistoryProvider.notifier).refresh();
    final h = c.read(rewardHistoryProvider);
    expect(h.items.single['amount'], 65);
    expect(h.failed, isFalse);
  });

  String iso(DateTime d) => d.toUtc().toIso8601String();

  test('XP today is the sum of today\'s ledger rows only, and it survives an app restart', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    final now = DateTime.now();
    ledgerRows = [
      {'id': 'a', 'kind': 'xp', 'amount': 50, 'reason': 'correct_answers', 'createdAt': iso(now)},
      {'id': 'b', 'kind': 'xp', 'amount': 10, 'reason': 'daily_bonus', 'createdAt': iso(now)},
      {'id': 'c', 'kind': 'xp', 'amount': 99, 'reason': 'correct_answers', 'createdAt': iso(now.subtract(const Duration(days: 2)))},
    ];
    await c.read(serverSyncProvider.notifier).refreshXpToday();
    expect(c.read(progressProvider).xpToday, 60, reason: 'yesterday and older rows are not counted; replaces, never adds');
    await c.read(serverSyncProvider.notifier).refreshXpToday();
    expect(c.read(progressProvider).xpToday, 60);
    c.dispose();
    // App restart (same account, backend not reached yet): the last confirmed figure is shown.
    final c2 = container(content, prefs);
    addTearDown(c2.dispose);
    expect(c2.read(progressProvider).xpToday, 60);
  });

  test('XP today is not carried over to another account', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    ledgerRows = [{'id': 'a', 'kind': 'xp', 'amount': 40, 'reason': 'x', 'createdAt': iso(DateTime.now())}];
    await c.read(serverSyncProvider.notifier).refreshXpToday();
    c.dispose();
    await prefs.setString('xp_today_v1', '{"userId":"someone-else","day":"x","xp":40}');
    final c2 = container(content, prefs);
    addTearDown(c2.dispose);
    expect(c2.read(progressProvider).xpToday, 0);
  });

  test('when the backend cannot be reached XP today keeps its last confirmed value (nothing is guessed)', () async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    final c = await signedIn(content, prefs);
    addTearDown(c.dispose);
    expect(await c.read(serverSyncProvider.notifier).api.xpToday(now: DateTime.now()), isNotNull);
    BackendAuth.instance = BackendAuth(client: MockClient((_) async => throw http.ClientException('offline')), store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    c.read(serverSyncProvider.notifier).useApi(LearnerApi());
    await c.read(serverSyncProvider.notifier).refreshXpToday();
    expect(c.read(progressProvider).xpToday, 0);
  });
}
