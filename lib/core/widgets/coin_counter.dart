import 'dart:math' as math;

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../state/coin_reward_state.dart';
import '../constants/assets.dart';
import '../theme/app_text.dart';
import 'media.dart';

/// Marks the coin icon in the Home header. Flying coins aim for its centre.
final GlobalKey coinCounterKey = GlobalKey(debugLabel: 'coinCounter');

/// Centre of the coin icon in [host]'s coordinates, or null when the header is
/// not on screen (another tab is showing), in which case coins fall back to the
/// top-right corner.
Offset? coinCounterTarget(RenderBox host) {
  final ctx = coinCounterKey.currentContext;
  if (ctx == null) return null;
  var hidden = false;
  ctx.visitAncestorElements((e) {
    final w = e.widget;
    if (w is Offstage && w.offstage) {
      hidden = true;
      return false;
    }
    return true;
  });
  final box = ctx.findRenderObject();
  if (hidden || box is! RenderBox || !box.attached || !box.hasSize) return null;
  return host.globalToLocal(box.localToGlobal(box.size.center(Offset.zero)));
}

/// Header coin balance. Shows the stored balance minus any coins still flying,
/// counts up as each coin lands, and gives a small bounce and golden glow on
/// every landing.
class CoinCounter extends ConsumerStatefulWidget {
  const CoinCounter({super.key, required this.value, required this.color, this.animateRewards = true});

  /// The real, stored balance.
  final int value;
  final Color color;

  /// False when the value is a fixed override (not a live balance).
  final bool animateRewards;

  @override
  ConsumerState<CoinCounter> createState() => _CoinCounterState();
}

class _CoinCounterState extends ConsumerState<CoinCounter> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 360));

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<int>(coinRewardProvider.select((s) => s.landTick), (prev, next) {
      if (widget.animateRewards && !MediaQuery.disableAnimationsOf(context)) _pulse.forward(from: 0);
    });
    final held = widget.animateRewards ? ref.watch(coinRewardProvider.select((s) => s.heldBack)) : 0;
    final shown = math.max(0, widget.value - held);
    return AnimatedBuilder(
      animation: _pulse,
      builder: (context, child) {
        final k = math.sin(_pulse.value * math.pi); // 0 -> 1 -> 0
        return Transform.scale(
          scale: 1 + 0.16 * k,
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              boxShadow: k <= 0.01 ? null : [BoxShadow(color: const Color(0xFFFFC933).withValues(alpha: 0.55 * k), blurRadius: 16 * k, spreadRadius: 2 * k)],
            ),
            child: child,
          ),
        );
      },
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(key: coinCounterKey, width: 22, height: 22, child: const Pic(Img.coin, size: 22)),
          const SizedBox(width: 3),
          TweenAnimationBuilder<double>(
            tween: Tween<double>(end: shown.toDouble()),
            duration: const Duration(milliseconds: 420),
            curve: Curves.easeOutCubic,
            builder: (_, v, _) => Text('${v.round()}', style: AppText.heading(15, w: FontWeight.w800, color: widget.color)),
          ),
        ],
      ),
    );
  }
}
