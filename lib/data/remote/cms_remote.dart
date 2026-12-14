import 'dart:convert';

import 'package:http/http.dart' as http;

import 'api_config.dart';
import 'backend_auth.dart';

/// Content and learners, through the Express backend (no direct database access).
///
/// * fetch: public published content document
/// * push, isAdmin, fetchUsers, deleteUser: admin only. The backend decides from the account's role in its own
///   database, so a signed-in non-admin simply gets "forbidden".
/// * registerUser: a learner's own profile, sent to their own account.
class CmsRemote {
  const CmsRemote();

  BackendAuth get _auth => BackendAuth.instance;

  /// [reachable] is false when the backend could not be contacted; [data] is null when it is reachable but nothing has
  /// been published yet.
  Future<({bool reachable, Map<String, dynamic>? data})> fetch({Duration timeout = const Duration(seconds: 3)}) async {
    try {
      final r = await http.get(Uri.parse('${ApiConfig.baseUrl}/cms/content'), headers: const {'Accept': 'application/json'}).timeout(timeout);
      if (r.statusCode != 200) return (reachable: false, data: null);
      final d = (jsonDecode(utf8.decode(r.bodyBytes)) as Map)['data'] as Map?;
      final doc = d?['data'];
      return (reachable: true, data: doc is Map ? doc.cast<String, dynamic>() : null);
    } catch (_) {
      return (reachable: false, data: null);
    }
  }

  /// Admin only: the full document including answers and explanations, for the CMS editor. The public document
  /// deliberately leaves those out. [data] is null when nothing has been published or the caller is not an admin.
  Future<({bool reachable, Map<String, dynamic>? data})> fetchFull() async {
    try {
      final r = await _auth.call('GET', '/admin/cms/content');
      // Anything but a 200 (offline, signed out, not an admin, server error) must not look like "nothing published",
      // or the editor would seed the server with its defaults.
      if (r.status != 200) return (reachable: false, data: null);
      final d = r.data;
      final doc = d is Map ? d['data'] : null;
      return (reachable: true, data: doc is Map ? doc.cast<String, dynamic>() : null);
    } catch (_) {
      return (reachable: false, data: null);
    }
  }

  /// Admin only. Returns true when the backend accepted the content.
  Future<bool> push(Map<String, dynamic> json) async => (await _auth.call('PUT', '/admin/cms/content', body: {'data': json})).status == 200;

  /// True when the backend lets the signed-in account use the admin APIs.
  Future<bool> isAdmin() async => (await _auth.call('GET', '/admin/learners?limit=1')).status == 200;

  /// Admin only: registered learners, most recently active first. Null when the list cannot be loaded.
  Future<List<Map<String, dynamic>>?> fetchUsers() async {
    final r = await _auth.call('GET', '/admin/learners?limit=500');
    if (r.status != 200 || r.data is! List) return null;
    return [
      for (final u in (r.data as List).cast<Map<String, dynamic>>())
        {
          ...u,
          // The CMS screens show accuracy as a 0..1 fraction.
          'accuracy': ((u['accuracy'] as num?) ?? 0) / 100,
        }
    ];
  }

  /// The signed-in learner saves their own profile. A guest account is created first if nobody has signed in.
  Future<bool> registerUser(Map<String, dynamic> json) async {
    if (!await _auth.ensureGuest()) return false;
    String? text(String k, int max, {int min = 0}) {
      final v = json[k];
      if (v is! String) return null;
      final t = v.trim();
      return t.length < min ? null : (t.length > max ? t.substring(0, max) : t);
    }

    final handle = text('handle', 40, min: 1);
    final body = <String, dynamic>{
      if (text('name', 60, min: 2) != null) 'name': text('name', 60, min: 2),
      if (handle != null && RegExp(r'^@?[A-Za-z0-9._]+$').hasMatch(handle)) 'handle': handle,
      if (text('city', 100) != null) 'city': text('city', 100),
      if (text('college', 120) != null) 'college': text('college', 120),
      if (text('bio', 80) != null) 'bio': text('bio', 80),
      if (text('goalId', 40, min: 1) != null) 'goalId': text('goalId', 40, min: 1),
      if (RegExp(r'^\+?[0-9 ()-]{7,20}$').hasMatch(text('phone', 20) ?? '')) 'phone': text('phone', 20),
    };
    if (body.isEmpty) return true;
    return (await _auth.call('PATCH', '/me', body: body)).status == 200;
  }

  Future<bool> deleteUser(String id) async => (await _auth.call('DELETE', '/admin/learners/$id')).status == 200;
}
