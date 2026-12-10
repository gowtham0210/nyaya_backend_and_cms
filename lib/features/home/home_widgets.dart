import 'dart:async';

import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/effects.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/arena.dart';
import '../../data/models/discover.dart';
import '../../data/models/learning.dart';
import '../../state/league_state.dart';
import '../../state/progress_state.dart';

/// Row of numbered lesson dots with a reward chest at the end.
class LessonDots extends StatelessWidget {
  const LessonDots({super.key, required this.lessons, required this.done, required this.currentIndex, this.onTapLesson});

  final List<Lesson> lessons;
  final Set<String> done;
  final int currentIndex;
  final ValueChanged<Lesson>? onTapLesson;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final items = <Widget>[];
    for (var i = 0; i < lessons.length; i++) {
      final isDone = done.contains(lessons[i].id);
      final isCur = i == currentIndex;
      if (i > 0) {
        items.add(Expanded(child: Container(height: 4, decoration: BoxDecoration(color: isDone || (done.contains(lessons[i - 1].id)) ? AppColors.mint : p.border, borderRadius: BorderRadius.circular(2)))));
      }
      items.add(Pressable(
        onTap: onTapLesson == null ? null : () => onTapLesson!(lessons[i]),
        semanticLabel: 'Lesson ${i + 1}',
        child: Container(
          width: isCur ? 44 : 32,
          height: isCur ? 44 : 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: isDone ? AppColors.mint : (isCur ? p.primary : p.border),
            border: isCur ? Border.all(color: p.primaryTint, width: 4) : null,
          ),
          child: isDone ? const Sym('check', size: 18, color: Colors.white) : Text('${i + 1}', style: AppText.heading(isCur ? 16 : 13, color: isCur ? Colors.white : p.muted)),
        ),
      ));
    }
    items.add(Expanded(child: Container(height: 4, color: p.border)));
    items.add(const Pic(Img.rewardChest, size: 38));
    return Row(children: items);
  }
}

/// Purple hero for the daily quiz with the minutes ring.
class DailyQuizHero extends StatelessWidget {
  const DailyQuizHero({super.key, required this.minutes, required this.goalMin, required this.onStart, this.title = '5 questions on BNS and Constitution', this.xp = 50});
  final String title;
  final int xp;
  final int minutes;
  final int goalMin;
  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(color: AppColors.primary, borderRadius: BorderRadius.circular(24)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text("TODAY'S DAILY QUIZ", style: AppText.caption(color: Colors.white.withValues(alpha: 0.8)).copyWith(letterSpacing: 1.1)),
                    const SizedBox(height: 6),
                    Text(title, style: AppText.heading(20, w: FontWeight.w800, color: Colors.white, height: 1.25)),
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(color: AppColors.yellow, borderRadius: BorderRadius.circular(999)),
                      child: Text('+$xp XP', style: AppText.heading(12, w: FontWeight.w800, color: AppColors.ink)),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Ring(
                value: minutes / goalMin,
                size: 84,
                stroke: 9,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('${minutes.clamp(0, goalMin)}/$goalMin', style: AppText.heading(18, color: Colors.white)),
                    Text('min', style: AppText.caption(color: Colors.white.withValues(alpha: 0.8), w: FontWeight.w500)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          AppButton('Start daily quiz', kind: BtnKind.yellow, trailing: 'arrow_forward', onPressed: onStart),
        ],
      ),
    );
  }
}

/// "Continue learning" card with lesson dots.
class ContinueLearningCard extends StatelessWidget {
  const ContinueLearningCard({super.key, required this.chapter, required this.subject, required this.done, required this.onStart, required this.onLesson});

