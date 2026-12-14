import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/app/app.dart';
import 'package:nyaya_kural/app/router.dart';
import 'package:nyaya_kural/app/routes.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

http.Response ok(Object data, [int s = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), s);
http.Response err(int s, String code) => http.Response(jsonEncode({'success': false, 'error': {'code': code, 'message': 'm'}}), s);
Map<String, dynamic> session({bool anon = false, String? email = 'a@example.com'}) => {
      'user': {'id': '11111111-1111-4111-8111-111111111111', 'email': email, 'role': 'learner', 'isAnonymous': anon},
      'accessToken': 'access-1',
      'refreshToken': 'refresh-1',
      'expiresIn': 900,
    };

void main() {
  late List<http.Request> calls;
  late Map<String, http.Response Function(http.Request)> routes;
  late MemoryTokenStore store;

  Future<ProviderContainer> open(WidgetTester t, String route) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    calls = [];
    store = MemoryTokenStore();
    BackendAuth.instance = BackendAuth(
      store: store,
      baseUrl: 'http://api.test/api/v1',
      client: MockClient((req) async {
        calls.add(req);
        final r = routes['${req.method} ${req.url.path.replaceFirst('/api/v1', '')}'];
        return r == null ? err(500, 'UNSCRIPTED') : r(req);
      }),
    );
    t.view.physicalSize = const Size(430, 932);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    late ProviderContainer c;
    await t.pumpWidget(ProviderScope(
      key: UniqueKey(),
      overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())],
      child: Consumer(builder: (ctx, ref, _) {
        c = ProviderScope.containerOf(ctx);
        return NyayaKuralApp(router: createRouter(initialLocation: route));
      }),
    ));
    await t.pump(const Duration(milliseconds: 600));
    return c;
  }

  Future<void> type(WidgetTester t, int field, String text) async {
    await t.enterText(find.byType(EditableText).at(field), text);
    await t.pump();
  }

  Future<void> tap(WidgetTester t, String label) async {
    await t.tap(find.text(label).first);
    await t.pump(const Duration(milliseconds: 300));
    await t.pump(const Duration(milliseconds: 300));
  }

  setUp(() => routes = {});

  testWidgets('sign in with the right password signs in on the backend and opens the app', (t) async {
    routes['POST /auth/login'] = (_) => ok(session());
    routes['GET /me'] = (_) => ok({'name': 'Asha Rao', 'handle': '@asha', 'city': 'Chennai'});
    final c = await open(t, R.signIn);
    await type(t, 0, 'a@example.com');
    await type(t, 1, 'secret-pw');
    await tap(t, 'Sign in');
    await t.pump(const Duration(seconds: 1));
    expect(BackendAuth.instance.signedIn, isTrue);
    expect(c.read(settingsProvider).signedIn, isTrue);
    expect(c.read(userProvider).name, 'Asha Rao', reason: 'profile is brought over from the account');
    expect(jsonDecode(calls.firstWhere((r) => r.url.path.endsWith('/auth/login')).body), {'email': 'a@example.com', 'password': 'secret-pw'});
  });

  testWidgets('a wrong password shows the backend message and stays on the screen', (t) async {
    routes['POST /auth/login'] = (_) => err(401, 'INVALID_CREDENTIALS');
    final c = await open(t, R.signIn);
    await type(t, 0, 'a@example.com');
    await type(t, 1, 'wrong-pw');
    await tap(t, 'Sign in');
    expect(find.text('Incorrect email or password.'), findsOneWidget);
    expect(c.read(settingsProvider).signedIn, isFalse);
    expect(BackendAuth.instance.signedIn, isFalse);
  });

  testWidgets('a mobile number cannot sign in yet and says so, without calling the backend', (t) async {
    await open(t, R.signIn);
    await type(t, 0, '9876543210');
    await type(t, 1, 'secret-pw');
    await tap(t, 'Sign in');
    expect(find.textContaining('Mobile number sign-in is not available yet'), findsOneWidget);
    expect(calls, isEmpty);
  });

  testWidgets('create account: the password must have 8 characters, then the account is registered', (t) async {
    routes['POST /auth/register'] = (_) => ok(session(), 201);
    await open(t, R.signUp);
    await type(t, 0, 'Asha Rao');
    await type(t, 1, 'a@example.com');
    await type(t, 2, 'short');
    await tap(t, 'Create account');
    expect(find.text('Password must be at least 8 characters'), findsOneWidget);
    expect(calls, isEmpty);
    await type(t, 2, 'long-enough-1');
    await tap(t, 'Create account');
    await t.pump(const Duration(seconds: 1));
    expect(BackendAuth.instance.signedIn, isTrue);
    final body = jsonDecode(calls.firstWhere((r) => r.url.path.endsWith('/auth/register')).body) as Map;
    expect([body['email'], body['name']], ['a@example.com', 'Asha Rao']);
  });

  testWidgets('create account with a taken e-mail points the user to sign in', (t) async {
    routes['POST /auth/register'] = (_) => err(409, 'EMAIL_ALREADY_REGISTERED');
    await open(t, R.signUp);
    await type(t, 0, 'Asha Rao');
    await type(t, 1, 'a@example.com');
    await type(t, 2, 'long-enough-1');
    await tap(t, 'Create account');
    expect(find.text('This email is already registered. Sign in instead.'), findsOneWidget);
    expect(BackendAuth.instance.signedIn, isFalse);
  });

  testWidgets('forgot password: asks the backend, then tells the user to check the inbox', (t) async {
    routes['POST /auth/forgot-password'] = (_) => ok({'requested': true}, 202);
    await open(t, R.forgot);
    await type(t, 0, 'a@example.com');
    await tap(t, 'Send reset link');
    expect(find.text('Check your inbox'), findsOneWidget);
    expect(jsonDecode(calls.single.body), {'email': 'a@example.com'});
  });

  testWidgets('forgot password says so honestly when the backend has no e-mail provider', (t) async {
    routes['POST /auth/forgot-password'] = (_) => err(503, 'EMAIL_NOT_CONFIGURED');
    await open(t, R.forgot);
    await type(t, 0, 'a@example.com');
    await tap(t, 'Send reset link');
    expect(find.text('Password reset by email is not available yet.'), findsOneWidget);
    expect(find.text('Check your inbox'), findsNothing);
  });

  testWidgets('the link in the e-mail opens the reset screen; the token goes to the backend with the new password', (t) async {
    routes['POST /auth/reset-password'] = (_) => ok({'reset': true});
    await open(t, '${R.resetDone}?token=tok-from-email');
    await type(t, 0, 'brand-new-pass-1');
    await type(t, 1, 'brand-new-pass-1');
    await tap(t, 'Update password');
    expect(find.text('Password updated'), findsOneWidget);
    expect(jsonDecode(calls.single.body), {'token': 'tok-from-email', 'newPassword': 'brand-new-pass-1'});
  });

  testWidgets('an expired reset link is explained; opening the screen without a link sends nothing', (t) async {
    routes['POST /auth/reset-password'] = (_) => err(400, 'INVALID_OR_EXPIRED_RESET_TOKEN');
    await open(t, '${R.resetDone}?token=old');
    await type(t, 0, 'brand-new-pass-1');
    await type(t, 1, 'brand-new-pass-1');
    await tap(t, 'Update password');
    expect(find.textContaining('expired or was already used'), findsOneWidget);

    calls.clear();
    await open(t, R.resetDone);
    await type(t, 0, 'brand-new-pass-1');
    await type(t, 1, 'brand-new-pass-1');
    await tap(t, 'Update password');
    expect(find.textContaining('Open the link from your reset e-mail'), findsOneWidget);
    expect(calls, isEmpty);
  });
}
