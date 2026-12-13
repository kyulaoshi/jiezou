"""Refine shipped melody notes: move each note start onto the singer's attack (onset of the separated vocal stem),
and add an audio fingerprint so the game can measure the phone's MP3 decoder offset exactly.
usage: python3 refine_vocal_notes.py melody.json vocals.wav song.mp3"""
import sys, json, base64, subprocess, numpy as np, soundfile as sf, librosa
mj, vw, mp3 = sys.argv[1:4]
d = json.load(open(mj)); notes = d['notes']
v, sr0 = sf.read(vw); y = librosa.resample(v.mean(1), orig_sr=sr0, target_sr=22050)
env = librosa.onset.onset_strength(y=y, sr=22050, hop_length=128)
att = librosa.onset.onset_detect(onset_envelope=env, sr=22050, hop_length=128, units='time', backtrack=True)
moved = biased = 0; before = []
for k, n in enumerate(notes):
    s = n[0]; cand = att[(att >= s - 0.15) & (att <= s + 0.06)]
    lo = notes[k - 1][0] + 0.06 if k else 0.0
    if len(cand):
        a = float(cand[np.argmin(np.abs(cand - (s - 0.035)))])  # attacks come slightly before pitch settles
        if lo < a < n[1] - 0.06: before.append(s - a); n[0] = round(a, 3); moved += 1; continue
    t = max(lo, s - 0.035)
    if t < n[1] - 0.06: n[0] = round(t, 3); biased += 1
for k in range(1, len(notes)):  # previous note must end before this one starts
    if notes[k - 1][1] > notes[k][0] - 0.01: notes[k - 1][1] = round(notes[k][0] - 0.01, 3)
# fingerprint: 1.0 s of the mix (mono, 11025 Hz, int16) from an energetic spot, decoded exactly like the analysis
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', mp3, '-ac', '1', '-ar', '44100', '-f', 'f32le', '-'], capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype=np.float32); dec = x[: len(x) // 4 * 4].reshape(-1, 4).mean(1)
win = 11025; e = np.array([np.sqrt(np.mean(dec[i:i + win] ** 2)) for i in range(11025 * 20, min(len(dec) - win, 11025 * 90), 11025 // 2)])
t0 = 20 + 0.5 * int(np.argmax(e))
seg = dec[int(t0 * 11025): int(t0 * 11025) + win]; seg = seg / (np.max(np.abs(seg)) + 1e-9)
d['notes'] = notes
d['fingerprint'] = {'t0': t0, 'sr': 11025, 'data': base64.b64encode((seg * 32000).astype('<i2').tobytes()).decode()}
d['refined'] = 'starts moved to vocal attacks'
json.dump(d, open(mj, 'w'), separators=(',', ':'))
print(f'{mj}: {moved} starts moved onto the attack (median shift {np.median(before) * 1000:.0f} ms), {biased} by bias; fingerprint at {t0:.1f}s')
