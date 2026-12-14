import 'dart:math' as math;

import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/motion/motion.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/domain_widgets.dart';
import '../../core/widgets/feedback.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/arena.dart';
import '../../state/app_state.dart';
import '../../state/arena_server_state.dart';
import '../../state/battle_state.dart';
import '../../state/league_state.dart';
import '../../state/progress_state.dart';

/// Arena tab: weekly league, all leagues, battles.
class ArenaScreen extends ConsumerStatefulWidget {
  const ArenaScreen({super.key});

  @override
  ConsumerState<ArenaScreen> createState() => _ArenaState();
}

class _ArenaState extends ConsumerState<ArenaScreen> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          children: [
            const TabTitle('Arena'),
            SegTabs(labels: const ['This week', 'All leagues', 'Battles'], index: tab, onChanged: (i) => setState(() => tab = i)),
            const SizedBox(height: 16),
            AnimatedSwitcher(
              duration: const Duration(milliseconds: 200),
              child: KeyedSubtree(key: ValueKey(tab), child: switch (tab) { 0 => const _WeekTab(), 1 => const _LeaguesTab(), _ => const _BattlesTab() }),
            ),
          ],
        ),
      ),
    );
  }
}

class _WeekTab extends ConsumerWidget {
  const _WeekTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final table = ref.watch(leagueTableProvider);
    final user = ref.watch(userProvider);
    final rank = ref.watch(myRankProvider);
    final tier = LeagueTier.values[user.leagueIndex.clamp(0, 5)];
    final real = table.where((e) => !e.sample).toList();
    final server = ref.watch(serverLeagueProvider);
    final inZone = rank <= promotionZoneSize;
    final cutoff = real.length >= promotionZoneSize ? real[promotionZoneSize - 1].xp : 0;
    final gap = (cutoff - user.weeklyXp + 1).clamp(0, 99999);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(20)),
          child: Row(children: [
            LeagueBadge(tier, size: 64),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${tier.title} league', style: AppText.heading(20, color: Colors.white)),
                const SizedBox(height: 2),
                Text('Rank #$rank of ${real.length} · ${user.weeklyXp} XP', style: AppText.small(color: Colors.white.withValues(alpha: 0.8))),
                const SizedBox(height: 4),
                Text(server == null ? 'Week ends in 3 days' : _weekEnds(server.secondsLeft), style: AppText.caption(color: AppColors.yellow)),
              ]),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        AppCard(
          onTap: () => context.push(R.promotion),
          color: inZone ? (p.dark ? const Color(0xFF14382C) : AppColors.mintWash) : p.surface,
          child: Row(children: [
            Sym(inZone ? 'trending_up' : 'flag', size: 26, color: inZone ? AppColors.mintTextDark : p.primary, fill: true),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(inZone ? 'You are in the promotion zone' : 'Earn $gap XP to enter the top $promotionZoneSize', style: AppText.heading(15, color: p.ink)),
                Text(inZone ? 'Hold your spot until Sunday night.' : 'Top $promotionZoneSize move up to the next court.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
              ]),
            ),
            Sym('chevron_right', size: 22, color: p.iconMuted),
          ]),
        ),
        const SizedBox(height: 18),
        Text('Standings', style: AppText.h2(color: p.ink)),
        const SizedBox(height: 8),
        GroupCard(children: [
          for (final (i, e) in table.indexed) ...[
            if (e.sample && (i == 0 || !table[i - 1].sample)) const _ZoneDivider('Sample profiles, not real learners', AppColors.coinGold, 'info'),
            _LeagueRow(e),
            if (!e.sample && e.rank == promotionZoneSize) const _ZoneDivider('Promotion zone', AppColors.mint, 'arrow_upward'),
            if (!e.sample && e.rank == real.length - demotionZoneSize) const _ZoneDivider('Demotion zone', AppColors.wrong, 'arrow_downward'),
          ],
        ]),
      ],
    );
  }
}

