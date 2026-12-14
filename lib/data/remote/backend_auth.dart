import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api_config.dart';
import 'token_store.dart';

/// A failed auth call: a stable [code] for the app to branch on and a [message] that is safe to show.
class AuthError {
  const AuthError(this.code, this.message);
  final String code;
  final String message;
  @override
  String toString() => message;
}

class _Resp {
  const _Resp(this.status, this.body);
  final int status;
  final Map<String, dynamic> body;
  dynamic get data => body['data'];
  String get code => ((body['error'] as Map?)?['code'] ?? '').toString();
  String get message => ((body['error'] as Map?)?['message'] ?? '').toString();
  bool get ok => status >= 200 && status < 300;
}

class _Session {
  _Session({required this.refreshToken, required this.userId, this.email, this.role = 'learner', this.isAnonymous = false, this.accessToken, this.expiresAt = 0});
  String refreshToken;
  final String userId;
  final String? email;
  final String role;
  final bool isAnonymous;
  String? accessToken; // memory only: never written to disk
  int expiresAt; // seconds since epoch

  String toJson() => jsonEncode({'refreshToken': refreshToken, 'userId': userId, 'email': email, 'role': role, 'isAnonymous': isAnonymous});
  static _Session? fromJson(String raw) {
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      final rt = j['refreshToken'], id = j['userId'];
      if (rt is! String || rt.isEmpty || id is! String) return null;
      return _Session(refreshToken: rt, userId: id, email: j['email'] as String?, role: (j['role'] as String?) ?? 'learner', isAnonymous: j['isAnonymous'] == true);
    } catch (_) {
      return null;
    }
  }
}

/// Talks to the Express backend's /auth API. Replaces the former Supabase client.
///
/// * The refresh token lives in secure storage; the short-lived access token only in memory.
/// * [token] refreshes the access token shortly before it expires; concurrent callers share ONE refresh, because the
///   backend rotates the refresh token on every use.
/// * A refresh the server rejects as invalid, reused or expired signs the user out. A network failure never does.
class BackendAuth {
  BackendAuth({http.Client? client, TokenStore? store, String? baseUrl, int Function()? clock})
      : _http = client ?? http.Client(),
        _store = store ?? const SecureTokenStore(),
        _base = baseUrl ?? ApiConfig.baseUrl,
        _now = clock ?? (() => DateTime.now().millisecondsSinceEpoch ~/ 1000);

  static BackendAuth instance = BackendAuth();

  final http.Client _http;
  final TokenStore _store;
  final String _base;
  final int Function() _now;
  _Session? _s;
  Future<String?>? _refreshing;

  /// Bumps whenever the session starts or ends, so screens can react.
  final ValueNotifier<int> changes = ValueNotifier(0);

  /// Loads a saved session. [prefs] is only used to delete the old Supabase session an earlier version stored.
  Future<void> init({SharedPreferences? prefs}) async {
    await prefs?.remove('sb_session_v1');
    final raw = await _store.read();
    _s = raw == null ? null : _Session.fromJson(raw);
  }

  bool get signedIn => _s != null;
  String? get userId => _s?.userId;
  String? get email => _s?.email;
  String get role => _s?.role ?? 'learner';
  bool get isAdmin => _s?.role == 'admin';
  bool get isAnonymous => _s?.isAnonymous ?? false;

  // ------------------------------------------------------------------ calls

  Future<_Resp> _send(String method, String path, {Object? body, String? bearer}) async {
    try {
      final req = http.Request(method, Uri.parse('$_base$path'))
        ..headers['Content-Type'] = 'application/json'
        ..headers['Accept'] = 'application/json';
      if (bearer != null) req.headers['Authorization'] = 'Bearer $bearer';
      if (body != null) req.body = jsonEncode(body);
      final r = await http.Response.fromStream(await _http.send(req).timeout(const Duration(seconds: 12)));
      Map<String, dynamic> j = const {};
      try {
        j = jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>;
      } catch (_) {}
      return _Resp(r.statusCode, j);
    } catch (_) {
      return const _Resp(0, {'error': {'code': 'NETWORK', 'message': 'Cannot reach the server. Check your connection and try again.'}});
    }
  }

  AuthError _error(_Resp r) {
    switch (r.code) {
      case 'INVALID_CREDENTIALS':
        return const AuthError('INVALID_CREDENTIALS', 'Incorrect email or password.');
      case 'ACCOUNT_LOCKED':
        return const AuthError('ACCOUNT_LOCKED', 'Too many failed attempts. Try again in a few minutes, or reset your password.');
      case 'RATE_LIMITED':
        return const AuthError('RATE_LIMITED', 'Too many requests. Please wait a moment and try again.');
      case 'EMAIL_ALREADY_REGISTERED':
      case 'ALREADY_REGISTERED':
        return const AuthError('EMAIL_ALREADY_REGISTERED', 'This email is already registered. Sign in instead.');
      case 'EMAIL_NOT_CONFIGURED':
        return const AuthError('EMAIL_NOT_CONFIGURED', 'Password reset by email is not available yet.');
      case 'INVALID_OR_EXPIRED_RESET_TOKEN':
        return const AuthError('INVALID_OR_EXPIRED_RESET_TOKEN', 'This reset link has expired or was already used. Request a new one.');
      case 'NETWORK':
        return AuthError('NETWORK', r.message);
    }
    if (r.status >= 500) return const AuthError('SERVER', 'The server had a problem. Please try again shortly.');
    return AuthError(r.code.isEmpty ? 'ERROR' : r.code, r.message.isEmpty ? 'Something went wrong. Please try again.' : r.message);
  }

