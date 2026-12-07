import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/mock/mock_exams.dart';
import '../data/models/learning.dart';

class ChatState {
  const ChatState({this.messages = const [], this.typing = false, this.contextLabel});
  final List<ChatMsg> messages;
  final bool typing;

  /// e.g. "About question 3 · Murder vs culpable homicide"
  final String? contextLabel;
}

/// Ask Senior. Replies come from a local keyword responder (no AI service).
class ChatController extends Notifier<ChatState> {
  Timer? _timer;

  @override
  ChatState build() {
    ref.onDispose(() => _timer?.cancel());
    return const ChatState(messages: [
      ChatMsg(
        fromUser: false,
        text: 'Hi! I am Senior. Ask me about a section, an Article or a case. I answer from the Bare Acts and judgments, and I show my sources.',
        followUps: ['Explain Article 21', 'What replaced IPC 420?', 'What is anticipatory bail?'],
      ),
    ]);
  }

  void seed(String question, String context, {String? firstUserMessage}) {
    state = ChatState(contextLabel: context, messages: const []);
    if (firstUserMessage != null) send(firstUserMessage);
  }

  void send(String text) {
    final t = text.trim();
    if (t.isEmpty) return;
    state = ChatState(messages: [...state.messages, ChatMsg(fromUser: true, text: t)], typing: true, contextLabel: state.contextLabel);
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 900), () {
      final reply = SeniorBrain.reply(t);
      state = ChatState(messages: [...state.messages, reply], contextLabel: state.contextLabel);
    });
  }

  /// Reply used from the quiz "Why? Ask Senior" sheet, tied to a question.
  void explainQuestion(Question q, String? userPrompt) {
    final prompt = userPrompt ?? 'Why is the answer "${q.options[q.answer]}"?';
    state = ChatState(
      contextLabel: 'About question · ${q.topic}',
      messages: [ChatMsg(fromUser: true, text: prompt)],
      typing: true,
    );
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 800), () {
      state = ChatState(
        contextLabel: state.contextLabel,
        messages: [
          ...state.messages,
          ChatMsg(
            fromUser: false,
            text: q.explanation,
            sources: q.refs,
            followUps: const ['Quiz me on this', 'Explain simpler', 'हिंदी में'],
          ),
        ],
      );
    });
  }

  void reset() {
    _timer?.cancel();
    state = build();
  }
}

final chatProvider = NotifierProvider<ChatController, ChatState>(ChatController.new);
