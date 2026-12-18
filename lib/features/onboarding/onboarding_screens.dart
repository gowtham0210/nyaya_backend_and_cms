import 'dart:async';

import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../state/app_state.dart';
import '../../state/quiz_state.dart';
import '../../state/reward_state.dart';

/// Splash: brand on purple, then routes to onboarding or Home.
class SplashScreen extends ConsumerStatefulWidget {
  const SplashScreen({super.key});

  @override
  ConsumerState<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends ConsumerState<SplashScreen> {
  Timer? _t;

  @override
  void initState() {
    super.initState();
    _t = Timer(const Duration(milliseconds: 1700), () {
      if (!mounted) return;
      final s = ref.read(settingsProvider);
      context.go(s.onboarded ? R.home : R.welcome);
    });
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.primary,
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Pic(Img.owlWave, size: 150).animate().scale(begin: const Offset(0.7, 0.7), duration: 500.ms, curve: Curves.easeOutBack).fadeIn(duration: 350.ms),
            const SizedBox(height: 16),
            const _Brand(size: 34).animate().fadeIn(delay: 250.ms, duration: 400.ms).slideY(begin: 0.3),
            const SizedBox(height: 6),
            Text('Learn law. Live it.', style: AppText.body(14, w: FontWeight.w500, color: Colors.white.withValues(alpha: 0.8))).animate().fadeIn(delay: 500.ms),
          ],
        ),
      ),
    );
  }
}

class _Brand extends StatelessWidget {
  const _Brand({this.size = 22});
  final double size;
  @override
  Widget build(BuildContext context) => Text.rich(
        TextSpan(children: [
          TextSpan(text: 'Nyaya ', style: AppText.heading(size, color: Colors.white)),
          TextSpan(text: 'Kural', style: AppText.heading(size, color: AppColors.yellow)),
        ]),
      );
}

/// Shared frame for onboarding steps: back arrow, 5-step bar, body, CTA.
class _OnbFrame extends StatelessWidget {
  const _OnbFrame({required this.step, required this.child, required this.cta, this.onCta, this.secondary, this.onSecondary, this.footer});

  final int step;
  final Widget child;
  final String cta;
  final VoidCallback? onCta;
  final String? secondary;
  final VoidCallback? onSecondary;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 8, 20, 0),
              child: Row(
                children: [
                  RoundIconButton('arrow_back', label: 'Back', color: context.p.ink, onTap: () => context.canPop() ? context.pop() : context.go(R.welcome)),
                  Expanded(child: StepBar(step: step, total: 5)),
                ],
              ),
            ),
            Expanded(child: SingleChildScrollView(padding: const EdgeInsets.fromLTRB(20, 16, 20, 16), child: child)),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ?footer,
                  AppButton(cta, onPressed: onCta),
                  if (secondary != null) TextLink(secondary!, onTap: onSecondary),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 1 · Welcome.
class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.primary,
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 28, 20, 16),
          child: Column(
            children: [
              const _Brand(),
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    children: [
                      const SizedBox(height: 28),
                      const Pic(Img.owlWave, size: 210).animate().fadeIn().scale(begin: const Offset(0.9, 0.9), curve: Curves.easeOutBack, duration: 500.ms),
                      const SizedBox(height: 20),
                      Text(context.t('Learn Indian law 5 minutes a day'), textAlign: TextAlign.center, style: AppText.display(color: Colors.white)),
                      const SizedBox(height: 12),
                      Text('Daily quizzes, weekly leagues and a study buddy who always cites the section.', textAlign: TextAlign.center, style: AppText.bodyText(color: Colors.white.withValues(alpha: 0.85))),
                      const SizedBox(height: 18),
                      const Wrap(
                        alignment: WrapAlignment.center,
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          _WelcomeChip('Daily streaks', 'local_fire_department'),
                          _WelcomeChip('Court leagues', 'shield'),
                          _WelcomeChip('New BNS, BNSS, BSA', 'new_label'),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
              AppButton(context.t('Get started'), kind: BtnKind.yellow, onPressed: () => context.push(R.language)),
              const SizedBox(height: 4),
              TextLink(context.t('I already have an account'), color: Colors.white, onTap: () => context.push(R.signIn)),
            ],
          ),
        ),
      ),
    );
  }
}

class _WelcomeChip extends StatelessWidget {
  const _WelcomeChip(this.label, this.icon);
  final String label;
  final String icon;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
        decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(999)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Sym(icon, size: 16, color: AppColors.yellow, fill: true),
          const SizedBox(width: 6),
          Text(label, style: AppText.caption(color: Colors.white)),
        ]),
      );
}