String _weekEnds(int seconds) {
  if (seconds <= 0) return 'Week ends soon';
  final d = seconds ~/ 86400;
  final h = (seconds % 86400) ~/ 3600;
  return d > 0 ? 'Week ends in $d day${d == 1 ? '' : 's'}' : 'Week ends in ${h < 1 ? 1 : h} hour${h <= 1 ? '' : 's'}';
}

class _ZoneDivider extends StatelessWidget {
  const _ZoneDivider(this.label, this.color, this.icon);
  final String label;
  final Color color;
  final String icon;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 14),
        color: color.withValues(alpha: 0.12),
        child: Row(children: [Sym(icon, size: 14, color: color), const SizedBox(width: 6), Text(label.toUpperCase(), style: AppText.caption(color: color).copyWith(letterSpacing: 0.9))]),
      );
}

class _LeagueRow extends StatelessWidget {
  const _LeagueRow(this.e);
  final LeagueEntry e;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final medal = switch (e.rank) { 1 => AppColors.yellow, 2 => const Color(0xFFB8BEC9), 3 => const Color(0xFFD9A066), _ => null };
    return Container(
      color: e.you ? p.primaryTint.withValues(alpha: 0.7) : null,
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      child: Row(children: [
        SizedBox(
          width: 30,
          child: e.sample
              ? Text('–', style: AppText.heading(14, w: FontWeight.w700, color: p.muted))
              : medal != null
              ? Container(width: 24, height: 24, alignment: Alignment.center, decoration: BoxDecoration(color: medal, shape: BoxShape.circle), child: Text('${e.rank}', style: AppText.heading(12, w: FontWeight.w800, color: AppColors.ink)))
              : Text('${e.rank}', style: AppText.heading(14, w: FontWeight.w700, color: p.muted)),
        ),
        Avatar(e.name, size: 34, color: e.you ? p.primary : null, fg: e.you ? Colors.white : null),
        const SizedBox(width: 10),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(e.you ? 'You' : e.name, style: AppText.body(15, w: e.you ? FontWeight.w800 : FontWeight.w600, color: p.ink)), Text(e.sample ? 'Sample profile · ${e.city}' : e.city, style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
        Text('${e.xp} XP', style: AppText.heading(14, w: FontWeight.w700, color: e.you ? p.primaryText : p.ink)),
      ]),
    );
  }
}

class _LeaguesTab extends ConsumerWidget {
  const _LeaguesTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final cur = ref.watch(userProvider.select((u) => u.leagueIndex));
    const reqs = ['Start here', 'Top 10 in Tribunal', 'Top 10 in District', 'Top 7 in Sessions', 'Top 7 in High Court', 'Top 3 in Supreme Court'];
    return Column(children: [
      for (final (i, t) in LeagueTier.values.indexed) ...[
        AppCard(
          color: i == cur ? p.primaryTint.withValues(alpha: 0.6) : p.surface,
          borderColor: i == cur ? p.primary : null,
          borderWidth: i == cur ? 2 : 1,
          child: Row(children: [
            LeagueBadge(t, size: 52, locked: i > cur),
            const SizedBox(width: 14),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(t.title, style: AppText.heading(17, color: i > cur ? p.muted : p.ink)), Text(i == cur ? 'Your league now' : (i < cur ? 'Completed' : reqs[i]), style: AppText.small(color: p.muted, w: FontWeight.w400))])),
            if (i < cur) const Sym('check_circle', size: 24, color: AppColors.mint, fill: true),
          ]),
        ),
        const SizedBox(height: 10),
      ],
    ]);
  }
}

