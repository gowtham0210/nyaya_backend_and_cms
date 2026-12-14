import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'cms/cms_login.dart';
import 'cms/cms_shell.dart';
import 'data/remote/backend_auth.dart';
import 'core/theme/app_theme.dart';
import 'data/repositories/content_source.dart';
import 'state/app_state.dart';

/// Nyaya Kural content studio (CMS). Run with:
///   flutter run -d chrome -t lib/main_cms.dart
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();
  await BackendAuth.instance.init(prefs: prefs);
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

  // The session can end on its own (for example the server revokes it): go back to the sign-in screen.
  void _sessionChanged() {
    if (mounted) setState(() {});
  }

  @override
  void initState() {
    super.initState();
    BackendAuth.instance.changes.addListener(_sessionChanged);
  }

  @override
  void dispose() {
    BackendAuth.instance.changes.removeListener(_sessionChanged);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    SystemChrome.setSystemUIOverlayStyle(_dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark);
    return MaterialApp(
      title: 'Nyaya Kural CMS',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: _dark ? ThemeMode.dark : ThemeMode.light,
      home: BackendAuth.instance.signedIn && BackendAuth.instance.isAdmin
          ? CmsShell(
              dark: _dark,
              onToggleTheme: () => setState(() => _dark = !_dark),
              onSignOut: () async {
                await BackendAuth.instance.signOut();
                if (mounted) setState(() {});
              },
            )
          : CmsLogin(onSignedIn: () => setState(() {})),
    );
  }
}
