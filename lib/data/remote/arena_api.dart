import 'backend_auth.dart';

/// Battles, leagues and achievements on the backend. Every method returns null instead of throwing when the backend
/// cannot be used; [lastCode] says why the last call failed (for example ACCOUNT_REQUIRED for a guest).
class ArenaApi {
  ArenaApi({BackendAuth? auth}) : _authOverride = auth;
  final BackendAuth? _authOverride;
  BackendAuth get _auth => _authOverride ?? BackendAuth.instance;

  /// Error code of the most recent failed call ('' after a success, 'NETWORK' when unreachable).
  String lastCode = '';

  static const topicIds = {'Mixed': 'mixed', 'BNS and BNSS': 'bns-bnss', 'Constitution': 'constitution', 'Contract': 'contract'};

  Future<dynamic> _call(String method, String path, {Object? body}) async {
    final r = await _auth.call(method, path, body: body);
    final ok = r.status >= 200 && r.status < 300;
    lastCode = ok ? '' : (r.status == 0 ? 'NETWORK' : r.code);
    return ok ? (r.data ?? const <String, dynamic>{}) : null;
  }

  Map<String, dynamic>? _map(dynamic d) => d is Map ? d.cast<String, dynamic>() : null;

  // ---- battles
  Future<List<Map<String, dynamic>>?> openBattles(String topic) async {
    final d = await _call('GET', '/battles?topic=$topic&limit=10');
    return d is List ? [for (final x in d) (x as Map).cast<String, dynamic>()] : null;
  }

  Future<Map<String, dynamic>?> createBattle(String topic) async => _map(await _call('POST', '/battles', body: {'topic': topic, 'visibility': 'public'}));
  Future<Map<String, dynamic>?> joinBattle(String id) async => _map(await _call('POST', '/battles/$id/join', body: {}));
  Future<Map<String, dynamic>?> cancelBattle(String id) async => _map(await _call('POST', '/battles/$id/cancel'));
  Future<Map<String, dynamic>?> battle(String id) async => _map(await _call('GET', '/battles/$id'));
  Future<Map<String, dynamic>?> currentQuestion(String id) async => _map(await _call('GET', '/battles/$id/question'));
  Future<Map<String, dynamic>?> answer(String id, String questionId, int chosen) async => _map(await _call('POST', '/battles/$id/answers', body: {'questionId': questionId, 'chosenIndex': chosen}));
  Future<Map<String, dynamic>?> result(String id) async => _map(await _call('GET', '/battles/$id/result'));

  // ---- leagues
  Future<Map<String, dynamic>?> myLeague() async => _map(await _call('GET', '/me/league'));

  /// The standings of one league this week (real learners only).
  Future<({List<Map<String, dynamic>> items, Map<String, dynamic> meta})?> leagueBoard(int tier) async {
    final r = await _auth.call('GET', '/leaderboards/league/$tier?limit=50');
    if (r.status != 200 || r.data is! List) return null;
    return (items: [for (final x in r.data as List) (x as Map).cast<String, dynamic>()], meta: const <String, dynamic>{});
  }

  // ---- achievements
  Future<List<Map<String, dynamic>>?> achievements() async {
    final d = await _call('GET', '/me/achievements');
    return d is List ? [for (final x in d) (x as Map).cast<String, dynamic>()] : null;
  }
}