class _BattlesTab extends ConsumerWidget {
  const _BattlesTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final user = ref.watch(userProvider);
    final c = ref.watch(contentProvider);
    final total = user.battlesWon + user.battlesLost;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(22)),
        child: Row(children: [
          const GloveBadge(size: 84),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('1 v 1 Battle', style: AppText.heading(22, color: Colors.white)),
              const SizedBox(height: 2),
              Text('5 rounds · 15 seconds each. Faster correct answers score more.', style: AppText.small(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w400)),
              const SizedBox(height: 12),
              AppButton('Find a real opponent', kind: BtnKind.yellow, height: 46, expand: false, fontSize: 14, onPressed: () => context.push(R.battle)),
            ]),
          ),
        ]),
      ),
      const SizedBox(height: 14),
      Row(children: [
        Expanded(child: StatTile(value: '${user.battlesWon}', label: 'Won')),
        const SizedBox(width: 10),
        Expanded(child: StatTile(value: '${user.battlesLost}', label: 'Lost')),
        const SizedBox(width: 10),
        Expanded(child: StatTile(value: total == 0 ? '0%' : '${(user.battlesWon / total * 100).round()}%', label: 'Win rate')),
      ]),
      const SizedBox(height: 18),
      Text('Practice against a sample opponent', style: AppText.h2(color: p.ink)),
      Text('Sample profiles, not real learners. Practice matches do not count for rankings.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
      const SizedBox(height: 8),
      for (final o in c.opponents)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: AppCard(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              Avatar(o.name, size: 42),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(o.name, style: AppText.heading(15, color: p.ink)), Text('${o.city} · ${o.won}W ${o.lost}L · ${o.xp} XP', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
              AppButton('Battle', kind: BtnKind.tint, height: 40, expand: false, fontSize: 13, onPressed: () => context.push(R.battle)),
            ]),
          ),
        ),
    ]);
  }
}

/// Promotion / demotion status for the week.
class PromotionScreen extends ConsumerWidget {
  const PromotionScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final user = ref.watch(userProvider);
    final rank = ref.watch(myRankProvider);
    final prog = ref.watch(progressProvider);
    final table = ref.watch(leagueTableProvider);
    final tier = LeagueTier.values[user.leagueIndex.clamp(0, 5)];
    final next = LeagueTier.values[(user.leagueIndex + 1).clamp(0, 5)];
    final real = table.where((e) => !e.sample).toList();
    final inZone = rank <= promotionZoneSize;
    final cutoff = real.length >= promotionZoneSize ? real[promotionZoneSize - 1].xp : 0;
    final gap = (cutoff - user.weeklyXp + 1).clamp(0, 99999);
    return PageScaffold(
      title: 'Promotion',
      bottom: inZone
          ? AppButton('Keep earning XP', onPressed: () => context.go(R.practice))
          : Column(mainAxisSize: MainAxisSize.min, children: [
              AppButton('Take a quiz · +20 XP', onPressed: () => context.go(R.practice)),
              if (prog.stayOrders > 0) ...[
                const SizedBox(height: 8),
                AppButton('Use a stay order (${prog.stayOrders} left)', kind: BtnKind.outline, height: 48, icon: 'gavel', onPressed: () async {
                  final ok = await confirmDialog(context, title: 'Use a stay order?', message: 'It protects you from demotion this week. You have ${prog.stayOrders}.', confirm: 'Use it');
                  if (ok && context.mounted) {
                    ref.read(progressProvider.notifier).useStayOrder();
                    showToast(context, 'Demotion paused for this week', icon: 'gavel');
                  }
                }),
              ],
            ]),
      child: Column(children: [
        const SizedBox(height: 10),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          LeagueBadge(tier, size: 84),
          const SizedBox(width: 16),
          Sym('arrow_forward', size: 28, color: p.iconMuted),
          const SizedBox(width: 16),
          LeagueBadge(next, size: 84, locked: !inZone),
        ]),
        const SizedBox(height: 18),
        Text(inZone ? 'On track for ${next.title}' : 'Close to the promotion zone', textAlign: TextAlign.center, style: AppText.h1(color: p.ink)),
        const SizedBox(height: 6),
        Text(inZone ? 'You are #$rank. The top $promotionZoneSize at week end move up.' : 'You are #$rank. Earn $gap more XP to reach the top $promotionZoneSize.', textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
        const SizedBox(height: 22),
        AppCard(
          child: Column(children: [
            Row(children: [Text('Weekly XP', style: AppText.heading(14, color: p.muted)), const Spacer(), Text('${user.weeklyXp} / ${cutoff + 1}', style: AppText.heading(14, color: p.ink))]),
            const SizedBox(height: 10),
            BarProgress(value: (user.weeklyXp / (cutoff + 1)).clamp(0.0, 1.0), height: 12, color: inZone ? AppColors.mint : AppColors.primary),
          ]),
        ),
        if (ref.watch(serverLeagueProvider) != null) ...[
          const SizedBox(height: 10),
          Text('Standings are live. Moving between leagues at the end of the week is not switched on yet.', textAlign: TextAlign.center, style: AppText.small(color: p.muted, w: FontWeight.w400)),
        ],
        const SizedBox(height: 12),
        GroupCard(children: [
          const ListRow(icon: 'quiz', title: 'Daily quiz', trailingText: '+20 XP', chevron: false),
          const ListRow(icon: 'sports_mma', title: 'Win a battle', trailingText: '+30 XP', chevron: false),
          const ListRow(icon: 'workspace_premium', title: 'Mock exam section', trailingText: '+40 XP', chevron: false),
        ]),
      ]),
    );
  }
}