  final Chapter chapter;
  final Subject subject;
  final Set<String> done;
  final void Function(Lesson) onStart;
  final void Function(Lesson) onLesson;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    var idx = chapter.lessons.indexWhere((l) => !done.contains(l.id));
    final complete = idx < 0;
    if (complete) idx = chapter.lessons.length - 1;
    final cur = chapter.lessons[idx];
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              SubjectMark(subject.code, size: 48),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(chapter.title, style: AppText.small(color: p.muted)),
                    Text(cur.title, style: AppText.heading(17, color: p.ink, height: 1.2)),
                    Text('Lesson ${cur.number} of ${chapter.lessons.length} · ${cur.minutes} min', style: AppText.small(color: p.muted, w: FontWeight.w400)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          LessonDots(lessons: chapter.lessons, done: done, currentIndex: idx, onTapLesson: onLesson),
          const SizedBox(height: 14),
          AppButton(complete ? 'Review lesson ${cur.number}' : 'Continue lesson ${cur.number}', onPressed: () => onStart(cur)),
        ],
      ),
    );
  }
}

/// League snippet: three rows around the learner's rank.
class LeagueSnippet extends ConsumerWidget {
  const LeagueSnippet({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final table = ref.watch(leagueTableProvider);
    final me = table.firstWhere((e) => e.you);
    final from = (me.rank - 2).clamp(0, table.length - 3);
    final rows = table.sublist(from, from + 3);
    final away = me.rank - promotionZoneSize;
    final inZone = away <= 0;
    return AppCard(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
      child: Column(
        children: [
          Row(
            children: [
              const LeagueBadge(LeagueTier.high, size: 44),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('High Court League', style: AppText.heading(17, color: p.ink)),
                    Text('Ends in 2d 6h', style: AppText.small(color: p.muted, w: FontWeight.w400)),
                  ],
                ),
              ),
              TextLink('View table', onTap: () => context.go(R.arena)),
            ],
          ),
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(color: p.dark ? const Color(0xFF14382C) : AppColors.mintWash, borderRadius: BorderRadius.circular(12)),
            child: Row(
              children: [
                const Sym('trending_up', size: 20, color: AppColors.mintText),
                const SizedBox(width: 8),
                Expanded(child: Text(inZone ? "You're in the promotion zone" : "You're $away spot${away == 1 ? '' : 's'} from the promotion zone", style: AppText.small(color: p.dark ? Colors.white : AppColors.mintTextDark, w: FontWeight.w700))),
              ],
            ),
          ),
          const SizedBox(height: 4),
          for (final e in rows) _LeagueRow(e),
        ],
      ),
    );
  }
}

class _LeagueRow extends StatelessWidget {
  const _LeagueRow(this.e);
  final LeagueEntry e;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final you = e.you;
    return Container(
      height: 44,
      margin: const EdgeInsets.symmetric(vertical: 2),
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(color: you ? p.primaryTint : Colors.transparent, borderRadius: BorderRadius.circular(12)),
      child: Row(
        children: [
          SizedBox(width: 24, child: Text('${e.rank}', style: AppText.heading(15, w: FontWeight.w700, color: you ? p.primaryText : p.muted))),
          Avatar(you ? 'A' : e.name, size: 30, color: you ? p.primary : p.primaryTint, fg: you ? Colors.white : p.primaryText),
          const SizedBox(width: 10),
          Expanded(child: Text(e.name, style: AppText.body(15, w: you ? FontWeight.w700 : FontWeight.w500, color: you ? p.primaryText : p.ink))),
          Text('${_n(e.xp)} XP', style: AppText.heading(14, w: FontWeight.w700, color: you ? p.primaryText : p.ink)),
        ],
      ),
    );
  }
}

String _n(int v) => v.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]},');
String fmtNum(int v) => _n(v);

/// Daily quests card.
class QuestsCard extends ConsumerWidget {
  const QuestsCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final prog = ref.watch(progressProvider);
    final quests = [
      ('Earn 50 XP', prog.xpToday.clamp(0, 50), 50, AppColors.yellow),
      ('Answer 10 BNS questions', 10, 10, AppColors.mint),
      ('Win 1 Courtroom Battle', prog.battleWinsToday.clamp(0, 1), 1, AppColors.mint),
    ];
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
      child: Column(
        children: [
          for (final (i, q) in quests.indexed) ...[
            if (i > 0) Divider(color: p.divider),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(q.$1, style: AppText.body(15, w: FontWeight.w600, color: p.ink)),
                        const SizedBox(height: 8),
                        BarProgress(value: q.$2 / q.$3, height: 8, color: q.$4),
                      ],
                    ),
                  ),
                  const SizedBox(width: 16),
                  if (q.$2 >= q.$3)
                    Container(width: 28, height: 28, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 18, color: Colors.white))
                  else
                    Text('${q.$2}/${q.$3}', style: AppText.small(color: p.muted)),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Icon tile in the Quick practice grid.
