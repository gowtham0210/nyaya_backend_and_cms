import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';


/// Vector streak flame (replaces the cartoon PNG). Gently flickers when [animate].
class FlameIcon extends StatefulWidget {
  const FlameIcon({super.key, this.size = 24, this.lit = true, this.animate = true, this.igniteAfter});
  final double size;
  final bool lit;
  final bool animate;

  /// When set, the flame lights from an ember after this delay (streak increment).
  final Duration? igniteAfter;

  @override
  State<FlameIcon> createState() => _FlameIconState();
}

class _FlameIconState extends State<FlameIcon> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));
  AnimationController? _ig;

  @override
  void initState() {
    super.initState();
    if (widget.animate && widget.lit) _c.repeat(reverse: true);
    if (widget.igniteAfter != null) {
      _ig = AnimationController(vsync: this, duration: const Duration(milliseconds: 650));
      Future.delayed(widget.igniteAfter!, () {
        if (mounted) _ig?.forward();
      });
    }
  }

  @override
  void dispose() {
    _c.dispose();
    _ig?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final flame = SizedBox(
      width: widget.size,
      height: widget.size,
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, _) => CustomPaint(painter: _FlamePainter(widget.lit, Curves.easeInOut.transform(_c.value))),
      ),
    );
    final ig = _ig;
    if (ig == null) return flame;
    // Ember to full flame: scale up with a small settle, fade in, one soft glow.
    return AnimatedBuilder(
      animation: ig,
      child: flame,
      builder: (_, child) {
        final k = Curves.easeOutBack.transform(ig.value.clamp(0.0, 1.0));
        final glow = math.sin(ig.value * math.pi);
        return Opacity(
          opacity: (0.25 + 0.75 * ig.value).clamp(0.0, 1.0),
          child: Transform.scale(
            scale: 0.55 + 0.45 * k,
            alignment: Alignment.bottomCenter,
            child: DecoratedBox(
              decoration: BoxDecoration(shape: BoxShape.circle, boxShadow: glow <= 0.02 ? null : [BoxShadow(color: const Color(0xFFFF8A2E).withValues(alpha: 0.55 * glow), blurRadius: widget.size * 0.7 * glow, spreadRadius: widget.size * 0.08 * glow)]),
              child: child,
            ),
          ),
        );
      },
    );
  }
}

class _FlamePainter extends CustomPainter {
  _FlamePainter(this.lit, this.t);
  final bool lit;
  final double t;

  Path _flame(double w, double h, double sway) {
    final p = Path()..moveTo(w * (0.52 + sway), h * 0.02);
    p.cubicTo(w * (0.62 + sway), h * 0.22, w * 0.92, h * 0.38, w * 0.9, h * 0.66);
    p.cubicTo(w * 0.88, h * 0.88, w * 0.7, h * 0.99, w * 0.5, h * 0.99);
    p.cubicTo(w * 0.3, h * 0.99, w * 0.1, h * 0.88, w * 0.1, h * 0.64);
    p.cubicTo(w * 0.1, h * 0.46, w * 0.22, h * 0.36, w * 0.3, h * 0.26);
    p.cubicTo(w * 0.34, h * 0.4, w * 0.4, h * 0.44, w * 0.44, h * 0.44);
    p.cubicTo(w * 0.4, h * 0.26, w * 0.42, h * 0.12, w * (0.52 + sway), h * 0.02);
    p.close();
    return p;
  }

  @override
  void paint(Canvas canvas, Size s) {
    final w = s.width, h = s.height;
    final sway = (t - 0.5) * 0.05;
    final outer = Paint()
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: lit ? const [Color(0xFFFFB02E), Color(0xFFFF6A1F), Color(0xFFE5321E)] : const [Color(0xFFC9C6DD), Color(0xFFA9A5C4)],
      ).createShader(Offset.zero & s);
    canvas.drawPath(_flame(w, h, sway), outer);