/// Battle lobby: choose a topic, find an opponent.
class BattleLobbyScreen extends ConsumerStatefulWidget {
  const BattleLobbyScreen({super.key});

  @override
  ConsumerState<BattleLobbyScreen> createState() => _LobbyState();
}

class _LobbyState extends ConsumerState<BattleLobbyScreen> {
  String topic = 'Mixed';
  static const topics = [('Mixed', 'shuffle'), ('BNS and BNSS', 'gavel'), ('Constitution', 'account_balance'), ('Contract', 'handshake')];

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final user = ref.watch(userProvider);
    return PageScaffold(
      title: 'Battle',
      bottom: Column(mainAxisSize: MainAxisSize.min, children: [
        AppButton('Find a real opponent', icon: 'search', onPressed: () {
          ref.read(battleProvider.notifier).findOnline(topic);
          context.push(R.battleMatch);
        }),
        const SizedBox(height: 8),
        AppButton('Practice vs sample opponent', kind: BtnKind.outline, height: 48, icon: 'school', onPressed: () {
          ref.read(battleProvider.notifier).findMatch(topic);
          context.push(R.battleMatch);
        }),
      ]),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Center(child: GloveBadge(size: 150)),
        Center(child: Text('Pick your battlefield', style: AppText.h1(color: p.ink))),
        const SizedBox(height: 4),
        Center(child: Text('5 questions, 15 seconds each. A real match is scored by the server and counts for rankings. Practice matches do not.', textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted))),
        const SizedBox(height: 20),
        Wrap(spacing: 10, runSpacing: 10, children: [
          for (final t in topics) FilterPill(t.$1, icon: t.$2, selected: topic == t.$1, onTap: () => setState(() => topic = t.$1)),
        ]),
        const SizedBox(height: 22),
        AppCard(
          child: Row(children: [
            Avatar(user.name, size: 44),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(user.name, style: AppText.heading(16, color: p.ink)), Text('${user.battlesWon}W ${user.battlesLost}L · ${user.weeklyXp} XP this week', style: AppText.caption(color: p.muted, w: FontWeight.w500))])),
          ]),
        ),
      ]),
    );
  }
}

/// "Opponent found" then the 3-2-1 countdown.
class BattleMatchScreen extends ConsumerStatefulWidget {
  const BattleMatchScreen({super.key});

  @override
  ConsumerState<BattleMatchScreen> createState() => _MatchState();
}

class _MatchState extends ConsumerState<BattleMatchScreen> with SingleTickerProviderStateMixin {
  /// Entrance: fighters slide in, then the VS mark lands with a flash and a ring.
  late final AnimationController _enter = AnimationController(vsync: this, duration: const Duration(milliseconds: 1300));
  bool _hit = false;

