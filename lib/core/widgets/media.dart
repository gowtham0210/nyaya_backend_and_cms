import 'package:material_ui/material_ui.dart';

import '../constants/assets.dart';
import '../theme/app_colors.dart';
import '../theme/app_text.dart';
import 'sym.dart';

/// Design-team PNG at a fixed size.
class Pic extends StatelessWidget {
  const Pic(this.asset, {super.key, this.size = 48, this.height, this.fit = BoxFit.contain, this.opacity});

  final String asset;
  final double size;
  final double? height;
  final BoxFit fit;
  final double? opacity;

  @override
  Widget build(BuildContext context) {
    final img = Image.asset(
      asset,
      width: size,
      height: height ?? size,
      fit: fit,
      filterQuality: FilterQuality.medium,
      excludeFromSemantics: true,
    );
    return opacity == null ? img : Opacity(opacity: opacity!, child: img);
  }
}

/// Circle with the user's initial.
class Avatar extends StatelessWidget {
  const Avatar(this.name, {super.key, this.size = 40, this.color, this.fg, this.ring = false});

  final String name;
  final double size;
  final Color? color;
  final Color? fg;
  final bool ring;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final initial = name.isEmpty ? '?' : name.characters.first.toUpperCase();
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: color ?? p.primaryTint,
        border: ring ? Border.all(color: AppColors.yellow, width: 2.5) : null,
      ),
      child: Text(initial, style: AppText.heading(size * 0.4, w: FontWeight.w800, color: fg ?? p.primaryText)),
    );
  }
}

enum LeagueTier { tribunal, district, sessions, high, supreme, bench }

extension LeagueTierX on LeagueTier {
  String get title => switch (this) {
        LeagueTier.tribunal => 'Tribunal',
        LeagueTier.district => 'District Court',
        LeagueTier.sessions => 'Sessions Court',
        LeagueTier.high => 'High Court',
        LeagueTier.supreme => 'Supreme Court',
        LeagueTier.bench => 'Constitution Bench',
      };
  Color get color => switch (this) {
        LeagueTier.tribunal => AppColors.tribunal,
        LeagueTier.district => AppColors.districtCourt,
        LeagueTier.sessions => AppColors.sessionsCourt,
        LeagueTier.high => AppColors.highCourt,
        LeagueTier.supreme => AppColors.supremeCourt,
        LeagueTier.bench => AppColors.constitutionBench,
      };
}

/// League badge. Tribunal and High Court use the supplied artwork; the other
/// tiers are placeholders (the handoff lists that art as still missing).
class LeagueBadge extends StatelessWidget {
  const LeagueBadge(this.tier, {super.key, this.size = 40, this.locked = false});

  final LeagueTier tier;
  final double size;
  final bool locked;

  @override
  Widget build(BuildContext context) {
    if (!locked && tier == LeagueTier.high) return Pic(Img.highCourtBadge, size: size);
    if (!locked && tier == LeagueTier.tribunal) return Pic(Img.tribunalBadge, size: size);
    final c = locked ? context.p.outline : tier.color;
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _ShieldPainter(c, locked),
        child: Center(child: Padding(padding: EdgeInsets.only(bottom: size * 0.04), child: Sym(locked ? 'lock' : 'balance', size: size * 0.42, color: Colors.white))),
      ),
    );
  }
}

class _ShieldPainter extends CustomPainter {
  _ShieldPainter(this.color, this.dashed);
  final Color color;
  final bool dashed;

  @override
  void paint(Canvas canvas, Size s) {
    final w = s.width, h = s.height;
    final path = Path()
      ..moveTo(w * .5, h * .04)
      ..lineTo(w * .9, h * .18)
      ..quadraticBezierTo(w * .92, h * .6, w * .5, h * .96)
      ..quadraticBezierTo(w * .08, h * .6, w * .1, h * .18)
      ..close();
    canvas.drawPath(path, Paint()..color = color);
    canvas.drawPath(
      path,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = w * .05
        ..color = Colors.white.withValues(alpha: .35),
    );
  }

  @override
  bool shouldRepaint(_ShieldPainter o) => o.color != color;
}

/// Senior the owl with a speech bubble (onboarding, empty states).
class OwlSays extends StatelessWidget {
  const OwlSays(this.text, {super.key, this.asset = Img.owlWave, this.size = 84});

  final String text;
  final String asset;
  final double size;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Pic(asset, size: size),
        const SizedBox(width: 8),
        Expanded(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            decoration: BoxDecoration(
              color: p.surface,
              borderRadius: const BorderRadius.only(
                topLeft: Radius.circular(6),
                topRight: Radius.circular(18),
                bottomLeft: Radius.circular(18),
                bottomRight: Radius.circular(18),
              ),
              border: Border.all(color: p.border),
            ),
            child: Text(text, style: AppText.heading(18, w: FontWeight.w700, color: p.ink, height: 1.3)),
          ),
        ),
      ],
    );
  }
}

/// Empty / error state with the owl.
class EmptyState extends StatelessWidget {
  const EmptyState({super.key, required this.title, this.message, this.asset = Img.owlThink, this.action, this.onAction});

  final String title;
  final String? message;
  final String asset;
  final String? action;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Pic(asset, size: 120),
            const SizedBox(height: 12),
            Text(title, textAlign: TextAlign.center, style: AppText.h2(color: p.ink)),
            if (message != null) ...[
              const SizedBox(height: 6),
              Text(message!, textAlign: TextAlign.center, style: AppText.bodyText(color: p.muted)),
            ],
            if (action != null) ...[
              const SizedBox(height: 16),
              TextButton(onPressed: onAction, child: Text(action!, style: AppText.heading(14, w: FontWeight.w700, color: p.primary))),
            ],
          ],
        ),
      ),
    );
  }
}

/// Small coloured dot used for statuses (no tinted pill badges in this design).
class StatusDot extends StatelessWidget {
  const StatusDot(this.color, {super.key, this.size = 7});
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) => Container(width: size, height: size, decoration: BoxDecoration(color: color, shape: BoxShape.circle));
}

/// Initials square used for subjects (BNS, COI, ICA).
class SubjectMark extends StatelessWidget {
  const SubjectMark(this.code, {super.key, this.size = 44, this.bg});

  final String code;
  final double size;
  final Color? bg;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: bg ?? AppColors.ink, borderRadius: BorderRadius.circular(12)),
      child: Text(
        code,
        maxLines: 1,
        style: AppText.heading(code.length > 3 ? 10 : 12, w: FontWeight.w800, color: Colors.white),
      ),
    );
  }
}
