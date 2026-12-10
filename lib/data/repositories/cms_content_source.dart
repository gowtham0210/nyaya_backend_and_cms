import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../cms_data.dart';
import '../remote/cms_remote.dart';
import 'content_source.dart';

/// Built-in content with whatever the CMS has published laid on top.
///
/// 1. Ask the content server (short timeout so start-up never hangs).
/// 2. If it answers, remember the result on the device.
/// 3. If it does not, use the last remembered copy.
/// 4. If there is none, the app simply shows its built-in content.
class CmsContentSource implements ContentSource {
  const CmsContentSource(this.base, this.prefs, {this.remote = const CmsRemote()});

  final ContentSource base;
  final SharedPreferences prefs;
  final CmsRemote remote;

  static const _cacheKey = 'cms_published_cache_v1';

  @override
  Future<AppContent> load() async {
    final content = await base.load();
    final fetched = await remote.fetch(timeout: const Duration(seconds: 2));
    var json = fetched.data;
    if (json != null) {
      await prefs.setString(_cacheKey, jsonEncode(json));
    } else if (!fetched.reachable) {
      final cached = prefs.getString(_cacheKey);
      if (cached != null) json = jsonDecode(cached) as Map<String, dynamic>;
    }
    if (json == null) return content;
    try {
      return content.withCms(CmsData.fromJson(json, content.subjects));
    } catch (_) {
      return content; // malformed publish: never break the app over it
    }
  }
}
