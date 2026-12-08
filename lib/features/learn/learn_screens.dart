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
                    if (done == ch.lessons.length)
                      Container(width: 28, height: 28, decoration: const BoxDecoration(color: AppColors.mint, shape: BoxShape.circle), child: const Sym('check', size: 18, color: Colors.white))
                    else if (done > 0)
                      Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: p.primaryTint, borderRadius: BorderRadius.circular(999)), child: Text('Continue', style: AppText.caption(color: p.primaryText)))
                    else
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
            }).animate(delay: (80 * c.chapters.indexOf(ch)).ms).fadeIn(duration: 350.ms).slideY(begin: 0.12, curve: Curves.easeOutCubic),
            const SizedBox(height: 10),
          ],
        ],
      ),
    );
  }
}

/// Winding lesson path for one chapter.
class ChapterScreen extends ConsumerStatefulWidget {
  const ChapterScreen({super.key, required this.chapterId});
  final String chapterId;

  @override
  ConsumerState<ChapterScreen> createState() => _ChapterState();
}

class _ChapterState extends ConsumerState<ChapterScreen> with SingleTickerProviderStateMixin {
  /// 0..1 over the "lesson just completed" sequence (1.7 s).
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1700));

  /// Lessons the screen currently *shows* as done. It trails the real progress
  /// while the completion sequence plays, so the change is visible, not instant.
  Set<String>? _shown;
  final Map<int, GlobalKey> _keys = {};
  bool _playedSound = false;

  @override
  void initState() {
    super.initState();
    _c.addListener(() {
      if (!_playedSound && _c.value > 0.25 && _c.isAnimating) {
        _playedSound = true;
        playFx(ref, Fx.success);
      }
    });
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _play(Set<String> target, Chapter ch) {
    if (reducedMotion(context)) {
      setState(() => _shown = {...target});
      return;
    }
    _playedSound = false;
    _c.forward(from: 0).whenComplete(() {
      if (!mounted) return;
      setState(() => _shown = {...target});
      _c.value = 0;
      final cur = ch.lessons.indexWhere((l) => !target.contains(l.id));
      final ctx = _keys[cur < 0 ? ch.lessons.length - 1 : cur]?.currentContext;
      if (ctx != null) Scrollable.ensureVisible(ctx, alignment: 0.4, duration: const Duration(milliseconds: 450), curve: Curves.easeOutCubic);
    });
  }

  double _seg(double a, double b, [Curve curve = Curves.easeOutCubic]) => curve.transform(((_c.value - a) / (b - a)).clamp(0.0, 1.0));

  @override
  Widget build(BuildContext context) {
    final c = ref.watch(contentProvider);
    final prog = ref.watch(progressProvider);
    final p = context.p;
    final ch = c.chapter(widget.chapterId);
    if (ch == null) return Scaffold(body: EmptyState(title: 'Chapter not found', action: 'Back', onAction: () => context.pop()));
    final sub = c.subject(ch.subjectId)!;
    const rowH = 124.0;
    final n = ch.lessons.length;
    final target = {for (final l in ch.lessons) if (prog.completedLessons.contains(l.id)) l.id};
    _shown ??= {...target}; // first view: show as is, no animation
    final shown = _shown!;
    final route = ModalRoute.of(context);
    if (!_c.isAnimating && (route?.isCurrent ?? true) && (target.length != shown.length || !target.containsAll(shown))) {
      if (!target.containsAll(shown)) {
        _shown = {...target}; // progress was reset: just follow
      } else {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && !_c.isAnimating) _play(target, ch);
        });
      }
    }
    int idxCur(Set<String> done) => ch.lessons.indexWhere((l) => !done.contains(l.id));
    int stateIn(Set<String> done, int i) {
      final cur = idxCur(done);
      return done.contains(ch.lessons[i].id) ? 2 : (i == cur ? 1 : (cur == -1 || i < cur ? 2 : 0));
    }

    final doneCount = shown.length;
    final fromCur = idxCur(shown);
    return PageScaffold(
      title: ch.title,
      child: Column(
        children: [
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(22),
              gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF5B3FD9), Color(0xFF3A2A9E)]),
              boxShadow: [BoxShadow(color: const Color(0xFF3A2A9E).withValues(alpha: 0.3), blurRadius: 14, offset: const Offset(0, 6))],
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                SubjectMark(sub.code, size: 44),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(ch.part, style: AppText.small(color: Colors.white.withValues(alpha: 0.8))),
                  Text('$doneCount of $n lessons complete', style: AppText.heading(16, color: Colors.white)),
                ])),
                const Sym('menu_book', size: 28, color: AppColors.yellow, fill: true),
              ]),
              const SizedBox(height: 12),
              BarProgress(value: n == 0 ? 0 : doneCount / n, height: 8, color: AppColors.yellow),
            ]),
          ).animate().fadeIn(duration: 350.ms).slideY(begin: -0.1, curve: Curves.easeOutCubic),
          const SizedBox(height: 16),
          AnimatedBuilder(animation: _c, builder: (context, _) => LayoutBuilder(builder: (context, box) {
            final animating = _c.isAnimating;
            final w = box.maxWidth;
            double xAt(int i) => w / 2 + math.sin(i * 1.15) * math.min(80, w / 4);
            final h = (n + 1) * rowH + 24;
            final pts = [for (var i = 0; i <= n; i++) Offset(i == n ? w / 2 : xAt(i), i * rowH + 44)];
            // Connector that is filling right now: from the lesson just finished to the next one.
            final partial = <int, double>{};
            if (animating) {
              for (var i = 0; i < n; i++) {
                if (stateIn(shown, i) != 2 && target.contains(ch.lessons[i].id)) partial[i + 1] = _seg(0.25, 0.62);
              }
            }
            return SizedBox(
              height: h,
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  Positioned.fill(child: CustomPaint(painter: _PathPainter(pts, p.outline, AppColors.mint, fromCur == -1 ? n : fromCur, partial))),
                  for (var i = 0; i < n; i++) ...[
                    Positioned(
                      key: _keys.putIfAbsent(i, () => GlobalKey()),
                      left: xAt(i) - 38,
                      top: i * rowH + 6,
                      child: _Node(
                        lesson: ch.lessons[i],
                        from: stateIn(shown, i),
                        to: animating ? stateIn(target, i) : stateIn(shown, i),
                        t: animating ? _c.value : 0,
                        onTap: () => showLessonSheet(context, ref, ch.lessons[i]),
                      ),
                    ).animate(delay: (90 * i).ms).fadeIn(duration: 300.ms).scale(begin: const Offset(0.6, 0.6), curve: Curves.easeOutBack, duration: 420.ms),
                    _label(context, ch.lessons[i], stateIn(shown, i), xAt(i), i * rowH + 6, w),
                  ],
                  Positioned(
                    left: w / 2 - 40,
                    top: n * rowH + 4,
                    child: Pic(Img.rewardChest, size: 80).animate(onPlay: (c) => c.repeat(reverse: true)).moveY(begin: 0, end: -6, duration: 1100.ms, curve: Curves.easeInOut),
                  ),
                ],
              ),
            );
          })),
        ],
      ),
    );
  }

  Widget _label(BuildContext context, Lesson l, int state, double x, double top, double w) {
    final p = context.p;
    final right = x < w / 2;
    final start = right ? x + 46 : 4.0;
    final end = right ? 4.0 : w - x + 46;
    return Positioned(
      left: right ? start : 4,
      right: right ? 4 : end - 4 + 4,
      top: top + 8,
      child: Align(
        alignment: right ? Alignment.centerLeft : Alignment.centerRight,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 168),
          child: Column(
            crossAxisAlignment: right ? CrossAxisAlignment.start : CrossAxisAlignment.end,
            children: [
              Text(state == 1 ? 'UP NEXT' : (state == 2 ? 'DONE' : 'LOCKED'), style: AppText.caption(color: state == 2 ? AppColors.mintText : (state == 1 ? p.primary : p.muted)).copyWith(fontSize: 10, letterSpacing: 0.8)),
              const SizedBox(height: 2),
              Text(l.title, textAlign: right ? TextAlign.left : TextAlign.right, style: AppText.heading(14, w: FontWeight.w700, color: state == 0 ? p.muted : p.ink, height: 1.2)),
              const SizedBox(height: 4),
              Row(mainAxisSize: MainAxisSize.min, children: [
                const Sym('bolt', size: 13, color: AppColors.coinGold, fill: true),
                Text('${l.xp} XP', style: AppText.caption(color: p.muted, w: FontWeight.w600)),
              ]),
            ],
          ).animate(delay: (90 * (l.number)).ms).fadeIn(duration: 350.ms).slideX(begin: right ? -0.1 : 0.1),
        ),
      ),
    );
  }
}

