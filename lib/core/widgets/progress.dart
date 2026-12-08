import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_text.dart';

/// Rounded linear progress (quiz header, subject mastery).
class BarProgress extends StatelessWidget {
  const BarProgress({super.key, required this.value, this.height = 8, this.color, this.track, this.duration = const Duration(milliseconds: 350)});

  final double value;
  final double height;
  final Color? color;
  final Color? track;
  final Duration duration;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return ClipRRect(
      borderRadius: BorderRadius.circular(height),
      child: Container(
        height: height,
        color: track ?? p.border,
        alignment: Alignment.centerLeft,
        child: LayoutBuilder(
          builder: (_, c) => AnimatedContainer(
            duration: duration,
            curve: Curves.easeOutCubic,
            width: c.maxWidth * value.clamp(0, 1),
            decoration: BoxDecoration(color: color ?? AppColors.primary, borderRadius: BorderRadius.circular(height)),
          ),
        ),
      ),
    );
  }
}

/// Segmented step bar (onboarding 1..5).
class StepBar extends StatelessWidget {
  const StepBar({super.key, required this.step, required this.total});

  final int step;
  final int total;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Semantics(
      label: 'Step $step of $total',
      child: Row(
        children: [
          for (var i = 0; i < total; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            Expanded(
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 300),
                height: 6,
                decoration: BoxDecoration(
                  color: i < step ? AppColors.primary : p.border,
                  borderRadius: BorderRadius.circular(3),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// Circular ring with centred widget. Used for the daily goal and battle timer.
class Ring extends StatelessWidget {
  const Ring({
    super.key,
    required this.value,
    this.size = 72,
    this.stroke = 7,
    this.color = AppColors.yellow,
    this.track,
    this.child,
    this.duration = const Duration(milliseconds: 700),
  });

  final Duration duration;
  final double value;
  final double size;
  final double stroke;
  final Color color;
  final Color? track;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: value.clamp(0, 1)),
      duration: duration,
      curve: Curves.easeOutCubic,
      builder: (_, v, _) => CustomPaint(
        painter: _RingPainter(v, stroke, color, track ?? Colors.white.withValues(alpha: 0.25)),
        child: SizedBox(width: size, height: size, child: Center(child: child)),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.v, this.stroke, this.color, this.track);
  final double v, stroke;
  final Color color, track;

  @override
  void paint(Canvas canvas, Size s) {
    final rect = Offset(stroke / 2, stroke / 2) & Size(s.width - stroke, s.height - stroke);
    final base = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..color = track;
    canvas.drawArc(rect, 0, math.pi * 2, false, base);
    canvas.drawArc(
      rect,
      -math.pi / 2,
      math.pi * 2 * v,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = stroke
        ..color = color,
    );
  }

  @override
  bool shouldRepaint(_RingPainter o) => o.v != v || o.color != color || o.track != track;
}

/// Percent label helper.
Text pctText(double v, {Color? color, double size = 15}) =>
    Text('${(v * 100).round()}%', style: AppText.heading(size, w: FontWeight.w800, color: color));
