import 'dart:math' as math;

import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/motion/motion.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/league_state.dart';
import '../../state/progress_state.dart';
import '../discover/discover_widgets.dart';
import '../learn/lesson_sheet.dart';
import '../quiz/quiz_plans.dart';
import 'home_widgets.dart';

enum HomeVariant { day1, streakRisk, goalDone, normal }

HomeVariant resolveHomeVariant(AppSettings s, Progress p, DateTime now) {
  switch (s.homeDemo) {
    case HomeDemo.day1:
      return HomeVariant.day1;
    case HomeDemo.streakRisk:
      return HomeVariant.streakRisk;
    case HomeDemo.goalDone:
      return HomeVariant.goalDone;
    case HomeDemo.normal:
      return HomeVariant.normal;
    case HomeDemo.auto:
      if (p.dailyQuizDone) return HomeVariant.goalDone;
      if (now.hour >= 18 && !p.activeToday) return HomeVariant.streakRisk;
      return HomeVariant.normal;
  }
}

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(settingsProvider);
    final prog = ref.watch(progressProvider);
    final user = ref.watch(userProvider);
    final c = ref.watch(contentProvider);
    final now = DateTime.now();
    final v = resolveHomeVariant(s, prog, now);
    final p = context.p;

    final greeting = now.hour < 12 ? 'Good morning' : (now.hour < 17 ? 'Good afternoon' : 'Good evening');
    final goal = c.goal(s.goalId);
    final days = s.examDays;
    final sub = '${goal.code} goal${days > 0 ? ' · $days days to exam' : ''}';

    final day1 = v == HomeVariant.day1;
    final chapter = c.chapter(day1 ? 'coi-basics' : 'bns-body')!;
    final subject = c.subject(chapter.subjectId)!;
    final done = day1 ? <String>{} : prog.completedLessons;

    void startLesson(Lesson l) => showLessonSheet(context, ref, l);

    final children = <Widget>[
      HeaderStats(
        leagueLocked: day1,
        streakAtRisk: v == HomeVariant.streakRisk,
        streakOverride: day1 ? 1 : null,
        coinsOverride: day1 ? 50 : null,
      ),
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(header: true, child: Text(day1 ? 'Welcome, ${user.firstName}' : '${context.t(greeting)}, ${user.firstName}', style: AppText.h1(color: p.ink).copyWith(fontSize: 26))),
            const SizedBox(height: 2),
            Text(day1 ? 'Day 1 of your ${goal.code} journey. Nice first step.' : sub, style: AppText.bodyText(color: p.muted)),
          ],
        ),
      ),
      const SizedBox(height: 16),
    ];

    switch (v) {
      case HomeVariant.normal:
        children.addAll([
          _pad(DailyQuizHero(
            minutes: prog.minutesToday,
            goalMin: s.dailyGoalMin,
            title: c.todaysDailyQuiz()?.title ?? '5 questions on BNS and Constitution',
            xp: c.todaysDailyQuiz()?.xp ?? 50,
            onStart: () => launchQuiz(context, ref, QuizPlans.daily(c)),
          )),
          const SizedBox(height: 22),
          _pad(SectionHeader(context.t('Continue learning'), action: context.t('Full path'), onAction: () => context.push(R.learn))),
          const SizedBox(height: 8),
          _pad(ContinueLearningCard(chapter: chapter, subject: subject, done: done, onStart: startLesson, onLesson: startLesson)),
          const SizedBox(height: 14),
          _pad(const LeagueSnippet()),
          const SizedBox(height: 22),
          _pad(SectionHeader('Daily quests', trailingText: 'Resets in ${24 - now.hour}h')),
          const SizedBox(height: 8),
          _pad(const QuestsCard()),
        ]);
      case HomeVariant.streakRisk:
        children.addAll([
          _pad(_StreakRiskCard(streak: user.streak, stayOrders: prog.stayOrders, onSave: () => launchQuiz(context, ref, QuizPlans.daily(c)))),
          const SizedBox(height: 14),
          _pad(_LeagueEndsCard()),
          const SizedBox(height: 22),
          _pad(SectionHeader(context.t('Continue learning'), action: context.t('Full path'), onAction: () => context.push(R.learn))),
          const SizedBox(height: 8),
          _pad(ContinueLearningCard(chapter: chapter, subject: subject, done: done, onStart: startLesson, onLesson: startLesson)),
        ]);
      case HomeVariant.goalDone:
        children.addAll([
          _pad(_GoalDoneCard(streak: user.streak, xp: prog.xpToday, correct: prog.correctToday == 0 ? 4 : prog.correctToday, total: prog.questionsToday == 0 ? 5 : prog.questionsToday, chestOpen: prog.openedChest, onChest: () => _openChest(context, ref))),
          const SizedBox(height: 22),
          _pad(SectionHeader(context.t('Keep the momentum'))),
          const SizedBox(height: 8),
          _pad(_MomentumList()),
        ]);
      case HomeVariant.day1:
        children.addAll([
          _pad(_StartHereCard(lesson: chapter.lessons.first, onStart: () => startLesson(chapter.lessons.first))),
          const SizedBox(height: 16),
          _pad(_FirstWeekCard(done: prog.firstWin)),
        ]);
    }

    if (v != HomeVariant.day1) {
      final j = c.judgment('puttaswamy')!;
      children.addAll([
        const SizedBox(height: 22),
        _pad(JudgmentOfDayCard(judgment: j, onRead: () => context.push(R.judgment(j.id)), onQuiz: () => launchQuiz(context, ref, QuizPlans.judgment(j)))),
        const SizedBox(height: 14),
        _pad(TipOfDayCard(tip: c.tips.first, onTap: () => context.push(R.tip(c.tips.first.id)))),
        const SizedBox(height: 22),
        _pad(SectionHeader('Quick practice')),
        const SizedBox(height: 8),
        _pad(
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 12,
            crossAxisSpacing: 12,
            childAspectRatio: 1.32,
            children: [
              QuickTile(asset: Img.reviewMistakes, title: 'Review mistakes', subtitle: '${prog.toReview} waiting', onTap: () => context.push(R.review)),
              QuickTile(asset: Img.oldNewLaw, title: 'Old → New law', subtitle: 'IPC to BNS drill', onTap: () => context.push(R.oldNew)),
              QuickTile(asset: Img.mockTest, title: 'Mock test', subtitle: '${goal.code == 'ME' ? 'CLAT' : goal.code} full length', onTap: () => context.push(R.mock)),
              QuickTile(vs: true, title: '1v1 battle', subtitle: 'Find an opponent', onTap: () => context.push(R.battle)),
            ],
          ),
        ),
        const SizedBox(height: 22),
        _pad(SectionHeader('Law library', action: 'Open', onAction: () => context.push(R.laws))),
        const SizedBox(height: 8),
        _pad(_LibraryRow()),
        const SizedBox(height: 22),
        if (c.feed.any((f) => f.court.isNotEmpty)) ...[
          _pad(LiveSectionHeader('Latest High Court updates', action: context.t('See all'), onAction: () => context.push(R.highCourt))),
          const SizedBox(height: 8),
          _pad(CourtUpdatesCarousel(items: c.feed.where((f) => f.court.isNotEmpty).take(4).toList())),
        ],
      ]);
    } else {
      children.addAll([
        const SizedBox(height: 16),
        _pad(_MeetSeniorCard()),
      ]);
    }
    children.add(const SizedBox(height: 110));

    return Scaffold(
      backgroundColor: p.bg,
      body: SafeArea(
        bottom: false,
        child: Stack(
          children: [
            ListView(padding: EdgeInsets.zero, children: children),
            const Positioned(right: 16, bottom: 14, child: AskSeniorFab()),
          ],
        ),
      ),
    );
  }

  static Widget _pad(Widget w) => Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: w);

  static void _openChest(BuildContext context, WidgetRef ref) {
    final prog = ref.read(progressProvider);
    if (prog.openedChest) {
      showToast(context, 'Chest already opened today', icon: 'redeem');
      return;
    }
    ref.read(progressProvider.notifier).openChest();
    // The coins are credited when the user taps Collect (the dialog can only be
    // left that way), so the coin animation plays as the reward is claimed.
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => _ChestOpenDialog(onCollect: () {
        ref.read(userProvider.notifier).applyProgress(coins: 25);
        Navigator.pop(ctx);
      }),
    );
  }
}

