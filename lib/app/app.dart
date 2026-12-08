import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../core/l10n/strings.dart';
import '../core/theme/app_colors.dart' show PaletteX;
import '../core/theme/app_theme.dart';
import '../core/widgets/coin_reward_host.dart';
import '../features/profile/achievement_banner.dart';
import '../state/app_state.dart';
import 'router.dart';

class NyayaKuralApp extends ConsumerStatefulWidget {
  const NyayaKuralApp({super.key, this.router});

  /// Injectable for tests.
  final GoRouter? router;

  @override
  ConsumerState<NyayaKuralApp> createState() => _AppState();
}

class _AppState extends ConsumerState<NyayaKuralApp> {
  late final GoRouter router = widget.router ?? createRouter();

  @override
  Widget build(BuildContext context) {
    final mode = ref.watch(settingsProvider.select((s) => s.themeMode));
    final lang = ref.watch(settingsProvider.select((s) => s.lang));
    return MaterialApp.router(
      title: 'Nyaya Kural',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: switch (mode) { 1 => ThemeMode.light, 2 => ThemeMode.dark, _ => ThemeMode.system },
      routerConfig: router,
      builder: (context, child) {
        // Phone-width column on tablets and the web.
        return AppLang(
          code: lang,
          child: ColoredBox(
            color: context.p.dark ? const Color(0xFF0B0A1A) : const Color(0xFFE9E7F5),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 520),
                child: ClipRect(child: AchievementBannerHost(child: CoinRewardHost(child: child ?? const SizedBox.shrink()))),
              ),
            ),
          ),
        );
      },
    );
  }
}
