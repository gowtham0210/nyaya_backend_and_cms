import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/cms_remote.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A fake backend: records every request and answers from a queue of scripted replies.
class Fake {
  final calls = <http.Request>[];
  final replies = <String, List<http.Response Function(http.Request)>>{};
  void on(String route, http.Response Function(http.Request) r) => (replies[route] ??= []).add(r);
  late final client = MockClient((req) async {
    calls.add(req);
    final key = '${req.method} ${req.url.path.replaceFirst('/api/v1', '')}';
    final q = replies[key];
    if (q == null || q.isEmpty) return http.Response(jsonEncode({'success': false, 'error': {'code': 'UNSCRIPTED', 'message': key}}), 500);
    return (q.length > 1 ? q.removeAt(0) : q.first)(req);
  });
  int count(String route) => calls.where((c) => '${c.method} ${c.url.path.replaceFirst('/api/v1', '')}' == route).length;
  Map<String, dynamic> bodyOf(String route, {int n = 0}) => jsonDecode(calls.where((c) => '${c.method} ${c.url.path.replaceFirst('/api/v1', '')}' == route).elementAt(n).body) as Map<String, dynamic>;
}

http.Response ok(Object data, [int status = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), status, headers: {'content-type': 'application/json'});
http.Response err(int status, String code, [String message = 'm']) => http.Response(jsonEncode({'success': false, 'error': {'code': code, 'message': message}}), status);
Map<String, dynamic> session({String access = 'access-1', String refresh = 'refresh-1', String role = 'learner', bool anon = false, String? email = 'a@example.com'}) => {
      'user': {'id': '11111111-1111-4111-8111-111111111111', 'email': email, 'role': role, 'isAnonymous': anon},
      'accessToken': access,
      'refreshToken': refresh,
      'tokenType': 'Bearer',
      'expiresIn': 900,
    };

