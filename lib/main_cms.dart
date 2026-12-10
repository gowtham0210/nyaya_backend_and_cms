import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'cms/cms_login.dart';
import 'cms/cms_shell.dart';
import 'data/remote/supabase_auth.dart';
import 'core/theme/app_theme.dart';
import 'data/repositories/content_source.dart';
import 'state/app_state.dart';

/// Nyaya Kural content studio (CMS). Run with:
///   flutter run -d chrome -t lib/main_cms.dart
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  SbAuth.instance.init(prefs);
  final content = await const MockContentSource().load();
  runApp(ProviderScope(
    overrides: [prefsProvider.overrideWithValue(prefs), contentProvider.overrideWithValue(content)],
    child: const CmsApp(),
  ));
}

class CmsApp extends StatefulWidget {
  const CmsApp({super.key});
  @override
  State<CmsApp> createState() => _CmsAppState();
}

class _CmsAppState extends State<CmsApp> {
  bool _dark = false;

  @override
  Widget build(BuildContext context) {
    SystemChrome.setSystemUIOverlayStyle(_dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark);
    return MaterialApp(
      title: 'Nyaya Kural CMS',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: _dark ? ThemeMode.dark : ThemeMode.light,
      home: SbAuth.instance.signedIn && !SbAuth.instance.isAnonymous
          ? CmsShell(
              dark: _dark,
              onToggleTheme: () => setState(() => _dark = !_dark),
              onSignOut: () async {
                await SbAuth.instance.signOut();
                if (mounted) setState(() {});
              },
            )
          : CmsLogin(onSignedIn: () => setState(() {})),
    );
  }
}