  @override
  void initState() {
    super.initState();
    _enter.addListener(() {
      if (!_hit && _enter.value >= 0.4) {
        _hit = true;
        playFx(ref, Fx.impact);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (reducedMotion(context)) {
        _enter.value = 1;
      } else {
        _enter.forward();
      }
    });
    Future.delayed(const Duration(milliseconds: 1400), () {
      if (mounted && ref.read(battleProvider)?.phase == BattlePhase.found) ref.read(battleProvider.notifier).startCountdown();
    });
  }

  @override
  void dispose() {
    _enter.dispose();
    super.dispose();
  }

  double _seg(double a, double b, [Curve curve = Curves.easeOutCubic]) => curve.transform(((_enter.value - a) / (b - a)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final b = ref.watch(battleProvider);
    final user = ref.watch(userProvider);
    ref.listen(battleProvider, (prev, next) {
      if (next?.phase == BattlePhase.live) context.pushReplacement(R.battleLive);
    });
    if (b == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? context.go(R.arena) : null);
      return const Scaffold();
    }
    final counting = b.phase == BattlePhase.countdown;
    ref.listen(battleProvider.select((x) => x?.countdown), (prev, now) {
      if (now != null && now != prev && ref.read(battleProvider)?.phase == BattlePhase.countdown) playFx(ref, Fx.tick);
    });
    return Scaffold(
      backgroundColor: AppColors.ink,
      body: SafeArea(
        child: Column(children: [
          Align(alignment: Alignment.centerLeft, child: RoundIconButton('close', label: 'Cancel', color: Colors.white, onTap: () {
            ref.read(battleProvider.notifier).clear();
            context.go(R.arena);
          })),
          const Spacer(),
          Text(counting ? 'Get ready' : (b.phase == BattlePhase.lobby ? 'Finding an opponent…' : (b.online ? 'Opponent found' : 'Practice opponent')), style: AppText.heading(16, color: AppColors.yellow)),
          if (b.notice != null) ...[
            const SizedBox(height: 10),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 28), child: Text(b.notice!, textAlign: TextAlign.center, style: AppText.body(14, color: Colors.white))),
            const SizedBox(height: 10),
            AppButton('Back to Arena', kind: BtnKind.yellow, expand: false, height: 44, onPressed: () {
              ref.read(battleProvider.notifier).clear();
              context.go(R.arena);
            }),
          ],
          const SizedBox(height: 24),
          AnimatedBuilder(
            animation: _enter,
            builder: (context, _) {
              final slide = _seg(0, 0.4);
              final vs = _seg(0.34, 0.5, Curves.easeOutBack);
              final flash = math.sin(_seg(0.4, 0.58, Curves.linear) * math.pi);
              final ring = _seg(0.4, 0.8);
              return Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                Opacity(opacity: slide, child: Transform.translate(offset: Offset(-70 * (1 - slide), 0), child: _Fighter(name: 'You', sub: '${user.weeklyXp} XP', color: p.primary))),
                SizedBox(
                  width: 64,
                  height: 64,
                  child: Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [
                    if (ring > 0 && ring < 1) Container(width: 60 + 80 * ring, height: 60 + 80 * ring, decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppColors.yellow.withValues(alpha: 0.7 * (1 - ring)), width: 2.5))),
                    if (flash > 0.02) Container(width: 54, height: 54, decoration: BoxDecoration(shape: BoxShape.circle, color: Colors.white.withValues(alpha: 0.28 * flash))),
                    Opacity(opacity: vs.clamp(0.0, 1.0), child: Transform.scale(scale: 0.6 + 0.4 * vs, child: Text('VS', style: AppText.heading(28, color: Colors.white)))),
                  ]),
                ),
                Opacity(opacity: slide, child: Transform.translate(offset: Offset(70 * (1 - slide), 0), child: _Fighter(name: b.opponent.name, sub: b.online ? b.opponent.city : '${b.opponent.city} · ${b.opponent.xp} XP · sample', color: AppColors.coral))),
              ]);
            },
          ),
          const SizedBox(height: 30),
          Text(b.topic, style: AppText.heading(15, color: Colors.white.withValues(alpha: 0.8))),
          const SizedBox(height: 18),
          AnimatedSwitcher(
            duration: const Duration(milliseconds: 250),
            transitionBuilder: (c, a) => ScaleTransition(scale: a, child: FadeTransition(opacity: a, child: c)),
            child: counting ? _CountdownNumber(key: ValueKey(b.countdown), value: b.countdown) : const SizedBox(key: ValueKey('x'), height: 96, child: Center(child: CircularProgressIndicator(color: AppColors.yellow))),
          ),
          const Spacer(flex: 2),
        ]),
      ),
    );
  }
}

