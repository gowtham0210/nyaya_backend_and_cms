import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'supabase_config.dart';

/// Minimal Supabase Auth client (REST). Keeps the session in SharedPreferences.
///
/// * CMS admins sign in with email + password ([signIn]).
/// * App installs sign in anonymously ([ensureAnonymous]) so each learner has
///   their own id and the security rules can tell learners apart.
class SbAuth {
  SbAuth._();
  static final instance = SbAuth._();

  static const _key = 'sb_session_v1';
  SharedPreferences? _prefs;
  Map<String, dynamic>? _s;

  void init(SharedPreferences prefs) {
    _prefs = prefs;
    final raw = prefs.getString(_key);
    if (raw != null) {
      try {
        _s = jsonDecode(raw) as Map<String, dynamic>;
      } catch (_) {}
    }
  }

  bool get signedIn => _s != null;
  String? get email => _s?['email'] as String?;
  String? get userId => _s?['user_id'] as String?;
  bool get isAnonymous => _s?['anonymous'] == true;

  Map<String, String> get _base => {'apikey': SupabaseConfig.publishableKey, 'Content-Type': 'application/json'};

  void _store(Map<String, dynamic> r, {bool anonymous = false}) {
    final user = (r['user'] as Map?)?.cast<String, dynamic>() ?? const {};
    _s = {
      'access_token': r['access_token'],
      'refresh_token': r['refresh_token'],
      'expires_at': r['expires_at'] ?? (DateTime.now().millisecondsSinceEpoch ~/ 1000 + ((r['expires_in'] as int?) ?? 3600)),
      'user_id': user['id'],
      'email': user['email'],
      'anonymous': anonymous || user['is_anonymous'] == true,
    };
    _prefs?.setString(_key, jsonEncode(_s));
  }

  /// Returns null on success, otherwise a message to show the admin.
  Future<String?> signIn(String email, String password) async {
    try {
      final r = await http.post(
        Uri.parse('${SupabaseConfig.url}/auth/v1/token?grant_type=password'),
        headers: _base,
        body: jsonEncode({'email': email.trim(), 'password': password}),
      ).timeout(const Duration(seconds: 10));
      final j = jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
      if (r.statusCode != 200) return (j['msg'] ?? j['error_description'] ?? 'Sign-in failed').toString();
      _store(j);
      return null;
    } catch (_) {
      return 'Cannot reach Supabase. Check your connection.';
    }
  }

  Future<void> signOut() async {
    final token = _s?['access_token'];
    _s = null;
    _prefs?.remove(_key);
    if (token != null) {
      try {
        await http.post(Uri.parse('${SupabaseConfig.url}/auth/v1/logout'), headers: {..._base, 'Authorization': 'Bearer $token'});
      } catch (_) {}
    }
  }

  /// Creates an anonymous session for this install if there is none.
  Future<bool> ensureAnonymous() async {
    if (_s != null) return true;
    try {
      final r = await http.post(Uri.parse('${SupabaseConfig.url}/auth/v1/signup'), headers: _base, body: jsonEncode({'data': {}})).timeout(const Duration(seconds: 8));
      if (r.statusCode != 200) return false;
      _store(jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>, anonymous: true);
      return _s?['access_token'] != null;
    } catch (_) {
      return false;
    }
  }

  /// A valid access token (refreshing it when about to expire), or null.
  Future<String?> token() async {
    final s = _s;
    if (s == null) return null;
    final exp = (s['expires_at'] as num?)?.toInt() ?? 0;
    if (exp - DateTime.now().millisecondsSinceEpoch ~/ 1000 > 60) return s['access_token'] as String?;
    try {
      final r = await http.post(
        Uri.parse('${SupabaseConfig.url}/auth/v1/token?grant_type=refresh_token'),
        headers: _base,
        body: jsonEncode({'refresh_token': s['refresh_token']}),
      ).timeout(const Duration(seconds: 8));
      if (r.statusCode == 200) {
        _store(jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>, anonymous: isAnonymous);
        return _s!['access_token'] as String?;
      }
      if (r.statusCode == 400 || r.statusCode == 401) {
        _s = null;
        _prefs?.remove(_key);
      }
    } catch (_) {}
    return null;
  }

  Future<Map<String, String>> headers({bool json = true}) async {
    final t = await token();
    return {'apikey': SupabaseConfig.publishableKey, if (json) 'Content-Type': 'application/json', if (t != null) 'Authorization': 'Bearer $t'};
  }
}
