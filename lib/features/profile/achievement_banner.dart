import 'dart:async';
import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/motion/motion.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../data/models/user.dart';
import '../../state/achievement_state.dart';
import '../../state/app_state.dart';
import 'profile_screens.dart' show AchievementBadge;

/// Shows a banner at the top of the app when an achievement is unlocked:
/// it slides in, the medal scales up while a gold ring sweeps around it, holds
/// for a few seconds, then slides away.
class AchievementBannerHost extends ConsumerStatefulWidget {
  const AchievementBannerHost({super.key, required this.child});
  final Widget child;

  @override
  ConsumerState<AchievementBannerHost> createState() => _AchievementBannerHostState();
}

class _AchievementBannerHostState extends ConsumerState<AchievementBannerHost> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 4600));
  final List<Achievement> _queue = [];
  Achievement? _current;
  int _lastSerial = 0;
  Timer? _next;

  @override
  void dispose() {
    _next?.cancel();
    _c.dispose();
    super.dispose();
  }

  void _onUnlock(AchievementUnlock u) {
    if (u.serial <= _lastSerial) return; // same unlock never plays twice
    _lastSerial = u.serial;
    final a = ref.read(contentProvider).achievements.where((x) => x.id == u.id).firstOrNull;
    if (a == null) return;
    // Show it as earned (its stored mock progress may not reflect the new unlock).
    _queue.add(Achievement(id: a.id, title: a.title, hint: a.hint, icon: a.icon, progress: a.target, target: a.target, asset: a.asset));
    if (_current == null) _showNext();
  }

  void _showNext() {
    if (_queue.isEmpty || !mounted) return;
    setState(() => _current = _queue.removeAt(0));
    playFx(ref, Fx.unlock);
    _c.forward(from: 0).whenComplete(() {
      if (!mounted) return;
      setState(() => _current = null);
      _next = Timer(const Duration(milliseconds: 250), _showNext);
    });
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<AchievementUnlock?>(achievementUnlockProvider, (_, u) {
      if (u != null) _onUnlock(u);
    });
    final a = _current;
    return Stack(fit: StackFit.passthrough, children: [
      widget.child,
      if (a != null)
        Positioned(
          top: MediaQuery.paddingOf(context).top + 8,
          left: 16,
          right: 16,
          child: IgnorePointer(
            child: AnimatedBuilder(
              animation: _c,
              builder: (context, _) {
                final t = _c.value;
                final inK = Curves.easeOutCubic.transform((t / 0.07).clamp(0.0, 1.0));
                final outK = Curves.easeInCubic.transform(((t - 0.9) / 0.1).clamp(0.0, 1.0));
                final ring = Curves.easeInOut.transform(((t - 0.05) / 0.28).clamp(0.0, 1.0));
                final medal = Curves.easeOutBack.transform(((t - 0.04) / 0.14).clamp(0.0, 1.0));
                final p = context.p;
                return Opacity(
                  opacity: (inK * (1 - outK)).clamp(0.0, 1.0),
                  child: Transform.translate(
                    offset: Offset(0, -28 * (1 - inK) - 20 * outK),
                    child: Material(
                      color: Colors.transparent,
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: p.surface,
                          borderRadius: BorderRadius.circular(20),
                          border: Border.all(color: AppColors.yellow, width: 1.5),
                          boxShadow: [BoxShadow(color: AppColors.yellow.withValues(alpha: 0.35), blurRadius: 18, offset: const Offset(0, 6))],
                        ),
                        child: Row(children: [
                          SizedBox(
                            width: 64,
                            height: 64,
                            child: Stack(alignment: Alignment.center, children: [
                              CustomPaint(size: const Size(64, 64), painter: _RingPainter(ring)),
                              Transform.scale(scale: 0.7 + 0.3 * medal, child: AchievementBadge(a, size: 52)),
                            ]),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                              Text('ACHIEVEMENT UNLOCKED', style: AppText.caption(color: AppColors.coinGold).copyWith(letterSpacing: 0.9, fontSize: 11)),
                              const SizedBox(height: 2),
                              Text(a.title, style: AppText.heading(17, color: p.ink)),
                              Text(a.hint, style: AppText.small(color: p.muted, w: FontWeight.w400)),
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
        ),
    ]);
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.t);
  final double t;

  @override
  void paint(Canvas canvas, Size s) {
    final r = Rect.fromCircle(center: s.center(Offset.zero), radius: s.width / 2 - 2);
    canvas.drawArc(
      r,
      -math.pi / 2,
      2 * math.pi * t,
      false,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3
        ..strokeCap = StrokeCap.round
        ..color = AppColors.yellow,
    );
  }

  @override
  bool shouldRepaint(_RingPainter o) => o.t != t;
}
