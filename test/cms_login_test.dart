import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/cms/cms_login.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';

http.Response ok(Object data, [int s = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), s);
http.Response err(int s, String code) => http.Response(jsonEncode({'success': false, 'error': {'code': code, 'message': 'm'}}), s);
Map<String, dynamic> session(String role) => {
      'user': {'id': '22222222-2222-4222-8222-222222222222', 'email': 'admin@example.com', 'role': role, 'isAnonymous': false},
      'accessToken': 'access-1',
      'refreshToken': 'refresh-1',
      'expiresIn': 900,
    };

void main() {
  late Map<String, http.Response Function(http.Request)> routes;
  late MemoryTokenStore store;
  var signedInCalls = 0;

  Future<void> open(WidgetTester t) async {
    signedInCalls = 0;
    store = MemoryTokenStore();
    BackendAuth.instance = BackendAuth(
      store: store,
      baseUrl: 'http://api.test/api/v1',
      client: MockClient((req) async => (routes['${req.method} ${req.url.path.replaceFirst('/api/v1', '')}'] ?? (_) => err(500, 'UNSCRIPTED'))(req)),
    );
    t.view.physicalSize = const Size(900, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(child: MaterialApp(home: CmsLogin(onSignedIn: () => signedInCalls++))));
    await t.pump();
  }

  Future<void> signIn(WidgetTester t, String email, String pw) async {
    await t.enterText(find.byType(EditableText).at(0), email);
    await t.enterText(find.byType(EditableText).at(1), pw);
    await t.tap(find.text('Sign in').last);
    await t.pump(const Duration(milliseconds: 300));
    await t.pump(const Duration(milliseconds: 300));
  }

  setUp(() => routes = {});

  testWidgets('an admin signs in and the CMS opens', (t) async {
    routes['POST /auth/login'] = (_) => ok(session('admin'));
    routes['GET /admin/learners'] = (_) => ok([]);
    await open(t);
    await signIn(t, 'admin@example.com', 'Secret-pass-1');
    expect(signedInCalls, 1);
    expect(BackendAuth.instance.isAdmin, isTrue);
  });

  testWidgets('a learner account is refused by the backend role check and signed out again', (t) async {
    routes['POST /auth/login'] = (_) => ok(session('learner'));
    routes['GET /admin/learners'] = (_) => err(403, 'FORBIDDEN');
    routes['POST /auth/logout'] = (_) => ok({'loggedOut': true});
    await open(t);
    await signIn(t, 'admin@example.com', 'Secret-pass-1');
    expect(signedInCalls, 0);
    expect(find.textContaining('not a CMS admin'), findsOneWidget);
    expect(BackendAuth.instance.signedIn, isFalse);
    expect(store.value, isNull);
  });

  testWidgets('wrong password shows the message and stays signed out', (t) async {
    routes['POST /auth/login'] = (_) => err(401, 'INVALID_CREDENTIALS');
    await open(t);
    await signIn(t, 'admin@example.com', 'nope');
    expect(find.text('Incorrect email or password.'), findsOneWidget);
    expect(signedInCalls, 0);
  });

  testWidgets('empty fields are caught before anything is sent', (t) async {
    await open(t);
    await t.tap(find.text('Sign in').last);
    await t.pump();
    expect(find.text('Enter your email and password.'), findsOneWidget);
  });
}
