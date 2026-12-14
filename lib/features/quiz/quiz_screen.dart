import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/motion/motion.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/quiz_state.dart';
import '../chat/chat_widgets.dart';

class QuizScreen extends ConsumerStatefulWidget {
  const QuizScreen({super.key});

  @override
  ConsumerState<QuizScreen> createState() => _QuizScreenState();
}

class _QuizScreenState extends ConsumerState<QuizScreen> {
  Future<void> _quit() async {
    final s = ref.read(quizProvider);
    final back = s?.config.backRoute ?? R.home;
    final ok = await confirmDialog(
      context,
      title: 'Quit this quiz?',
      message: 'Your progress in this quiz will be lost.',
      confirm: 'Quit',
      cancel: 'Keep going',
      danger: true,
    );
    if (!ok || !mounted) return;
    ref.read(quizProvider.notifier).clear();
    if (context.canPop()) {
      context.pop();
    } else {
      context.go(back);
    }
  }

  void _report() {
    final q = ref.read(quizProvider.notifier).current;
    if (q == null) return;
    showAppSheet<void>(
      context,
      builder: (ctx) {
        String? reason;
        return StatefulBuilder(
          builder: (ctx, setS) => Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Report a problem', style: AppText.h2(color: ctx.p.ink)),
                const SizedBox(height: 4),
                Text('What is wrong with this question?', style: AppText.small(color: ctx.p.muted, w: FontWeight.w400)),
                const SizedBox(height: 12),
                for (final r in const ['The answer is wrong', 'The explanation is unclear', 'The section reference is wrong', 'Typo or formatting', 'Something else'])
                  Pressable(
                    onTap: () => setS(() => reason = r),
                    child: Container(
                      height: 48,
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      decoration: BoxDecoration(color: reason == r ? ctx.p.primaryTintLight : ctx.p.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: reason == r ? ctx.p.primary : ctx.p.border, width: reason == r ? 2 : 1.5)),
                      child: Row(children: [Expanded(child: Text(r, style: AppText.body(15, w: FontWeight.w500, color: ctx.p.ink))), if (reason == r) Sym('check', size: 20, color: ctx.p.primary)]),
                    ),
                  ),
                const SizedBox(height: 8),
                AppButton('Send report', onPressed: reason == null
                    ? null
                    : () {
                        Navigator.pop(ctx);
                        showToast(context, 'Thanks. Our editors will review it', icon: 'flag');
                      }),
              ],
            ),
          ),
        );
      },
    );
  }

  void _afterNext() {
    final s = ref.read(quizProvider);
    if (s == null) return;
    if (s.finished) {
      if (s.config.kind == QuizKind.warmup) {
        context.pushReplacement(R.firstWin);
      } else {
        context.pushReplacement(R.quizResult);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(quizProvider.select((q) => q?.notice), (prev, now) {
      if (now != null && now != prev) showToast(context, now, icon: 'warning');
    });
    ref.listen(quizProvider.select((q) => q?.checked ?? false), (prev, now) {
      final st = ref.read(quizProvider);
      if (now && prev != true && st != null && st.records.isNotEmpty) playFx(ref, st.records.last.correct ? Fx.success : Fx.error);
    });
    final s = ref.watch(quizProvider);
    final p = context.p;
    if (s == null || s.finished) {
      return Scaffold(
        body: EmptyState(title: 'No quiz in progress', message: 'Start a quiz from Home or Practice.', action: 'Go to Home', onAction: () => context.go(R.home)),
      );
    }
    final ctl = ref.read(quizProvider.notifier);
    final c = ref.watch(contentProvider);
    final q = ctl.current!;
    final passage = c.passage(q.passageId);
    final last = s.records.isNotEmpty && s.checked ? s.records.last : null;
    final ok = last?.correct ?? false;

    OptionState stateOf(int i) {
      if (!s.checked) return s.selected == i ? OptionState.selected : OptionState.idle;
      if (i == s.answerOf(q)) return OptionState.correct;
      if (i == s.selected) return OptionState.wrong;
      return OptionState.dim;
    }

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _quit();
      },
      child: Scaffold(
        body: SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 12, 8, 0),
                child: Row(
                  children: [
                    RoundIconButton('close', size: 26, label: 'Quit quiz', onTap: _quit),
                    Expanded(child: BarProgress(value: (s.index + (s.checked ? 1 : 0)) / s.total, height: 12, color: s.checked && ok ? AppColors.mint : AppColors.primary)),
                    const SizedBox(width: 10),
                    if (s.combo >= 2)
                      Row(children: [const FlameIcon(size: 20), const SizedBox(width: 2), Text('${s.combo}', style: AppText.heading(15, color: p.ink))])
                    else
                      Text('${s.index + 1}/${s.total}', style: AppText.body(14, w: FontWeight.w600, color: p.muted)),
                    RoundIconButton('flag', size: 22, label: 'Report a problem with this question', onTap: _report),
                  ],
                ),
              ),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (s.config.kind == QuizKind.review) Padding(padding: const EdgeInsets.only(bottom: 8), child: Row(children: [Sym('history', size: 16, color: p.muted), const SizedBox(width: 6), Text('New question on a rule you missed', style: AppText.small(color: p.muted))])),
                      TagChip(s.config.mixed ? q.topic : s.config.chip),
                      const SizedBox(height: 12),
                      if (passage != null) ...[PassageCard(passage), const SizedBox(height: 12)],
                      Semantics(header: true, child: Text(q.stem, style: AppText.heading(20, w: FontWeight.w700, color: p.ink, height: 1.4))),
                      const SizedBox(height: 18),
                      for (var i = 0; i < q.options.length; i++) ...[
                        AnimatedOpacity(
                          duration: const Duration(milliseconds: 200),
                          opacity: s.hidden.contains(i) ? 0.25 : 1,
                          child: IgnorePointer(
                            ignoring: s.hidden.contains(i),
                            child: OptionTile(
                              letter: String.fromCharCode(65 + i),
                              text: q.options[i],
                              state: stateOf(i),
                              onTap: s.checked ? null : () => ctl.select(i),
                              trailing: s.checked && i == s.answerOf(q) ? (q.chosenPct > 0 ? '${q.chosenPct}% chose' : null) : (s.checked && i == s.selected ? 'Your answer' : (s.pollPct != null && !s.checked ? '${s.pollPct![i]}%' : null)),
                            ),
                          ),
                        ),
                        const SizedBox(height: 10),
                      ],
                      if (!s.checked) ...[
                        const SizedBox(height: 4),
                        Row(
                          children: [
                            _Power(icon: 'contrast', label: '50-50', count: s.fifty, onTap: ctl.useFifty),
                            const SizedBox(width: 8),
                            _Power(icon: 'skip_next', label: 'Adjourn', count: s.adjourn, onTap: ctl.useAdjourn),
                            const SizedBox(width: 8),
                            _Power(icon: 'groups', label: 'Poll', count: s.poll, onTap: ctl.usePoll),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
              if (!s.checked)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
                  child: AppButton(s.checking ? 'Checking…' : 'Check answer', onPressed: s.selected == null || s.checking ? null : ctl.check),
                )
              else
                _FeedbackPanel(
                  q: q,
                  ok: ok,
                  xp: last!.xp,
                  combo: s.combo,
                  isLast: s.index + 1 >= s.total,
                  onAsk: () => showAskSeniorSheet(context, ref, q),
                  onNext: () {
                    ctl.next();
                    _afterNext();
                  },
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Power extends StatelessWidget {
  const _Power({required this.icon, required this.label, required this.count, required this.onTap});
  final String icon;
  final String label;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final on = count > 0;
    return Expanded(
      child: Semantics(
        button: true,
        enabled: on,
        label: '$label, $count left',
        child: Pressable(
          onTap: on ? onTap : null,
          child: Opacity(
            opacity: on ? 1 : 0.4,
            child: Container(
              height: 44,
              decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: p.border)),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Sym(icon, size: 18, color: p.primary),
                  const SizedBox(width: 6),
                  Text(label, style: AppText.small(color: p.ink, w: FontWeight.w600)),
                  const SizedBox(width: 6),
                  Text('×$count', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _FeedbackPanel extends ConsumerWidget {
  const _FeedbackPanel({required this.q, required this.ok, required this.xp, required this.combo, required this.isLast, required this.onAsk, required this.onNext});

  final Question q;
  final bool ok;
  final int xp;
  final int combo;
  final bool isLast;
  final VoidCallback onAsk;
  final VoidCallback onNext;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final s = ref.watch(quizProvider)!;
    final bg = ok ? (p.dark ? const Color(0xFF14382C) : AppColors.mintWash) : (p.dark ? const Color(0xFF3A1F27) : AppColors.coralWash);
    final edge = ok ? AppColors.mint : AppColors.coral;
    final fg = ok ? (p.dark ? AppColors.mint : AppColors.mintTextDark) : (p.dark ? AppColors.coral : AppColors.wrongText);
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.52),
      decoration: BoxDecoration(color: bg, borderRadius: const BorderRadius.vertical(top: Radius.circular(24)), border: Border(top: BorderSide(color: edge, width: 2))),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      if (ok)
                        const ClipOval(child: Pic(Img.owlAvatar, size: 44))
                      else
                        Container(width: 40, height: 40, decoration: const BoxDecoration(color: AppColors.wrong, shape: BoxShape.circle), child: const Sym('close', size: 24, color: Colors.white)),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(ok ? 'Correct!' : 'Not quite', style: AppText.heading(22, color: fg)),
                            if (ok && combo >= 2) Text('$combo in a row${combo >= 3 ? ' · combo bonus' : ''}', style: AppText.small(color: fg, w: FontWeight.w500))
                            else if (!ok) Row(children: [Sym('bookmark', size: 14, color: fg, fill: true), const SizedBox(width: 4), Text('Saved to your Mistakes notebook', style: AppText.small(color: fg, w: FontWeight.w500))]),
                          ],
                        ),
                      ),
                      if (ok)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                          decoration: BoxDecoration(color: AppColors.yellow, borderRadius: BorderRadius.circular(999)),
                          child: Text('+$xp XP', style: AppText.heading(14, w: FontWeight.w800, color: AppColors.ink)),
                        ).animate().scale(begin: const Offset(0.6, 0.6), curve: Curves.easeOutBack, duration: 350.ms),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Text(s.explanationOf(q), style: AppText.body(14, color: p.ink, height: 1.5)),
                  if (s.refsOf(q).isNotEmpty) ...[const SizedBox(height: 10), RefChips(s.refsOf(q), onTap: (r) => openReference(context, ref, r))],
                  if (!ok && s.memoryTrickOf(q) != null) ...[
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(12)),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Sym('lightbulb', size: 18, color: AppColors.coinGold, fill: true),
                        const SizedBox(width: 8),
                        Expanded(child: Text('Memory trick: ${s.memoryTrickOf(q)}', style: AppText.small(color: AppColors.ink, w: FontWeight.w500))),
                      ]),
                    ),
                  ],
                ],
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
            child: Row(
              children: [
                if (!ok) ...[
                  Expanded(
                    child: Pressable(
                      onTap: onAsk,
                      child: Container(
                        height: 56,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: p.border, width: 1.5)),
                        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                          const ClipOval(child: Pic(Img.owlAvatar, size: 30)),
                          const SizedBox(width: 6),
                          Flexible(child: Text('Why? Ask Senior', maxLines: 2, style: AppText.heading(13, w: FontWeight.w700, color: p.ink, height: 1.15))),
                        ]),
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                ],
                Expanded(child: AppButton(isLast ? 'See results' : 'Continue', kind: BtnKind.dark, onPressed: onNext)),
              ],
            ),
          ),
        ],
      ),
    ).animate().slideY(begin: 0.3, duration: 250.ms, curve: Curves.easeOutCubic).fadeIn(duration: 200.ms);
  }
}
