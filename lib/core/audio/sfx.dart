import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

enum Sfx { coinCollect, coinLand, correct, wrong, unlock, impact, gavel, tick }

/// Plays short sound effects. Callers check the "Sound effects" setting before
/// calling [play]. Never throws: a missing audio backend (tests, unsupported
/// platform) just means silence.
class SfxPlayer {
  static const _files = {
    Sfx.coinCollect: 'sfx/coin_collect.wav',
    Sfx.coinLand: 'sfx/coin_land.wav',
    Sfx.correct: 'sfx/answer_correct.wav',
    Sfx.wrong: 'sfx/answer_wrong.wav',
    Sfx.unlock: 'sfx/unlock.wav',
    Sfx.impact: 'sfx/impact.wav',
    Sfx.gavel: 'sfx/gavel.wav',
    Sfx.tick: 'sfx/tick.wav',
  };

  // A small round-robin pool lets quick coin "tinks" overlap without cutting
  // each other off.
  final List<AudioPlayer> _pool = [];
  int _next = 0;
  bool _disposed = false;
  bool _broken = false;

  Future<AudioPlayer?> _acquire() async {
    if (_pool.length < 3) {
      final p = AudioPlayer();
      try {
        await p.setPlayerMode(PlayerMode.lowLatency);
        await p.setReleaseMode(ReleaseMode.stop);
        await p.setAudioContext(AudioContextConfig(focus: AudioContextConfigFocus.mixWithOthers).build());
      } catch (_) {/* optional tuning */}
      _pool.add(p);
      return p;
    }
    return _pool[_next++ % _pool.length];
  }

  Future<void> play(Sfx sfx, {double volume = 0.6, double rate = 1.0}) async {
    if (_disposed || _broken) return;
    try {
      final p = await _acquire();
      if (p == null || _disposed) return;
      await p.stop();
      await p.setVolume(volume);
      await p.setPlaybackRate(rate);
      await p.play(AssetSource(_files[sfx]!));
    } catch (e) {
      _broken = true; // no audio backend: stay silent instead of retrying
      if (kDebugMode) debugPrint('Sound effects unavailable: $e');
    }
  }

  Future<void> dispose() async {
    _disposed = true;
    for (final p in _pool) {
      try {
        await p.dispose();
      } catch (_) {}
    }
    _pool.clear();
  }
}

final sfxProvider = Provider<SfxPlayer>((ref) {
  final player = SfxPlayer();
  ref.onDispose(player.dispose);
  return player;
});
