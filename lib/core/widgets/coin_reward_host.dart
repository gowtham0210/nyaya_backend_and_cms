import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../state/app_state.dart';
import '../../state/coin_reward_state.dart';
import '../audio/sfx.dart';
import 'coin_counter.dart';

/// Wraps the whole app and plays the coin-collection animation whenever a coin
/// transaction is published by [coinRewardProvider].
///
/// Flow for one reward:
///  1. `UserNotifier.applyProgress` stores the new balance, then publishes a
///     [CoinReward] with a unique id (the id makes duplicates impossible).
///  2. The balance shown in the header is held at its previous value.
///  3. After a short settle, coins burst from the centre of the screen with
///     glitter, then each coin flies along a curve to the header coin icon.
///  4. Every landing releases that coin's share of the held-back amount (the
///     displayed number counts up), tinks, and pulses the counter.
///  5. When the last glitter fades the animation layer goes idle (no ticker).
///
/// A single [Ticker] and a single [CustomPainter] draw everything, so there are
/// no per-coin widgets or controllers; the ticker only runs while a flight is
/// active.
class CoinRewardHost extends ConsumerStatefulWidget {
  const CoinRewardHost({super.key, required this.child});
  final Widget child;

  @override
  ConsumerState<CoinRewardHost> createState() => _CoinRewardHostState();
}

class _CoinRewardHostState extends ConsumerState<CoinRewardHost> with SingleTickerProviderStateMixin {
  static const _settle = Duration(milliseconds: 450);
  static ui.Image? _coinImage; // decoded once, shared

  late final CoinRewardController _ctl = ref.read(coinRewardProvider.notifier);
  late final SfxPlayer _sfx = ref.read(sfxProvider);
  final _repaint = ValueNotifier<int>(0);
  final List<_Flight> _flights = [];
  final math.Random _rnd = math.Random();
  Ticker? _ticker;
  Duration _clock = Duration.zero;
  int _lastId = 0;
  bool _disposed = false;
  final Set<Timer> _timers = {};

  @override
  void initState() {
    super.initState();
    _ctl.attachHost(true);
    _loadCoin();
  }

  Future<void> _loadCoin() async {
    if (_coinImage != null) return;
    try {
      final data = await rootBundle.load('assets/app/coin-256.png');
      final codec = await ui.instantiateImageCodec(data.buffer.asUint8List(), targetWidth: 96);
      final frame = await codec.getNextFrame();
      _coinImage = frame.image;
      codec.dispose();
    } catch (_) {/* painter falls back to a gold disc */}
  }

  @override
  void dispose() {
    _disposed = true;
    for (final t in _timers) {
      t.cancel();
    }
    _ticker?.dispose();
    // Anything still in flight has already been added to the balance; make sure
    // the header never stays held back.
    var pending = 0;
    for (final f in _flights) {
      pending += f.pendingShare;
    }
    _ctl.attachHost(false);
    if (pending > 0) Future.microtask(() => _safeRelease(pending));
    _repaint.dispose();
    super.dispose();
  }

  void _safeRelease(int amount) {
    try {
      _ctl.release(amount);
    } catch (_) {/* container already disposed */}
  }

  void _onReward(CoinReward r) {
    if (r.id <= _lastId) return; // same transaction never plays twice
    _lastId = r.id;
    if (MediaQuery.disableAnimationsOf(context)) {
      _ctl.release(r.amount); // reduce-motion: just update the number
      return;
    }
    late final Timer t;
    t = Timer(_settle, () {
      _timers.remove(t);
      if (_disposed || !mounted) {
        _safeRelease(r.amount);
        return;
      }
      _begin(r);
    });
    _timers.add(t);
  }

  void _begin(CoinReward r) {
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize) {
      _ctl.release(r.amount);
      return;
    }
    final size = box.size;
    final origin = Offset(size.width / 2, size.height * 0.42);
    final target = coinCounterTarget(box) ?? Offset(size.width - 64, MediaQuery.paddingOf(context).top + 32);

