import 'dart:convert';

import 'package:http/http.dart' as http;

import 'supabase_auth.dart';
import 'supabase_config.dart';

/// One content type = one Supabase table.
class _Tbl {
  const _Tbl(this.table, this.key, {this.id});
  final String table; // Supabase table name
  final String key; // key in the CMS JSON document
  final String? id; // primary-key column; null = keyed by sort_order
}

/// Content + learners stored in Supabase (tables in supabase/schema.sql).
///
/// The CMS and the app work with one JSON document ([CmsData]); this class
/// splits it into one table per content type on the way in and reassembles it
/// on the way out.
class CmsRemote {
  const CmsRemote();

  static String get _rest => '${SupabaseConfig.url}/rest/v1';

  static const _tables = [
    _Tbl('questions', 'questions', id: 'id'),
    _Tbl('flashcards', 'flashcards', id: 'id'),
    _Tbl('tips', 'tips', id: 'id'),
    _Tbl('old_new_law', 'oldNew'),
    _Tbl('acts', 'acts', id: 'id'),
    _Tbl('daily_quizzes', 'dailyQuizzes', id: 'id'),
    _Tbl('judgments', 'judgments', id: 'id'),
    _Tbl('feed_items', 'feed', id: 'id'),
    _Tbl('exams', 'exams', id: 'id'),
    _Tbl('opponents', 'opponents'),
    _Tbl('league_players', 'league'),
  ];

  /// What each table held when we last read or wrote it, so a save only sends
  /// the tables that actually changed.
  static final Map<String, String> _snap = {};

  static String _snake(String k) => k.replaceAllMapped(RegExp('[A-Z]'), (m) => '_${m[0]!.toLowerCase()}');
  static String _camel(String k) => k.replaceAllMapped(RegExp('_([a-z])'), (m) => m[1]!.toUpperCase());
  static Map<String, dynamic> _toRow(Map<String, dynamic> m) => {for (final e in m.entries) _snake(e.key): e.value};
  static Map<String, dynamic> _fromRow(Map<String, dynamic> r) => {for (final e in r.entries) if (e.key != 'sort_order') _camel(e.key): e.value};

  /// Reads every row of [table] (PostgREST returns at most 1000 per request).
  Future<List<Map<String, dynamic>>> _all(String table, Map<String, String> h, {String select = '*', String? order}) async {
    final out = <Map<String, dynamic>>[];
    for (var off = 0;; off += 1000) {
      final q = 'select=$select${order == null ? '' : '&order=$order'}&limit=1000&offset=$off';
      final r = await http.get(Uri.parse('$_rest/$table?$q'), headers: h).timeout(const Duration(seconds: 10));
      if (r.statusCode != 200) throw Exception('$table ${r.statusCode}');
      final page = (jsonDecode(utf8.decode(r.bodyBytes)) as List).cast<Map<String, dynamic>>();
      out.addAll(page);
      if (page.length < 1000) return out;
    }
  }

  /// [reachable] is false when Supabase could not be contacted or the tables
  /// are missing; [data] is null when it is reachable but nothing is saved yet.
  Future<({bool reachable, Map<String, dynamic>? data})> fetch({Duration timeout = const Duration(seconds: 3)}) async {
    try {
      final h = await SbAuth.instance.headers(json: false);
      final settings = {for (final r in await _all('app_settings', h)) r['key'] as String: r['value']};
      if (settings['initialised'] != true) return (reachable: true, data: null);
      final rows = await Future.wait([for (final t in _tables) _all(t.table, h, order: 'sort_order')]);
      final sections = await _all('law_sections', h, order: 'sort_order');
      final doc = <String, dynamic>{};
      for (final (i, t) in _tables.indexed) {
        doc[t.key] = [for (final r in rows[i]) _fromRow(r)];
      }
      for (final a in doc['acts'] as List) {
        a['sections'] = [
          for (final s in sections)
            if (s['act_id'] == a['id']) _fromRow(s)..remove('actId')
        ];
      }
      doc['featuredJudgmentId'] = settings['featured_judgment_id'];
      doc['user'] = settings['starter_profile'];
      _snap
        ..clear()
        ..addAll(_snapshot(doc));
      return (reachable: true, data: doc);
    } catch (_) {
      return (reachable: false, data: null);
    }
  }

