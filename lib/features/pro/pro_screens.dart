import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/sym.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';

class _Plan {
  const _Plan(this.id, this.name, this.price, this.per, this.note, {this.best = false});
  final String id, name, price, per, note;
  final bool best;
}

const _plans = [
  _Plan('year', 'Yearly', '₹1,499', '/ year', 'Just ₹125 a month. Save 58%.', best: true),
  _Plan('quarter', 'Quarterly', '₹599', '/ 3 months', '₹200 a month'),
  _Plan('month', 'Monthly', '₹299', '/ month', 'Cancel any time'),
];

/// Paywall. [reason] is 'limit' when opened from the free daily limit.
class ProScreen extends ConsumerStatefulWidget {
  const ProScreen({super.key, this.reason});
  final String? reason;

  @override
  ConsumerState<ProScreen> createState() => _ProState();
}

class _ProState extends ConsumerState<ProScreen> {
  String plan = 'year';

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final isPro = ref.watch(userProvider.select((u) => u.isPro));
    final limit = widget.reason == 'limit';
    const perks = [
      ('all_inclusive', 'Unlimited practice sets', 'No daily cap on quizzes.'),
      ('assignment', 'Every mock exam and past paper', 'Full CLAT, AIBE and judiciary papers.'),
      ('chat', 'Unlimited Ask Senior', 'Questions answered with section citations.'),
      ('analytics', 'Detailed analysis', 'Section-wise and topic-wise reports.'),
      ('shield', 'Stay orders and streak freeze', 'Protect your league and streak.'),
    ];
    return Scaffold(
      body: SafeArea(
        child: Column(children: [
          Align(alignment: Alignment.centerLeft, child: RoundIconButton('close', label: 'Close', color: p.ink, onTap: () => context.canPop() ? context.pop() : context.go(R.home))),
          Expanded(
            child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 16), children: [
              Center(child: Pic(limit ? Img.owlThink : Img.rewardChest, size: 120)),
              Text(limit ? 'You used today\'s free sets' : 'Nyaya Kural Pro', textAlign: TextAlign.center, style: AppText.display(color: p.ink)),
              const SizedBox(height: 6),
              Text(limit ? 'Come back tomorrow, or go Pro to keep practising now.' : 'Everything you need to crack CLAT and AIBE.', textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
              const SizedBox(height: 20),
              for (final k in perks) Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Row(children: [
                  Container(width: 40, height: 40, decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)), child: Sym(k.$1, size: 22, color: p.primary)),
                  const SizedBox(width: 12),
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(k.$2, style: AppText.heading(15, color: p.ink)), Text(k.$3, style: AppText.small(color: p.muted, w: FontWeight.w400))])),
                ]),
              ),
              const SizedBox(height: 10),
              for (final pl in _plans) Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Pressable(
                  onTap: () => setState(() => plan = pl.id),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 160),
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(color: plan == pl.id ? p.primaryTint.withValues(alpha: 0.6) : p.surface, borderRadius: BorderRadius.circular(18), border: Border.all(color: plan == pl.id ? p.primary : p.border, width: plan == pl.id ? 2 : 1)),
                    child: Row(children: [
                      Sym(plan == pl.id ? 'radio_button_checked' : 'radio_button_unchecked', size: 24, color: plan == pl.id ? p.primary : p.iconMuted),
                      const SizedBox(width: 12),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [Text(pl.name, style: AppText.heading(16, color: p.ink)), if (pl.best) const TagChipYellow('BEST VALUE')]),
                        Text(pl.note, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                      ])),
                      Column(crossAxisAlignment: CrossAxisAlignment.end, children: [Text(pl.price, style: AppText.heading(18, color: p.ink)), Text(pl.per, style: AppText.caption(color: p.muted, w: FontWeight.w500))]),
                    ]),
                  ),
                ),
              ),
              Text('Demo build: no payment is taken.', textAlign: TextAlign.center, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
            ]),
          ),
          Container(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 14),
            decoration: BoxDecoration(border: Border(top: BorderSide(color: p.divider))),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              if (isPro)
                AppButton('You are Pro', kind: BtnKind.outline, onPressed: () => context.pop())
              else
                AppButton('Start 7-day free trial', kind: BtnKind.yellow, onPressed: () {
                  ref.read(userProvider.notifier).setPro(true);
                  ref.read(progressProvider.notifier).resetDay();
                  context.pushReplacement(R.proWelcome);
                }),
              if (!isPro) TextLink('Restore purchase', onTap: () => showToast(context, 'No purchase found to restore', icon: 'info')),
            ]),
          ),
        ]),
      ),
    );
  }
}

class TagChipYellow extends StatelessWidget {
  const TagChipYellow(this.label, {super.key});
  final String label;

  @override
  Widget build(BuildContext context) => Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: AppColors.yellow, borderRadius: BorderRadius.circular(999)), child: Text(label, style: AppText.caption(color: AppColors.ink).copyWith(fontSize: 10)));
}

/// Shown after starting Pro.
class ProWelcomeScreen extends StatelessWidget {
  const ProWelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Scaffold(
      backgroundColor: AppColors.primary,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(children: [
            const Spacer(),
            const Pic(Img.owlCelebrate, size: 190),
            const SizedBox(height: 12),
            Text('Welcome to Pro', textAlign: TextAlign.center, style: AppText.display(color: Colors.white)),
            const SizedBox(height: 8),
            Text('Unlimited practice, every mock exam and detailed analysis are unlocked.', textAlign: TextAlign.center, style: AppText.bodyText(color: Colors.white.withValues(alpha: 0.9))),
            const Spacer(),
            AppButton('Start practising', kind: BtnKind.yellow, onPressed: () => context.go(R.practice)),
            const SizedBox(height: 8),
            TextLink('Back to Home', color: Colors.white, onTap: () => context.go(R.home)),
            SizedBox(height: p.dark ? 0 : 4),
          ]),
        ),
      ),
    );
  }
}
