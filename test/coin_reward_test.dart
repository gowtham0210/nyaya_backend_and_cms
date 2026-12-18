import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nyaya_kural/app/app.dart';
import 'package:nyaya_kural/app/router.dart';
import 'package:nyaya_kural/app/routes.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/app_state.dart';
import 'package:nyaya_kural/state/coin_reward_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<ProviderContainer> makeContainer({String settings = '{"onboarded":true,"signedIn":true,"sound":false,"haptics":false}'}) async {
  SharedPreferences.setMockInitialValues({'settings_v1': settings});
  final prefs = await SharedPreferences.getInstance();
  final c = ProviderContainer(overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())]);
  addTearDown(c.dispose);
  return c;
}

/// A credit the way it really happens: the backend's totals arrive and the coin balance rises.
void credit(ProviderContainer c, int coins) {
  final u = c.read(userProvider);
  c.read(userProvider.notifier).syncFromServer({'coins': u.coins + coins, 'lifetimeXp': u.lifetimeXp}, announceCoins: true);
}

void main() {
  group('coin reward events', () {
    test('a credit publishes one event, after the balance is stored', () async {
      final c = await makeContainer();
      final before = c.read(userProvider).coins;
      c.read(coinRewardProvider.notifier).attachHost(true);
      credit(c, 25);
      final s = c.read(coinRewardProvider);
      expect(c.read(userProvider).coins, before + 25, reason: 'balance logic unchanged');
      expect(s.latest?.amount, 25);
      expect(s.latest?.balanceAfter, before + 25);
      expect(s.heldBack, 25);
    });

    test('every transaction gets a unique id', () async {
      final c = await makeContainer();
      final ids = <int>[];
      c.listen(coinRewardProvider.select((s) => s.latest), (_, n) {
        if (n != null) ids.add(n.id);
      });
      credit(c, 5);
      credit(c, 7);
      expect(ids, [1, 2]);
    });

    test('no event without a positive coin credit', () async {
      final c = await makeContainer();
      c.read(userProvider.notifier).syncFromServer({'lifetimeXp': 10}, announceCoins: true);
      credit(c, 0);
      expect(c.read(coinRewardProvider).latest, isNull);
    });

    test('without an animation host the balance is never held back', () async {
      final c = await makeContainer();
      credit(c, 10);
      expect(c.read(coinRewardProvider).heldBack, 0);
      expect(c.read(coinRewardProvider).latest?.amount, 10);
    });

    test('landing and release never go below zero', () async {
      final c = await makeContainer();
      final k = c.read(coinRewardProvider.notifier)..attachHost(true);
      k.publish(amount: 10, balanceAfter: 100);
      k.land(4);
      expect(c.read(coinRewardProvider).heldBack, 6);
      expect(c.read(coinRewardProvider).landTick, 1);
      k.release(99);
      expect(c.read(coinRewardProvider).heldBack, 0);
    });
  });

  testWidgets('header balance counts up from the old value and the animation then goes idle', (t) async {
    SharedPreferences.setMockInitialValues({'settings_v1': '{"onboarded":true,"signedIn":true,"sound":false,"haptics":false}'});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = const Size(430, 932);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(const MockContentSource().loadSync())],
      child: NyayaKuralApp(router: createRouter(initialLocation: R.home)),
    ));
    await t.pump(const Duration(milliseconds: 800));

    final container = ProviderScope.containerOf(t.element(find.byType(MaterialApp)));
    // A balance the backend reported earlier (a distinctive number, so the header text can be found on its own).
    container.read(userProvider.notifier).syncFromServer({'coins': 340});
    for (var i = 0; i < 60; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    final start = container.read(userProvider).coins;
    expect(find.text('$start'), findsOneWidget);

    container.read(userProvider.notifier).syncFromServer({'coins': start + 25}, announceCoins: true);
    await t.pump();
    // Stored balance is already final, but the header still shows the old number.
    expect(container.read(userProvider).coins, start + 25);
    expect(find.text('$start'), findsOneWidget);
    expect(container.read(coinRewardProvider).heldBack, 25);

    await t.pump(const Duration(milliseconds: 600)); // settle delay passed, coins in flight
    expect(find.text('${start + 25}'), findsNothing);

    for (var i = 0; i < 40; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(container.read(coinRewardProvider).heldBack, 0);
    expect(find.text('${start + 25}'), findsOneWidget);
    expect(container.read(coinRewardProvider).landTick, greaterThan(0));

    // The same transaction must not replay: nothing is held back again.
    for (var i = 0; i < 10; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(container.read(coinRewardProvider).heldBack, 0);
    expect(find.text('${start + 25}'), findsOneWidget);
  });
}
