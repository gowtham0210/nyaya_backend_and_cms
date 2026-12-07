import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/arena.dart';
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
  const DailyQuizHero({super.key, required this.minutes, required this.goalMin, required this.onStart});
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
                    Text('5 questions on BNS and Constitution', style: AppText.heading(20, w: FontWeight.w800, color: Colors.white, height: 1.25)),
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                      decoration: BoxDecoration(color: AppColors.yellow, borderRadius: BorderRadius.circular(999)),
                      child: Text('+50 XP', style: AppText.heading(12, w: FontWeight.w800, color: AppColors.ink)),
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
  const QuickTile({super.key, required this.asset, required this.title, required this.subtitle, required this.onTap});
  final String asset;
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
          Pic(asset, size: 48),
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
