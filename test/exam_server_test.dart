import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/exam_server.dart';
import 'package:nyaya_kural/data/remote/learner_api.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/exam_state.dart';
import 'package:nyaya_kural/state/progress_state.dart';
import 'package:nyaya_kural/state/reward_state.dart';
import 'package:nyaya_kural/state/server_sync.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response ok(Object data, [int status = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), status, headers: {'content-type': 'application/json'});
http.Response err(int s, String c) => http.Response(jsonEncode({'success': false, 'error': {'code': c, 'message': 'm'}}), s);

void main() {
  final content = const MockContentSource().loadSync();
  late List<http.Request> calls;
  var offline = false;
  var startStatus = 201;
  var submitStatus = 200;
  late ExamServer server;
  var meXp = 0;
  var ledger = <Map<String, dynamic>>[];

  Map<String, dynamic> result(String id, {double score = 7.5, int correct = 8}) => {
        'attemptId': id, 'examId': content.exams.first.id, 'kind': 'clat', 'title': 'T', 'submittedAt': '2026-12-11T06:00:00.000Z', 'timeTakenSeconds': 90,
        'correct': correct, 'wrong': 1, 'skipped': 1, 'score': score, 'maxScore': 10,
        'sectionScores': [{'name': 'Legal Reasoning', 'correct': 8, 'wrong': 1, 'skipped': 1, 'score': 7.75, 'max': 10}],
        'rewards': {'enabled': true, 'xp': 80, 'coins': 0},
        'review': [{'questionId': 'q1', 'chosenIndex': 2, 'markedForReview': true, 'correctIndex': 2}, {'questionId': 'q2', 'chosenIndex': null}],
      };

  Future<ProviderContainer> boot() async {
    SharedPreferences.setMockInitialValues({});
    final p = await SharedPreferences.getInstance();
    final client = MockClient((req) async {
      calls.add(req);
      if (offline) throw http.ClientException('offline');
      final path = req.url.path.replaceFirst('/api/v1', '');
      if (path == '/auth/guest') return ok({'user': {'id': 'u1', 'role': 'learner', 'isAnonymous': true}, 'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}, 201);
      if (path.endsWith('/attempts') && req.method == 'POST') return startStatus == 201 ? ok({'attempt': {'id': 'srv-att-1'}, 'resumed': false}, 201) : err(startStatus, 'PRO_REQUIRED');
      if (path.endsWith('/submit')) return submitStatus == 200 ? ok(result('srv-att-1')) : err(submitStatus, 'X');
      if (path == '/exam-attempts/srv-att-1/answers') return ok({});
      if (path.contains('/answers/')) return ok({});
      if (path == '/me/exam-attempts') return ok([{'attemptId': 'srv-att-9'}, {'attemptId': 'srv-att-1'}]);
      if (path.startsWith('/exam-attempts/') && path.endsWith('/result')) return ok(result(path.split('/')[2], score: 6));
      if (path == '/me/rewards') return ok(ledger);
      if (path == '/me') return ok({'rewardsEnabled': true, 'lifetimeXp': meXp, 'coins': 0, 'streak': 1, 'bestStreak': 1});
      if (path == '/me/library') return ok({'saved': [], 'read': []});
      if (path == '/me/settings') return ok({});
      return err(404, 'NOT_FOUND');
    });
    final auth = BackendAuth(client: client, store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    BackendAuth.instance = auth;
    await auth.ensureGuest();
    server = ExamServer(auth: auth);
    final c = ProviderContainer(overrides: [contentProvider.overrideWithValue(content), prefsProvider.overrideWithValue(p)]);
    c.read(serverSyncProvider.notifier).useApi(LearnerApi(auth: auth), exams: server);
    c.read(examProvider.notifier).useServer(server);
    return c;
  }

  setUp(() {
    calls = [];
    offline = false;
    startStatus = 201;
    submitStatus = 200;
    meXp = 0;
    ledger = [];
  });

  Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 60));

  test('the backend attempt id becomes the local attempt id, and the server grade replaces the provisional one', () async {
    final c = await boot();
    addTearDown(c.dispose);
    final ctl = c.read(examProvider.notifier);
    await server.start(content.exams.first.id);
    ctl.start(content.exams.first); // creates its own ExamServer; tests re-inject below
    ctl.useServer(server);
    ctl.answer(1);
    ctl.toggleMark();
    await settle();
    final id = ctl.submit()!;
    expect(id, 'srv-att-1');
    expect(c.read(attemptsProvider.notifier).byId(id)!.score, isNot(7.5), reason: 'provisional local grading first');
    await settle();
    final a = c.read(attemptsProvider.notifier).byId(id)!;
    expect(a.score, 7.5);
    expect(a.correct, 8);
    expect(a.sectionScores.keys, ['Legal Reasoning']);
    expect(calls.where((r) => r.url.path.endsWith('/submit')).length, 1);
    expect(calls.any((r) => r.method == 'PUT' && r.url.path.endsWith('/exam-attempts/srv-att-1/answers')), isTrue, reason: 'all answers are sent in full before submitting');
  });

  test('exam XP is what the backend paid (80), never the old local correct x 5; totals are read back', () async {
    final c = await boot();
    addTearDown(c.dispose);
    c.read(rewardOutcomeProvider.notifier).retryDelays = const [Duration.zero];
    final ctl = c.read(examProvider.notifier);
    await server.start(content.exams.first.id);
    ctl.start(content.exams.first);
    ctl.useServer(server);
    ctl.answer(1);
    await settle();
    ctl.submit();
    expect(c.read(userProvider).lifetimeXp, 0, reason: 'nothing is added on the device at submit time');
    meXp = 80; // the backend has paid by the time the totals are read back
    ledger = [
      {'id': 'r1', 'kind': 'xp', 'amount': 50, 'reason': 'exam_completion', 'createdAt': DateTime.now().toUtc().toIso8601String()},
      {'id': 'r2', 'kind': 'xp', 'amount': 30, 'reason': 'exam_score_bonus', 'createdAt': DateTime.now().toUtc().toIso8601String()},
    ];
    await settle();
    final r = c.read(rewardOutcomeProvider);
    expect([r.status, r.xp, r.coins], [RewardStatus.ready, 80, 0]);
    expect(c.read(userProvider).lifetimeXp, 80);
    expect(c.read(progressProvider).xpToday, 80);
  });

  test('offline exam: the local result stands and nothing throws', () async {
    final c = await boot();
    addTearDown(c.dispose);
    offline = true;
    final ctl = c.read(examProvider.notifier);
    ctl.start(content.exams.first);
    ctl.useServer(server);
    ctl.answer(0);
    final id = ctl.submit()!;
    await settle();
    expect(id.startsWith('att-'), isTrue);
    expect(c.read(attemptsProvider.notifier).byId(id), isNotNull);
  });

  test('a refused start (Pro required) still lets the exam run locally', () async {
    final c = await boot();
    addTearDown(c.dispose);
    startStatus = 403;
    final ctl = c.read(examProvider.notifier);
    ctl.start(content.exams.first);
    ctl.useServer(server);
    final id = ctl.submit()!;
    expect(id.startsWith('att-'), isTrue);
  });

  test('history from the backend replaces the sample attempts and keeps unsynced local ones', () async {
    final c = await boot();
    addTearDown(c.dispose);
    expect(c.read(attemptsProvider).isNotEmpty, isTrue, reason: 'sample attempts before sync');
    await c.read(serverSyncProvider.notifier).pull();
    final ids = c.read(attemptsProvider).map((a) => a.id).toList();
    expect(ids.toSet(), {'srv-att-9', 'srv-att-1'});
    expect(c.read(attemptsProvider).first.answers['q1'], 2);
  });

  test('a duplicate submit repeats nothing: the server result is applied once', () async {
    final c = await boot();
    addTearDown(c.dispose);
    final ctl = c.read(examProvider.notifier);
    await server.start(content.exams.first.id);
    ctl.start(content.exams.first);
    ctl.useServer(server);
    final id = ctl.submit()!;
    expect(ctl.submit(), id, reason: 'already submitted');
    await settle();
    expect(calls.where((r) => r.url.path.endsWith('/submit')).length, 1);
  });
}