/// 2 · Language.
class OnbLanguageScreen extends ConsumerWidget {
  const OnbLanguageScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final p = context.p;
    return _OnbFrame(
      step: 1,
      cta: context.t('Continue'),
      onCta: () => context.push(R.goal),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          OwlSays(context.t('Namaste! Which language do you want to learn in?')),
          const SizedBox(height: 20),
          for (final l in appLanguages.take(2)) ...[
            _ChoiceCard(
              leading: Container(
                width: 44,
                height: 44,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)),
                child: Text(l.code == 'en' ? 'Aa' : 'अ', style: AppText.heading(18, color: p.primaryText)),
              ),
              title: l.native == l.name ? l.name : l.native,
              subtitle: l.code == 'en' ? 'Questions and explanations in English' : 'Hindi · legal terms shown in both',
              selected: s.lang == l.code,
              onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(lang: l.code)),
            ),
            const SizedBox(height: 10),
          ],
          const SizedBox(height: 6),
          Text('More Indian languages coming soon. You can switch any time in Settings.', textAlign: TextAlign.center, style: AppText.small(color: p.muted, w: FontWeight.w400)),
        ],
      ),
    );
  }
}

class _ChoiceCard extends StatelessWidget {
  const _ChoiceCard({required this.title, required this.selected, required this.onTap, this.subtitle, this.leading});
  final String title;
  final String? subtitle;
  final Widget? leading;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Semantics(
      selected: selected,
      inMutuallyExclusiveGroup: true,
      label: title,
      child: Pressable(
        onTap: onTap,
        scale: 0.985,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          constraints: const BoxConstraints(minHeight: 64),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          decoration: BoxDecoration(
            color: selected ? p.primaryTintLight : p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: selected ? p.primary : p.border, width: selected ? 2 : 1.5),
          ),
          child: Row(
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 12)],
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: AppText.heading(16, w: FontWeight.w700, color: p.ink)),
                    if (subtitle != null) Text(subtitle!, style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                  ],
                ),
              ),
              AnimatedContainer(
                  duration: const Duration(milliseconds: 160),
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: selected ? p.primary : Colors.transparent,
                    border: Border.all(color: selected ? p.primary : p.outline, width: 2),
                  ),
                  child: selected ? const Sym('check', size: 16, color: Colors.white) : null,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 3 · Goal.
class OnbGoalScreen extends ConsumerWidget {
  const OnbGoalScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final s = ref.watch(settingsProvider);
    return _OnbFrame(
      step: 2,
      cta: context.t('Continue'),
      onCta: () => context.push(R.plan),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          OwlSays(context.t('What are you preparing for?'), asset: Img.owlPoint),
          const SizedBox(height: 18),
          for (final g in c.goals) ...[
            _ChoiceCard(
              leading: SubjectMark(g.code, size: 44),
              title: g.title,
              subtitle: g.subtitle,
              selected: s.goalId == g.id,
              onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(goalId: g.id)),
            ),
            const SizedBox(height: 10),
          ],
        ],
      ),
    );
  }
}

/// 4 · Exam timing and daily goal.
class OnbPlanScreen extends ConsumerStatefulWidget {
  const OnbPlanScreen({super.key});

  @override
  ConsumerState<OnbPlanScreen> createState() => _OnbPlanState();
}

class _OnbPlanState extends ConsumerState<OnbPlanScreen> {
  int when = 0;

  static const _goals = [(5, 'Casual', '5 min a day'), (10, 'Regular', '10 min a day · recommended'), (20, 'Serious', '20 min a day'), (30, 'Intense', '30 min a day')];