class QuickTile extends StatelessWidget {
  const QuickTile({super.key, this.asset, this.vs = false, required this.title, required this.subtitle, required this.onTap});
  final String? asset;
  final bool vs;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (asset != null) Pic(asset!, size: 48) else const GloveBadge(size: 48),
          const SizedBox(height: 10),
          Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.heading(15, w: FontWeight.w700, color: p.ink)),
          Text(subtitle, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.muted, w: FontWeight.w400)),
        ],
      ),
    );
  }
}

/// Floating "Ask Senior" pill.
class AskSeniorFab extends StatelessWidget {
  const AskSeniorFab({super.key});

  @override
  Widget build(BuildContext context) {
    return Pressable(
      onTap: () => context.push(R.ask),
      semanticLabel: 'Ask Senior',
      child: Container(
        height: 52,
        padding: const EdgeInsets.fromLTRB(6, 6, 18, 6),
        decoration: BoxDecoration(
          color: AppColors.ink,
          borderRadius: BorderRadius.circular(999),
          boxShadow: [BoxShadow(color: AppColors.ink.withValues(alpha: 0.25), blurRadius: 16, offset: const Offset(0, 6))],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: const BoxDecoration(color: AppColors.primaryTint, shape: BoxShape.circle),
              child: const ClipOval(child: Pic(Img.owlAvatar, size: 40, fit: BoxFit.cover)),
            ),
            const SizedBox(width: 10),
            Text('Ask Senior', style: AppText.heading(16, w: FontWeight.w700, color: Colors.white)),
          ],
        ),
      ),
    );
  }
}

/// Swipeable, auto-advancing carousel of the latest High Court updates.
class CourtUpdatesCarousel extends ConsumerStatefulWidget {
  const CourtUpdatesCarousel({super.key, required this.items});
  final List<FeedItem> items;

  @override
  ConsumerState<CourtUpdatesCarousel> createState() => _CourtUpdatesState();
}

class _CourtUpdatesState extends ConsumerState<CourtUpdatesCarousel> {
  final PageController _pc = PageController(viewportFraction: 0.88);
  Timer? _timer;
  int _page = 0;

