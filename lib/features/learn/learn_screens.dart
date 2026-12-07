import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../app/routes.dart';
import '../../core/constants/assets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/media.dart';
import '../../core/widgets/pressable.dart';
import '../../core/widgets/progress.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../core/widgets/sym.dart';
import '../../data/models/learning.dart';
import '../../state/app_state.dart';
import '../../state/progress_state.dart';
import 'lesson_sheet.dart';

/// "Full path": every chapter with progress.
class LearnScreen extends ConsumerWidget {
  const LearnScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final prog = ref.watch(progressProvider);
    final p = context.p;
    return PageScaffold(
      title: 'Learning path',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('Short lessons, five questions each. Every answer cites the section.', style: AppText.bodyText(color: p.muted)),
          const SizedBox(height: 16),
          for (final ch in c.chapters) ...[
            Builder(builder: (context) {
              final sub = c.subject(ch.subjectId)!;
              final done = ch.lessons.where((l) => prog.completedLessons.contains(l.id)).length;
              return AppCard(
                onTap: () => context.push(R.chapter(ch.id)),
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    SubjectMark(sub.code, size: 48),
                    const SizedBox(width: 12),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(ch.part, style: AppText.caption(color: p.muted, w: FontWeight.w500)), Text(ch.title, style: AppText.heading(17, color: p.ink))])),
                    Sym('chevron_right', size: 22, color: p.iconMuted),
                  ]),
                  const SizedBox(height: 12),
                  Row(children: [
                    Expanded(child: BarProgress(value: done / ch.lessons.length, height: 8, color: done == ch.lessons.length ? AppColors.mint : AppColors.primary)),
                    const SizedBox(width: 10),
                    Text('$done/${ch.lessons.length} lessons', style: AppText.caption(color: p.muted)),
                  ]),
                ]),
              );
            }),
            const SizedBox(height: 10),
          ],
        ],
      ),
    );
  }
}

/// Winding lesson path for one chapter.
class ChapterScreen extends ConsumerWidget {
  const ChapterScreen({super.key, required this.chapterId});
  final String chapterId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = ref.watch(contentProvider);
    final prog = ref.watch(progressProvider);
    final p = context.p;
    final ch = c.chapter(chapterId);
    if (ch == null) return Scaffold(body: EmptyState(title: 'Chapter not found', action: 'Back', onAction: () => context.pop()));
    final sub = c.subject(ch.subjectId)!;
    final current = ch.lessons.indexWhere((l) => !prog.completedLessons.contains(l.id));
    const rowH = 112.0;
    final n = ch.lessons.length;
    return PageScaffold(
      title: ch.title,
      child: Column(
        children: [
          AppCard(
            padding: const EdgeInsets.all(12),
            child: Row(children: [
              SubjectMark(sub.code, size: 44),
              const SizedBox(width: 12),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(ch.part, style: AppText.small(color: p.muted)), Text('${ch.lessons.where((l) => prog.completedLessons.contains(l.id)).length} of $n lessons complete', style: AppText.heading(15, color: p.ink))])),
            ]),
          ),
          const SizedBox(height: 12),
          LayoutBuilder(builder: (context, box) {
            final w = box.maxWidth;
            double xAt(int i) => w / 2 + math.sin(i * 1.15) * math.min(80, w / 4);
            final h = (n + 1) * rowH;
            return SizedBox(
              height: h,
              child: Stack(
                children: [
                  Positioned.fill(child: CustomPaint(painter: _PathPainter([for (var i = 0; i <= n; i++) Offset(i == n ? w / 2 : xAt(i), i * rowH + 44)], p.outline))),
                  for (var i = 0; i < n; i++)
                    Positioned(
                      left: xAt(i) - 38,
                      top: i * rowH + 6,
                      child: _Node(
                        lesson: ch.lessons[i],
                        state: prog.completedLessons.contains(ch.lessons[i].id) ? 2 : (i == current ? 1 : (current == -1 || i < current ? 2 : 0)),
                        onTap: () => showLessonSheet(context, ref, ch.lessons[i]),
                      ),
                    ),
                  Positioned(left: w / 2 - 36, top: n * rowH + 2, child: const Pic(Img.rewardChest, size: 72)),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }
}

class _Node extends StatelessWidget {
  const _Node({required this.lesson, required this.state, required this.onTap});
  final Lesson lesson;

  /// 0 locked, 1 current, 2 done.
  final int state;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final color = state == 2 ? AppColors.mint : (state == 1 ? p.primary : p.border);
    return SizedBox(
      width: 76,
      child: Column(
        children: [
          Pressable(
            onTap: state == 0 ? () {} : onTap,
            semanticLabel: 'Lesson ${lesson.number}: ${lesson.title}',
            child: Container(
              width: 68,
              height: 68,
              alignment: Alignment.center,
              decoration: BoxDecoration(shape: BoxShape.circle, color: color, border: state == 1 ? Border.all(color: p.primaryTint, width: 6) : null),
              child: state == 2 ? const Sym('check', size: 34, color: Colors.white) : (state == 1 ? Text('${lesson.number}', style: AppText.heading(26, color: Colors.white)) : Sym('lock', size: 28, color: p.iconMuted)),
            ),
          ),
          const SizedBox(height: 4),
          Text(lesson.title, maxLines: 2, textAlign: TextAlign.center, overflow: TextOverflow.ellipsis, style: AppText.caption(color: state == 0 ? p.muted : p.ink, w: FontWeight.w600).copyWith(height: 1.15)),
        ],
      ),
    );
  }
}

class _PathPainter extends CustomPainter {
  _PathPainter(this.pts, this.color);
  final List<Offset> pts;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (var i = 1; i < pts.length; i++) {
      final a = pts[i - 1], b = pts[i];
      final midY = (a.dy + b.dy) / 2;
      path.cubicTo(a.dx, midY, b.dx, midY, b.dx, b.dy);
    }
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 6
      ..strokeCap = StrokeCap.round
      ..color = color.withValues(alpha: 0.6);
    for (final m in path.computeMetrics()) {
      var d = 0.0;
      while (d < m.length) {
        canvas.drawPath(m.extractPath(d, math.min(d + 10, m.length)), paint);
        d += 20;
      }
    }
  }

  @override
  bool shouldRepaint(_PathPainter o) => o.pts != pts || o.color != color;
}