  @override
  Widget build(BuildContext context) {
    final s = ref.watch(settingsProvider);
    final c = ref.watch(contentProvider);
    final g = c.goal(s.goalId);
    final p = context.p;
    return _OnbFrame(
      step: 3,
      cta: 'Take a 5-question warm-up',
      onCta: () {
        ref.read(quizProvider.notifier).start(const QuizConfig(
          kind: QuizKind.warmup,
          title: 'Warm-up',
          chip: 'Warm-up · Constitution and BNS',
          questionIds: ['coi-2', 'bns-5', 'coi-12', 'bnss-2', 'coi-1'],
          backRoute: R.plan,
          minutes: 2,
        ));
        context.push(R.quiz);
      },
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          OwlSays("Let's plan your ${g.code == 'ME' ? 'learning' : g.code} prep.", asset: Img.owlThink),
          const SizedBox(height: 22),
          Text('When is your exam?', style: AppText.cardTitle(color: p.ink)),
          const SizedBox(height: 10),
          Row(
            children: [
              for (final (i, label) in ['This year', 'Next year', 'Not sure'].indexed) ...[
                if (i > 0) const SizedBox(width: 8),
                Expanded(
                  child: Pressable(
                    onTap: () {
                      setState(() => when = i);
                      ref.read(settingsProvider.notifier).update((x) => x.copyWith(examDays: [52, 400, 0][i]));
                    },
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 160),
                      height: 48,
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: when == i ? p.primaryTintLight : p.surface,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: when == i ? p.primary : p.border, width: when == i ? 2 : 1.5),
                      ),
                      child: Text(label, style: AppText.body(14, w: FontWeight.w600, color: when == i ? p.primaryText : p.ink)),
                    ),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 8),
          Text("We'll show a countdown and plan your weeks around it.", style: AppText.caption(color: p.muted, w: FontWeight.w500)),
          const SizedBox(height: 22),
          Text('Daily goal', style: AppText.cardTitle(color: p.ink)),
          const SizedBox(height: 10),
          for (final (min, title, sub) in _goals) ...[
            _ChoiceCard(
              title: title,
              subtitle: sub,
              selected: s.dailyGoalMin == min,
              onTap: () => ref.read(settingsProvider.notifier).update((x) => x.copyWith(dailyGoalMin: min)),
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }
}

/// 5 · First win and save progress.
class OnbFirstWinScreen extends ConsumerStatefulWidget {
  const OnbFirstWinScreen({super.key});

  @override
  ConsumerState<OnbFirstWinScreen> createState() => _OnbFirstWinState();
}

class _OnbFirstWinState extends ConsumerState<OnbFirstWinScreen> {
  int correct = 4, total = 5;

  @override
  void initState() {
    super.initState();
    final q = ref.read(quizProvider);
    if (q != null) {
      correct = q.correct;
      total = q.total;
      Future.microtask(() => ref.read(quizProvider.notifier).commit());
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final reward = ref.watch(rewardOutcomeProvider);
    return _OnbFrame(
      step: 4,
      cta: 'Continue with phone number',
      onCta: () => context.push(R.signUp, extra: 'phone'),
      secondary: 'Skip for now',
      onSecondary: () => context.push(R.reminders),
      footer: Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: AppButton('Continue with Google', kind: BtnKind.outline, height: 48, icon: 'mail', onPressed: () {
          ref.read(settingsProvider.notifier).update((x) => x.copyWith(signedIn: true));
          context.push(R.reminders);
        }),
      ),
      child: Column(
        children: [
          const Pic(Img.owlCelebrate, size: 150).animate().scale(begin: const Offset(0.8, 0.8), curve: Curves.easeOutBack, duration: 500.ms),
          Text('Your first win!', style: AppText.display(color: p.ink).copyWith(fontSize: 28)),
          const SizedBox(height: 4),
          Text('$correct of $total correct in the warm-up', style: AppText.bodyText(color: p.muted)),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(child: StatTile(value: reward.status == RewardStatus.ready ? '+${reward.xp}' : (reward.status == RewardStatus.unavailable ? '—' : '…'), label: 'XP earned')),
              const SizedBox(width: 10),
              Expanded(child: StatTile(value: '${ref.watch(userProvider).streak}', label: 'Day streak', icon: const FlameIcon(size: 24))),
            ],
          ),
          const SizedBox(height: 16),
          AppCard(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Save your progress', style: AppText.h2(color: p.ink)),
                const SizedBox(height: 6),
                Text('Keep your streak and XP, and join a league after your first lesson.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// 6 · Reminder.
class OnbRemindersScreen extends ConsumerWidget {
  const OnbRemindersScreen({super.key});

  Future<void> _pick(BuildContext context, WidgetRef ref) async {
    final s = ref.read(settingsProvider);
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: s.reminderHour, minute: s.reminderMinute));
    if (t != null) ref.read(settingsProvider.notifier).update((x) => x.copyWith(reminderHour: t.hour, reminderMinute: t.minute));
  }

  void _finish(BuildContext context, WidgetRef ref, bool reminders) {
    ref.read(settingsProvider.notifier).update((x) => x.copyWith(streakReminder: reminders, onboarded: true, signedIn: true));
    context.go(R.home);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final p = context.p;
    return _OnbFrame(
      step: 5,
      cta: 'Turn on reminders',
      onCta: () => _finish(context, ref, true),
      secondary: 'Not now',
      onSecondary: () => _finish(context, ref, false),
      child: Column(
        children: [
          const SizedBox(height: 8),
          const Pic(Img.owlPoint, size: 190).animate().fadeIn().slideY(begin: 0.1),
          const SizedBox(height: 8),
          Text('Want a nudge to protect your streak?', textAlign: TextAlign.center, style: AppText.heading(26, color: p.ink, height: 1.2)),
          const SizedBox(height: 10),
          Text("One reminder a day, only if you haven't practised yet. No spam.", textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
          const SizedBox(height: 22),
          AppCard(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: Row(
              children: [
                Sym('notifications_active', size: 24, color: p.primary),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('Remind me at', style: AppText.body(15, w: FontWeight.w700, color: p.ink)),
                      Text('You can change this in Settings.', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                    ],
                  ),
                ),
                Pressable(
                  onTap: () => _pick(context, ref),
                  child: Container(
                    height: 44,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      Text(formatTime(s.reminderHour, s.reminderMinute), style: AppText.heading(14, w: FontWeight.w700, color: p.primaryText)),
                      const SizedBox(width: 4),
                      Sym('expand_more', size: 20, color: p.primaryText),
                    ]),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

String formatTime(int h, int m) {
  final hh = h % 12 == 0 ? 12 : h % 12;
  return '$hh:${m.toString().padLeft(2, '0')} ${h >= 12 ? 'pm' : 'am'}';
}