/// Reward chest opening: glow, tremble, burst of light, then the reward.
class _ChestOpenDialog extends ConsumerStatefulWidget {
  const _ChestOpenDialog({required this.onCollect});
  final VoidCallback onCollect;

  @override
  ConsumerState<_ChestOpenDialog> createState() => _ChestOpenState();
}

class _ChestOpenState extends ConsumerState<_ChestOpenDialog> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1800));
  bool _burst = false;
  bool _collected = false;

  @override
  void initState() {
    super.initState();
    _c.addListener(() {
      if (!_burst && _c.value >= 0.5) {
        _burst = true;
        playFx(ref, Fx.unlock);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (reducedMotion(context)) {
        _c.value = 1;
      } else {
        _c.forward();
      }
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  double _seg(double a, double b, [Curve curve = Curves.easeOutCubic]) => curve.transform(((_c.value - a) / (b - a)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return PopScope(
      canPop: false,
      child: Dialog(
        backgroundColor: p.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => _c.value = 1, // tap to skip
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: AnimatedBuilder(
              animation: _c,
              builder: (context, _) {
                final glow = _seg(0, 0.25);
                final trem = _seg(0.2, 0.5, Curves.linear);
                final pop = _seg(0.5, 0.64, Curves.easeOutBack);
                final done = _seg(0.62, 0.85);
                final angle = math.sin(_c.value * 38) * 0.06 * trem * (1 - _seg(0.48, 0.5, Curves.linear));
                final scale = 1 + 0.1 * glow + 0.12 * pop - (_c.value > 0.64 ? 0.06 * _seg(0.64, 0.8) : 0);
                return Column(mainAxisSize: MainAxisSize.min, children: [
                  SizedBox(
                    width: 190,
                    height: 160,
                    child: Stack(alignment: Alignment.center, children: [
                      CustomPaint(size: const Size(190, 160), painter: _RaysPainter(glow: glow, rays: _seg(0.5, 0.7), spin: _c.value)),
                      Transform.rotate(angle: angle, child: Transform.scale(scale: scale, child: const Pic(Img.rewardChest, size: 120))),
                    ]),
                  ),
                  const SizedBox(height: 8),
                  Opacity(
                    opacity: done,
                    child: Transform.translate(
                      offset: Offset(0, 10 * (1 - done)),
                      child: Column(children: [
                        Text('Reward chest opened!', style: AppText.h1(color: p.ink).copyWith(fontSize: 22)),
                        const SizedBox(height: 6),
                        Row(mainAxisSize: MainAxisSize.min, children: [
                          const Pic(Img.coin, size: 28),
                          const SizedBox(width: 6),
                          Text('+${(25 * done).round()} coins', style: AppText.heading(20, color: AppColors.coinGold)),
                        ]),
                      ]),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Opacity(
                    opacity: _seg(0.7, 0.9),
                    child: AppButton('Collect', onPressed: _c.value >= 0.8 && !_collected ? () {
                      _collected = true;
                      widget.onCollect();
                    } : null),
                  ),
                ]);
              },
            ),
          ),
        ),
      ),
    );
  }
}

class _RaysPainter extends CustomPainter {
  _RaysPainter({required this.glow, required this.rays, required this.spin});
  final double glow, rays, spin;

  @override
  void paint(Canvas canvas, Size s) {
    final c = Offset(s.width / 2, s.height / 2 + 6);
    if (glow > 0) {
      canvas.drawCircle(c, 70 + 14 * glow, Paint()..shader = RadialGradient(colors: [const Color(0xFFFFD84A).withValues(alpha: 0.45 * glow), const Color(0xFFFFD84A).withValues(alpha: 0)]).createShader(Rect.fromCircle(center: c, radius: 84)));
    }
    if (rays > 0) {
      final paint = Paint()..color = const Color(0xFFFFD84A).withValues(alpha: 0.38 * (1 - 0.35 * rays) * rays.clamp(0, 1));
      const n = 10;
      for (var i = 0; i < n; i++) {
        final a = spin * 1.2 + i * 2 * math.pi / n;
        final r = 40 + 56 * rays;
        final path = Path()
          ..moveTo(c.dx, c.dy)
          ..lineTo(c.dx + math.cos(a - 0.09) * r, c.dy + math.sin(a - 0.09) * r)
          ..lineTo(c.dx + math.cos(a + 0.09) * r, c.dy + math.sin(a + 0.09) * r)
          ..close();
        canvas.drawPath(path, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_RaysPainter o) => o.glow != glow || o.rays != rays || o.spin != spin;
}

class _StreakRiskCard extends StatelessWidget {
  const _StreakRiskCard({required this.streak, required this.stayOrders, required this.onSave});
  final int streak;
  final int stayOrders;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final now = DateTime.now();
    final left = DateTime(now.year, now.month, now.day + 1).difference(now);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: p.dark ? const Color(0xFF3A1F27) : AppColors.coralWash, borderRadius: BorderRadius.circular(22), border: Border.all(color: AppColors.coral.withValues(alpha: 0.5), width: 1.5)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const FlameIcon(size: 56),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Your $streak-day streak ends tonight', style: AppText.heading(19, color: p.dark ? Colors.white : AppColors.wrongText, height: 1.2)),
                    const SizedBox(height: 6),
                    Row(children: [
                      Sym('schedule', size: 16, color: p.dark ? Colors.white70 : AppColors.wrongText),
                      const SizedBox(width: 4),
                      Text('${left.inHours}h ${left.inMinutes % 60}m left · one quiz saves it', style: AppText.small(color: p.dark ? Colors.white70 : AppColors.wrongText)),
                    ]),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          AppButton('Save my streak · 2 min quiz', kind: BtnKind.dark, onPressed: onSave),
          const SizedBox(height: 10),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              const Sym('shield', size: 16, color: AppColors.wrongText, fill: true),
              const SizedBox(width: 6),
              Text('$stayOrders Stay Order available if you miss today', style: AppText.caption(color: p.dark ? Colors.white70 : AppColors.wrongText, w: FontWeight.w500)),
            ],
          ),
        ],
      ),
    );
  }
}

class _LeagueEndsCard extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const LeagueBadge(LeagueTier.high, size: 48),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('League ends Sunday', style: AppText.heading(17, color: p.ink)),
                    Text("You're #8 · top 7 get promoted", style: AppText.small(color: p.muted, w: FontWeight.w400)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text('Earn 70 XP to pass Priya and enter the promotion zone.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
          const SizedBox(height: 12),
          AppButton('View league table', kind: BtnKind.tint, height: 48, onPressed: () => context.go(R.arena)),
        ],
      ),
    );
  }
}

