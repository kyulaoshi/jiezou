"""Render test notes with FluidSynth (independent engine) and measure the played pitch (YIN-style),
comparing the original FluidR3_GM, our downsampled subset, and the Salamander lite piano."""
import subprocess, numpy as np, sys
SF_ORIG = '/tmp/deb/x_fluid-soundfont-gm/usr/share/sounds/sf2/FluidR3_GM.sf2'
SF_SUB = '/home/claude/proj/assets/audio/soundfonts/NovaOrchestra_FluidR3.sf2'
SF_PIANO = '/home/claude/proj/assets/audio/soundfonts/Salamander_Grand_Lite.sf2'
NOTES = [45, 57, 69, 76]
SR = 44100

def render(sf, mid):
    out = '/tmp/pc.wav'
    subprocess.run(['fluidsynth', '-ni', '-g', '0.8', '-r', str(SR), '-F', out, sf, mid], capture_output=True, check=True)
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-ac', '1', '-f', 'f32le', '-'], capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32)

def cents_off(seg, expect):
    """Deviation (cents) of the played note: strongest harmonic within +-100 cents of expect*h, refined."""
    n = 1 << 16; w = np.hanning(len(seg)); X = np.abs(np.fft.rfft(seg * w, n)); hz = SR / n
    best = None
    for h in (1, 2, 3, 4):
        f = expect * h; lo, hi = int(f * 2 ** (-100 / 1200) / hz), int(f * 2 ** (100 / 1200) / hz) + 1
        if hi >= len(X) - 1: break
        k = lo + int(np.argmax(X[lo:hi])); a, b2, c = np.log(X[k - 1] + 1e-12), np.log(X[k] + 1e-12), np.log(X[k + 1] + 1e-12)
        den = a - 2 * b2 + c; kk = k + (0.5 * (a - c) / den if den != 0 else 0)
        if best is None or X[k] > best[0]: best = (X[k], 1200 * np.log2(kk * hz / f))
    return best[1]

def measure(sf, mid):
    x = render(sf, mid); res = []
    for i, n in enumerate(NOTES):
        st = int((i * 1.0 + 0.2) * SR)       # note i starts at i*1.0 s (960 ticks @120bpm/480tpq)
        res.append(cents_off(x[st: st + int(0.6 * SR)], 440 * 2 ** ((n - 69) / 12)))
    return res

tests = [('violin', SF_SUB), ('cello', SF_SUB), ('flute', SF_SUB), ('trumpet', SF_SUB), ('horn', SF_SUB), ('clar', SF_SUB), ('timp', SF_SUB), ('piano', SF_PIANO)]
for name, sf in tests:
    mid = f'/tmp/pt_{name}.mid'
    sub = measure(sf, mid)
    orig = measure(SF_ORIG, mid) if sf == SF_SUB else None
    print(f'{name:8s} ours: ' + ' '.join(f'{c:+6.1f}' for c in sub) + ' cents' + (('   original FluidR3: ' + ' '.join(f'{c:+6.1f}' for c in orig)) if orig else ''))