    final inner = Path()
      ..moveTo(w * 0.5, h * (0.5 - t * 0.03))
      ..cubicTo(w * 0.66, h * 0.62, w * 0.72, h * 0.74, w * 0.66, h * 0.84)
      ..cubicTo(w * 0.62, h * 0.93, w * 0.38, h * 0.93, w * 0.34, h * 0.84)
      ..cubicTo(w * 0.3, h * 0.72, w * 0.42, h * 0.62, w * 0.5, h * (0.5 - t * 0.03))
      ..close();
    canvas.drawPath(
      inner,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: lit ? const [Color(0xFFFFE680), Color(0xFFFFC21A)] : const [Color(0xFFE4E2EF), Color(0xFFD0CEE0)],
        ).createShader(Offset.zero & s),
    );
  }

  @override
  bool shouldRepaint(_FlamePainter o) => o.t != t || o.lit != lit;
}

/// Multi-colour Google "G" mark.
class GoogleG extends StatelessWidget {
  const GoogleG({super.key, this.size = 20});
  final double size;

  @override
  Widget build(BuildContext context) => SizedBox(width: size, height: size, child: CustomPaint(painter: _GPainter()));
}

class _GPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size s) {
    final stroke = s.width * 0.2;
    final c = s.center(Offset.zero);
    final r = s.width / 2 - stroke / 2;
    final rect = Rect.fromCircle(center: c, radius: r);
    Paint arc(Color col) => Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke
      ..strokeCap = StrokeCap.butt
      ..color = col;
    double rad(double d) => d * math.pi / 180;
    // Clockwise from 3 o'clock. Open gap sits at the upper right, like the real mark.
    canvas.drawArc(rect, rad(225), rad(92), false, arc(const Color(0xFFEA4335))); // red, top
    canvas.drawArc(rect, rad(134), rad(92), false, arc(const Color(0xFFFBBC05))); // yellow, left
    canvas.drawArc(rect, rad(44), rad(92), false, arc(const Color(0xFF34A853))); // green, bottom
    canvas.drawArc(rect, rad(0), rad(46), false, arc(const Color(0xFF4285F4))); // blue, lower right
    // Horizontal bar of the G.
    canvas.drawRect(Rect.fromLTRB(c.dx, c.dy - stroke / 2, s.width, c.dy + stroke / 2), Paint()..color = const Color(0xFF4285F4));
  }

  @override
  bool shouldRepaint(_GPainter o) => false;
}

/// Original "red vs blue" boxing-glove illustration for 1v1 battles.
/// Drawn in code, so it scales cleanly and carries no watermark.
class GloveBadge extends StatelessWidget {
  const GloveBadge({super.key, this.size = 48});
  final double size;

  @override
  Widget build(BuildContext context) => SizedBox(width: size * 1.35, height: size, child: CustomPaint(painter: _VsGlovesPainter(showVs: size >= 56)));
}

class _VsGlovesPainter extends CustomPainter {
  _VsGlovesPainter({required this.showVs});
  final bool showVs;

  static const _ink = Color(0xFF1B1530);