  Future<void> _start(Map data) async {
    final user = (data['user'] as Map?) ?? const {};
    final s = _Session(
      refreshToken: data['refreshToken'] as String,
      userId: user['id'] as String,
      email: user['email'] as String?,
      role: (user['role'] as String?) ?? 'learner',
      isAnonymous: user['isAnonymous'] == true,
      accessToken: data['accessToken'] as String?,
      expiresAt: _now() + ((data['expiresIn'] as num?)?.toInt() ?? 900),
    );
    _s = s;
    await _store.write(s.toJson());
    changes.value++;
  }

  Future<void> _end() async {
    final had = _s != null;
    _s = null;
    await _store.delete();
    if (had) changes.value++;
  }

  /// Null on success, otherwise the error to show.
  Future<AuthError?> _grant(_Resp r) async {
    if (!r.ok || r.data is! Map) return _error(r);
    await _start(r.data as Map);
    return null;
  }

  Future<AuthError?> signIn(String email, String password) async => _grant(await _send('POST', '/auth/login', body: {'email': email.trim(), 'password': password}));

  Future<AuthError?> register(String email, String password, {String? name}) =>
      _send('POST', '/auth/register', body: {'email': email.trim(), 'password': password, if (name != null && name.trim().length >= 2) 'name': name.trim()}).then(_grant);

  /// Turns the current guest account into a real one, keeping its user id and progress.
  Future<AuthError?> upgradeGuest(String email, String password) async {
    final t = await token();
    if (t == null) return const AuthError('NO_SESSION', 'Please try again.');
    return _grant(await _send('POST', '/auth/upgrade', body: {'email': email.trim(), 'password': password}, bearer: t));
  }

  /// Makes sure this install has a backend session (a guest one if nobody signed in). False if the server cannot be reached.
  Future<bool> ensureGuest() async {
    if (_s != null) return true;
    return await _grant(await _send('POST', '/auth/guest', body: {})) == null;
  }

  Future<void> signOut() async {
    final s = _s;
    await _end();
    if (s != null) await _send('POST', '/auth/logout', body: {'refreshToken': s.refreshToken}); // best effort; the token is also revoked by expiry
  }

  /// Deletes the account on the server (and ends the session). Null on success.
  Future<AuthError?> deleteAccount() async {
    final r = await _authed('DELETE', '/me', body: {'confirm': 'DELETE'});
    if (!r.ok) return _error(r);
    await _end();
    return null;
  }

  Future<AuthError?> forgotPassword(String email) async {
    final r = await _send('POST', '/auth/forgot-password', body: {'email': email.trim()});
    return r.ok ? null : _error(r);
  }

  Future<AuthError?> resetPassword(String token, String newPassword) async {
    final r = await _send('POST', '/auth/reset-password', body: {'token': token, 'newPassword': newPassword});
    return r.ok ? null : _error(r);
  }

  // ------------------------------------------------------------------ tokens

  /// A valid access token, refreshing it first when it is about to expire. Null when signed out or offline.
  Future<String?> token({bool forceRefresh = false}) async {
    final s = _s;
    if (s == null) return null;
    final live = s.accessToken != null && s.expiresAt - _now() > 60;
    if (live && !forceRefresh) return s.accessToken;
    final result = await (_refreshing ??= _refresh(s).whenComplete(() => _refreshing = null));
    if (result != null) return result;
    // Could not refresh (offline): a token that has not expired yet is still good.
    final t = _s;
    return t != null && t.accessToken != null && t.expiresAt - _now() > 0 ? t.accessToken : null;
  }

  Future<String?> _refresh(_Session s, {bool retry = true}) async {
    final r = await _send('POST', '/auth/refresh', body: {'refreshToken': s.refreshToken});
    if (r.ok && r.data is Map) {
      final d = r.data as Map;
      s.refreshToken = d['refreshToken'] as String;
      s.accessToken = d['accessToken'] as String?;
      s.expiresAt = _now() + ((d['expiresIn'] as num?)?.toInt() ?? 900);
      await _store.write(s.toJson());
      return s.accessToken;
    }
    if (r.status == 0 || r.status >= 500 || r.status == 429) return null; // not the server's verdict on the token: keep the session
    if (r.code == 'REFRESH_TOKEN_ROTATED' && retry) {
      // Another tab or process refreshed a moment ago. Use whatever it saved.
      final saved = await _store.read();
      final other = saved == null ? null : _Session.fromJson(saved);
      if (other != null && other.refreshToken != s.refreshToken) {
        s.refreshToken = other.refreshToken;
        return _refresh(s, retry: false);
      }
      return null;
    }
    await _end(); // invalid, reused or expired: the session is over
    return null;
  }

  /// A request with the signed-in user's token. If the server says the token expired, refreshes once and retries.
  Future<_Resp> _authed(String method, String path, {Object? body}) async {
    var t = await token();
    if (t == null) return const _Resp(401, {'error': {'code': 'NO_SESSION', 'message': 'Please sign in.'}});
    var r = await _send(method, path, body: body, bearer: t);
    if (r.status == 401 && (r.code == 'TOKEN_EXPIRED' || r.code == 'INVALID_TOKEN')) {
      t = await token(forceRefresh: true);
      if (t != null) r = await _send(method, path, body: body, bearer: t);
    }
    return r;
  }

  /// For services that only need the outcome of an authenticated call.
  Future<({int status, String code, dynamic data})> call(String method, String path, {Object? body}) async {
    final r = await _authed(method, path, body: body);
    return (status: r.status, code: r.code, data: r.data);
  }
}
