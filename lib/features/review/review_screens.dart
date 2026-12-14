import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import '../chat/chat_widgets.dart';

class ReviewItem {
  const ReviewItem(this.mistake, this.variant);
  final Question mistake;
  final Question variant;
}

class ReviewState {
  const ReviewState({this.items = const [], this.index = 0, this.selected, this.checked = false, this.fixed = const []});
  final List<ReviewItem> items;
  final int index;
  final int? selected;
  final bool checked;

  /// One entry per answered item.
  final List<bool> fixed;

  ReviewItem? get current => index < items.length ? items[index] : null;
  bool get done => index >= items.length;
  int get fixedCount => fixed.where((e) => e).length;

  ReviewState copyWith({int? index, int? Function()? selected, bool? checked, List<bool>? fixed}) =>
      ReviewState(items: items, index: index ?? this.index, selected: selected == null ? this.selected : selected(), checked: checked ?? this.checked, fixed: fixed ?? this.fixed);
}

class ReviewController extends Notifier<ReviewState> {
  @override
  ReviewState build() => const ReviewState();

  void start({int max = 3}) {
    final c = ref.read(contentProvider);
    final prog = ref.read(progressProvider);
    final open = [for (final m in prog.mistakes) if (m.status != 'fixed') m];
    final items = <ReviewItem>[];
    for (final m in open.take(max)) {
      final q = c.question(m.questionId);
      if (q != null && q.hasAnswer) items.add(ReviewItem(q, c.similarTo(q)));
    }
    state = ReviewState(items: items);
  }

  void select(int i) {
    if (state.checked) return;
    state = state.copyWith(selected: () => i);
  }

  void check() {
    final cur = state.current;
    if (cur == null || state.selected == null || state.checked) return;
    final ok = state.selected == cur.variant.answer;
    state = state.copyWith(checked: true, fixed: [...state.fixed, ok]);
    final prog = ref.read(progressProvider.notifier);
    prog.setMistakeStatus(cur.mistake.id, ok ? 'fixed' : 'needsWork');
    if (ok) ref.read(userProvider.notifier).applyProgress(xp: 5, weeklyXp: 5);
  }

  void next() => state = state.copyWith(index: state.index + 1, selected: () => null, checked: false);
}

final reviewProvider = NotifierProvider<ReviewController, ReviewState>(ReviewController.new);

/// 1 · Review intro.
class ReviewIntroScreen extends ConsumerStatefulWidget {
  const ReviewIntroScreen({super.key});

  @override
  ConsumerState<ReviewIntroScreen> createState() => _ReviewIntroState();
}

class _ReviewIntroState extends ConsumerState<ReviewIntroScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(reviewProvider.notifier).start());
  }

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(reviewProvider);
    final p = context.p;
    final n = s.items.length;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Align(alignment: Alignment.centerLeft, child: Padding(padding: const EdgeInsets.only(left: 4, top: 8), child: RoundIconButton('close', color: p.muted, label: 'Close', onTap: () => context.pop()))),
            Expanded(
              child: n == 0
                  ? EmptyState(title: 'Nothing to fix', message: 'Your Mistakes notebook is clear. Nice work!', asset: Img.owlCelebrate, action: 'Back', onAction: () => context.pop())
                  : SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
                      child: Column(
                        children: [
                          const Pic(Img.owlThink, size: 150),
                          Text("Let's fix $n mistake${n == 1 ? '' : 's'}", textAlign: TextAlign.center, style: AppText.display(color: p.ink).copyWith(fontSize: 28)),
                          const SizedBox(height: 6),
                          Text("About $n minutes. No timer. You'll get a fresh question on each rule, not the same one again.", textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
                          const SizedBox(height: 18),
                          AppCard(
                            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                            child: Column(children: [
                              for (final (i, it) in s.items.indexed) ...[
                                if (i > 0) Divider(color: p.divider),
                                Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 12),
                                  child: Row(children: [
                                    const StatusDot(AppColors.wrong),
                                    const SizedBox(width: 12),
                                    Expanded(child: Text(it.mistake.topic, style: AppText.body(15, w: FontWeight.w600, color: p.ink))),
                                    Text(it.mistake.refs.isEmpty ? '' : it.mistake.refs.first.replaceAll('Constitution ', ''), style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                                  ]),
                                ),
                              ],
                            ]),
                          ),
                          const SizedBox(height: 14),
                          const Row(children: [
                            Expanded(child: StatTile(value: '+5 XP', label: 'for each fix')),
                            SizedBox(width: 10),
                            Expanded(child: StatTile(value: '3 days', label: 'until a fix is checked')),
                          ]),
                        ],
                      ),
                    ),
            ),
            if (n > 0) Padding(padding: const EdgeInsets.fromLTRB(20, 4, 20, 16), child: AppButton('Start review', onPressed: () => context.pushReplacement(R.reviewSession))),
          ],
        ),
      ),
    );
  }
}