/// Big countdown digit with a ring that empties over the second.
class _CountdownNumber extends StatelessWidget {
  const _CountdownNumber({super.key, required this.value});
  final int value;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 120,
      height: 120,
      child: TweenAnimationBuilder<double>(
        tween: Tween(begin: 1, end: reducedMotion(context) ? 1 : 0),
        duration: const Duration(seconds: 1),
        builder: (_, v, child) => CustomPaint(painter: _CountRingPainter(v), child: child),
        child: Center(child: Text('$value', style: AppText.heading(72, color: AppColors.yellow))),
      ),
    );
  }
}

class _CountRingPainter extends CustomPainter {
  _CountRingPainter(this.v);
  final double v;

  @override
  void paint(Canvas canvas, Size s) {
    final r = Rect.fromCircle(center: s.center(Offset.zero), radius: s.width / 2 - 4);
    canvas.drawCircle(r.center, r.width / 2, Paint()..style = PaintingStyle.stroke..strokeWidth = 5..color = Colors.white.withValues(alpha: 0.12));
    canvas.drawArc(r, -math.pi / 2, 2 * math.pi * v, false, Paint()..style = PaintingStyle.stroke..strokeWidth = 5..strokeCap = StrokeCap.round..color = AppColors.yellow);
  }

  @override
  bool shouldRepaint(_CountRingPainter o) => o.v != v;
}

class _Fighter extends StatelessWidget {
  const _Fighter({required this.name, required this.sub, required this.color});
  final String name;
  final String sub;
  final Color color;

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 120,
        child: Column(children: [
          Avatar(name, size: 80, color: color, fg: Colors.white, ring: true),
          const SizedBox(height: 10),
          Text(name, style: AppText.heading(16, color: Colors.white)),
          Text(sub, textAlign: TextAlign.center, style: AppText.caption(color: Colors.white.withValues(alpha: 0.7), w: FontWeight.w500)),
        ]),
      );
}