class _GoalDoneCard extends StatelessWidget {
  const _GoalDoneCard({required this.streak, required this.xp, required this.correct, required this.total, required this.chestOpen, required this.onChest});
  final int streak;
  final int xp;
  final int correct;
  final int total;
  final bool chestOpen;
  final VoidCallback onChest;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 26, 18, 18),
      decoration: BoxDecoration(color: AppColors.mint, borderRadius: BorderRadius.circular(24)),
      child: Column(
        children: [
          Container(
            width: 96,
            height: 96,
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 6)),
            child: const Sym('check', size: 56, color: Colors.white),
          ).animate().scale(begin: const Offset(0.6, 0.6), duration: 600.ms, curve: Curves.elasticOut),
          const SizedBox(height: 14),
          Text(context.t('Daily goal complete'), style: AppText.heading(26, color: AppColors.ink)),
          const SizedBox(height: 6),
          Text('$streak-day streak · +$xp XP earned · $correct of $total correct', textAlign: TextAlign.center, style: AppText.small(color: AppColors.ink.withValues(alpha: 0.8), w: FontWeight.w600)),
          const SizedBox(height: 18),
          AppButton(chestOpen ? 'Chest opened' : 'Open reward chest', kind: BtnKind.dark, icon: 'redeem', onPressed: onChest),
        ],
      ),
    );
  }
}

