import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/app/app.dart';
import 'package:nyaya_kural/app/router.dart';
import 'package:nyaya_kural/app/routes.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/exam_state.dart';
import 'package:nyaya_kural/state/progress_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> open(WidgetTester t, String route) async {
  SharedPreferences.setMockInitialValues({'settings_v1': '{"onboarded":true,"signedIn":true}'});
  final prefs = await SharedPreferences.getInstance();
  t.view.physicalSize = const Size(430, 932);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(ProviderScope(
    key: UniqueKey(),
    overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())],
    child: NyayaKuralApp(router: createRouter(initialLocation: route)),
  ));
  await t.pump(const Duration(milliseconds: 600));
}

String describe(FlutterErrorDetails e) {
  final info = e.informationCollector?.call().map((x) => x.toString()).join(' | ') ?? '';
  return '${e.exception.toString().split(String.fromCharCode(10)).first} :: $info';
}

void main() {
  const routes = [
    R.welcome, R.language, R.goal, R.plan, R.firstWin, R.reminders, R.signIn, R.signUp, R.forgot, R.resetDone,
    R.home, R.practice, R.arena, R.discover, R.profile,
    R.learn, '/learn/bns', R.mistakes, R.flashcards, R.oldNew, R.clatHub, R.aibeHub, R.search,
    R.laws, '/laws/bns', R.ask, R.askHistory, R.review,
    '/discover/judgment/puttaswamy', '/discover/rights/police', R.highCourt, R.news, R.tips, R.saved,
    R.promotion, R.battle, R.mock, R.mockHistory,
    R.collection, R.editProfile, R.settings, R.settingsLanguage, R.settingsNotifications, R.settingsGoal, R.notifications,
    '/legal/terms', R.pro, R.proWelcome,
  ];

  for (final r in routes) {
    testWidgets('renders $r', (t) async {
      final errors = <FlutterErrorDetails>[];
      final prev = FlutterError.onError;
      FlutterError.onError = errors.add;
      addTearDown(() => FlutterError.onError = prev);
      await open(t, r);
      FlutterError.onError = prev;
      expect(errors.map(describe).toList(), isEmpty, reason: 'while rendering $r');
    });
  }

  testWidgets('mock exam instructions, attempt and submit', (t) async {
    final c = const MockContentSource().loadSync();
    final id = c.exams.first.id;
    await open(t, R.mockExam(id));
    expect(t.takeException(), isNull);
    await t.tap(find.byType(Checkbox));
    await t.pump();
    await t.tap(find.text('Start exam'));
    await t.pump(const Duration(milliseconds: 600));
    await t.pump(const Duration(milliseconds: 600));
    expect(t.takeException(), isNull);
    expect(find.textContaining('Question 1 of'), findsOneWidget);
    await t.tap(find.text('Next'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.textContaining('Question 2 of'), findsOneWidget);
    await t.tap(find.text('Mark for review'));
    await t.pump();
    // Submit through the controller (the sheet flow is covered manually), then expect the result page.
    final container = ProviderScope.containerOf(t.element(find.byType(NyayaKuralApp)));
    final attemptId = container.read(examProvider.notifier).submit();
    expect(attemptId, isNotNull);
    for (var i = 0; i < 4; i++) {
      await t.pump(const Duration(milliseconds: 400));
    }
    expect(t.takeException(), isNull);
    expect(find.text('Section analysis'), findsOneWidget);
    expect(container.read(attemptsProvider).first.id, attemptId);
    expect(t.takeException(), isNull);
    // Let the staged score reveal (up to ~2 s of delayed animations) finish.
    await t.pump(const Duration(seconds: 3));
    await t.pumpWidget(const SizedBox());
  });
}
