import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../data/remote/chat_api.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/chat_state.dart';
import '../quiz/quiz_plans.dart';
import '../../state/app_state.dart';

/// Scrollable conversation with Senior (bubbles, source chips, follow-ups).
class ChatThread extends ConsumerStatefulWidget {
  const ChatThread({super.key, this.padding = const EdgeInsets.fromLTRB(16, 8, 16, 8)});
  final EdgeInsets padding;

  @override
  ConsumerState<ChatThread> createState() => _ChatThreadState();
}

class _ChatThreadState extends ConsumerState<ChatThread> {
  final scroll = ScrollController();

  @override
  void dispose() {
    scroll.dispose();
    super.dispose();
  }

  void _toBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (scroll.hasClients) scroll.animateTo(scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    });
  }

  @override
  Widget build(BuildContext context) {
    final chat = ref.watch(chatProvider);
    ref.listen(chatProvider, (_, _) => _toBottom());
    final p = context.p;
    return ListView(
      controller: scroll,
      padding: widget.padding,
      children: [
        if (chat.contextLabel != null)
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Sym('quiz', size: 14, color: p.muted),
                const SizedBox(width: 6),
                Flexible(child: Text(chat.contextLabel!, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted))),
              ]),
            ),
          ),
        for (final (i, m) in chat.messages.indexed)
          _Bubble(
            msg: m,
            isLast: i == chat.messages.length - 1 && !chat.typing,
            onFollowUp: (t) => ref.read(chatProvider.notifier).send(t.startsWith('Try again: ') ? t.substring(11) : t, lang: AppLang.of(context)),
          ),
        if (chat.typing) const _Typing(),
      ],
    );
  }
}

class _Typing extends StatelessWidget {
  const _Typing();
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 8),
      child: Row(
        children: [
          const ClipOval(child: Pic(Img.owlAvatar, size: 28)),
          const SizedBox(width: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: p.border)),
            child: Text('Senior is checking the Bare Act…', style: AppText.small(color: p.muted)),
          ),
        ],
      ),
    );
  }
}