class _MomentumList extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final rank = ref.watch(myRankProvider);
    final rows = [
      ('bolt', 'Double XP round', 'Next 15 minutes only · climb the league', () => launchQuiz(context, ref, QuizPlans.mixed(ref.read(contentProvider), count: 5, title: 'Double XP round'))),
      ('replay', "Fix today's mistake", 'BNS 101 vs 103 · ask Senior why', () => context.push(R.review)),
      ('swords', 'Challenge a friend', '1v1 Courtroom Battle · 5 questions', () => context.push(R.battle)),
    ];
    return Column(
      children: [
        for (final r in rows) ...[
          AppCard(
            onTap: r.$4,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
            child: Row(
              children: [
                Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(12)),
                  child: Sym(r.$1 == 'swords' ? 'swords' : r.$1, size: 24, color: p.primary),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(r.$2, style: AppText.heading(16, w: FontWeight.w700, color: p.ink)),
                      Text(r.$3, style: AppText.small(color: p.muted, w: FontWeight.w400)),
                    ],
                  ),
                ),
                Sym('chevron_right', size: 22, color: p.iconMuted),
              ],
            ),
          ),
          const SizedBox(height: 8),
        ],
        AppCard(
          onTap: () => context.go(R.arena),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(
            children: [
              const LeagueBadge(LeagueTier.high, size: 30),
              const SizedBox(width: 12),
              Expanded(child: Text(rank <= promotionZoneSize ? 'Now #$rank · promotion zone' : 'Now #$rank · ${rank - promotionZoneSize} to the promotion zone', style: AppText.body(14, w: FontWeight.w500, color: p.ink))),
              Text(rank <= promotionZoneSize ? 'Up 2' : 'View', style: AppText.heading(14, w: FontWeight.w700, color: AppColors.mintText)),
            ],
          ),
        ),
      ],
    );
  }
}

