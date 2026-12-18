import 'backend_auth.dart';

/// The signed-in learner's own data on the backend: profile and totals, saved/read items and settings.
/// Every method returns null/false instead of throwing when the backend cannot be used.
class LearnerApi {
  LearnerApi({BackendAuth? auth}) : _authOverride = auth;
  final BackendAuth? _authOverride;
  BackendAuth get _auth => _authOverride ?? BackendAuth.instance;

  static const _types = {'q': 'question', 'law': 'law', 'feed': 'feed', 'judg': 'judgment', 'tip': 'tip'};

  /// `q:bns-1` to `question/bns-1`. Null for a key the backend has no type for.
  static ({String type, String id})? split(String key) {
    final i = key.indexOf(':');
    if (i <= 0 || i == key.length - 1) return null;
    final t = _types[key.substring(0, i)];
    return t == null ? null : (type: t, id: key.substring(i + 1));
  }

  Future<Map<String, dynamic>?> me() async {
    final r = await _auth.call('GET', '/me');
    return r.status == 200 && r.data is Map ? (r.data as Map).cast<String, dynamic>() : null;
  }

  /// The reward ledger (newest first). Null when the backend cannot be reached.
  Future<List<Map<String, dynamic>>?> rewards({int page = 1, int limit = 20}) async {
    final r = await _auth.call('GET', '/me/rewards?page=$page&limit=$limit');
    if (r.status != 200 || r.data is! List) return null;
    return [for (final x in (r.data as List)) if (x is Map) x.cast<String, dynamic>()];
  }

  /// XP the backend's ledger shows for today (this device's calendar day): the sum of today's XP rows. Null when the
  /// backend cannot be reached. Read-only; nothing is calculated from game state.
  Future<int?> xpToday({DateTime? now}) async {
    final t = (now ?? DateTime.now());
    final start = DateTime(t.year, t.month, t.day);
    var sum = 0;
    for (var page = 1; page <= 5; page++) {
      final r = await _auth.call('GET', '/me/rewards?kind=xp&page=$page&limit=100');
      if (r.status != 200 || r.data is! List) return null;
      final rows = r.data as List;
      var reachedOlder = false;
      for (final x in rows) {
        if (x is! Map) continue;
        final at = DateTime.tryParse('${x['createdAt']}')?.toLocal();
        if (at == null) continue;
        if (at.isBefore(start)) {
          reachedOlder = true;
          continue;
        }
        sum += (x['amount'] as num?)?.toInt() ?? 0;
      }
      if (reachedOlder || rows.length < 100) break;
    }
    return sum;
  }

  Future<({Set<String> saved, Set<String> read})?> library() async {
    final r = await _auth.call('GET', '/me/library');
    if (r.status != 200 || r.data is! Map) return null;
    final d = r.data as Map;
    return (saved: {for (final k in (d['saved'] as List? ?? const [])) '$k'}, read: {for (final k in (d['read'] as List? ?? const [])) '$k'});
  }

  Future<bool> setSaved(String key, bool saved) async {
    final s = split(key);
    if (s == null) return false;
    final r = await _auth.call(saved ? 'PUT' : 'DELETE', '/me/saved/${s.type}/${Uri.encodeComponent(s.id)}');
    return r.status == 200;
  }

  Future<bool> setRead(String key, bool read) async {
    final s = split(key);
    if (s == null) return false;
    final r = await _auth.call(read ? 'PUT' : 'DELETE', '/me/read/${s.type}/${Uri.encodeComponent(s.id)}');
    return r.status == 200;
  }

  Future<bool> readBulk(Iterable<String> keys) async {
    final items = [for (final k in keys) if (split(k) != null) {'type': split(k)!.type, 'id': split(k)!.id}];
    if (items.isEmpty) return true;
    for (var i = 0; i < items.length; i += 100) {
      final r = await _auth.call('POST', '/me/read/bulk', body: {'items': items.skip(i).take(100).toList()});
      if (r.status != 200) return false;
    }
    return true;
  }

  Future<Map<String, dynamic>?> settings() async {
    final r = await _auth.call('GET', '/me/settings');
    return r.status == 200 && r.data is Map ? (r.data as Map).cast<String, dynamic>() : null;
  }

  Future<bool> patchSettings(Map<String, Object?> body) async => (await _auth.call('PATCH', '/me/settings', body: body)).status == 200;
}