class _Node extends StatelessWidget {
  const _Node({required this.lesson, required this.from, required this.to, required this.t, required this.onTap});
  final Lesson lesson;

  /// 0 locked, 1 current, 2 done. [from] is what is drawn at t = 0 and [to] at t = 1.
  final int from, to;
  final double t;
  final VoidCallback onTap;

  static double _seg(double v, double a, double b, [Curve curve = Curves.easeOutCubic]) => curve.transform(((v - a) / (b - a)).clamp(0.0, 1.0));

  Color _fill(BuildContext context, int s) => s == 2 ? AppColors.mint : (s == 1 ? context.p.primary : context.p.border);

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final done = to == 2 && from == 2, cur = to == 1 && from == 1;
    final finishing = from == 1 && to == 2; // check draws, connector fills
    final unlocking = from == 0 && to == 1; // lock wiggles and releases

    final fillT = finishing ? _seg(t, 0, 0.2) : (unlocking ? _seg(t, 0.62, 0.9) : 1.0);
    final base = Color.lerp(_fill(context, from), _fill(context, to), fillT)!;
    final settled = !finishing && !unlocking;
    final shown = settled ? to : (fillT < 1 ? from : to);

    Widget content;
    if (finishing) {
      final a = _seg(t, 0.02, 0.27);
      content = Stack(alignment: Alignment.center, children: [
        Opacity(opacity: 1 - a, child: Text('${lesson.number}', style: AppText.heading(26, color: Colors.white))),
        AnimatedCheck(size: 36, color: Colors.white, stroke: 4, progress: a),
      ]);
    } else if (unlocking) {
      final w = _seg(t, 0.52, 0.78, Curves.linear);
      final rel = _seg(t, 0.74, 0.92);
      content = Stack(alignment: Alignment.center, children: [
        Opacity(opacity: 1 - rel, child: Transform.rotate(angle: math.sin(w * math.pi * 4) * 0.28 * (1 - w), child: Sym('lock', size: 28, color: p.iconMuted))),
        Opacity(opacity: rel, child: Text('${lesson.number}', style: AppText.heading(26, color: Colors.white))),
      ]);
    } else {
      content = shown == 2 ? const Sym('check', size: 34, color: Colors.white) : (shown == 1 ? Text('${lesson.number}', style: AppText.heading(26, color: Colors.white)) : Sym('lock', size: 28, color: p.iconMuted));
    }