    final n = (5 + r.amount ~/ 4).clamp(6, 12);
    final base = r.amount ~/ n, rem = r.amount % n;
    final coins = <_Coin>[
      for (var i = 0; i < n; i++)
        () {
          final a = _rnd.nextDouble() * math.pi * 2;
          final d = 34 + _rnd.nextDouble() * 56;
          final scatter = Offset(math.cos(a) * d, math.sin(a) * d * 0.8 - 18);
          final from = origin + scatter;
          final dist = (target - from).distance;
          final fly = 520 + (dist / size.height) * 320;
          final delay = i * 45.0;
          return _Coin(
            scatter: scatter,
            delay: delay,
            fly: fly,
            share: base + (i < rem ? 1 : 0),
            seed: _rnd.nextDouble(),
            bendX: (_rnd.nextDouble() - 0.5) * 90,
          );
        }(),
    ];
    final flight = _Flight(origin: origin, target: target, coins: coins, startMs: _clock.inMicroseconds / 1000);
    _flights.add(flight);
    _ticker ??= createTicker(_tick);
    if (!_ticker!.isActive) _ticker!.start();
    final s = ref.read(settingsProvider);
    if (s.sound) _sfx.play(Sfx.coinCollect, volume: 0.5);
  }

  int _landSounds = 0;
  double _lastTinkMs = -1000;

  void _tick(Duration elapsed) {
    _clock = elapsed;
    final nowMs = elapsed.inMicroseconds / 1000;
    final settings = ref.read(settingsProvider);
    for (final f in _flights) {
      final lt = nowMs - f.startMs;
      for (final c in f.coins) {
        if (!c.landed && lt >= c.landAt) {
          c.landed = true;
          _ctl.land(c.share);
          if (settings.haptics) HapticFeedback.selectionClick();
          if (settings.sound && _landSounds < 5 && nowMs - _lastTinkMs > 60) {
            _lastTinkMs = nowMs;
            _sfx.play(Sfx.coinLand, volume: 0.4, rate: 1.0 + 0.07 * _landSounds);
            _landSounds++;
          }
        }
      }
    }
    _flights.removeWhere((f) {
      final done = nowMs - f.startMs > f.endAt;
      if (done) _landSounds = 0;
      return done;
    });
    if (_flights.isEmpty) {
      _ticker?.stop();
      _clock = Duration.zero; // ticker restarts from zero
    }
    _repaint.value++;
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<CoinReward?>(coinRewardProvider.select((s) => s.latest), (_, next) {
      if (next != null) _onReward(next);
    });
    return Stack(
      fit: StackFit.passthrough,
      children: [
        widget.child,
        Positioned.fill(
          child: IgnorePointer(
            child: RepaintBoundary(
              child: CustomPaint(painter: _CoinPainter(_flights, () => _clock.inMicroseconds / 1000, _repaint, _coinImage)),
            ),
          ),
        ),
      ],
    );
  }
}

class _Coin {
  _Coin({required this.scatter, required this.delay, required this.fly, required this.share, required this.seed, required this.bendX});
  final Offset scatter;
  final double delay; // ms after flight start
  final double fly; // ms
  final int share;
  final double seed;
  final double bendX;
  bool landed = false;

  static const emerge = 300.0;
  double get landAt => delay + emerge + fly;
}

class _Flight {
  _Flight({required this.origin, required this.target, required this.coins, required this.startMs});
  final Offset origin, target;
  final List<_Coin> coins;
  final double startMs;

  /// Time after which the last landing glitter has faded.
  double get endAt => coins.map((c) => c.landAt).reduce(math.max) + 520;
  int get pendingShare => coins.where((c) => !c.landed).fold(0, (a, c) => a + c.share);
}

class _CoinPainter extends CustomPainter {
  _CoinPainter(this.flights, this.nowMs, Listenable repaint, this.image) : super(repaint: repaint);
  final List<_Flight> flights;
  final double Function() nowMs;
  final ui.Image? image;

  static const _gold = Color(0xFFFFC933);
  static const _paleGold = Color(0xFFFFEFA8);

  static final Path _star = Path()
    ..moveTo(0, -1)
    ..quadraticBezierTo(0.13, -0.13, 1, 0)
    ..quadraticBezierTo(0.13, 0.13, 0, 1)
    ..quadraticBezierTo(-0.13, 0.13, -1, 0)
    ..quadraticBezierTo(-0.13, -0.13, 0, -1)
    ..close();

  final Paint _p = Paint();

