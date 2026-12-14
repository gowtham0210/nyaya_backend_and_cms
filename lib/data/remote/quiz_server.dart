import 'backend_auth.dart';

/// What the backend reveals about a question once an answer has been submitted.
class ServerFeedback {
  const ServerFeedback({required this.correct, required this.correctIndex, required this.explanation, this.refs = const [], this.memoryTrick});
  final bool correct;
  final int correctIndex;
  final String explanation;
  final List<String> refs;
  final String? memoryTrick;
}

/// One quiz played against the backend's quiz-session API.
///
/// The backend decides whether an answer is right and only then reveals the correct option and the explanation, so a
/// question this device holds no answer for (the public content document has none) can still be played. Answers the
/// device does know are mirrored here too, so the account's XP, coins, streak and progress are recorded server-side.
///
/// Requests run one after another (a session must exist before it can be answered). Every method returns null/false
/// instead of throwing when the backend cannot be used (offline, limit reached, session expired).
class QuizServer {
  QuizServer({BackendAuth? auth}) : _authOverride = auth;

  final BackendAuth? _authOverride;
  BackendAuth get _auth => _authOverride ?? BackendAuth.instance;

  /// kind: daily | lesson | other (explicit question list). [subjectId] is only used for "other".
  String? _sessionId;
  bool _failed = false;
  Future<void> _chain = Future.value();
  final Set<String> _answered = {};

  bool get hasSession => _sessionId != null;

  Future<T> _serial<T>(Future<T> Function() job) {
    final next = _chain.then((_) => job());
    _chain = next.then((_) {}, onError: (_) {});
    return next;
  }

  Future<String?> _start(Map<String, Object?> native, Map<String, Object?> explicit) async {
    if (_sessionId != null) return _sessionId;
    if (_failed) return null;
    if (!await _auth.ensureGuest()) return null; // offline: do not mark failed, try again on the next answer
    for (final body in [native, explicit]) {
      final r = await _auth.call('POST', '/quiz-sessions', body: body);
      if (r.status == 201 && r.data is Map) {
        _sessionId = (r.data as Map)['id'] as String?;
        return _sessionId;
      }
      if (r.status == 0 || r.status >= 500) return null;
      if (r.status == 403 || r.status == 429) break; // free limit / rate limit: the explicit list would hit it too
    }
    _failed = true;
    return null;
  }

  Map<String, Object?> _native(String kind, String? lessonId, String subjectId, List<String> ids) => switch (kind) {
        'daily' => {'kind': 'daily'},
        'lesson' when lessonId != null => {'kind': 'lesson', 'lessonId': lessonId},
        _ => {'kind': 'subject', 'subjectId': subjectId, 'questionIds': ids.take(20).toList()},
      };

  /// Submits one answer. Null when the backend cannot score it right now.
  Future<ServerFeedback?> answer({
    required String kind,
    required String? lessonId,
    required String subjectId,
    required List<String> questionIds,
    required String questionId,
    required int chosenIndex,
  }) =>
      _serial(() async {
        if (_answered.contains(questionId)) return null;
        final sid = await _start(_native(kind, lessonId, subjectId, questionIds), {'kind': 'subject', 'subjectId': subjectId, 'questionIds': questionIds.take(20).toList()});
        if (sid == null) return null;
        final r = await _auth.call('POST', '/quiz-sessions/$sid/answers', body: {'questionId': questionId, 'chosenIndex': chosenIndex});
        if (r.status != 200 || r.data is! Map) {
          if (r.status == 409) _answered.add(questionId);
          return null;
        }
        _answered.add(questionId);
        final d = r.data as Map;
        return ServerFeedback(
          correct: d['correct'] == true,
          correctIndex: (d['correctIndex'] as num).toInt(),
          explanation: d['explanation'] as String? ?? '',
          refs: [for (final x in (d['refs'] as List? ?? const [])) '$x'],
          memoryTrick: d['memoryTrick'] as String?,
        );
      });

  /// Finishes the session so the backend records XP, coins and streak. Returns the backend's result map, or null.
  Future<Map<String, dynamic>?> complete() => _serial(() async {
        final sid = _sessionId;
        if (sid == null || _answered.isEmpty) return null;
        final r = await _auth.call('POST', '/quiz-sessions/$sid/complete');
        return r.status == 200 && r.data is Map ? (r.data as Map).cast<String, dynamic>() : null;
      });
}
