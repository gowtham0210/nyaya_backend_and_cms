import '../models/learning.dart';
import 'backend_auth.dart';

/// One source behind an answer, as the server lists it: [id] like `sec:bns:103`, [kind] section, mapping, judgment, ..., and a readable [label].
class ChatSource {
  const ChatSource(this.id, this.kind, this.label);
  final String id;
  final String kind;
  final String label;

  /// The chip text. Sections use the form the law library opens ("BNS Sec. 103", "Constitution Art. 21"); everything else shows its label.
  String get chip {
    final m = RegExp(r'^sec:([a-z0-9]+):([a-z0-9()]+)$').firstMatch(id);
    if (m != null) {
      final act = m.group(1)!;
      final n = m.group(2)!.toUpperCase();
      return act == 'coi' ? 'Constitution Art. $n' : '${act.toUpperCase()} Sec. $n';
    }
    return label;
  }
}

class ChatReply {
  const ChatReply({required this.id, required this.conversationId, required this.text, required this.status, required this.sources, this.remaining});
  final String id;
  final String conversationId;
  final String text;

  /// complete, partial (some parts could not be checked and were removed), refused, not_found or error.
  final String status;
  final List<ChatSource> sources;

  /// Free questions left today. Null for Pro (unlimited) or when unknown.
  final int? remaining;
}

class ChatConversation {
  const ChatConversation(this.id, this.title, this.updatedAt);
  final String id;
  final String title;
  final DateTime? updatedAt;
}

class ChatFailure {
  const ChatFailure(this.code, this.message);
  final String code;
  final String message;
}

class ChatResult {
  const ChatResult.ok(ChatReply this.reply) : failure = null;
  const ChatResult.fail(ChatFailure this.failure) : reply = null;
  final ChatReply? reply;
  final ChatFailure? failure;
}

/// Ask Senior on the backend. Never throws: a failed call comes back as a [ChatFailure] with a message that is safe to show.
class ChatApi {
  ChatApi({BackendAuth? auth}) : _authOverride = auth;
  final BackendAuth? _authOverride;
  BackendAuth get _auth => _authOverride ?? BackendAuth.instance;

  static const reportReasons = {
    'wrong_law': 'The law is wrong',
    'outdated': 'It is out of date',
    'misread_source': 'It misread the source',
    'fake_citation': 'The case or section does not exist',
    'other': 'Something else',
  };

  /// What the learner sees for each failure code. The server's own wording is never shown.
  static String messageFor(String code) => switch (code) {
        'CHAT_LIMIT' => 'You have used your free questions for today. They reset at midnight.',
        'CHAT_DISABLED' => 'Ask Senior is not available yet. Please check back soon.',
        'CHAT_BUDGET_REACHED' => 'Senior is resting for today. Please try again tomorrow.',
        'CHAT_REQUIRES_ACCOUNT' || 'NO_SESSION' || 'UNAUTHENTICATED' || 'INVALID_TOKEN' || 'SESSION_REVOKED' => 'Please sign in with your account to ask Senior.',
        'CHAT_BUSY' => 'Senior is still answering your last question.',
        'NETWORK' => 'Cannot reach the server. Check your connection and try again.',
        _ => 'Senior could not answer just now. Please try again in a moment.',
      };

  /// The server keeps `[src:...]` tags in the text so it can check every claim; the learner sees the sources as chips instead.
  static String cleanText(String s) => s.replaceAll(RegExp(r'[ \t]*\[src:[^\]\s]+\]'), '').replaceAll(RegExp(r'[ \t]+([.,;:])'), r'$1').trim();

  Future<ChatResult> ask(String question, {String? conversationId, Map<String, String>? entry, String? lang}) async {
    final r = await _auth.call('POST', '/chat/messages', body: {
      'question': question,
      'conversationId': ?conversationId,
      'entry': ?entry,
      if (lang == 'en' || lang == 'hi') 'lang': lang,
    });
    final d = r.data;
    if (r.status != 200 || d is! Map || d['message'] is! Map) return ChatResult.fail(ChatFailure(r.status == 0 ? 'NETWORK' : r.code, messageFor(r.status == 0 ? 'NETWORK' : r.code)));
    final m = (d['message'] as Map).cast<String, dynamic>();
    return ChatResult.ok(ChatReply(
      id: '${m['id']}',
      conversationId: '${d['conversationId']}',
      text: cleanText('${m['content']}'),
      status: '${m['status']}',
      sources: [for (final s in (m['sources'] as List? ?? const [])) if (s is Map) ChatSource('${s['id']}', '${s['kind']}', '${s['label']}')],
      remaining: d['remaining'] is int ? d['remaining'] as int : null,
    ));
  }

  /// A saved message from the server as the chat screen shows it. A learner's own message has no id; an answer with no sources is a notice (not reportable).
  static ChatMsg parseMessage(Map m) {
    final fromUser = m['role'] == 'user';
    final sources = [for (final s in (m['sources'] as List? ?? const [])) if (s is Map) ChatSource('${s['id']}', '${s['kind']}', '${s['label']}').chip];
    return ChatMsg(
      fromUser: fromUser,
      text: fromUser ? '${m['content']}' : cleanText('${m['content']}'),
      id: fromUser ? null : '${m['id']}',
      sources: sources,
      partial: m['status'] == 'partial',
      isNotice: !fromUser && sources.isEmpty,
      followUps: const [],
    );
  }

  /// Past conversations, newest first. Null when they could not be loaded.
  Future<List<ChatConversation>?> conversations() async {
    final r = await _auth.call('GET', '/chat/conversations?limit=50');
    final d = r.data;
    if (r.status != 200 || d is! List) return null;
    return [for (final c in d) if (c is Map) ChatConversation('${c['id']}', '${c['title'] ?? ''}', DateTime.tryParse('${c['updatedAt']}')?.toLocal())];
  }

  /// One conversation with its messages, or null.
  Future<({String id, List<ChatMsg> messages})?> conversation(String id) async {
    final r = await _auth.call('GET', '/chat/conversations/${Uri.encodeComponent(id)}');
    final d = r.data;
    if (r.status != 200 || d is! Map || d['messages'] is! List) return null;
    return (id: '${d['id']}', messages: [for (final m in d['messages'] as List) if (m is Map) parseMessage(m)]);
  }

  Future<bool> deleteConversation(String id) async => (await _auth.call('DELETE', '/chat/conversations/${Uri.encodeComponent(id)}')).status == 200;

  /// Questions left today (null for Pro or when it cannot be read).
  Future<int?> remaining() async {
    final r = await _auth.call('GET', '/chat/status');
    final d = r.data;
    return r.status == 200 && d is Map && d['remaining'] is int ? d['remaining'] as int : null;
  }

  Future<bool> report(String messageId, String reason, {String note = ''}) async {
    if (!reportReasons.containsKey(reason)) return false;
    final r = await _auth.call('POST', '/chat/messages/$messageId/report', body: {'reason': reason, if (note.isNotEmpty) 'note': note});
    return r.status == 201 || r.status == 200;
  }

  /// Deletes every Ask Senior conversation of this learner (India DPDP: delete on request).
  Future<bool> deleteAll() async => (await _auth.call('DELETE', '/chat/conversations')).status == 200;
}