  void _sparkle(Canvas canvas, Offset at, double size, double alpha, double rot, bool white) {
    if (alpha <= 0.01 || size <= 0.5) return;
    canvas.save();
    canvas.translate(at.dx, at.dy);
    canvas.rotate(rot);
    canvas.scale(size);
    _p
      ..style = PaintingStyle.fill
      ..color = (white ? Colors.white : _paleGold).withValues(alpha: alpha.clamp(0, 1));
    canvas.drawPath(_star, _p);
    canvas.restore();
  }

  Offset _bez(Offset a, Offset c, Offset b, double t) {
    final u = 1 - t;
    return Offset(u * u * a.dx + 2 * u * t * c.dx + t * t * b.dx, u * u * a.dy + 2 * u * t * c.dy + t * t * b.dy);
  }

  @override
  void paint(Canvas canvas, Size size) {
    final now = nowMs();
    for (final f in flights) {
      final lt = now - f.startMs;
      for (final c in f.coins) {
        final ct = lt - c.delay;
        if (ct < 0) continue;
        final from = f.origin + c.scatter;
        final ctrl = Offset((from.dx + f.target.dx) / 2 + c.bendX, math.min(from.dy, f.target.dy) - 70);

        Offset? pos;
        double scale = 1;
        if (ct < _Coin.emerge) {
          final k = Curves.easeOutCubic.transform(ct / _Coin.emerge);
          pos = f.origin + c.scatter * k;
          scale = 0.25 + 0.9 * k;
          // Ambient glitter while the coin pops out.
          for (var i = 0; i < 3; i++) {
            final a = c.seed * 6.28 + i * 2.09 + ct * 0.004;
            final r = 14 + 8 * math.sin(ct * 0.01 + i);
            final tw = (math.sin(ct * 0.022 + c.seed * 9 + i * 2) + 1) / 2;
            _sparkle(canvas, pos + Offset(math.cos(a) * r, math.sin(a) * r), 3 + 3.5 * tw, 0.85 * tw * k, a, i.isOdd);
          }
        } else if (ct < c.landAt - c.delay) {
          final fl = (ct - _Coin.emerge) / c.fly;
          final k = Curves.easeInCubic.transform(fl);
          pos = _bez(from, ctrl, f.target, k);
          scale = 1.15 - 0.6 * k;
          // Glittering trail: ghost sparkles along the path just behind the coin.
          for (var j = 1; j <= 4; j++) {
            final kj = Curves.easeInCubic.transform(math.max(0, fl - j * 0.065));
            final at = _bez(from, ctrl, f.target, kj);
            final tw = (math.sin(ct * 0.03 + j * 1.7 + c.seed * 8) + 1) / 2;
            _sparkle(canvas, at + Offset(math.sin(j + c.seed * 5) * 5, math.cos(j * 2 + c.seed * 3) * 5), (8 - j) * 0.9 * (0.6 + 0.4 * tw), (1 - j / 5) * 0.9, ct * 0.01 + j, j.isEven);
          }
        } else {
          // Landed: one small burst of glitter at the balance.
          final age = ct - (c.landAt - c.delay);
          if (age < 460) {
            final k = age / 460;
            final e = Curves.easeOutCubic.transform(k);
            for (var i = 0; i < 6; i++) {
              final a = c.seed * 6.28 + i * math.pi / 3;
              _sparkle(canvas, f.target + Offset(math.cos(a), math.sin(a)) * (30 * e), 6.5 * (1 - k * 0.6), (1 - k) * 0.95, a + k * 2, i.isOdd);
            }
          }
        }
        if (pos != null) _coin(canvas, pos, 15 * scale, ct, c.seed);
      }
    }
  }

  void _coin(Canvas canvas, Offset at, double r, double ct, double seed) {
    if (r <= 0.5) return;
    // Coin spins around its vertical axis (width squashes), never fully flat.
    final sx = 0.4 + 0.6 * math.cos(ct * 0.013 + seed * 6).abs();
    canvas.save();
    canvas.translate(at.dx, at.dy);
    canvas.scale(sx, 1);
    final dst = Rect.fromCircle(center: Offset.zero, radius: r);
    final img = image;
    if (img != null) {
      canvas.drawImageRect(img, Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()), dst, Paint()..filterQuality = FilterQuality.medium);
    } else {
      canvas.drawCircle(Offset.zero, r, Paint()..color = _gold);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_CoinPainter old) => old.image != image;
}