/// 2-4 · Review question with Fixed / Still tricky feedback.
class ReviewSessionScreen extends ConsumerWidget {
  const ReviewSessionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(reviewProvider);
    final p = context.p;
    final ctl = ref.read(reviewProvider.notifier);
    if (s.items.isEmpty) {
      return Scaffold(body: EmptyState(title: 'No review in progress', action: 'Back', onAction: () => context.go(R.home)));
    }
    if (s.done) {
      WidgetsBinding.instance.addPostFrameCallback((_) => context.pushReplacement(R.reviewSummary));
      return const Scaffold();
    }
    final it = s.current!;
    final q = it.variant;
    final ok = s.checked && s.selected == q.answer;
    OptionState st(int i) {
      if (!s.checked) return s.selected == i ? OptionState.selected : OptionState.idle;
      if (i == q.answer) return OptionState.correct;
      if (i == s.selected) return OptionState.wrong;
      return OptionState.dim;
    }

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 12, 20, 0),
              child: Row(children: [
                RoundIconButton('close', size: 26, label: 'Close', onTap: () => context.pop()),
                Expanded(child: Row(children: [for (var i = 0; i < s.items.length; i++) Expanded(child: Container(margin: const EdgeInsets.symmetric(horizontal: 3), height: 6, decoration: BoxDecoration(color: i < s.index || (i == s.index && s.checked) ? AppColors.primary : p.border, borderRadius: BorderRadius.circular(3))))])),
                const SizedBox(width: 10),
                Text('${s.index + 1}/${s.items.length}', style: AppText.body(14, w: FontWeight.w600, color: p.muted)),
              ]),
            ),
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${q.refs.isNotEmpty ? q.refs.first.split(' ').take(3).join(' ') : 'Review'} · ${q.topic} · new question', style: AppText.small(color: p.muted)),
                    const SizedBox(height: 6),
                    Row(children: [Sym('history', size: 16, color: p.muted), const SizedBox(width: 6), Expanded(child: Text('You missed: ${it.mistake.topic}', style: AppText.small(color: p.muted)))]),
                    const SizedBox(height: 12),
                    Text(q.stem, style: AppText.heading(20, w: FontWeight.w700, color: p.ink, height: 1.4)),
                    const SizedBox(height: 18),
                    for (var i = 0; i < q.options.length; i++) ...[
                      OptionTile(letter: String.fromCharCode(65 + i), text: q.options[i], state: st(i), onTap: s.checked ? null : () => ctl.select(i)),
                      const SizedBox(height: 10),
                    ],
                  ],
                ),
              ),
            ),
            if (!s.checked)
              Padding(padding: const EdgeInsets.fromLTRB(20, 4, 20, 16), child: AppButton('Check answer', onPressed: s.selected == null ? null : ctl.check))
            else
              Container(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
                decoration: BoxDecoration(
                  color: ok ? (p.dark ? const Color(0xFF14382C) : AppColors.mintWash) : (p.dark ? const Color(0xFF3A1F27) : AppColors.coralWash),
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      if (ok) Container(width: 40, height: 40, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 24, color: Colors.white)) else const ClipOval(child: Pic(Img.owlAvatar, size: 44)),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(ok ? 'Fixed!' : 'Still tricky', style: AppText.heading(22, color: ok ? AppColors.mintTextDark : p.ink)),
                          Text(ok ? '+5 XP · back once more in 3 days to check it stuck' : 'No problem. It comes back in tomorrow\'s daily quiz.', style: AppText.small(color: p.muted, w: FontWeight.w500)),
                        ]),
                      ),
                    ]),
                    const SizedBox(height: 10),
                    Text(q.explanation, style: AppText.body(14, color: p.ink, height: 1.5)),
                    if (q.refs.isNotEmpty) ...[const SizedBox(height: 10), RefChips(q.refs, onTap: (r) => openReference(context, ref, r))],
                    const SizedBox(height: 14),
                    Row(children: [
                      if (!ok) ...[
                        Expanded(child: AppButton('Explain again', kind: BtnKind.outline, icon: 'chat', onPressed: () => showAskSeniorSheet(context, ref, q))),
                        const SizedBox(width: 10),
                      ],
                      Expanded(child: AppButton(s.index + 1 >= s.items.length ? 'See summary' : 'Next mistake', kind: BtnKind.dark, onPressed: ctl.next)),
                    ]),
                  ],
                ),
              ).animate().slideY(begin: 0.25, duration: 250.ms, curve: Curves.easeOutCubic),
          ],
        ),
      ),
    );
  }
}