/// Live round.
class BattleLiveScreen extends ConsumerWidget {
  const BattleLiveScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final b = ref.watch(battleProvider);
    final c = ref.watch(contentProvider);
    ref.listen(battleProvider, (prev, next) {
      if (next?.phase == BattlePhase.verdict) context.pushReplacement(R.battleVerdict);
    });
    if (b == null || b.phase == BattlePhase.verdict) {
      WidgetsBinding.instance.addPostFrameCallback((_) => context.mounted ? context.go(R.arena) : null);
      return const Scaffold();
    }
    final q = b.current ?? c.question(b.questionIds[b.index])!;
    final last = b.results.isNotEmpty && b.revealed ? b.results.last : null;
    final low = b.secondsLeft <= 5;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final ok = await confirmDialog(context, title: 'Forfeit battle?', message: 'You will lose this match.', confirm: 'Forfeit', danger: true);
        if (ok && context.mounted) {
          ref.read(battleProvider.notifier).clear();
          context.go(R.arena);
        }
      },
      child: Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: _ScoreBox(label: 'You', score: b.myScore, locked: b.locked, color: p.primary)),
                const SizedBox(width: 12),
                Ring(value: b.secondsLeft / BattleState.roundSeconds, size: 64, stroke: 6, color: low ? AppColors.wrong : AppColors.primary, track: p.border, child: Text('${b.secondsLeft}', style: AppText.heading(20, color: low ? AppColors.wrongText : p.ink))),
                const SizedBox(width: 12),
                Expanded(child: _ScoreBox(label: b.opponent.name, score: b.oppScore, locked: b.oppLocked, color: AppColors.coral, right: true, hidden: b.online)),
              ]),
              const SizedBox(height: 14),
              Text('Round ${b.index + 1} of ${BattleState.rounds}', style: AppText.caption(color: p.muted)),
              const SizedBox(height: 6),
              BarProgress(value: (b.index + (b.revealed ? 1 : 0)) / BattleState.rounds, height: 6),
              const SizedBox(height: 16),
              Expanded(
                child: SingleChildScrollView(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(q.stem, style: AppText.heading(19, color: p.ink, height: 1.35)),
                    const SizedBox(height: 16),
                    for (final (i, o) in q.options.indexed) Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: OptionTile(
                        letter: String.fromCharCode(65 + i),
                        text: o,
                        state: b.revealed ? (i == b.answerOf(q) ? OptionState.correct : (i == b.selected ? OptionState.wrong : OptionState.dim)) : (i == b.selected ? OptionState.selected : OptionState.idle),
                        onTap: b.locked || b.revealed ? null : () => ref.read(battleProvider.notifier).select(i),
                      ),
                    ),
                    if (b.waiting) Padding(padding: const EdgeInsets.only(top: 8), child: Text('All rounds answered. Waiting for ${b.opponent.name} to finish…', style: AppText.body(14, w: FontWeight.w600, color: p.muted))),
                    if (b.notice != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(b.notice!, style: AppText.body(14, w: FontWeight.w600, color: AppColors.wrongText))),
                    if (last != null && b.online)
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
                        child: Text(last.meCorrect == true ? 'Correct! +${last.me} points. The final score is shown when ${b.opponent.name} finishes.' : (last.meCorrect == null ? 'Time up. The final score is shown when ${b.opponent.name} finishes.' : 'Not this time. The final score is shown when ${b.opponent.name} finishes.'), style: AppText.body(14, w: FontWeight.w600, color: AppColors.ink)),
                      )
                    else if (last != null)
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(color: AppColors.amberWash, borderRadius: BorderRadius.circular(14)),
                        child: Text(last.meCorrect == true ? 'Correct! +${last.me} points. ${b.opponent.name} ${last.oppCorrect == true ? 'also scored +${last.opp}' : 'missed'}.' : (last.meCorrect == null ? 'Time up. ${b.opponent.name} ${last.oppCorrect == true ? 'scored +${last.opp}' : 'missed too'}.' : 'Not this time. ${b.opponent.name} ${last.oppCorrect == true ? 'scored +${last.opp}' : 'missed too'}.'), style: AppText.body(14, w: FontWeight.w600, color: AppColors.ink)),
                      ),
                  ]),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

class _ScoreBox extends StatelessWidget {
  const _ScoreBox({required this.label, required this.score, required this.locked, required this.color, this.right = false, this.hidden = false});
  final bool hidden;
  final String label;
  final int score;
  final bool locked;
  final Color color;
  final bool right;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Column(crossAxisAlignment: right ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
      Row(mainAxisSize: MainAxisSize.min, children: [
        if (right) ...[if (locked) const Sym('lock', size: 14, color: AppColors.mint, fill: true), const SizedBox(width: 4)],
        Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted))),
        if (!right) ...[const SizedBox(width: 4), if (locked) const Sym('lock', size: 14, color: AppColors.mint, fill: true)],
      ]),
      Text(hidden ? '?' : '$score', style: AppText.heading(30, color: color)),
    ]);
  }
}

/// Result of a battle.
class BattleVerdictScreen extends ConsumerStatefulWidget {
  const BattleVerdictScreen({super.key});

  @override
  ConsumerState<BattleVerdictScreen> createState() => _VerdictState();
}

class _VerdictState extends ConsumerState<BattleVerdictScreen> {
  late final BattleState? b = ref.read(battleProvider);