void main() {
  var now = 1000000;
  late Fake fake;
  late MemoryTokenStore store;
  late BackendAuth auth;
  BackendAuth make() => BackendAuth(client: fake.client, store: store, baseUrl: 'http://api.test/api/v1', clock: () => now);
  setUp(() {
    now = 1000000;
    fake = Fake();
    store = MemoryTokenStore();
    auth = make();
  });

  group('sign in and storage', () {
    test('signs in, keeps only the refresh token on disk and never the access token', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      expect(await auth.signIn(' a@example.com ', 'pw-123456'), isNull);
      expect(fake.bodyOf('POST /auth/login'), {'email': 'a@example.com', 'password': 'pw-123456'});
      expect(auth.signedIn, isTrue);
      expect([auth.email, auth.role, auth.isAdmin, auth.isAnonymous], ['a@example.com', 'learner', false, false]);
      expect(store.value, contains('refresh-1'));
      expect(store.value, isNot(contains('access-1')));
      expect(store.value, isNot(contains('pw-123456')));
    });

    test('failed sign-in gives a friendly message and stores nothing', () async {
      fake.on('POST /auth/login', (_) => err(401, 'INVALID_CREDENTIALS'));
      final e = await auth.signIn('a@example.com', 'bad');
      expect(e!.code, 'INVALID_CREDENTIALS');
      expect(e.message, 'Incorrect email or password.');
      expect(auth.signedIn, isFalse);
      expect(store.value, isNull);
    });

    test('lockout, rate limit and a server outage each have their own message; a dead network never throws', () async {
      fake.on('POST /auth/login', (_) => err(429, 'ACCOUNT_LOCKED'));
      expect((await auth.signIn('a@example.com', 'x'))!.code, 'ACCOUNT_LOCKED');
      fake = Fake()..on('POST /auth/login', (_) => err(429, 'RATE_LIMITED'));
      auth = make();
      expect((await auth.signIn('a@example.com', 'x'))!.code, 'RATE_LIMITED');
      fake = Fake()..on('POST /auth/login', (_) => err(503, 'AUTH_NOT_CONFIGURED'));
      auth = make();
      expect((await auth.signIn('a@example.com', 'x'))!.code, 'SERVER');
      auth = BackendAuth(client: MockClient((_) async => throw Exception('offline')), store: store, baseUrl: 'http://x/api/v1');
      expect((await auth.signIn('a@example.com', 'x'))!.code, 'NETWORK');
    });

    test('register sends the name only when it is valid; a taken e-mail is reported as such', () async {
      fake.on('POST /auth/register', (_) => err(409, 'EMAIL_ALREADY_REGISTERED'));
      final e = await auth.register('a@example.com', 'pw-123456', name: ' A ');
      expect(e!.code, 'EMAIL_ALREADY_REGISTERED');
      expect(fake.bodyOf('POST /auth/register').containsKey('name'), isFalse);
    });

    test('init deletes the old Supabase session an earlier version kept in preferences', () async {
      SharedPreferences.setMockInitialValues({'sb_session_v1': '{"access_token":"old"}', 'other': 'keep'});
      final prefs = await SharedPreferences.getInstance();
      await auth.init(prefs: prefs);
      expect(prefs.containsKey('sb_session_v1'), isFalse);
      expect(prefs.getString('other'), 'keep');
    });
  });

  group('session restore and token refresh', () {
    test('a session is restored after an app restart and gets a fresh access token on first use', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      await auth.signIn('a@example.com', 'pw-123456');
      final restarted = make();
      await restarted.init();
      expect(restarted.signedIn, isTrue);
      expect(restarted.email, 'a@example.com');
      fake.on('POST /auth/refresh', (r) => ok(session(access: 'access-2', refresh: 'refresh-2')));
      expect(await restarted.token(), 'access-2');
      expect(fake.bodyOf('POST /auth/refresh'), {'refreshToken': 'refresh-1'});
      expect(store.value, contains('refresh-2'), reason: 'the rotated refresh token replaced the old one');
    });

    test('a corrupt or empty stored session means signed out, not a crash', () async {
      store.value = '{not json';
      await auth.init();
      expect(auth.signedIn, isFalse);
      store.value = '{"refreshToken":"","userId":"x"}';
      await auth.init();
      expect(auth.signedIn, isFalse);
    });

    test('token() reuses a valid token and refreshes within a minute of expiry', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('POST /auth/refresh', (_) => ok(session(access: 'access-2', refresh: 'refresh-2')));
      await auth.signIn('a@example.com', 'pw-123456');
      expect(await auth.token(), 'access-1');
      now += 800; // 100 s left
      expect(await auth.token(), 'access-1');
      expect(fake.count('POST /auth/refresh'), 0);
      now += 50; // 50 s left
      expect(await auth.token(), 'access-2');
      expect(fake.count('POST /auth/refresh'), 1);
    });

    test('simultaneous callers share ONE refresh (the server rotates the token on every use)', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('POST /auth/refresh', (_) => ok(session(access: 'access-2', refresh: 'refresh-2')));
      await auth.signIn('a@example.com', 'pw-123456');
      now += 880;
      final out = await Future.wait([auth.token(), auth.token(), auth.token()]);
      expect(out, ['access-2', 'access-2', 'access-2']);
      expect(fake.count('POST /auth/refresh'), 1);
    });

    test('a refresh the server rejects ends the session and clears storage', () async {
      for (final code in ['INVALID_REFRESH_TOKEN', 'REFRESH_TOKEN_REUSED', 'REFRESH_TOKEN_EXPIRED']) {
        fake = Fake()
          ..on('POST /auth/login', (_) => ok(session()))
          ..on('POST /auth/refresh', (_) => err(401, code));
        store = MemoryTokenStore();
        auth = make();
        await auth.signIn('a@example.com', 'pw-123456');
        final ticks = auth.changes.value;
        now += 880;
        expect(await auth.token(), isNull, reason: code);
        expect(auth.signedIn, isFalse, reason: code);
        expect(store.value, isNull, reason: code);
        expect(auth.changes.value, greaterThan(ticks), reason: 'listeners are told');
      }
    });

    test('network trouble or a server error NEVER signs the user out', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      await auth.signIn('a@example.com', 'pw-123456');
      now += 880;
      for (final r in [err(500, 'X'), err(503, 'X'), err(429, 'RATE_LIMITED')]) {
        fake.replies['POST /auth/refresh'] = [(_) => r];
        expect(await auth.token(), 'access-1', reason: 'a token that has not expired yet is still returned');
        expect(auth.signedIn, isTrue);
      }
      now += 100; // now expired, and still offline
      expect(await auth.token(), isNull);
      expect(auth.signedIn, isTrue);
      expect(store.value, contains('refresh-1'));
    });

    test('if another tab already rotated the refresh token, the newer one is adopted', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      await auth.signIn('a@example.com', 'pw-123456');
      now += 880;
      store.value = jsonEncode({'refreshToken': 'refresh-from-other-tab', 'userId': '11111111-1111-4111-8111-111111111111', 'email': 'a@example.com', 'role': 'learner', 'isAnonymous': false});
      fake.on('POST /auth/refresh', (_) => err(401, 'REFRESH_TOKEN_ROTATED'));
      fake.on('POST /auth/refresh', (_) => ok(session(access: 'access-3', refresh: 'refresh-4')));
      expect(await auth.token(), 'access-3');
      expect(fake.bodyOf('POST /auth/refresh', n: 1), {'refreshToken': 'refresh-from-other-tab'});
      expect(auth.signedIn, isTrue);
    });

    test('an expired access token on a request refreshes once and retries it', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('GET /me', (r) => r.headers['Authorization'] == 'Bearer access-1' ? err(401, 'TOKEN_EXPIRED') : ok({'id': 'x'}));
      fake.on('POST /auth/refresh', (_) => ok(session(access: 'access-2', refresh: 'refresh-2')));
      await auth.signIn('a@example.com', 'pw-123456');
      final r = await auth.call('GET', '/me');
      expect(r.status, 200);
      expect(fake.count('GET /me'), 2);
      expect(fake.count('POST /auth/refresh'), 1);
    });

    test('a request without a session is refused locally and sends nothing', () async {
      final r = await auth.call('GET', '/me');
      expect([r.status, r.code], [401, 'NO_SESSION']);
      expect(fake.calls, isEmpty);
    });
  });

  group('sign out, guest, upgrade and reset', () {
    test('sign out clears the device at once and revokes the refresh token on the server', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('POST /auth/logout', (_) => ok({'loggedOut': true}));
      await auth.signIn('a@example.com', 'pw-123456');
      await auth.signOut();
      expect(auth.signedIn, isFalse);
      expect(store.value, isNull);
      expect(fake.bodyOf('POST /auth/logout'), {'refreshToken': 'refresh-1'});
    });

    test('sign out still works with no network', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      await auth.signIn('a@example.com', 'pw-123456');
      auth = BackendAuth(client: MockClient((_) async => throw Exception('offline')), store: store, baseUrl: 'http://x/api/v1');
      await auth.init();
      await auth.signOut();
      expect(auth.signedIn, isFalse);
      expect(store.value, isNull);
    });

    test('ensureGuest creates one guest session and then reuses it', () async {
      fake.on('POST /auth/guest', (_) => ok(session(anon: true, email: null), 201));
      expect(await auth.ensureGuest(), isTrue);
      expect(await auth.ensureGuest(), isTrue);
      expect(fake.count('POST /auth/guest'), 1);
      expect([auth.isAnonymous, auth.email], [true, null]);
    });

    test('ensureGuest is false (not an exception) when the server is unreachable', () async {
      auth = BackendAuth(client: MockClient((_) async => throw Exception('offline')), store: store, baseUrl: 'http://x/api/v1');
      expect(await auth.ensureGuest(), isFalse);
    });

    test('upgrading a guest keeps the user id and becomes a real account', () async {
      fake.on('POST /auth/guest', (_) => ok(session(anon: true, email: null), 201));
      fake.on('POST /auth/upgrade', (r) => r.headers['Authorization'] == 'Bearer access-1' ? ok(session(access: 'access-9', refresh: 'refresh-9')) : err(401, 'INVALID_TOKEN'));
      await auth.ensureGuest();
      final id = auth.userId;
      expect(await auth.upgradeGuest('a@example.com', 'pw-123456'), isNull);
      expect([auth.userId, auth.isAnonymous, auth.email], [id, false, 'a@example.com']);
    });

    test('forgot-password: success, "e-mail not set up yet", and rate limiting', () async {
      fake.on('POST /auth/forgot-password', (_) => ok({'requested': true}, 202));
      expect(await auth.forgotPassword('a@example.com'), isNull);
      fake.replies['POST /auth/forgot-password'] = [(_) => err(503, 'EMAIL_NOT_CONFIGURED')];
      expect((await auth.forgotPassword('a@example.com'))!.message, 'Password reset by email is not available yet.');
      fake.replies['POST /auth/forgot-password'] = [(_) => err(429, 'RATE_LIMITED')];
      expect((await auth.forgotPassword('a@example.com'))!.code, 'RATE_LIMITED');
    });

    test('reset-password sends the token and new password; an old link is explained', () async {
      fake.on('POST /auth/reset-password', (_) => ok({'reset': true}));
      expect(await auth.resetPassword('tok', 'new-password-1'), isNull);
      expect(fake.bodyOf('POST /auth/reset-password'), {'token': 'tok', 'newPassword': 'new-password-1'});
      fake.replies['POST /auth/reset-password'] = [(_) => err(400, 'INVALID_OR_EXPIRED_RESET_TOKEN')];
      expect((await auth.resetPassword('tok', 'new-password-1'))!.message, contains('expired or was already used'));
    });

    test('deleting the account removes it on the server and ends the session; on failure the session stays', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('DELETE /me', (_) => err(500, 'X'));
      await auth.signIn('a@example.com', 'pw-123456');
      expect(await auth.deleteAccount(), isNotNull);
      expect(auth.signedIn, isTrue);
      fake.replies['DELETE /me'] = [(_) => ok({'status': 'deleted'})];
      expect(await auth.deleteAccount(), isNull);
      expect(fake.bodyOf('DELETE /me', n: 1), {'confirm': 'DELETE'});
      expect(auth.signedIn, isFalse);
    });
  });

  group('CMS remote (through the backend)', () {
    setUp(() => BackendAuth.instance = auth);

    test('published content is read without signing in', () async {
      Map<String, dynamic>? doc;
      var reachable = false;
      await http.runWithClient(() async {
        final r = await const CmsRemote().fetch();
        doc = r.data;
        reachable = r.reachable;
      }, () => MockClient((req) async {
            expect(req.headers.containsKey('Authorization'), isFalse);
            expect(req.url.path, '/api/v1/cms/content');
            return ok({'version': 3, 'updatedAt': 'x', 'data': {'tips': []}});
          }));
      expect([reachable, doc], [true, {'tips': []}]);
    });

    test('nothing published yet is "reachable but empty"; a failure is "not reachable"', () async {
      ({bool reachable, Map<String, dynamic>? data}) r1 = (reachable: false, data: null), r2 = r1;
      await http.runWithClient(() async => r1 = await const CmsRemote().fetch(), () => MockClient((_) async => ok({'version': 0, 'updatedAt': null, 'data': null})));
      await http.runWithClient(() async => r2 = await const CmsRemote().fetch(), () => MockClient((_) async => err(503, 'X')));
      expect([r1.reachable, r1.data], [true, null]);
      expect(r2.reachable, isFalse);
    });

    test('admin calls carry the token; the backend decides who is an admin', () async {
      fake.on('POST /auth/login', (_) => ok(session(role: 'admin')));
      fake.on('GET /admin/learners', (r) => ok([
            {'id': 'u1', 'name': 'Asha', 'accuracy': 70, 'lifetimeXp': 5, 'registeredAt': 'r', 'lastSeen': 'l'}
          ]));
      fake.on('PUT /admin/cms/content', (_) => ok({'version': 2, 'changed': true}));
      fake.on('DELETE /admin/learners/u1', (_) => ok({'status': 'deleted'}));
      await auth.signIn('a@example.com', 'pw-123456');
      const remote = CmsRemote();
      expect(await remote.isAdmin(), isTrue);
      final users = await remote.fetchUsers();
      expect(users!.single['accuracy'], 0.7, reason: 'the CMS screens expect a 0..1 fraction');
      expect(await remote.push({'tips': []}), isTrue);
      expect(fake.bodyOf('PUT /admin/cms/content'), {'data': {'tips': []}});
      expect(fake.calls.where((c) => c.url.path.contains('/admin/')).every((c) => c.headers['Authorization'] == 'Bearer access-1'), isTrue);
      expect(await remote.deleteUser('u1'), isTrue);
    });

    test('a learner (not an admin) is refused by the backend, so the CMS treats the account as not admin', () async {
      fake.on('POST /auth/login', (_) => ok(session()));
      fake.on('GET /admin/learners', (_) => err(403, 'FORBIDDEN'));
      fake.on('PUT /admin/cms/content', (_) => err(403, 'FORBIDDEN'));
      await auth.signIn('a@example.com', 'pw-123456');
      expect(await const CmsRemote().isAdmin(), isFalse);
      expect(await const CmsRemote().fetchUsers(), isNull);
      expect(await const CmsRemote().push({'tips': []}), isFalse);
    });

    test('saving the learner profile creates a guest session when needed and sends only valid fields', () async {
      fake.on('POST /auth/guest', (_) => ok(session(anon: true, email: null), 201));
      fake.on('PATCH /me', (_) => ok({'id': 'x'}));
      final okd = await const CmsRemote().registerUser({
        'name': 'Asha Rao', 'handle': '@asha.rao', 'city': 'Chennai', 'college': '', 'bio': 'b' * 120, 'goalId': 'clat',
        'phone': 'not a phone', 'isPro': true, 'lifetimeXp': 99999, 'coins': 5, 'email': 'x@example.com',
      });
      expect(okd, isTrue);
      final sent = fake.bodyOf('PATCH /me');
      expect(sent['name'], 'Asha Rao');
      expect((sent['bio'] as String).length, 80);
      expect(sent.keys, isNot(contains('phone')));
      expect(sent.keys, isNot(contains('isPro')), reason: 'progress and entitlements are decided by the server');
      expect(sent.keys, isNot(contains('lifetimeXp')));
    });
  });
}
