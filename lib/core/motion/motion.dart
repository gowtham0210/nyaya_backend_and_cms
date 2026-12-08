import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../state/app_state.dart';
import '../audio/sfx.dart';

/// True when the platform asks for reduced motion.
bool reducedMotion(BuildContext context) => MediaQuery.disableAnimationsOf(context);

/// Haptic + sound for UI moments, gated by the Haptics and Sound effects
/// settings. Safe to call from any widget.
enum Fx { select, success, error, unlock, impact, gavel, tick }

void playFx(WidgetRef ref, Fx fx) {
  final s = ref.read(settingsProvider);
  if (s.haptics) {
    switch (fx) {
      case Fx.select:
      case Fx.tick:
        HapticFeedback.selectionClick();
      case Fx.success:
        HapticFeedback.lightImpact();
      case Fx.error:
        HapticFeedback.mediumImpact();
      case Fx.unlock:
      case Fx.impact:
      case Fx.gavel:
        HapticFeedback.heavyImpact();
    }
  }
  if (!s.sound) return;
  final sfx = ref.read(sfxProvider);
  switch (fx) {
    case Fx.success:
      sfx.play(Sfx.correct, volume: 0.5);
    case Fx.error:
      sfx.play(Sfx.wrong, volume: 0.45);
    case Fx.unlock:
      sfx.play(Sfx.unlock, volume: 0.55);
    case Fx.impact:
      sfx.play(Sfx.impact, volume: 0.6);
    case Fx.gavel:
      sfx.play(Sfx.gavel, volume: 0.6);
    case Fx.tick:
      sfx.play(Sfx.tick, volume: 0.35);
    case Fx.select:
      break;
  }
}

/// Number that counts from [from] to [to]. Skips the animation under
/// reduced motion. [builder] formats the current value.
class CountUp extends StatelessWidget {
  const CountUp({super.key, required this.to, this.from = 0, this.delay = Duration.zero, this.duration = const Duration(milliseconds: 700), required this.builder});
  final num to;
  final num from;
  final Duration delay;
  final Duration duration;
  final Widget Function(BuildContext, num value) builder;

  @override
  Widget build(BuildContext context) {
    if (reducedMotion(context) || from == to) return builder(context, to);
    return _Delayed(
      delay: delay,
      builder: (ready) => TweenAnimationBuilder<double>(
        key: ValueKey(ready),
        tween: Tween<double>(begin: from.toDouble(), end: ready ? to.toDouble() : from.toDouble()),
        duration: ready ? duration : Duration.zero,
        curve: Curves.easeOutCubic,
        builder: (c, v, _) => builder(c, to is int ? v.round() : v),
      ),
    );
  }
}

class _Delayed extends StatefulWidget {
  const _Delayed({required this.delay, required this.builder});
  final Duration delay;
  final Widget Function(bool ready) builder;
  @override
  State<_Delayed> createState() => _DelayedState();
}

class _DelayedState extends State<_Delayed> {
  late bool ready = widget.delay == Duration.zero;

  @override
  void initState() {
    super.initState();
    if (!ready) {
      Future.delayed(widget.delay, () {
        if (mounted) setState(() => ready = true);
      });
    }
  }

  @override
  Widget build(BuildContext context) => widget.builder(ready);
}

/// Small damped horizontal shake. Increase [trigger] to play it.
class Shake extends StatefulWidget {
  const Shake({super.key, required this.trigger, required this.child, this.distance = 6});
  final int trigger;
  final double distance;
  final Widget child;

  @override
  State<Shake> createState() => _ShakeState();
}

class _ShakeState extends State<Shake> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 300));

  @override
  void didUpdateWidget(Shake old) {
    super.didUpdateWidget(old);
    if (widget.trigger != old.trigger && !reducedMotion(context)) _c.forward(from: 0);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        child: widget.child,
        builder: (_, child) {
          final t = _c.value;
          final dx = math.sin(t * math.pi * 4) * (1 - t) * widget.distance;
          return Transform.translate(offset: Offset(dx, 0), child: child);
        },
      );
}

/// A check mark that draws itself.
class AnimatedCheck extends StatelessWidget {
  const AnimatedCheck({super.key, this.size = 18, this.color = Colors.white, this.stroke = 2.6, this.duration = const Duration(milliseconds: 320), this.delay = Duration.zero, this.progress});
  final double size;
  final Color color;
  final double stroke;
  final Duration duration;
  final Duration delay;

  /// When set, the check is drawn at this fixed progress (0..1) instead of animating.
  final double? progress;

  @override
  Widget build(BuildContext context) {
    if (progress != null) return CustomPaint(size: Size.square(size), painter: _CheckPainter(progress!, color, stroke));
    if (reducedMotion(context)) return CustomPaint(size: Size.square(size), painter: _CheckPainter(1, color, stroke));
    return _Delayed(
      delay: delay,
      builder: (ready) => TweenAnimationBuilder<double>(
        key: ValueKey(ready),
        tween: Tween(begin: 0, end: ready ? 1 : 0),
        duration: ready ? duration : Duration.zero,
        curve: Curves.easeOutCubic,
        builder: (_, v, _) => CustomPaint(size: Size.square(size), painter: _CheckPainter(v, color, stroke)),
      ),
    );
  }
}

class _CheckPainter extends CustomPainter {
  _CheckPainter(this.t, this.color, this.stroke);
  final double t;
  final Color color;
  final double stroke;

  @override
  void paint(Canvas canvas, Size s) {
    final path = Path()
      ..moveTo(s.width * 0.16, s.height * 0.54)
      ..lineTo(s.width * 0.42, s.height * 0.78)
      ..lineTo(s.width * 0.86, s.height * 0.26);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..color = color;
    for (final m in path.computeMetrics()) {
      canvas.drawPath(m.extractPath(0, m.length * t.clamp(0, 1)), paint);
    }
  }

  @override
  bool shouldRepaint(_CheckPainter o) => o.t != t || o.color != color;
}

/// Whole number that rolls (old digit slides up and out, new slides in).
class RollingNumber extends StatefulWidget {
  const RollingNumber({super.key, required this.from, required this.to, required this.style, this.delay = Duration.zero});
  final int from, to;
  final TextStyle style;
  final Duration delay;

  @override
  State<RollingNumber> createState() => _RollingNumberState();
}

class _RollingNumberState extends State<RollingNumber> {
  late bool _done = widget.from == widget.to;

  @override
  void initState() {
    super.initState();
    if (!_done) {
      Future.delayed(widget.delay, () {
        if (mounted) setState(() => _done = true);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _done ? widget.to : widget.from;
    final t = Text('$v', key: ValueKey(v), maxLines: 1, style: widget.style);
    if (reducedMotion(context)) return t;
    return ClipRect(
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 420),
        switchOutCurve: Curves.easeInCubic,
        switchInCurve: Curves.easeOutCubic,
        transitionBuilder: (child, anim) {
          final incoming = child.key == ValueKey(widget.to);
          return FadeTransition(
            opacity: anim,
            child: SlideTransition(position: Tween<Offset>(begin: Offset(0, incoming ? 0.9 : -0.9), end: Offset.zero).animate(anim), child: child),
          );
        },
        child: t,
      ),
    );
  }
}