  static Map<String, String> _snapshot(Map<String, dynamic> doc) => {
        for (final t in _tables) t.table: jsonEncode(doc[t.key] ?? const []),
        'settings': jsonEncode([doc['featuredJudgmentId'], doc['user']]),
      };

  Future<void> _upsert(String table, List<Map<String, dynamic>> rows, String conflict, Map<String, String> h) async {
    for (var i = 0; i < rows.length; i += 200) {
      final chunk = rows.sublist(i, i + 200 > rows.length ? rows.length : i + 200);
      final r = await http
          .post(Uri.parse('$_rest/$table?on_conflict=$conflict'), headers: {...h, 'Prefer': 'resolution=merge-duplicates,return=minimal'}, body: jsonEncode(chunk))
          .timeout(const Duration(seconds: 20));
      if (r.statusCode < 200 || r.statusCode >= 300) throw Exception('$table ${r.statusCode} ${r.body}');
    }
  }

  Future<void> _delete(String table, String filter, Map<String, String> h) async {
    final r = await http.delete(Uri.parse('$_rest/$table?$filter'), headers: h).timeout(const Duration(seconds: 20));
    if (r.statusCode < 200 || r.statusCode >= 300) throw Exception('delete $table ${r.statusCode}');
  }

  static String _in(Iterable<String> ids) => ids.map((e) => '"${e.replaceAll('"', '')}"').join(',');

  /// Admin only. Returns true when Supabase accepted the content.
  Future<bool> push(Map<String, dynamic> doc, {Duration timeout = const Duration(seconds: 30)}) async {
    try {
      final h = await SbAuth.instance.headers();
      final now = _snapshot(doc);
      for (final t in _tables) {
        if (_snap[t.table] == now[t.table]) continue;
        final items = (doc[t.key] as List? ?? const []).cast<Map<String, dynamic>>();
        final rows = <Map<String, dynamic>>[];
        final sectionRows = <Map<String, dynamic>>[];
        for (final (i, it) in items.indexed) {
          final m = Map<String, dynamic>.of(it);
          if (t.table == 'acts') {
            final secs = (m.remove('sections') as List? ?? const []).cast<Map<String, dynamic>>();
            for (final (j, s) in secs.indexed) {
              sectionRows.add({..._toRow(s), 'act_id': it['id'], 'sort_order': j});
            }
          }
          rows.add({..._toRow(m), 'sort_order': i});
        }
        await _upsert(t.table, rows, t.id ?? 'sort_order', h);
        if (t.id != null) {
          final existing = [for (final r in await _all(t.table, h, select: t.id!)) r[t.id!] as String];
          final keep = {for (final r in rows) r[t.id!] as String};
          final stale = existing.where((e) => !keep.contains(e)).toList();
          for (var i = 0; i < stale.length; i += 50) {
            await _delete(t.table, '${t.id}=in.(${_in(stale.skip(i).take(50))})', h);
          }
        } else {
          await _delete(t.table, 'sort_order=gte.${rows.length}', h);
        }
        if (t.table == 'acts') {
          await _upsert('law_sections', sectionRows, 'act_id,id', h);
          final existing = await _all('law_sections', h, select: 'act_id,id');
          final keep = {for (final r in sectionRows) '${r['act_id']}|${r['id']}'};
          final stale = [for (final r in existing) if (!keep.contains('${r['act_id']}|${r['id']}')) r];
          for (final r in stale) {
            await _delete('law_sections', 'act_id=eq.${Uri.encodeQueryComponent('${r['act_id']}')}&id=eq.${Uri.encodeQueryComponent('${r['id']}')}', h);
          }
        }
        _snap[t.table] = now[t.table]!;
      }
      if (_snap['settings'] != now['settings'] || !_snap.containsKey('initialised')) {
        await _upsert(
          'app_settings',
          [
            {'key': 'featured_judgment_id', 'value': doc['featuredJudgmentId']},
            {'key': 'starter_profile', 'value': doc['user']},
            {'key': 'initialised', 'value': true},
          ],
          'key',
          h,
        );
        _snap['settings'] = now['settings']!;
        _snap['initialised'] = 'true';
      }
      return true;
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
