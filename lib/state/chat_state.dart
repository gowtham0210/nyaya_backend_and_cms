import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/models/learning.dart';
import '../data/remote/chat_api.dart';

class ChatState {
  const ChatState({this.messages = const [], this.typing = false, this.contextLabel, this.conversationId, this.entry, this.remaining});
  final List<ChatMsg> messages;
  final bool typing;

  /// e.g. "About question 3 · Murder vs culpable homicide"
  final String? contextLabel;

  /// The server's conversation, so follow-ups continue it. Null until the first answer.
  final String? conversationId;

  /// Where the learner asked from (`{type: 'quiz', id: ...}`), so Senior can read what they are looking at.
  final Map<String, String>? entry;

  /// Free questions left today. Null for Pro or when unknown.
  final int? remaining;

  ChatState copyWith({List<ChatMsg>? messages, bool? typing, String? conversationId, int? remaining}) => ChatState(
        messages: messages ?? this.messages,
        typing: typing ?? this.typing,
        contextLabel: contextLabel,
        conversationId: conversationId ?? this.conversationId,
        entry: entry,
        remaining: remaining ?? this.remaining,
      );
}

final chatApiProvider = Provider<ChatApi>((ref) => ChatApi());

const _greeting = ChatMsg(
  fromUser: false,
  isNotice: true,
  text: 'Hi! I am Senior. Ask me about a section, an Article or a case. I answer only from the Bare Acts and judgments in my library, and I show my sources. If I cannot find something, I will say so.',
  followUps: ['Explain Article 21', 'What replaced IPC 302?', 'Explain Section 103 of the BNS'],
);

/// Ask Senior. Every answer comes from the backend, which looks the law up in the approved library and checks the answer before it is sent.
/// The app never writes legal text of its own.
class ChatController extends Notifier<ChatState> {
  @override
  ChatState build() => const ChatState(messages: [_greeting]);

  void seed(String question, String context, {String? firstUserMessage, String? lang}) {
    state = ChatState(contextLabel: context, messages: const [], remaining: state.remaining);
    if (firstUserMessage != null) send(firstUserMessage, lang: lang);
  }

  /// Asks Senior. One question at a time: a second tap while an answer is coming is ignored.
  Future<void> send(String text, {String? lang}) async {
    final t = text.trim();
    if (t.isEmpty || state.typing) return;
    state = state.copyWith(messages: [...state.messages, ChatMsg(fromUser: true, text: t)], typing: true);
    final result = await ref.read(chatApiProvider).ask(t, conversationId: state.conversationId, entry: state.entry, lang: lang);
    if (!ref.mounted) return;
    final reply = result.reply;
    if (reply == null) {
      final f = result.failure!;
      state = state.copyWith(
        typing: false,
        messages: [...state.messages, ChatMsg(fromUser: false, isNotice: true, text: f.message, followUps: f.code == 'NETWORK' || f.code == 'CHAT_FAILED' ? ['Try again: $t'] : const [])],
      );
      return;
    }
    state = state.copyWith(
      typing: false,
      conversationId: reply.conversationId,
      remaining: reply.remaining,
      messages: [
        ...state.messages,
        ChatMsg(
          fromUser: false,
          id: reply.id,
          text: reply.text,
          sources: [for (final s in reply.sources) s.chip],
          partial: reply.status == 'partial',
          isNotice: reply.sources.isEmpty,
          followUps: reply.sources.isEmpty ? const [] : const ['Quiz me on this', 'Explain simpler'],
        ),
      ],
    );
  }

  /// "Why? Ask Senior" on a quiz question. The explanation shown first is the one written for the question in the content library;
  /// follow-ups go to Senior with the question as context.
  void explainQuestion(Question q, String? userPrompt) {
    final prompt = userPrompt ?? 'Why is the answer "${q.options[q.answer]}"?';
    state = ChatState(
      contextLabel: 'About question · ${q.topic}',
      entry: {'type': 'quiz', 'id': q.id},
      remaining: state.remaining,
      messages: [
        ChatMsg(fromUser: true, text: prompt),
        ChatMsg(fromUser: false, text: q.explanation, sources: q.refs, followUps: const ['Explain simpler', 'Quiz me on this']),
      ],
    );
  }

  Future<void> refreshRemaining() async {
    final n = await ref.read(chatApiProvider).remaining();
    if (n != null && ref.mounted) state = state.copyWith(remaining: n);
  }

  /// Reports an answer to the review queue. Returns false when it could not be sent.
  Future<bool> report(String messageId, String reason) => ref.read(chatApiProvider).report(messageId, reason);

  /// Opens a saved conversation so the learner can read it and carry on. False when it could not be loaded.
  Future<bool> openConversation(String id) async {
    final c = await ref.read(chatApiProvider).conversation(id);
    if (c == null || !ref.mounted) return false;
    state = ChatState(messages: c.messages, conversationId: c.id, remaining: state.remaining);
    return true;
  }

  /// Deletes one conversation on the server; if it is the one on screen, the chat starts fresh.
  Future<bool> deleteConversation(String id) async {
    final ok = await ref.read(chatApiProvider).deleteConversation(id);
    if (ok && ref.mounted && state.conversationId == id) reset();
    return ok;
  }

  /// Deletes every Ask Senior conversation of this learner on the server, then clears the chat on screen. False when the server could not be reached.
  Future<bool> deleteAll() async {
    final ok = await ref.read(chatApiProvider).deleteAll();
    if (ok && ref.mounted) reset();
    return ok;
  }

  void reset() => state = ChatState(messages: const [_greeting], remaining: state.remaining);
}

final chatProvider = NotifierProvider<ChatController, ChatState>(ChatController.new);
