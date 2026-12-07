import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/l10n/strings.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/discover.dart';
import '../../data/models/learning.dart';
import '../../state/progress_state.dart';

/// Judgment of the day. Light variant on Home, dark variant on Discover.
class JudgmentOfDayCard extends StatelessWidget {
  const JudgmentOfDayCard({super.key, required this.judgment, required this.onRead, required this.onQuiz, this.dark = false});

  final Judgment judgment;
  final VoidCallback onRead;
  final VoidCallback onQuiz;
  final bool dark;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final fg = dark ? Colors.white : p.ink;
    final sub = dark ? Colors.white.withValues(alpha: 0.78) : p.muted;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: dark ? AppColors.ink : p.surface,
        borderRadius: BorderRadius.circular(20),
        border: dark ? null : Border.all(color: p.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              const Pic(Img.judgment, size: 40),
              const SizedBox(width: 10),
              Expanded(child: Text('${context.t('Judgment of the day').toUpperCase()} · ${judgment.court.contains('Supreme') ? 'SUPREME COURT' : 'HIGH COURT'}', style: AppText.caption(color: dark ? AppColors.yellow : p.muted).copyWith(letterSpacing: 0.9))),
            ],
          ),
          const SizedBox(height: 10),
          Text('${judgment.title} (${judgment.date.split(' ').last})', style: AppText.heading(20, color: fg, height: 1.25)),
          const SizedBox(height: 8),
          Text(judgment.summary, style: AppText.bodyText(color: sub)),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: Pressable(
                  onTap: onRead,
                  child: Container(
                    height: 44,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: dark ? AppColors.yellow : p.surface,
                      borderRadius: BorderRadius.circular(12),
                      border: dark ? null : Border.all(color: p.border, width: 1.5),
                    ),
                    child: Text('Read in ${judgment.readSeconds} sec', style: AppText.heading(14, w: FontWeight.w700, color: dark ? AppColors.ink : p.ink)),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Pressable(
                  onTap: onQuiz,
                  child: Container(
                    height: 44,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(color: dark ? Colors.white.withValues(alpha: 0.14) : p.primaryTint, borderRadius: BorderRadius.circular(12), border: dark ? Border.all(color: Colors.white24) : null),
                    child: Text('Quiz me · ${judgment.quizQs} Qs', style: AppText.heading(14, w: FontWeight.w700, color: dark ? Colors.white : p.primaryText)),
                  ),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Legal tip of the day.
class TipOfDayCard extends StatelessWidget {
  const TipOfDayCard({super.key, required this.tip, required this.onTap});
  final Tip tip;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          const Pic(Img.owlPoint, size: 60),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(context.t('Legal tip of the day').toUpperCase(), style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.9)),
                const SizedBox(height: 4),
                Text(tip.title, maxLines: 3, overflow: TextOverflow.ellipsis, style: AppText.heading(15, w: FontWeight.w700, color: p.ink, height: 1.3)),
                const SizedBox(height: 4),
                Text(tip.ref, style: AppText.caption(color: p.primaryText, w: FontWeight.w700)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// News / High Court update / article row.
class FeedCard extends ConsumerWidget {
  const FeedCard({super.key, required this.item, this.compact = false});
  final FeedItem item;
  final bool compact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = context.p;
    final lib = ref.watch(libraryProvider);
    final key = 'feed:${item.id}';
    final read = lib.isRead(key);
    final saved = lib.isSaved(key);
    final label = item.court.isNotEmpty ? item.court : item.kind.label;
    return AppCard(
      onTap: () => context.push(R.article(item.id)),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              if (!read) ...[const StatusDot(AppColors.primary), const SizedBox(width: 6)],
              Expanded(child: Text(label.toUpperCase(), maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption(color: p.muted).copyWith(letterSpacing: 0.8))),
              if (saved) Sym('bookmark', size: 18, color: p.primary, fill: true),
            ],
          ),
          const SizedBox(height: 6),
          Text(item.title, maxLines: compact ? 2 : 3, overflow: TextOverflow.ellipsis, style: AppText.heading(16, w: read ? FontWeight.w600 : FontWeight.w700, color: read ? p.muted : p.ink, height: 1.3)),
          if (!compact) ...[
            const SizedBox(height: 6),
            Text(item.summary, maxLines: 2, overflow: TextOverflow.ellipsis, style: AppText.small(color: p.muted, w: FontWeight.w400)),
          ],
          const SizedBox(height: 8),
          Row(
            children: [
              Sym('calendar_today', size: 14, color: p.iconMuted),
              const SizedBox(width: 4),
              Text('${item.date} · ${item.readMin} min', style: AppText.caption(color: p.muted, w: FontWeight.w500)),
            ],
          ),
        ],
      ),
    );
  }
}
