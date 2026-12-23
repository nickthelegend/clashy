#!/usr/bin/env python3
# MIT · Copyright (c) 2026 Nivesh Gajengi
"""Every sound in Clashy's fight, made here from sine waves and noise: no samples, no licences.
   python3 scripts/make-fight-sounds.py     writes assets/sfx/*.wav (needs numpy)"""
import wave
from pathlib import Path
import numpy as np

SR = 32000
OUT = Path(__file__).resolve().parent.parent / 'assets' / 'sfx'
rng = np.random.default_rng(7)
T = lambda s: np.arange(int(SR * s)) / SR
noise = lambda s: rng.uniform(-1, 1, int(SR * s))
env = lambda t, a, d: np.minimum(1, t / max(a, 1e-4)) * np.exp(-np.maximum(0, t - a) / d)


def sweep(t, f0, f1, k):
    """A sine whose pitch falls (or climbs) from f0 to f1 with time constant k."""
    return np.sin(2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t / k)) / SR)


def band(x, lo, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    soft = 1 / (1 + (lo / np.maximum(f, 1)) ** 6) / (1 + (f / hi) ** 6)
    return np.fft.irfft(X * soft, len(x))


def mix(*parts):
    n = max(int(SR * at) + len(x) for at, x in parts); y = np.zeros(n)
    for at, x in parts:
        i = int(SR * at); y[i:i + len(x)] += x
    return y


def bell(f, s, d):
    t = T(s)
    return sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / (d / (0.6 + r * 0.4))) for r, a in ((1, 1), (2.01, .5), (2.76, .42), (4.07, .25), (5.43, .16)))


