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


def thud(buf, start, f0, f1, dur, amp, noise=0.0):
    """Soft low thud: a sine sliding from f0 to f1 with a fast decay."""
    import random
    random.seed(7)
    n = int(dur * SR)
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = f0 + (f1 - f0) * min(1.0, t / dur)
        ph += 2 * math.pi * f / SR
        env = math.exp(-t * 22.0) * min(1.0, t / 0.002)
        v = math.sin(ph) + noise * (random.random() * 2 - 1) * math.exp(-t * 60)
        j = int(start * SR) + i
        if j < len(buf):
            buf[j] += amp * env * v


# Answer correct: soft two-note rising ding.
buf = [0.0] * int(0.4 * SR)
bell(buf, 0.0, 1046, 0.3, 0.7)
bell(buf, 0.09, 1568, 0.3, 0.9)
write('answer_correct.wav', buf)

# Answer wrong: short, muted low thud (never harsh).
buf = [0.0] * int(0.22 * SR)
thud(buf, 0.0, 190, 110, 0.2, 1.0)
write('answer_wrong.wav', buf)

# Unlock / achievement: warm three-note chime with a longer tail.
buf = [0.0] * int(0.9 * SR)
for k, f in enumerate((784, 1046, 1568)):
    bell(buf, k * 0.11, f, 0.7, 0.8, partials=((1, 1.0), (2.0, 0.25), (3.0, 0.1)))
write('unlock.wav', buf)

# Impact: VS collision.
buf = [0.0] * int(0.3 * SR)
thud(buf, 0.0, 150, 55, 0.28, 1.0, noise=0.35)
write('impact.wav', buf)

# Gavel strike: woody knock.
buf = [0.0] * int(0.3 * SR)
thud(buf, 0.0, 330, 170, 0.12, 1.0, noise=0.6)
thud(buf, 0.0, 120, 70, 0.28, 0.7)
write('gavel.wav', buf)

# Countdown tick.
buf = [0.0] * int(0.08 * SR)
bell(buf, 0.0, 1320, 0.08, 1.0, partials=((1, 1.0),))
write('tick.wav', buf)
print('ok2')
