"""Offline vocal melody extraction for built-in songs.
1) Vocal separation with UVR-MDX-NET-Voc_FT (ONNX, run with onnxruntime; STFT/iSTFT in numpy,
   same framing as the UVR/audio-separator reference: n_fft 7680, hop 1024, dim_f 3072, dim_t 256).
2) Pitch of the isolated voice with pYIN (librosa).
3) Note segmentation: voiced runs split at pitch changes and at syllable attacks of the vocal stem.
Output: JSON {notes: [[start, end, midi], ...]} used by the game for melody-following charts.
usage: python3 vocal_melody.py in.mp3 out.json [vocals.wav]"""
import sys, json, subprocess, numpy as np, onnxruntime as ort

MODEL = '/tmp/sep/UVR-MDX-NET-Voc_FT.onnx'
SR, N_FFT, HOP, DIM_F, DIM_T, COMP = 44100, 7680, 1024, 3072, 256, 1.021
CHUNK = HOP * (DIM_T - 1); TRIM = N_FFT // 2; GEN = CHUNK - 2 * TRIM
WIN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(N_FFT) / N_FFT)).astype(np.float32)  # periodic hann
N_BINS = N_FFT // 2 + 1

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()

def stft(x):  # x: [ch, CHUNK] -> [ch, F, T] complex, center=True (reflect)
    p = N_FFT // 2; xp = np.pad(x, ((0, 0), (p, p)), mode='reflect')
    idx = np.arange(DIM_T)[:, None] * HOP + np.arange(N_FFT)[None, :]
    fr = xp[:, idx] * WIN  # [ch, T, N]
    return np.fft.rfft(fr, axis=-1).transpose(0, 2, 1)

def istft(X):  # X: [ch, F, T] -> [ch, CHUNK]
    fr = np.fft.irfft(X.transpose(0, 2, 1), n=N_FFT, axis=-1) * WIN  # [ch, T, N]
    L = N_FFT + HOP * (DIM_T - 1); out = np.zeros((X.shape[0], L), np.float32); wsum = np.zeros(L, np.float32)
    for t in range(DIM_T):
        out[:, t * HOP: t * HOP + N_FFT] += fr[:, t]; wsum[t * HOP: t * HOP + N_FFT] += WIN ** 2
    out /= np.maximum(wsum, 1e-8); p = N_FFT // 2
    return out[:, p: p + CHUNK]

def separate(mix):
    sess = ort.InferenceSession(MODEL, providers=['CPUExecutionProvider'])
    n = mix.shape[1]; pad = GEN - n % GEN
    m = np.concatenate([np.zeros((2, TRIM), np.float32), mix, np.zeros((2, pad), np.float32), np.zeros((2, TRIM), np.float32)], 1)
    out = []
    for i in range(0, n + pad, GEN):
        seg = m[:, i: i + CHUNK]
        X = stft(seg)  # [2, F, T]
        spec = np.stack([X[0].real, X[0].imag, X[1].real, X[1].imag])[:, :DIM_F][None].astype(np.float32)
        Y = sess.run(None, {'input': spec})[0][0]  # [4, DIM_F, T]
        Yf = np.zeros((4, N_BINS, DIM_T), np.float32); Yf[:, :DIM_F] = Y
        V = np.stack([Yf[0] + 1j * Yf[1], Yf[2] + 1j * Yf[3]])
        out.append(istft(V)[:, TRIM: -TRIM])
        sys.stdout.write(f'\r  separating {min(100, int((i + GEN) / (n + pad) * 100))}%'); sys.stdout.flush()
    print()
    return np.concatenate(out, 1)[:, :n] * COMP

def notes_from_vocals(voc_mono, sr=22050):
    import librosa
    y = librosa.resample(voc_mono, orig_sr=SR, target_sr=sr)
    hop = 256
    f0, vflag, vprob = librosa.pyin(y, fmin=75, fmax=1100, sr=sr, frame_length=2048, hop_length=hop, fill_na=np.nan)
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop)[0]
    rms_db = 20 * np.log10(rms / (rms.max() + 1e-9) + 1e-9)
    midi = 69 + 12 * np.log2(f0 / 440.0)
    voiced = vflag & (vprob > 0.35) & (rms_db > -38) & np.isfinite(midi)
    onset_env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    onsets = set(librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr, hop_length=hop, backtrack=False, delta=0.12).tolist())
    t = lambda f: f * hop / sr
    notes, F, i = [], len(midi), 0
    while i < F:
        if not voiced[i]: i += 1; continue
        j, seg = i, [midi[i]]
        while j + 1 < F:
            k = j + 1
            if not voiced[k]:
                # bridge 1-2 unvoiced frames inside a note
                if k + 2 < F and voiced[k + 1] and abs(midi[k + 1] - np.median(seg[-8:])) < 0.6: j = k; continue
                break
            ref = np.median(seg[-8:])
            if abs(midi[k] - ref) > 0.65 and k + 3 < F and np.all(np.abs(midi[k:k + 3] - ref) > 0.65): break  # pitch change held for 3 frames
            if k in onsets and len(seg) > 6 and onset_env[k] > 1.5 * np.median(onset_env[max(0, k - 20):k + 1]): break  # new syllable on same pitch
            j = k; seg.append(midi[k])
        dur = t(j + 1) - t(i)
        if dur >= 0.09:
            s = np.array([v for v in seg if np.isfinite(v)])
            notes.append([round(float(t(i)), 3), round(float(t(j + 1)), 3), int(round(float(np.median(s[len(s) // 5: max(len(s) // 5 + 1, len(s) * 4 // 5)]))))])
        i = j + 1
    return notes, float(np.mean(voiced))

if __name__ == '__main__':
    src, out = sys.argv[1], sys.argv[2]
    mix = load(src)
    print(f'  {src}: {mix.shape[1] / SR:.1f}s')
    voc = separate(mix)
    if len(sys.argv) > 3:
        import soundfile as sf; sf.write(sys.argv[3], voc.T, SR)
    vm = voc.mean(0)
    notes, vfrac = notes_from_vocals(vm)
    e_mix = np.sqrt(np.mean(mix ** 2)); e_voc = np.sqrt(np.mean(vm ** 2))
    json.dump({'version': 1, 'source': 'UVR-MDX-NET-Voc_FT vocal separation + pYIN', 'notes': notes}, open(out, 'w'))
    print(f'  vocal/mix level {20 * np.log10(e_voc / e_mix):.1f} dB, voiced {vfrac * 100:.0f}% of frames, {len(notes)} notes')
