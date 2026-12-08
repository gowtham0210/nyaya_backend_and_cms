import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/app/app.dart';
import 'package:nyaya_kural/app/router.dart';
import 'package:nyaya_kural/app/routes.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/exam_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Opens the app and returns the router. [exits] counts how many times the
/// app asked the OS to close (i.e. Back was pressed with nothing left to go to).
Future<GoRouter> boot(WidgetTester t, String start, List<int> exits, {String settings = '{"onboarded":true,"signedIn":true,"sound":false,"haptics":false}'}) async {
  SharedPreferences.setMockInitialValues({'settings_v1': settings});
  final prefs = await SharedPreferences.getInstance();
  t.view.physicalSize = const Size(430, 932);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
    if (call.method == 'SystemNavigator.pop') exits.add(1);
    return null;
  });
  addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));
  final router = createRouter(initialLocation: start);
  await t.pumpWidget(ProviderScope(
    overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())],
    child: NyayaKuralApp(router: router),
  ));
  await t.pump(const Duration(milliseconds: 800));
  return router;
}

String where(GoRouter r) => r.routerDelegate.currentConfiguration.last.matchedLocation;

Future<void> back(WidgetTester t) async {
  await t.binding.handlePopRoute(); // the same call Android's back button / gesture makes
  await t.pump(const Duration(milliseconds: 500));
}

void main() {
  testWidgets('Back from a section goes to Home, and Back from Home exits', (t) async {
    final exits = <int>[];
    final r = await boot(t, R.home, exits);
    for (final tab in [R.practice, R.arena, R.discover, R.profile]) {
      r.go(tab);
      await t.pump(const Duration(milliseconds: 400));
      expect(where(r), tab);
      await back(t);
      expect(where(r), R.home, reason: 'Back from $tab should land on Home');
      expect(exits, isEmpty, reason: 'must not close the app from $tab');
    }
    await back(t);
    expect(exits, isNotEmpty, reason: 'Back on Home closes the app');
  });

  testWidgets('Back after switching through several tabs still returns to Home', (t) async {
    final exits = <int>[];
    final r = await boot(t, R.home, exits);
    r.go(R.arena);
    await t.pump(const Duration(milliseconds: 300));
    r.go(R.profile);
    await t.pump(const Duration(milliseconds: 300));
    r.go(R.discover);
    await t.pump(const Duration(milliseconds: 300));
    await back(t);
    expect(where(r), R.home);
    expect(exits, isEmpty);
  });

  testWidgets('Back walks through pushed pages one at a time, then Home, then exits', (t) async {
    final exits = <int>[];
    final r = await boot(t, R.home, exits);
    r.go(R.discover);
    await t.pump(const Duration(milliseconds: 300));
    r.push(R.highCourt);
    await t.pump(const Duration(milliseconds: 500));
    final c = const MockContentSource().loadSync();
    final item = c.feed.firstWhere((f) => f.court.isNotEmpty);
    r.push(R.article(item.id));
    await t.pump(const Duration(milliseconds: 500));
    expect(where(r), R.article(item.id));

    await back(t);
    expect(where(r), R.highCourt, reason: 'one step back');
    await back(t);
    expect(where(r), R.discover, reason: 'one more step back, to the section');
    await back(t);
    expect(where(r), R.home, reason: 'then Home');
    expect(exits, isEmpty);
    await back(t);
    expect(exits, isNotEmpty);
  });

  testWidgets('Onboarding: Back from Language returns to Welcome instead of closing the app', (t) async {
    final exits = <int>[];
    final r = await boot(t, R.welcome, exits, settings: '{}');
    await t.tap(find.text('Get started'));
    await t.pump(const Duration(milliseconds: 600));
    expect(where(r), R.language);
    await back(t);
    expect(where(r), R.welcome);
    expect(exits, isEmpty);
  });

  testWidgets('Mock exam: submitting then pressing Back returns to the exam list, not out of the app', (t) async {
    final exits = <int>[];
    final r = await boot(t, R.home, exits);
    final c = const MockContentSource().loadSync();
    r.push(R.mock);
    await t.pump();
    await t.pump(const Duration(milliseconds: 1000));
    r.push(R.mockExam(c.exams.first.id));
    await t.pump();
    await t.pump(const Duration(milliseconds: 1000));
    await t.tap(find.byType(Checkbox));
    await t.pump();
    await t.tap(find.text('Start exam'));
    await t.pump(const Duration(milliseconds: 700));
    final container = ProviderScope.containerOf(t.element(find.byType(MaterialApp)));
    container.read(examProvider.notifier).submit();
    for (var i = 0; i < 4; i++) {
      await t.pump(const Duration(milliseconds: 400));
    }
    expect(where(r), startsWith('/mock/result/'));
    await back(t);
    expect(where(r), R.mock, reason: 'result -> exam list');
    await back(t);
    expect(where(r), R.home, reason: 'exam list -> Home');
    expect(exits, isEmpty);
    await t.pump(const Duration(seconds: 3));
  });
}