/// 5 · Summary.
class ReviewSummaryScreen extends ConsumerWidget {
  const ReviewSummaryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(reviewProvider);
    final prog = ref.watch(progressProvider);
    final p = context.p;
    final fixed = s.fixedCount;
    final left = s.items.length - fixed;
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Expanded(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 24, 20, 12),
                child: Column(
                  children: [
                    const Pic(Img.reviewMistakes, size: 110).animate().scale(curve: Curves.easeOutBack, duration: 450.ms),
                    Text('$fixed fixed${left > 0 ? ', $left to go' : ''}', style: AppText.display(color: p.ink).copyWith(fontSize: 28)),
                    const SizedBox(height: 4),
                    Text(left > 0 ? 'Nice work. The tricky one will show up again tomorrow.' : 'Every mistake fixed. Great recall!', textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
                    const SizedBox(height: 18),
                    Row(children: [
                      Expanded(child: StatTile(value: '+${fixed * 5}', label: 'XP earned')),
                      const SizedBox(width: 10),
                      Expanded(child: StatTile(value: '${prog.toReview}', label: 'left in notebook')),
                    ]),
                    const SizedBox(height: 14),
                    AppCard(
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                      child: Column(children: [
                        for (final (i, it) in s.items.indexed) ...[
                          if (i > 0) Divider(color: p.divider),
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Row(children: [
                              i < s.fixed.length && s.fixed[i] ? Container(width: 24, height: 24, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 16, color: Colors.white)) : const StatusDot(AppColors.primary, size: 12),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                  Text(it.mistake.topic, style: AppText.body(15, w: FontWeight.w600, color: p.ink)),
                                  Text(i < s.fixed.length && s.fixed[i] ? 'Fixed · checking in 3 days' : 'Still tricky · back tomorrow', style: AppText.caption(color: i < s.fixed.length && s.fixed[i] ? AppColors.mintText : p.primary, w: FontWeight.w600)),
                                ]),
                              ),
                            ]),
                          ),
                        ],
                      ]),
                    ),
                  ],
                ),
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 14),
              child: Column(children: [
                AppButton('Done', onPressed: () => context.go(R.home)),
                TextLink('Open Mistakes notebook', onTap: () => context.pushReplacement(R.mistakes)),
              ]),
            ),
          ],
        ),
      ),
    );
  }
}
