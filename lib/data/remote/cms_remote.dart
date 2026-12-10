import 'dart:convert';

import 'package:http/http.dart' as http;

import 'supabase_auth.dart';
import 'supabase_config.dart';

/// Content + learners stored in Supabase (tables in supabase/schema.sql).
class CmsRemote {
  const CmsRemote();

  static String get _rest => '${SupabaseConfig.url}/rest/v1';

  /// [reachable] is false when Supabase could not be contacted or the tables
  /// are missing; [data] is null when it is reachable but nothing is saved yet.
  Future<({bool reachable, Map<String, dynamic>? data})> fetch({Duration timeout = const Duration(seconds: 3)}) async {
    try {
      final r = await http.get(Uri.parse('$_rest/cms_content?id=eq.1&select=data'), headers: await SbAuth.instance.headers(json: false)).timeout(timeout);
      if (r.statusCode != 200) return (reachable: false, data: null);
      final rows = jsonDecode(utf8.decode(r.bodyBytes)) as List;
      if (rows.isEmpty) return (reachable: true, data: null);
      return (reachable: true, data: (rows.first as Map)['data'] as Map<String, dynamic>);
    } catch (_) {
      return (reachable: false, data: null);
    }
  }

  /// Admin only. Returns true when Supabase accepted the content.
  Future<bool> push(Map<String, dynamic> json, {Duration timeout = const Duration(seconds: 10)}) async {
    try {
      final h = await SbAuth.instance.headers();
      final r = await http
          .post(Uri.parse('$_rest/cms_content?on_conflict=id'), headers: {...h, 'Prefer': 'resolution=merge-duplicates,return=minimal'}, body: jsonEncode({'id': 1, 'data': json, 'updated_at': DateTime.now().toUtc().toIso8601String()}))
          .timeout(timeout);
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (_) {
      return false;
    }
  }

  /// True when the signed-in account is listed in the admins table.
  Future<bool> isAdmin() async {
    try {
      final id = SbAuth.instance.userId;
      final r = await http.get(Uri.parse('$_rest/admins?select=user_id&user_id=eq.$id'), headers: await SbAuth.instance.headers(json: false)).timeout(const Duration(seconds: 6));
      return r.statusCode == 200 && (jsonDecode(r.body) as List).isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  /// Admin only: all registered learners, newest activity first.
  Future<List<Map<String, dynamic>>?> fetchUsers() async {
    try {
      final r = await http.get(Uri.parse('$_rest/learners?select=*&order=last_seen.desc'), headers: await SbAuth.instance.headers(json: false)).timeout(const Duration(seconds: 6));
      if (r.statusCode != 200) return null;
      return [
        for (final row in (jsonDecode(utf8.decode(r.bodyBytes)) as List).cast<Map<String, dynamic>>())
          {...(row['data'] as Map<String, dynamic>? ?? const {}), 'id': row['id'], 'registeredAt': row['registered_at'], 'lastSeen': row['last_seen']}
      ];
    } catch (_) {
      return null;
    }
  }

  /// The signed-in learner registers (or refreshes) their own row.
  Future<bool> registerUser(Map<String, dynamic> json) async {
    try {
      if (!await SbAuth.instance.ensureAnonymous()) return false;
      final id = SbAuth.instance.userId;
      if (id == null) return false;
      final h = await SbAuth.instance.headers();
      final r = await http
          .post(Uri.parse('$_rest/learners?on_conflict=id'), headers: {...h, 'Prefer': 'resolution=merge-duplicates,return=minimal'}, body: jsonEncode({'id': id, 'data': json, 'last_seen': DateTime.now().toUtc().toIso8601String()}))
          .timeout(const Duration(seconds: 8));
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (_) {
      return false;
    }
  }

  Future<bool> deleteUser(String id) async {
    try {
      final r = await http.delete(Uri.parse('$_rest/learners?id=eq.$id'), headers: await SbAuth.instance.headers(json: false)).timeout(const Duration(seconds: 8));
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (_) {
      return false;
    }
  }
}