def save(name, x, peak=0.86, fade=0.012):
    x = np.tanh(1.25 * x / np.max(np.abs(x)))
    n = int(SR * fade); x[-n:] *= np.linspace(1, 0, n)
    x = x / np.max(np.abs(x)) * peak
    with wave.open(str(OUT / f'{name}.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype('<i2').tobytes())
    print(f'{name:9s} {len(x) / SR:5.2f} s')


def punch(body, crack, s=.26):
    t = T(s)
    return 1.1 * sweep(t, body * 3.2, body, .022) * env(t, .001, .075) + .8 * band(noise(s), 700, crack) * env(t, .0005, .022) + .35 * band(noise(s), 90, 400) * env(t, .001, .05)


def pad_note(f, s, d):
    t = T(s); return sum(np.sin(2 * np.pi * f * k * t) / k ** 1.4 for k in range(1, 7)) * env(t, .006, d)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    save('punch1', punch(88, 5200)); save('punch2', punch(104, 6400)); save('punch3', punch(74, 4300, .3))
    t = T(.36); save('hurt', sweep(t, 230, 52, .05) * env(t, .001, .11) + .5 * band(noise(.36), 160, 1500) * env(t, .001, .06), .8)
    # LASER: a glow that climbs for a second (played faster at higher levels), then a sizzling shot
    t = T(1.35); up = 180 * 2 ** (2.6 * (t / 1.35) ** 1.7); ph = 2 * np.pi * np.cumsum(up) / SR
    save('charge', (np.sin(ph) + .45 * np.sin(2 * ph + 2 * np.sin(2 * np.pi * 13 * t)) + .2 * band(noise(1.35), 2000, 7000)) * (.12 + .88 * (t / 1.35) ** 1.6), .5)
    t = T(.5); save('burn', (np.sign(sweep(t, 1500, 260, .1)) * .34 + .9 * band(noise(.5), 1400, 9000)) * env(t, .002, .13) + .8 * sweep(t, 300, 60, .05) * env(t, .001, .1), .72)
    t = T(.3); save('block', (.8 * np.sin(2 * np.pi * 330 * t) + .5 * np.sin(2 * np.pi * 512 * t)) * env(t, .001, .05) + .7 * band(noise(.3), 500, 2600) * env(t, .001, .03), .62)
    save('perfect', mix((0, .9 * bell(1318.5, .7, .3)), (.07, .9 * bell(1975.5, .7, .34)), (0, .5 * band(noise(.1), 3000, 9000) * env(T(.1), .001, .02))), .6)
    save('full', mix((0, bell(880, .45, .2)), (.08, bell(1174.7, .45, .2)), (.16, bell(1760, .6, .3))), .5)
    t = T(.9); save('power', band(noise(.9), 300, 6000) * (t / .9) ** .5 * env(t, .3, .2) * .8 + np.sign(np.sin(2 * np.pi * np.cumsum(110 * 2 ** (1.6 * np.minimum(1, t / .4))) / SR)) * .3 * env(t, .02, .3), .7)
    t = T(.09); save('combo', np.sin(2 * np.pi * 740 * t) * env(t, .002, .03) + .3 * np.sin(2 * np.pi * 1480 * t) * env(t, .002, .02), .4)
    save('count', bell(620, .22, .07), .5); save('go', mix((0, bell(930, .6, .22)), (0, bell(1240, .6, .22))), .6)
    save('bell', mix((0, bell(690, 1.3, .55)), (.19, .9 * bell(690, 1.3, .6))), .62)
    t = T(1.5); save('ko', mix((0, 1.4 * sweep(t, 240, 31, .09) * env(t, .001, .4)), (0, .9 * band(noise(.7), 120, 3800) * env(T(.7), .001, .13)), (.34, .55 * bell(690, 1.1, .5)), (.53, .5 * bell(690, 1.0, .5))), .92)
    n = lambda f: 440 * 2 ** ((f - 69) / 12)
    save('win', mix(*[(i * .11, pad_note(n(m), .34, .14)) for i, m in enumerate((67, 72, 76))], *[(.34, .7 * pad_note(n(m), 1.1, .42)) for m in (67, 72, 76, 79, 84)]), .62)
    save('lose', mix(*[(i * .2, pad_note(n(m), .5, .2)) for i, m in enumerate((64, 62, 59))], (.6, pad_note(n(52), 1, .4)), (.6, .6 * pad_note(n(55), 1, .4))), .5)
    t = T(.05); save('tap', np.sin(2 * np.pi * 420 * t) * env(t, .001, .012), .3)

    # the beat: eight bars at 128, D minor, drums and a walking bass, built to loop on the sample
    bpm = 128; beat = 60 / bpm; N = int(round(SR * beat * 32)); y = np.zeros(N + SR)
    put = lambda at, x, g: y.__setitem__(slice(int(round(at * SR)), int(round(at * SR)) + len(x)), y[int(round(at * SR)):int(round(at * SR)) + len(x)] + g * x)
    kick = lambda: sweep(T(.24), 150, 46, .03) * env(T(.24), .001, .09)
    clap = lambda: band(noise(.2), 900, 5200) * env(T(.2), .001, .045) + .4 * band(noise(.2), 180, 420) * env(T(.2), .001, .05)
    hat = lambda d: band(noise(.12), 6500, 14000) * env(T(.12), .0005, d)
    line = [38, 38, 41, 38, 36, 36, 43, 36, 34, 34, 41, 34, 33, 33, 40, 45]
    for b in range(32):
        put(b * beat, kick(), 1.0)
        if b % 2: put(b * beat, clap(), .5)
        for h in range(4): put((b + h / 4) * beat, hat(.018 if h % 2 else .03), .1 if h % 2 else .16 if h else .06)
        if b % 8 == 7: put((b + .75) * beat, kick(), .7); put((b + .5) * beat, clap(), .28)
        for h, g in ((.5, 1), (.75, .7)):
            f = n(line[b // 2] + (12 if h == .75 and b % 4 == 3 else 0)); t = T(beat * .3)
            put((b + h) * beat, (np.sin(2 * np.pi * f * t) + .5 * np.sign(np.sin(2 * np.pi * f * t)) * np.exp(-t / .05)) * env(t, .004, .1), .5 * g)
    for bar, chord in enumerate(((62, 65, 69), (60, 64, 67), (58, 62, 65), (57, 61, 64)) * 2):
        for h in ((0, 1.5, 3) if bar % 2 == 0 else (0, 1.5, 2.5, 3.25)):
            for m in chord: put((bar * 4 + h) * beat, pad_note(n(m + 12), .3, .07), .085)
    y[:SR] += y[N:N + SR]; y = y[:N]                      # tails wrap into the start, so the loop has no seam
    y = np.tanh(1.3 * y / np.max(np.abs(y))); y = y / np.max(np.abs(y)) * .7
    with wave.open(str(OUT / 'beat.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((y * 32767).astype('<i2').tobytes())
    print(f'beat      {N / SR:5.2f} s')


main()
