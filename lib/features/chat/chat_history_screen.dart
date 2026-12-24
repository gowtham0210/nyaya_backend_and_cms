import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/pressable.dart';
import '../../data/remote/chat_api.dart';
import '../../state/chat_state.dart';

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String dayLabel(DateTime? d) => d == null ? '' : '${d.day} ${_months[d.month - 1]} ${d.year}';

/// Past conversations with Senior, newest first. Tap one to continue it; the bin deletes it from the server.
class ChatHistoryScreen extends ConsumerStatefulWidget {
  const ChatHistoryScreen({super.key});

  @override
  ConsumerState<ChatHistoryScreen> createState() => _ChatHistoryState();
}

class _ChatHistoryState extends ConsumerState<ChatHistoryScreen> {
  List<ChatConversation>? _items;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _failed = false);
    final r = await ref.read(chatApiProvider).conversations();
    if (!mounted) return;
    setState(() {
      _items = r ?? _items;
      _failed = r == null;
    });
  }

  Future<void> _open(ChatConversation c) async {
    final ok = await ref.read(chatProvider.notifier).openConversation(c.id);
    if (!mounted) return;
    if (ok) {
      context.pop();
    } else {
      showToast(context, 'Could not open this chat. Try again', icon: 'error');
    }
  }

  Future<void> _delete(ChatConversation c) async {
    final yes = await confirmDialog(context, title: 'Delete this chat?', message: 'It is deleted from our servers and cannot be recovered.', confirm: 'Delete', danger: true);
    if (!yes || !mounted) return;
    final ok = await ref.read(chatProvider.notifier).deleteConversation(c.id);
    if (!mounted) return;
    if (ok) {
      setState(() => _items = [for (final x in _items ?? const <ChatConversation>[]) if (x.id != c.id) x]);
    } else {
      showToast(context, 'Could not delete it. Try again', icon: 'error');
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final items = _items;
    return Scaffold(
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 6, 16, 6),
              child: Row(children: [
                RoundIconButton('arrow_back', label: 'Back', color: p.ink, onTap: () => context.pop()),
                const SizedBox(width: 6),
                Expanded(child: Text('Your chats with Senior', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(18, color: p.ink))),
              ]),
            ),
            Expanded(
              child: items == null && !_failed
                  ? const Center(child: CircularProgressIndicator())
                  : _failed && items == null
                      ? Center(
                          child: Padding(
                            padding: const EdgeInsets.all(24),
                            child: Column(mainAxisSize: MainAxisSize.min, children: [
                              Text('Could not load your chats. Check your connection and sign-in.', textAlign: TextAlign.center, style: AppText.body(15, color: p.muted)),
                              const SizedBox(height: 12),
                              Pressable(onTap: _load, child: Text('Try again', style: AppText.body(15, color: p.primaryText, w: FontWeight.w700))),
                            ]),
                          ),
                        )
                      : items!.isEmpty
                          ? Center(child: Text('No chats yet. Ask Senior something.', style: AppText.body(15, color: p.muted)))
                          : ListView.separated(
                              padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                              itemCount: items.length,
                              separatorBuilder: (_, _) => Divider(height: 1, color: p.divider),
                              itemBuilder: (_, i) {
                                final c = items[i];
                                return Row(children: [
                                  Expanded(
                                    child: Pressable(
                                      onTap: () => _open(c),
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(vertical: 14),
                                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                          Text(c.title.isEmpty ? 'Chat' : c.title, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.body(15, color: p.ink, w: FontWeight.w600)),
                                          const SizedBox(height: 2),
                                          Text(dayLabel(c.updatedAt), style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                                        ]),
                                      ),
                                    ),
                                  ),
                                  RoundIconButton('delete', label: 'Delete chat', color: p.muted, onTap: () => _delete(c)),
                                ]);
                              },
                            ),
            ),
          ],
        ),
      ),
    );
  }
}