class _StartHereCard extends StatelessWidget {
  const _StartHereCard({required this.lesson, required this.onStart});
  final Lesson lesson;
  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(24)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('START HERE', style: AppText.caption(color: Colors.white.withValues(alpha: 0.8)).copyWith(letterSpacing: 1.1)),
          const SizedBox(height: 6),
          Text('Constitution basics · Lesson ${lesson.number}: ${lesson.title}', style: AppText.heading(22, color: Colors.white, height: 1.2)),
          const SizedBox(height: 6),
          Text('5 short questions · ${lesson.minutes} min · +${lesson.xp} XP', style: AppText.small(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w500)),
          const SizedBox(height: 16),
          AppButton('Start lesson ${lesson.number}', kind: BtnKind.yellow, onPressed: onStart),
        ],
      ),
    );
  }
}

class _FirstWeekCard extends StatelessWidget {
  const _FirstWeekCard({required this.done});
  final bool done;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final items = [('Finish your first quiz', done), ('Save your progress', false), ('Finish lesson 1 to unlock leagues', false), ('Come back tomorrow for a 2-day streak', false)];
    final n = items.where((e) => e.$2).length;
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('Your first week', style: AppText.heading(17, color: p.ink))),
            Text('$n of 4 · 100 coins', style: AppText.small(color: p.muted)),
          ]),
          const SizedBox(height: 10),
          for (final it in items)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Row(children: [
                it.$2
                    ? Container(width: 24, height: 24, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 16, color: Colors.white))
                    : Container(width: 24, height: 24, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: p.outline, width: 2))),
                const SizedBox(width: 12),
                Expanded(child: Text(it.$1, style: AppText.body(15, color: it.$2 ? p.muted : p.ink).copyWith(decoration: it.$2 ? TextDecoration.lineThrough : null))),
              ]),
            ),
        ],
      ),
    );
  }
}

class _MeetSeniorCard extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(22)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Pic(Img.owlWave, size: 64),
              const SizedBox(width: 10),
              Expanded(child: Text('Meet Senior, your AI study buddy', style: AppText.heading(18, color: Colors.white, height: 1.25))),
            ],
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final q in const ['Explain Article 21 simply', "What's IPC 420 in BNS?"])
                Pressable(
                  onTap: () => context.push(R.ask, extra: q),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                    decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(999), border: Border.all(color: Colors.white24)),
                    child: Text(q, style: AppText.caption(color: Colors.white)),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _LibraryRow extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      onTap: () => context.push(R.laws),
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          const SubjectMark('COI', size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Constitution and Indian laws', style: AppText.heading(15, color: p.ink)),
                Text('Articles, BNS, BNSS, BSA and more', style: AppText.small(color: p.muted, w: FontWeight.w400)),
              ],
            ),
          ),
          Sym('chevron_right', size: 22, color: p.iconMuted),
        ],
      ),
    );
  }
}
