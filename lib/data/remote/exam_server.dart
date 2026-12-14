import 'backend_auth.dart';

/// One mock exam attempt on the backend: it owns the clock, stores the answers, grades and pays.
///
/// Every call returns null/false instead of throwing when the backend cannot be used. The local exam keeps working
/// regardless; whatever the backend could not record is sent in full at submit time, so a dropped request earlier in
/// the attempt costs nothing.
class ExamServer {
  ExamServer({BackendAuth? auth}) : _authOverride = auth;
  final BackendAuth? _authOverride;
  BackendAuth get _auth => _authOverride ?? BackendAuth.instance;

  String? attemptId;
  Future<void> _chain = Future.value();
  Future<T> _serial<T>(Future<T> Function() job) {
    final next = _chain.then((_) => job());
    _chain = next.then((_) {}, onError: (_) {});
    return next;
  }

  /// Starts (or resumes) the attempt. Returns the server-side attempt id, or null (offline, Pro required, unknown exam).
  Future<String?> start(String examId) => _serial(() async {
        if (!await _auth.ensureGuest()) return null;
        final r = await _auth.call('POST', '/exams/${Uri.encodeComponent(examId)}/attempts');
        if ((r.status == 200 || r.status == 201) && r.data is Map) {
          final a = (r.data as Map)['attempt'];
          if (a is Map) return attemptId = a['id'] as String?;
        }
        return null;
      });

  /// Best-effort mirror of one answer (null chosen clears it).
  Future<void> mirror(String questionId, {int? chosen, bool? marked, bool clear = false}) => _serial(() async {
        final id = attemptId;
        if (id == null) return;
        final body = <String, Object?>{};
        if (chosen != null || clear) body['chosenIndex'] = chosen;
        if (marked != null) body['markedForReview'] = marked;
        if (body.isEmpty) return;
        await _auth.call('PUT', '/exam-attempts/$id/answers/${Uri.encodeComponent(questionId)}', body: body);
      });

  /// Sends every answer, then submits. Safe to repeat: the backend grades an attempt once and never pays twice.
  /// Returns the graded result (with review), or null when it could not be done.
  Future<Map<String, dynamic>?> submit(Map<String, int> answers, Set<String> marked) => _serial(() async {
        final id = attemptId;
        if (id == null) return null;
        final ids = {...answers.keys, ...marked};
        final items = [for (final q in ids) {'questionId': q, 'chosenIndex': answers[q], 'markedForReview': marked.contains(q)}];
        for (var i = 0; i < items.length; i += 200) {
          final put = await _auth.call('PUT', '/exam-attempts/$id/answers', body: {'answers': items.skip(i).take(200).toList()});
          // 409/410 means the attempt is already over; the submit below then returns the stored result.
          if (put.status != 200 && put.status != 409 && put.status != 410) return null;
        }
        final r = await _auth.call('POST', '/exam-attempts/$id/submit');
        return r.status == 200 && r.data is Map ? (r.data as Map).cast<String, dynamic>() : null;
      });

  /// The stored result of a submitted attempt (history, another device).
  Future<Map<String, dynamic>?> result(String id) async {
    final r = await _auth.call('GET', '/exam-attempts/$id/result');
    return r.status == 200 && r.data is Map ? (r.data as Map).cast<String, dynamic>() : null;
  }

  /// Submitted attempts, newest first.
  Future<List<Map<String, dynamic>>?> history({int limit = 20}) async {
    final r = await _auth.call('GET', '/me/exam-attempts?status=submitted&limit=$limit');
    if (r.status != 200 || r.data is! List) return null;
    return [for (final x in r.data as List) (x as Map).cast<String, dynamic>()];
  }
}