    final lit = shown != 0 || fillT > 0.5;
    Widget disc = Container(
      width: 68,
      height: 68,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: base,
        gradient: settled && done
            ? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3DDC9C), Color(0xFF1FA874)])
            : (settled && cur ? const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF7A5CFF), Color(0xFF4A2FD0)]) : null),
        border: (cur || (unlocking && fillT > 0)) ? Border.all(color: p.primaryTint, width: 6) : null,
        boxShadow: lit ? [BoxShadow(color: base.withValues(alpha: 0.35), blurRadius: 12, offset: const Offset(0, 5))] : null,
      ),
      child: content,
    );
    if (finishing) {
      // Small settle once the check is drawn.
      final k = _seg(t, 0.2, 0.34, Curves.easeOutBack);
      disc = Transform.scale(scale: 1 + 0.08 * math.sin(k * math.pi), child: disc);
    }
    if (cur) {
      disc = Stack(alignment: Alignment.center, children: [
        Container(width: 76, height: 76, decoration: BoxDecoration(shape: BoxShape.circle, color: p.primary.withValues(alpha: 0.18)))
            .animate(onPlay: (c) => c.repeat())
            .scale(begin: const Offset(0.9, 0.9), end: const Offset(1.35, 1.35), duration: 1400.ms)
            .fadeOut(duration: 1400.ms),
        disc.animate(onPlay: (c) => c.repeat(reverse: true)).scale(begin: const Offset(1, 1), end: const Offset(1.06, 1.06), duration: 900.ms, curve: Curves.easeInOut),
      ]);
    }
    final tappable = to != 0 && from != 0;
    return SizedBox(
      width: 76,
      height: 76,
      child: Pressable(
        onTap: tappable ? onTap : () {},
        semanticLabel: 'Lesson ${lesson.number}: ${lesson.title}',
        child: Center(child: disc),
      ),
    );
  }
}

class _PathPainter extends CustomPainter {
  _PathPainter(this.pts, this.color, this.doneColor, this.doneUntil, [this.partial = const {}]);
  final List<Offset> pts;
  final Color color;
  final Color doneColor;
  final int doneUntil;

  /// Segment index (ending at pts[i]) -> fill progress 0..1, for the connector that is filling now.
  final Map<int, double> partial;

  @override
  void paint(Canvas canvas, Size size) {
    for (var i = 1; i < pts.length; i++) {
      final a = pts[i - 1], b = pts[i];
      final midY = (a.dy + b.dy) / 2;
      final seg = Path()
        ..moveTo(a.dx, a.dy)
        ..cubicTo(a.dx, midY, b.dx, midY, b.dx, b.dy);
      final done = i <= doneUntil;
      final paint = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 6
        ..strokeCap = StrokeCap.round
        ..color = done ? doneColor.withValues(alpha: 0.7) : color.withValues(alpha: 0.6);
      final fill = partial[i];
      for (final m in seg.computeMetrics()) {
        if (fill != null && !done) {
          final dashed = Paint()..style = PaintingStyle.stroke..strokeWidth = 6..strokeCap = StrokeCap.round..color = color.withValues(alpha: 0.6);
          var d = 0.0;
          while (d < m.length) {
            canvas.drawPath(m.extractPath(d, math.min(d + 10, m.length)), dashed);
            d += 20;
          }
          canvas.drawPath(m.extractPath(0, m.length * fill), paint..color = doneColor.withValues(alpha: 0.85));
          continue;
        }
        if (done) {
          canvas.drawPath(m.extractPath(0, m.length), paint);
          continue;
        }
        var d = 0.0;
        while (d < m.length) {
          canvas.drawPath(m.extractPath(d, math.min(d + 10, m.length)), paint);
          d += 20;
        }
      }
    }
  }

  @override
  bool shouldRepaint(_PathPainter o) => o.pts != pts || o.color != color || o.doneUntil != doneUntil || o.partial != partial;
}