  @override
  void paint(Canvas canvas, Size s) {
    final w = s.width, h = s.height;
    final outline = Paint()..style = PaintingStyle.stroke..strokeWidth = math.max(1.4, h * 0.035)..strokeJoin = StrokeJoin.round..strokeCap = StrokeCap.round..color = _ink;

    // Impact burst.
    final burst = Path();
    final c = Offset(w * 0.5, h * 0.42);
    for (var i = 0; i < 20; i++) {
      final a = i * math.pi / 10 - math.pi / 2;
      final rr = (i.isEven ? 0.48 : 0.27) * h * (i.isEven ? 1.0 : 1.0) * 1.15;
      final p = c + Offset(math.cos(a) * rr * 1.25, math.sin(a) * rr);
      i == 0 ? burst.moveTo(p.dx, p.dy) : burst.lineTo(p.dx, p.dy);
    }
    burst.close();
    canvas.drawPath(burst, Paint()..color = const Color(0xFFFFD84A));
    canvas.drawPath(burst, outline);

    final gw = w * 0.5;
    // Red glove, left, punching right.
    canvas.save();
    canvas.translate(w * 0.02, h * 0.1);
    canvas.rotate(0.12);
    canvas.scale(gw / 100, gw / 100);
    _glove(canvas, const Color(0xFFF2554A), const Color(0xFFC62E2E), outline);
    canvas.restore();
    // Blue glove, right, mirrored.
    canvas.save();
    canvas.translate(w * 0.98, h * 0.1);
    canvas.rotate(-0.12);
    canvas.scale(-gw / 100, gw / 100);
    _glove(canvas, const Color(0xFF3B6FE0), const Color(0xFF2347A8), outline);
    canvas.restore();

    if (showVs) {
      final tp = TextPainter(
        text: TextSpan(text: 'VS', style: TextStyle(fontFamily: 'PlusJakartaSans', fontWeight: FontWeight.w800, fontSize: h * 0.3, color: const Color(0xFFE5321E), shadows: const [Shadow(color: Colors.white, blurRadius: 0, offset: Offset(1.5, 1.5)), Shadow(color: _ink, blurRadius: 0, offset: Offset(-1, -1))])),
        textDirection: TextDirection.ltr,
      )..layout();
      tp.paint(canvas, Offset((w - tp.width) / 2, h - tp.height * 0.95));
    }
  }

  /// A glove in a 100x100 box, fist pointing right.
  void _glove(Canvas canvas, Color base, Color shade, Paint outline) {
    final body = Path()
      ..moveTo(20, 40)
      ..cubicTo(20, 16, 42, 4, 64, 8)
      ..cubicTo(88, 12, 100, 32, 96, 54)
      ..cubicTo(92, 76, 74, 88, 50, 86)
      ..cubicTo(34, 85, 20, 78, 20, 66)
      ..close();
    canvas.drawPath(body, Paint()..shader = LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [base, shade]).createShader(const Rect.fromLTWH(0, 0, 100, 100)));
    canvas.drawPath(body, outline);

    // Cuff.
    final cuff = RRect.fromRectAndRadius(const Rect.fromLTWH(0, 36, 26, 36), const Radius.circular(6));
    canvas.drawRRect(cuff, Paint()..color = base);
    canvas.drawRRect(cuff, outline);
    canvas.drawRRect(RRect.fromRectAndRadius(const Rect.fromLTWH(5, 43, 12, 22), const Radius.circular(3)), Paint()..color = Colors.white);

    // Thumb.
    final thumb = Path()
      ..moveTo(32, 62)
      ..cubicTo(32, 46, 58, 44, 68, 54)
      ..cubicTo(76, 63, 66, 78, 50, 78)
      ..cubicTo(38, 78, 32, 71, 32, 62)
      ..close();
    canvas.drawPath(thumb, Paint()..color = base);
    canvas.drawPath(thumb, Paint()..style = PaintingStyle.stroke..strokeWidth = 2..strokeCap = StrokeCap.round..color = shade);

    // Finger creases.
    canvas.drawPath(Path()..moveTo(80, 22)..quadraticBezierTo(70, 28, 72, 40), outline);
    canvas.drawPath(Path()..moveTo(90, 34)..quadraticBezierTo(80, 42, 82, 52), outline);

    // Highlight.
    canvas.drawPath(Path()..moveTo(34, 26)..quadraticBezierTo(46, 14, 62, 16), Paint()..style = PaintingStyle.stroke..strokeWidth = 5..strokeCap = StrokeCap.round..color = Colors.white.withValues(alpha: 0.55));
  }

  @override
  bool shouldRepaint(_VsGlovesPainter o) => o.showVs != showVs;
}