  static const _grads = [
    [Color(0xFF5B3FD9), Color(0xFF3A2A9E)],
    [Color(0xFF0E8F6B), Color(0xFF0A5E56)],
    [Color(0xFFE5622E), Color(0xFFB02E3F)],
    [Color(0xFF1E5BD9), Color(0xFF16377F)],
  ];

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!mounted || !_pc.hasClients || widget.items.length < 2) return;
      _pc.animateToPage((_page + 1) % widget.items.length, duration: const Duration(milliseconds: 500), curve: Curves.easeOutCubic);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _pc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Column(children: [
      SizedBox(
        height: 196,
        child: PageView.builder(
          controller: _pc,
          padEnds: false,
          clipBehavior: Clip.none,
          itemCount: widget.items.length,
          onPageChanged: (i) => setState(() => _page = i),
          itemBuilder: (_, i) {
            final f = widget.items[i];
            final g = _grads[i % _grads.length];
            final read = ref.watch(libraryProvider).isRead('feed:${f.id}');
            return AnimatedScale(
              scale: i == _page ? 1 : 0.95,
              duration: const Duration(milliseconds: 250),
              child: Padding(
                padding: const EdgeInsets.only(right: 10),
                child: Pressable(
                  onTap: () => context.push(R.article(f.id)),
                  child: Container(
                    clipBehavior: Clip.antiAlias,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(24),
                      gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: g),
                      boxShadow: [BoxShadow(color: g.last.withValues(alpha: 0.35), blurRadius: 16, offset: const Offset(0, 8))],
                    ),
                    child: Stack(children: [
                      Positioned(right: -18, top: -14, child: Transform.rotate(angle: -0.2, child: Sym('account_balance', size: 120, color: Colors.white.withValues(alpha: 0.12), fill: true))),
                      Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                              decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.2), borderRadius: BorderRadius.circular(999)),
                              child: Row(mainAxisSize: MainAxisSize.min, children: [
                                const Sym('gavel', size: 14, color: Colors.white),
                                const SizedBox(width: 5),
                                Text(f.court.toUpperCase(), style: AppText.caption(color: Colors.white).copyWith(letterSpacing: 0.6, fontSize: 11)),
                              ]),
                            ),
                            const Spacer(),
                            if (!read && i == 0)
                              Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: AppColors.yellow, borderRadius: BorderRadius.circular(999)), child: Text('NEW', style: AppText.caption(color: AppColors.ink).copyWith(fontSize: 10, letterSpacing: 0.8))),
                          ]),
                          const SizedBox(height: 12),
                          Expanded(child: Text(f.title, maxLines: 3, overflow: TextOverflow.ellipsis, style: AppText.heading(18, color: Colors.white, height: 1.25))),
                          Row(children: [
                            const Sym('calendar_today', size: 13, color: Colors.white70),
                            const SizedBox(width: 5),
                            Expanded(child: Text('${f.date} · ${f.readMin} min', maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: Colors.white.withValues(alpha: 0.85), w: FontWeight.w500))),
                            Container(
                              padding: const EdgeInsets.fromLTRB(12, 6, 8, 6),
                              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(999)),
                              child: Row(mainAxisSize: MainAxisSize.min, children: [
                                Text('Read', style: AppText.heading(13, color: g.last)),
                                const SizedBox(width: 2),
                                Sym('arrow_forward', size: 16, color: g.last),
                              ]),
                            ).animate(onPlay: (c) => c.repeat(reverse: true)).moveX(begin: 0, end: 3, duration: 900.ms, curve: Curves.easeInOut),
                          ]),
                        ]),
                      ),
                    ]),
                  ),
                ),
              ),
            );
          },
        ),
      ),
      const SizedBox(height: 10),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        for (var i = 0; i < widget.items.length; i++)
          AnimatedContainer(duration: const Duration(milliseconds: 250), margin: const EdgeInsets.symmetric(horizontal: 3), width: i == _page ? 20 : 6, height: 6, decoration: BoxDecoration(color: i == _page ? p.primary : p.border, borderRadius: BorderRadius.circular(999))),
      ]),
    ]);
  }
}

/// Section title with a pulsing "live" dot.
class LiveSectionHeader extends StatelessWidget {
  const LiveSectionHeader(this.title, {super.key, required this.action, required this.onAction});
  final String title;
  final String action;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Row(children: [
      SizedBox(
        width: 14,
        height: 14,
        child: Stack(alignment: Alignment.center, children: [
          Container(width: 14, height: 14, decoration: BoxDecoration(color: AppColors.wrong.withValues(alpha: 0.25), shape: BoxShape.circle)).animate(onPlay: (c) => c.repeat()).scale(begin: const Offset(0.5, 0.5), end: const Offset(1.3, 1.3), duration: 1200.ms).fadeOut(duration: 1200.ms),
          Container(width: 7, height: 7, decoration: const BoxDecoration(color: AppColors.wrong, shape: BoxShape.circle)),
        ]),
      ),
      const SizedBox(width: 8),
      Expanded(child: Semantics(header: true, child: Text(title, style: AppText.h2(color: p.ink)))),
      Pressable(
        onTap: onAction,
        child: ConstrainedBox(constraints: const BoxConstraints(minHeight: 44), child: Center(child: Text(action, style: AppText.heading(13, w: FontWeight.w700, color: p.primary)))),
      ),
    ]);
  }
}