class _Bubble extends ConsumerWidget {
  const _Bubble({required this.msg, required this.isLast, required this.onFollowUp});
  final ChatMsg msg;
  final bool isLast;
  final ValueChanged<String> onFollowUp;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    if (msg.fromUser) {
      return Align(
        alignment: Alignment.centerRight,
        child: Container(
          margin: const EdgeInsets.only(bottom: 12, left: 48),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: const BoxDecoration(
            color: AppColors.primary,
            borderRadius: BorderRadius.only(topLeft: Radius.circular(18), topRight: Radius.circular(18), bottomLeft: Radius.circular(18), bottomRight: Radius.circular(5)),
          ),
          child: Text(msg.text, style: AppText.body(15, color: Colors.white, height: 1.4)),
        ),
      );
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const ClipOval(child: Pic(Img.owlAvatar, size: 28)),
          const SizedBox(width: 8),
          Flexible(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(color: p.surface, borderRadius: const BorderRadius.only(topLeft: Radius.circular(5), topRight: Radius.circular(18), bottomLeft: Radius.circular(18), bottomRight: Radius.circular(18)), border: Border.all(color: p.border)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(msg.text, style: AppText.body(15, color: msg.isNotice ? p.muted : p.ink, height: 1.5)),
                      if (msg.partial) ...[
                        const SizedBox(height: 8),
                        Text('Parts of this answer could not be checked against my sources, so I left them out.', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                      ],
                      if (msg.sources.isNotEmpty) ...[
                        const SizedBox(height: 10),
                        Text('SOURCES', style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.8)),
                        const SizedBox(height: 6),
                        RefChips(msg.sources, onTap: (r) => openReference(context, ref, r)),
                      ],
                      if (msg.id != null && !msg.isNotice) ...[
                        const SizedBox(height: 8),
                        Row(
                          children: [
                            RoundIconButtonSmall('thumb_up', () => showToast(context, 'Thanks for the feedback', icon: 'thumb_up')),
                            RoundIconButtonSmall('thumb_down', () => _reportSheet(context, ref, msg.id!)),
                            const Spacer(),
                            Pressable(onTap: () => _reportSheet(context, ref, msg.id!), child: Row(children: [Sym('flag', size: 16, color: p.muted), const SizedBox(width: 4), Text('Report answer', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
                if (isLast && msg.followUps.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final f in msg.followUps)
                        Pressable(
                          onTap: () {
                            if (f.startsWith('Quiz me')) {
                              final c = ref.read(contentProvider);
                              launchQuiz(context, ref, QuizPlans.mixed(c, count: 5, title: 'Quiz from Senior'));
                            } else {
                              onFollowUp(f);
                            }
                          },
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.outline)),
                            child: Text(f, style: AppText.caption(color: p.primaryText, w: FontWeight.w700)),
                          ),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class RoundIconButtonSmall extends StatelessWidget {
  const RoundIconButtonSmall(this.icon, this.onTap, {super.key});
  final String icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Pressable(
        onTap: onTap,
        semanticLabel: icon,
        child: SizedBox(width: 36, height: 36, child: Center(child: Sym(icon, size: 18, color: context.p.muted))),
      );
}

/// Input row with mic and send.
class ChatInput extends ConsumerStatefulWidget {
  const ChatInput({super.key, this.hint = 'Ask a follow-up'});
  final String hint;

  @override
  ConsumerState<ChatInput> createState() => _ChatInputState();
}

class _ChatInputState extends ConsumerState<ChatInput> {
  final ctrl = TextEditingController();

  @override
  void dispose() {
    ctrl.dispose();
    super.dispose();
  }

  void _send() {
    final t = ctrl.text.trim();
    if (t.isEmpty) return;
    ref.read(chatProvider.notifier).send(t, lang: AppLang.of(context));
    ctrl.clear();
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final left = ref.watch(chatProvider.select((c) => c.remaining));
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text('Senior can make mistakes. Check the sources. Not legal advice.${left == null ? '' : ' · $left free question${left == 1 ? '' : 's'} left today'}', textAlign: TextAlign.center, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
        ),
        Row(
          children: [
            Expanded(
              child: Container(
                height: 52,
                padding: const EdgeInsets.only(left: 16, right: 4),
                decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(999), border: Border.all(color: p.border, width: 1.5)),
                child: Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: ctrl,
                        textInputAction: TextInputAction.send,
                        onChanged: (_) => setState(() {}),
                        onSubmitted: (_) => _send(),
                        cursorColor: p.primary,
                        style: AppText.body(15, color: p.ink),
                        decoration: InputDecoration(border: InputBorder.none, isDense: true, hintText: widget.hint, hintStyle: AppText.body(15, color: p.iconMuted)),
                      ),
                    ),
                    RoundIconButton('mic', label: 'Voice input', color: p.primary, onTap: () => showToast(context, 'Voice input is not available in this build', icon: 'mic')),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 8),
            Pressable(
              onTap: ctrl.text.trim().isEmpty ? null : _send,
              semanticLabel: 'Send',
              child: Container(
                width: 52,
                height: 52,
                decoration: BoxDecoration(color: ctrl.text.trim().isEmpty ? p.outline : AppColors.primary, shape: BoxShape.circle),
                child: const Sym('arrow_upward', size: 24, color: Colors.white),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

/// Full-screen Ask Senior.
class AskSeniorScreen extends ConsumerStatefulWidget {
  const AskSeniorScreen({super.key, this.initial});
  final String? initial;

  @override
  ConsumerState<AskSeniorScreen> createState() => _AskSeniorState();
}

class _AskSeniorState extends ConsumerState<AskSeniorScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (!mounted) return;
      ref.read(chatProvider.notifier).reset();
      ref.read(chatProvider.notifier).refreshRemaining();
      if (widget.initial != null) ref.read(chatProvider.notifier).send(widget.initial!, lang: AppLang.of(context));
    });
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 6, 8, 6),
              child: Row(
                children: [
                  RoundIconButton('arrow_back', label: 'Back', color: p.ink, onTap: () => context.pop()),
                  const ClipOval(child: Pic(Img.owlAvatar, size: 40)),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Senior', style: AppText.heading(18, color: p.ink)),
                        Text('Answers from Bare Acts and judgments', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                      ],
                    ),
                  ),
                  RoundIconButton('history', label: 'Your chats', color: p.muted, onTap: () => context.push(R.askHistory)),
                  RoundIconButton('refresh', label: 'New chat', color: p.muted, onTap: () => ref.read(chatProvider.notifier).reset()),
                ],
              ),
            ),
            const Expanded(child: ChatThread()),
            Container(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 14),
              decoration: BoxDecoration(color: p.bg, border: Border(top: BorderSide(color: p.divider))),
              child: const ChatInput(hint: 'Ask about a section, Article or case'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Asks why an answer is wrong and sends the report to the review queue.
void _reportSheet(BuildContext context, WidgetRef ref, String messageId) {
  showAppSheet<void>(
    context,
    builder: (ctx) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('What is wrong with this answer?', style: AppText.heading(18, color: ctx.p.ink)),
          const SizedBox(height: 10),
          for (final e in ChatApi.reportReasons.entries)
            Pressable(
              onTap: () async {
                Navigator.of(ctx).pop();
                final ok = await ref.read(chatProvider.notifier).report(messageId, e.key);
                if (context.mounted) showToast(context, ok ? 'Thanks. We will review this answer' : 'Could not send the report. Try again', icon: ok ? 'flag' : 'error');
              },
              child: Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text(e.value, style: AppText.body(15, color: ctx.p.ink))),
            ),
        ],
      ),
    ),
  );
}

/// Bottom sheet used by the quiz "Why? Ask Senior" button.
void showAskSeniorSheet(BuildContext context, WidgetRef ref, Question q) {
  ref.read(chatProvider.notifier).explainQuestion(q, null);
  showAppSheet<void>(
    context,
    builder: (ctx) => AnimatedPadding(
      duration: const Duration(milliseconds: 100),
      padding: EdgeInsets.only(bottom: MediaQuery.of(ctx).viewInsets.bottom),
      child: SizedBox(
      height: MediaQuery.of(ctx).size.height * 0.82,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 8, 4),
            child: Row(
              children: [
                const ClipOval(child: Pic(Img.owlAvatar, size: 40)),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Senior', style: AppText.heading(18, color: ctx.p.ink)),
                      Text('Answers from Bare Acts and judgments', style: AppText.caption(color: ctx.p.muted, w: FontWeight.w500)),
                    ],
                  ),
                ),
                RoundIconButton('close', label: 'Close', onTap: () => Navigator.pop(ctx)),
              ],
            ),
          ),
          const Expanded(child: ChatThread()),
          const Padding(padding: EdgeInsets.fromLTRB(16, 4, 16, 14), child: ChatInput()),
        ],
      ),
    )),
  );
}