  @override
  void initState() {
    super.initState();
    final s = b;
    if (s != null) {
      if (s.won && s.myScore != s.oppScore) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) playFx(ref, Fx.gavel);
        });
      }
      // A practice match pays nothing and never changes weekly XP or rankings. A real match was paid (or not) by the
      // backend, whose totals the controller has already read back.
      Future.microtask(() {
        if (s.won) ref.read(progressProvider.notifier).battleWon();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final s = b;
    final c = ref.watch(contentProvider);
    if (s == null) return Scaffold(body: EmptyState(title: 'No battle found', action: 'Back to Arena', onAction: () => context.go(R.arena)));
    final tie = s.myScore == s.oppScore;
    final won = s.won && !tie;
    return PageScaffold(
      title: 'Verdict',
      showBack: false,
      bottom: Row(children: [
        Expanded(child: AppButton('Arena', kind: BtnKind.outline, onPressed: () {
          ref.read(battleProvider.notifier).clear();
          context.go(R.arena);
        })),
        const SizedBox(width: 10),
        Expanded(child: AppButton('Rematch', onPressed: () {
          final t = s.topic;
          if (s.online) {
            ref.read(battleProvider.notifier).findOnline(t);
          } else {
            ref.read(battleProvider.notifier).findMatch(t);
          }
          context.pushReplacement(R.battleMatch);
        })),
      ]),
      child: Column(children: [
        Pic(won ? Img.owlCelebrate : Img.owlThink, size: 140),
        _title(context, Text(tie ? 'A draw' : (won ? 'You win!' : 'Defeat'), style: AppText.display(color: p.ink)), won),
        const SizedBox(height: 4),
        Row(mainAxisSize: MainAxisSize.min, children: [
          CountUp(to: s.myScore, delay: const Duration(milliseconds: 350), duration: const Duration(milliseconds: 800), builder: (_, v) => Text('$v', style: AppText.heading(30, color: won ? AppColors.mintTextDark : p.muted))),
          Text('  :  ', style: AppText.heading(30, color: won ? AppColors.mintTextDark : p.muted)),
          CountUp(to: s.oppScore, delay: const Duration(milliseconds: 350), duration: const Duration(milliseconds: 800), builder: (_, v) => Text('$v', style: AppText.heading(30, color: won ? AppColors.mintTextDark : p.muted))),
        ]),
        const SizedBox(height: 4),
        _later(
          context,
          1250,
          Text(
            !s.online
                ? 'Practice match · no XP, no ranking'
                : (s.earnedXp > 0 || s.earnedCoins > 0 ? '+${s.earnedXp} XP${s.earnedCoins > 0 ? ' · +${s.earnedCoins} coins' : ''}' : 'Ranked match'),
            style: AppText.heading(14, color: p.primary),
          ),
        ),
        const SizedBox(height: 20),
        GroupCard(children: [
          for (final (i, r) in s.results.indexed)
            _later(
              context,
              1350 + i * 110,
              ListRow(
              leading: Container(width: 30, height: 30, alignment: Alignment.center, decoration: BoxDecoration(color: r.meCorrect == true ? AppColors.mint : AppColors.wrong, shape: BoxShape.circle), child: Sym(r.meCorrect == true ? 'check' : 'close', size: 18, color: Colors.white)),
              title: 'Round ${i + 1}',
              subtitle: c.question(r.questionId)?.topic,
              trailingText: '${r.me} : ${r.opp}',
              chevron: false,
            ),
            ),
        ]),
      ]),
    );
  }

  /// Title lands like a gavel strike on a win; fades in otherwise.
  Widget _title(BuildContext context, Widget w, bool won) {
    if (reducedMotion(context)) return w;
    if (!won) return w.animate().fadeIn(duration: 350.ms);
    return w.animate().fadeIn(duration: 160.ms).scale(begin: const Offset(1.35, 1.35), end: const Offset(1, 1), duration: 340.ms, curve: Curves.easeOutCubic);
  }

  Widget _later(BuildContext context, int ms, Widget w) {
    if (reducedMotion(context)) return w;
    return w.animate(delay: Duration(milliseconds: ms)).fadeIn(duration: 280.ms).slideY(begin: 0.2, end: 0, curve: Curves.easeOutCubic);
  }
}
