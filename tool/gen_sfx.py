"""Synthesises the coin sound effects (original, royalty-free): python tool/gen_sfx.py
Writes 16-bit mono 44.1 kHz WAVs to assets/sfx/."""
import math, struct, wave, os

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'sfx')
os.makedirs(OUT, exist_ok=True)


def bell(buf, start, freq, dur, amp, partials=((1, 1.0), (2.76, 0.35), (5.4, 0.12))):
    """Soft metallic bell: inharmonic partials with fast exponential decay."""
    n = int(dur * SR)
    for i in range(n):
        t = i / SR
        env = math.exp(-t * 11.0) * min(1.0, t / 0.002)  # 2 ms attack, no click
        s = sum(a * math.sin(2 * math.pi * freq * m * t) for m, a in partials)
        j = int(start * SR) + i
        if j < len(buf):
            buf[j] += amp * env * s


def write(name, buf):
    peak = max(1e-9, max(abs(x) for x in buf))
    g = 0.85 / peak
    fade = int(0.01 * SR)
    for i in range(fade):  # tail fade, avoids end click
        buf[-1 - i] *= i / fade
    with wave.open(os.path.join(OUT, name), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, x * g)) * 32767)) for x in buf))


# Short single coin "tink" (played as each coin lands, pitch-shifted per coin).
buf = [0.0] * int(0.22 * SR)
bell(buf, 0.0, 1760, 0.22, 1.0)
bell(buf, 0.0, 2637, 0.12, 0.35, partials=((1, 1.0),))
write('coin_land.wav', buf)

# Rising sparkle chime (played once when the coins burst out).
buf = [0.0] * int(0.55 * SR)
for k, f in enumerate((1318, 1760, 2349)):
    bell(buf, k * 0.055, f, 0.4, 0.8 - k * 0.12)
write('coin_collect.wav', buf)
print('ok')
