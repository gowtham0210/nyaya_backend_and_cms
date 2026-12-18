import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/app/app.dart';
import 'package:nyaya_kural/app/router.dart';
import 'package:nyaya_kural/app/shell.dart';
import 'package:nyaya_kural/core/motion/motion.dart';
import 'package:nyaya_kural/core/theme/app_theme.dart';
import 'package:nyaya_kural/core/widgets/domain_widgets.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/achievement_state.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/progress_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _quiet = '{"onboarded":true,"signedIn":true,"sound":false,"haptics":false}';

Future<SharedPreferences> prefsWith(String settings) async {
  SharedPreferences.setMockInitialValues({'settings_v1': settings});
  return SharedPreferences.getInstance();
}

Widget host(Widget child) => MaterialApp(theme: AppTheme.light, home: Scaffold(body: Center(child: child)));

void main() {
  group('achievement unlock triggers', () {
    test('streak reaching 7 unlocks Week warrior exactly once', () async {
      final prefs = await prefsWith(_quiet);
      final c = ProviderContainer(overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())]);
      addTearDown(c.dispose);
      final seen = <String>[];
      c.listen(achievementUnlockProvider, (_, n) {
        if (n != null) seen.add(n.id);
      });
      final u = c.read(userProvider.notifier);
      void streak(int n) => u.syncFromServer({'streak': n}, announceCoins: true);
      streak(5);
      expect(seen, isEmpty);
      streak(7);
      streak(8);
      streak(5);
      streak(7); // crossing again must not replay
      expect(seen, ['a1']);
      expect(prefs.getStringList('achievements_announced_v1'), ['a1']);
    });

    test('coins reaching 1,000 unlocks Coin collector', () async {
      final prefs = await prefsWith(_quiet);
      final c = ProviderContainer(overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())]);
      addTearDown(c.dispose);
      final seen = <String>[];
      c.listen(achievementUnlockProvider, (_, n) {
        if (n != null) seen.add(n.id);
      });
      final u = c.read(userProvider.notifier);
      u.syncFromServer({'coins': 100}, announceCoins: true);
      expect(seen, isEmpty);
      u.syncFromServer({'coins': 1000}, announceCoins: true);
      expect(seen, ['a8']);
    });
  });

  group('answer feedback', () {
    testWidgets('right answer reveal after a wrong pick is delayed, correct pick is immediate', (t) async {
      Widget tile(OptionState s) => host(SizedBox(width: 320, child: OptionTile(letter: 'A', text: 'Murder', state: s)));
      await t.pumpWidget(tile(OptionState.selected));
      await t.pumpWidget(tile(OptionState.correct));
      expect(find.byType(AnimatedCheck), findsOneWidget, reason: 'picked answer turns correct at once');
      await t.pump(const Duration(milliseconds: 700));

      await t.pumpWidget(tile(OptionState.idle));
      await t.pumpWidget(tile(OptionState.correct)); // revealed (user picked another option)
      expect(find.byType(AnimatedCheck), findsNothing, reason: 'revealed answer waits a beat');
      await t.pump(const Duration(milliseconds: 450));
      expect(find.byType(AnimatedCheck), findsOneWidget);
      await t.pump(const Duration(milliseconds: 700));
    });

    testWidgets('wrong answer shakes without errors', (t) async {
      Widget tile(OptionState s) => host(SizedBox(width: 320, child: OptionTile(letter: 'B', text: 'Culpable homicide', state: s)));
      await t.pumpWidget(tile(OptionState.selected));
      await t.pumpWidget(tile(OptionState.wrong));
      await t.pump(const Duration(milliseconds: 150));
      expect(t.takeException(), isNull);
      await t.pump(const Duration(milliseconds: 400));
      expect(find.text('Culpable homicide'), findsOneWidget);
    });
  });

  group('count up and roll', () {
    testWidgets('CountUp ends on its final value', (t) async {
      await t.pumpWidget(host(CountUp(to: 60, delay: const Duration(milliseconds: 100), builder: (_, v) => Text('+$v'))));
      expect(find.text('+0'), findsOneWidget);
      await t.pump(const Duration(milliseconds: 150)); // delay passes, tween starts on the next frame
      await t.pump(const Duration(milliseconds: 1000));
      expect(find.text('+60'), findsOneWidget);
    });

    testWidgets('RollingNumber moves from the old number to the new one', (t) async {
      await t.pumpWidget(host(const RollingNumber(from: 12, to: 13, delay: Duration(milliseconds: 100), style: TextStyle(fontSize: 20))));
      expect(find.text('12'), findsOneWidget);
      await t.pump(const Duration(milliseconds: 150));
      await t.pump(const Duration(milliseconds: 800));
      expect(find.text('13'), findsOneWidget);
      expect(find.text('12'), findsNothing);
    });
  });

  testWidgets('tab transition keeps every tab alive and shows only the active one', (t) async {
    Widget tabs(int i) => MaterialApp(
          home: FadeThroughBranches(index: i, children: const [_Counter('a'), _Counter('b')]),
        );
    await t.pumpWidget(tabs(0));
    await t.tap(find.byKey(const ValueKey('inc-a')));
    await t.pump();
    expect(find.text('a:1'), findsOneWidget);
    await t.pumpWidget(tabs(1));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('a:1'), findsNothing, reason: 'inactive tab is offstage');
    expect(find.text('b:0'), findsOneWidget);
    await t.pumpWidget(tabs(0));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('a:1'), findsOneWidget, reason: 'state survives a round trip');
  });

  testWidgets('learning path: finishing a lesson updates the chapter after the completion sequence', (t) async {
    final prefs = await prefsWith(_quiet);
    final content = const MockContentSource().loadSync();
    t.view.physicalSize = const Size(430, 932);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(content)],
      child: NyayaKuralApp(router: createRouter(initialLocation: '/learn/bns-body')),
    ));
    await t.pump(const Duration(milliseconds: 1200));
    final container = ProviderScope.containerOf(t.element(find.byType(MaterialApp)));
    final ch = content.chapter('bns-body')!;
    final done0 = ch.lessons.where((l) => container.read(progressProvider).completedLessons.contains(l.id)).length;
    expect(find.text('$done0 of ${ch.lessons.length} lessons complete'), findsOneWidget);

    final next = ch.lessons.firstWhere((l) => !container.read(progressProvider).completedLessons.contains(l.id));
    container.read(progressProvider.notifier).finishQuiz(correct: 5, total: 5, lessonId: next.id);
    await t.pump();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('$done0 of ${ch.lessons.length} lessons complete'), findsOneWidget, reason: 'still showing the old state mid-sequence');
    for (var i = 0; i < 25; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('${done0 + 1} of ${ch.lessons.length} lessons complete'), findsOneWidget);
    expect(t.takeException(), isNull);
  });
}

class _Counter extends StatefulWidget {
  const _Counter(this.name);
  final String name;
  @override
  State<_Counter> createState() => _CounterState();
}

class _CounterState extends State<_Counter> {
  int n = 0;
  @override
  Widget build(BuildContext context) => Column(children: [
        Text('${widget.name}:$n'),
        TextButton(key: ValueKey('inc-${widget.name}'), onPressed: () => setState(() => n++), child: const Text('inc')),
      ]);
}
