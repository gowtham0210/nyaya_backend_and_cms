import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app/app.dart';
import 'data/remote/learner_sync.dart';
import 'data/remote/backend_auth.dart';
import 'data/repositories/cms_content_source.dart';
import 'data/repositories/content_source.dart';
import 'state/app_state.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  final prefs = await SharedPreferences.getInstance();
  await BackendAuth.instance.init(prefs: prefs);

  // Built-in content, overlaid with whatever the CMS has published.
  final content = await CmsContentSource(const MockContentSource(), prefs).load();

  runApp(
    ProviderScope(
      overrides: [
        prefsProvider.overrideWithValue(prefs),
        contentProvider.overrideWithValue(content),
      ],
      child: const LearnerSync(child: NyayaKuralApp()),
    ),
  );
}
