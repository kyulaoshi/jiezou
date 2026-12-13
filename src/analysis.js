/* ===== Rhythm Star-like: Music Analysis & Chart Generation (pure JS, no DOM) ===== */
const RSAnalysis = (function () {
  'use strict';
  const VERSION = 8;
  const ONSET_BIAS = 0.0075; // seconds, calibrated by synthetic test (see tests)

  function fft(re, im, cosT, sinT) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const step = n / len, h = len >> 1;
      for (let i = 0; i < n; i += len) {
        for (let k = 0; k < h; k++) {
          const wr = cosT[k * step], wi = sinT[k * step];
          const a = i + k, b = a + h;
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  function movingMean(a, w) {
    const n = a.length, out = new Float32Array(n);
    let s = 0, lo = 0, hi = -1;
    for (let i = 0; i < n; i++) {
      const L = Math.max(0, i - w), R = Math.min(n - 1, i + w);
      while (hi < R) s += a[++hi];
      while (lo < L) s -= a[lo++];
      out[i] = s / (R - L + 1);
    }
    return out;
  }
  function percentile(arr, p) {
    const a = Array.from(arr).filter(v => isFinite(v)).sort((x, y) => x - y);
    if (!a.length) return 0;
    return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
  }
  const yieldUI = () => new Promise(r => setTimeout(r, 0));

  async function analyze(channels, sampleRate, onProgress) {
    const prog = onProgress || (() => {});
    const len = channels[0].length, nc = channels.length;
    const d = Math.max(1, Math.round(sampleRate / 22050));
    const sr = sampleRate / d, n = Math.floor(len / d);
    const x = new Float32Array(n);
    let gpk = 1e-9;
    for (let i = 0; i < n; i++) {
      let s = 0; const b = i * d;
      for (let c = 0; c < nc; c++) { const ch = channels[c]; for (let k = 0; k < d; k++) s += ch[b + k]; }
      const v = s / (nc * d); x[i] = v; const av = v < 0 ? -v : v; if (av > gpk) gpk = av;
    }
    for (let i = 0; i < n; i++) x[i] /= gpk;
    const duration = len / sampleRate;

    const N = 1024, H = 256, half = N / 2;
    const F = Math.max(1, Math.floor((n - N) / H) + 1);
    const hop = H / sr, binHz = sr / N;
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const cosT = new Float32Array(half), sinT = new Float32Array(half);
    for (let k = 0; k < half; k++) { cosT[k] = Math.cos(-2 * Math.PI * k / N); sinT[k] = Math.sin(-2 * Math.PI * k / N); }
    const bin = hz => Math.max(1, Math.min(half - 1, Math.round(hz / binHz)));
    const lo0 = bin(30), lo1 = bin(200), mi1 = bin(2000), hi1 = bin(8000), pk0 = bin(150), pk1 = bin(2000);
    // log-spaced bands for sustain similarity (mid range 200-2500)
    const NB = 24, bandEdges = [];
    for (let b = 0; b <= NB; b++) bandEdges.push(bin(200 * Math.pow(2500 / 200, b / NB)));

    const lowF = new Float32Array(F), midF = new Float32Array(F), highF = new Float32Array(F);
    const pkMag = new Float32Array(F);
    const rms = new Float32Array(F), peaks = new Float32Array(F), pitch = new Float32Array(F), midE = new Float32Array(F);
    const bands = new Float32Array(F * NB);
    const re = new Float32Array(N), im = new Float32Array(N);
    let prevL = new Float32Array(half), curL = new Float32Array(half);

    for (let f = 0; f < F; f++) {
      const off = f * H;
      let ss = 0, pk = 0;
      for (let i = 0; i < N; i++) {
        const v = x[off + i]; ss += v * v; const av = v < 0 ? -v : v; if (av > pk) pk = av;
        re[i] = v * win[i]; im[i] = 0;
      }
      rms[f] = Math.sqrt(ss / N); peaks[f] = pk;
      fft(re, im, cosT, sinT);
      let bestM = 0, bestK = 0, me = 0;
      for (let k = 1; k < half; k++) {
        const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        curL[k] = Math.log1p(m * 10);
        if (k >= pk0 && k <= pk1 && m > bestM) { bestM = m; bestK = k; }
        if (k >= lo1 && k < mi1) me += m * m;
      }
      midE[f] = Math.sqrt(me); pkMag[f] = bestM;
      pitch[f] = bestK > 0 ? Math.log2(bestK * binHz) : NaN;
      let a = 0, b = 0, c = 0;
      if (f > 0) {
        for (let k = lo0; k < lo1; k++) { const dd = curL[k] - prevL[k]; if (dd > 0) a += dd; }
        for (let k = lo1; k < mi1; k++) { const dd = curL[k] - prevL[k]; if (dd > 0) b += dd; }
        for (let k = mi1; k < hi1; k++) { const dd = curL[k] - prevL[k]; if (dd > 0) c += dd; }
      }
      lowF[f] = a / (lo1 - lo0); midF[f] = b / (mi1 - lo1); highF[f] = c / (hi1 - mi1);
      for (let bI = 0; bI < NB; bI++) {
        let s = 0; const k0 = bandEdges[bI], k1 = Math.max(k0 + 1, bandEdges[bI + 1]);
        for (let k = k0; k < k1; k++) s += Math.expm1(curL[k]);
        bands[f * NB + bI] = s / (k1 - k0);
      }
      const t = prevL; prevL = curL; curL = t;
      if ((f & 511) === 0) { prog(0.05 + 0.6 * f / F, '스펙트럼 분석'); await yieldUI(); }
    }
    const frameTime = f => (f * H + N / 2) / sr;

    // ---- silence / music region
    const maxR = Math.max(1e-9, ...sampleMax(rms));
    const rmsDb = new Float32Array(F);
    for (let f = 0; f < F; f++) rmsDb[f] = 20 * Math.log10(rms[f] / maxR + 1e-9);
    const sm = movingMean(rmsDb, Math.round(0.15 / hop));
    let fs = 0; while (fs < F - 1 && rmsDb[fs] < -40) fs++;
    let fe = F - 1; while (fe > 0 && rmsDb[fe] < -40) fe--;
    const musicStart = frameTime(fs), musicEnd = Math.min(duration, frameTime(fe));
    const active = new Uint8Array(F);
    for (let f = 0; f < F; f++) active[f] = (sm[f] > -40 && rmsDb[f] > -45) ? 1 : 0;
    const silences = [];
    { let s = -1; for (let f = 0; f <= F; f++) { const a = f < F && active[f]; if (!a && s < 0) s = f; if ((a || f === F) && s >= 0) { if ((f - s) * hop > 0.5) silences.push([frameTime(s), frameTime(f)]); s = -1; } } }

    // ---- onset envelope
    const nL = percentile(lowF, 0.95) || 1, nM = percentile(midF, 0.95) || 1, nH = percentile(highF, 0.95) || 1;
    const envRaw = new Float32Array(F);
    for (let f = 0; f < F; f++) envRaw[f] = 1.0 * lowF[f] / nL + 1.0 * midF[f] / nM + 0.7 * highF[f] / nH;
    const env = new Float32Array(F);
    for (let f = 0; f < F; f++) env[f] = 0.25 * envRaw[Math.max(0, f - 1)] + 0.5 * envRaw[f] + 0.25 * envRaw[Math.min(F - 1, f + 1)];
    const envMean = movingMean(env, Math.round(0.4 / hop));
    const envD = new Float32Array(F);
    for (let f = 0; f < F; f++) envD[f] = Math.max(0, env[f] - envMean[f]);
    prog(0.7, '온셋 검출'); await yieldUI();

    // ---- onset peak picking
    const gMean = env.reduce((s, v) => s + v, 0) / F;
    const wPk = Math.max(2, Math.round(0.035 / hop)), wTh = Math.round(0.12 / hop);
    const thMean = movingMean(env, wTh);
    const onsetFrames = [];
    let lastOn = -1e9;
    for (let f = 1; f < F - 1; f++) {
      if (!active[f] && rmsDb[f] < -45) continue;
      const v = env[f];
      if (v < thMean[f] * 1.25 + 0.08 * gMean) continue;
      let isMax = true;
      for (let k = Math.max(0, f - wPk); k <= Math.min(F - 1, f + wPk); k++) if (env[k] > v) { isMax = false; break; }
      if (!isMax) continue;
      if ((f - lastOn) * hop < 0.05) continue;
      onsetFrames.push(f); lastOn = f;
    }
    const pkVals = onsetFrames.map(f => envD[f]);
    const pNorm = percentile(pkVals, 0.9) || 1;
    const lN = percentile(onsetFrames.map(f => lowF[f]), 0.9) || 1;
    const mN = percentile(onsetFrames.map(f => midF[f]), 0.9) || 1;
    const hN = percentile(onsetFrames.map(f => highF[f]), 0.9) || 1;

    // ---- tempo via autocorrelation
    prog(0.75, 'BPM 분석'); await yieldUI();
    const lagMin = Math.max(2, Math.floor(60 / (210 * hop))), lagMax = Math.ceil(60 / (55 * hop));
    const ac = new Float32Array(lagMax * 3 + 2);
    const f0 = fs, f1 = Math.min(F, fe + 1);
    for (let l = lagMin; l < ac.length; l++) {
      let s = 0; for (let f = f0; f + l < f1; f++) s += envD[f] * envD[f + l];
      ac[l] = s / Math.max(1, f1 - f0 - l);
    }
    let bestL = 0, bestV = -1, acSum = 0, acN = 0;
    const scoreL = l => {
      const bpm = 60 / (l * hop);
      const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 128) / 0.9, 2));
      const i2 = Math.round(l * 2), i3 = Math.round(l * 3);
      return w * (ac[l] + 0.5 * (ac[i2] || 0) + 0.25 * (ac[i3] || 0));
    };
    for (let l = lagMin; l <= lagMax; l++) { const v = scoreL(l); acSum += v; acN++; if (v > bestV) { bestV = v; bestL = l; } }
    let lagF = bestL;
    { const a = scoreL(bestL - 1), b = bestV, c = scoreL(bestL + 1); const den = a - 2 * b + c; if (den < 0) lagF = bestL + 0.5 * (a - c) / den; }
    let bpm = 60 / (lagF * hop);
    const bpmConfidence = Math.min(1, Math.max(0, (bestV / (acSum / acN) - 1) / 3));

    // ---- beat tracking (dynamic programming, Ellis 2007)
    prog(0.8, '비트 트래킹'); await yieldUI();
    const P = lagF;
    const envStd = Math.sqrt(envD.reduce((s, v) => s + v * v, 0) / F) || 1;
    const loc = new Float32Array(F); for (let f = 0; f < F; f++) loc[f] = envD[f] / envStd;
    const score = new Float32Array(F), back = new Int32Array(F).fill(-1);
    const tight = 100, pMin = Math.round(P / 2), pMax = Math.round(P * 2);
    for (let f = 0; f < F; f++) {
      let best = -1e9, bi = -1;
      for (let p = f - pMax; p <= f - pMin; p++) {
        if (p < 0) continue;
        const r = Math.log((f - p) / P), v = score[p] - tight * r * r;
        if (v > best) { best = v; bi = p; }
      }
      if (bi >= 0 && best > 0) { score[f] = loc[f] + best; back[f] = bi; } else score[f] = loc[f];
    }
    let endF = Math.max(0, f1 - 1 - Math.round(P)), bestS = -1e9;
    for (let f = Math.max(0, f1 - 1 - Math.round(P)); f < f1; f++) if (score[f] > bestS) { bestS = score[f]; endF = f; }
    const beatFr = [];
    for (let f = endF; f >= 0; f = back[f]) { beatFr.push(f); if (back[f] < 0) break; }
    beatFr.reverse();
    let beats = beatFr.map(f => frameTime(f) + ONSET_BIAS);
    if (beats.length > 4) {
      const dif = []; for (let i = 1; i < beats.length; i++) dif.push(beats[i] - beats[i - 1]);
      const med = percentile(dif, 0.5); if (med > 0) bpm = 60 / med;
    }
    const period = 60 / bpm;
    while (beats.length && beats[0] - period > 0) beats.unshift(beats[0] - period);
    if (!beats.length) beats = [musicStart];
    while (beats[beats.length - 1] + period < duration + period) beats.push(beats[beats.length - 1] + period);

    // ---- downbeat phase
    const beatFrame = t => Math.max(0, Math.min(F - 1, Math.round((t - ONSET_BIAS) * sr / H - N / 2 / H)));
    let downPhase = 0, dpBest = -1;
    for (let ph = 0; ph < 4; ph++) {
      let s = 0; for (let k = ph; k < beats.length; k += 4) { const f = beatFrame(beats[k]); s += lowF[f] / nL * 1.5 + env[f]; }
      if (s > dpBest) { dpBest = s; downPhase = ph; }
    }

    // ---- onsets with features
    prog(0.85, '멜로디 / 롱톤 분석'); await yieldUI();
    const onsetSet = new Map(); onsetFrames.forEach((f, i) => onsetSet.set(f, i));
    const midOn = onsetFrames.map(f => midF[f] / mN);
    let onsets = onsetFrames.map((f, idx) => {
      const ps = []; for (let k = f + 2; k <= Math.min(F - 1, f + 5); k++) if (isFinite(pitch[k])) ps.push(pitch[k]);
      ps.sort((a, b) => a - b);
      // sustain: follow the dominant tonal peak; stop on pitch change, decay, or re-attack
      const p0 = ps.length ? ps[ps.length >> 1] : NaN;
      const s0 = Math.min(F - 1, f + 2);
      let m0 = 0; for (let k = f + 1; k <= Math.min(F - 1, f + 4); k++) if (pkMag[k] > m0) m0 = pkMag[k];
      let j = s0, miss = 0, lastGood = s0;
      const jMax = Math.min(F - 1, s0 + Math.round(6 / hop));
      let nextOnIdx = idx + 1;
      if (isFinite(p0)) for (j = s0 + 1; j < jMax; j++) {
        if (nextOnIdx < onsetFrames.length && onsetFrames[nextOnIdx] <= j) {
          const g = onsetFrames[nextOnIdx];
          if (midOn[nextOnIdx] >= 0.6 && pkMag[Math.min(F - 1, g + 1)] > 1.25 * pkMag[Math.max(0, g - 1)]) break; // re-attack
          nextOnIdx++;
        }
        const ok = isFinite(pitch[j]) && Math.abs(pitch[j] - p0) < 0.09 && pkMag[j] > 0.22 * m0 && active[j];
        if (ok) { lastGood = j; miss = 0; } else if (++miss > 5) break;
      }
      j = lastGood;
      return {
        t: frameTime(f) + ONSET_BIAS,
        s: Math.min(1.5, envD[f] / pNorm),
        low: Math.min(1.5, lowF[f] / lN), mid: Math.min(1.5, midF[f] / mN), high: Math.min(1.5, highF[f] / hN),
        pitch: ps.length ? ps[ps.length >> 1] : NaN,
        sustain: (j - f) * hop
      };
    });

    // drop negligible peaks (note releases, noise wiggles)
    for (let i = onsets.length - 1; i >= 0; i--) if (onsets[i].s < 0.06) onsets.splice(i, 1);
    // hits on top of an already-sounding tone (same pitch) don't start a new long tone
    for (let i = 0; i < onsets.length; i++) {
      const o = onsets[i]; if (o.sustain < 0.3 || !isFinite(o.pitch)) continue;
      for (let j = i + 1; j < onsets.length && onsets[j].t < o.t + o.sustain - 0.05; j++)
        if (isFinite(onsets[j].pitch) && Math.abs(onsets[j].pitch - o.pitch) < 0.09) { onsets[j].sustain = 0; onsets[j].inTone = true; }
    }
    // ---- sections / intensity per bar
    prog(0.92, '구간 분석'); await yieldUI();
    const bars = [];
    for (let k = downPhase; k + 4 < beats.length + 4; k += 4) {
      const a = beats[k], b = beats[k + 4] !== undefined ? beats[k + 4] : a + 4 * period;
      if (a > duration) break;
      const fa = beatFrame(a), fb = Math.max(fa + 1, beatFrame(b));
      let e = 0; for (let f = fa; f < fb; f++) e += rms[f];
      e /= (fb - fa);
      let cnt = 0; for (const o of onsets) if (o.t >= a && o.t < b) cnt++;
      bars.push({ start: a, end: b, e, dens: cnt / Math.max(0.1, b - a) });
    }
    if (downPhase > 0 && beats[0] > 0) bars.unshift({ start: 0, end: beats[downPhase], e: 0, dens: 0 });
    const eMax = Math.max(1e-9, ...bars.map(b => b.e)), dMax = Math.max(1e-9, ...bars.map(b => b.dens));
    const rawI = bars.map(b => (b.e / eMax) * 0.7 + (b.dens / dMax) * 0.3);
    const smI = rawI.map((v, i) => { let s = 0, c = 0; for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < rawI.length) { s += rawI[k]; c++; } return s / c; });
    const sorted = smI.filter((v, i) => bars[i].e > 0).slice().sort((a, b) => a - b);
    const rank = v => { if (!sorted.length) return 0; let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; } return lo / sorted.length; };
    bars.forEach((b, i) => { b.intensity = b.e <= maxR * 0.02 ? 0 : rank(smI[i]); });
    const levelOf = v => v >= 0.66 ? 'high' : v >= 0.33 ? 'mid' : 'low';
    let sections = [];
    bars.forEach(b => {
      const lv = levelOf(b.intensity), last = sections[sections.length - 1];
      if (last && last.level === lv) { last.end = b.end; last.sum += b.intensity; last.n++; }
      else sections.push({ start: b.start, end: b.end, level: lv, sum: b.intensity, n: 1 });
    });
    for (let pass = 0; pass < 2; pass++) {
      const out = [];
      for (const s of sections) {
        const last = out[out.length - 1];
        if (last && (s.n < 2 || last.n < 2)) { last.end = s.end; last.sum += s.sum; last.n += s.n; last.level = levelOf(last.sum / last.n); }
        else out.push(Object.assign({}, s));
      }
      sections = out;
    }
    sections = sections.map(s => ({ start: s.start, end: Math.min(duration, s.end), level: s.level, intensity: s.sum / s.n }));

    // energy curve for visuals (every 50 ms)
    const ecN = Math.ceil(duration / 0.05), energy = new Float32Array(ecN);
    for (let i = 0; i < ecN; i++) { const f = Math.min(F - 1, Math.round(i * 0.05 / hop)); energy[i] = Math.max(0, (rmsDb[f] + 40) / 40); }

    // chorus guess for preview: most intense 15 s window
    let previewStart = musicStart, pBest = -1;
    for (const b of bars) { let s = 0; for (const c of bars) if (c.start >= b.start && c.start < b.start + 15) s += c.intensity; if (s > pBest && b.start + 15 < duration) { pBest = s; previewStart = b.start; } }

    prog(0.94, '멜로디 음높이 추적'); await yieldUI();
    const mel = trackMelody(x, sr);
    const chords = estimateChords(mel, beats, musicStart, musicEnd);
    if (chords.length) mel.key = keyFromChords(chords, mel.key);
    prog(1, '완료');
    return {
      version: VERSION, duration, hop, frameCount: F,
      env: normalizeArr(env), peaks, rmsDb,
      onsets, bpm, bpmConfidence, beats, downPhase,
      musicStart, musicEnd, silences, sections, bars: bars.map(b => ({ start: b.start, end: b.end, intensity: b.intensity })),
      energy, previewStart, pitch, melody: mel.midi, melSal: mel.sal, melHop: mel.hop, melT0: mel.t0, key: mel.key, chords
    };
  }
  function sampleMax(a) { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return [m]; }
  function normalizeArr(a) { let m = 1e-9; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] / m; return o; }


  /* ---------- melody (vocal line) pitch tracking: harmonic-summation salience + continuity + key ---------- */
  const KEY_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  function trackMelody(x, sr) {
    const N = 4096, H = 512, half = N / 2, F = Math.max(1, Math.floor((x.length - N) / H) + 1), hop = H / sr, binHz = sr / N;
    const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    const cosT = new Float32Array(half), sinT = new Float32Array(half);
    for (let k = 0; k < half; k++) { cosT[k] = Math.cos(-2 * Math.PI * k / N); sinT[k] = Math.sin(-2 * Math.PI * k / N); }
    const LO = 53, HI = 86, RES = 5, NB = (HI - LO) * RES + 1;
    const S = new Float32Array(F * NB); // full salience matrix (for stationarity suppression)
    const HW = [1, 0.8, 0.64, 0.51, 0.41, 0.33, 0.26, 0.21];
    const re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(half), sal = new Float32Array(NB);
    const k0 = Math.max(2, Math.floor(95 / binHz)), k1 = Math.min(half - 2, Math.ceil(5000 / binHz));
    const top = new Float32Array(F * 6); // 3 candidates: [pos, val] each
    const CH = new Float32Array(F * 12), BS = new Float32Array(F * 12); // chroma (whole mix) + bass chroma, for chord estimation
    const kb = Math.max(2, Math.floor(38 / binHz)), kc = Math.min(half - 2, Math.ceil(2100 / binHz));
    for (let f = 0; f < F; f++) {
      const off = f * H;
      for (let i = 0; i < N; i++) { re[i] = x[off + i] * win[i]; im[i] = 0; }
      fft(re, im, cosT, sinT);
      let mx = 0;
      for (let k = Math.min(kb, k0) - 1; k <= k1 + 1; k++) { const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]); mag[k] = m; if (m > mx) mx = m; }
      if (mx > 1e-6) for (let k = kb; k <= kc; k++) {
        const m = mag[k]; if (m < mx * 0.02 || m <= mag[k - 1] || m < mag[k + 1]) continue;
        const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m), c = Math.log(mag[k + 1] + 1e-12), den = a - 2 * b + c, p = den < 0 ? 0.5 * (a - c) / den : 0;
        const fr = (k + p) * binHz, md = 69 + 12 * Math.log2(fr / 440), pc = ((Math.round(md) % 12) + 12) % 12;
        if (Math.abs(md - Math.round(md)) > 0.35) continue; // too far from any semitone
        const w = Math.log1p(m / (mx * 0.02));
        CH[f * 12 + pc] += w; if (fr < 260) BS[f * 12 + pc] += w;
      }
      sal.fill(0);
      if (mx > 1e-6) {
        const floor = mx * 0.01;
        for (let k = k0; k <= k1; k++) {
          const m = mag[k]; if (m < floor || m <= mag[k - 1] || m < mag[k + 1]) continue;
          const a = Math.log(mag[k - 1] + 1e-12), b = Math.log(m), c = Math.log(mag[k + 1] + 1e-12);
          const den = a - 2 * b + c, p = den < 0 ? 0.5 * (a - c) / den : 0;
          const fr = (k + p) * binHz, amp = Math.exp(b - 0.25 * (a - c) * p);
          const fw = fr < 330 ? Math.max(0, (fr - 120) / 210) : 1; // de-emphasise bass / low accompaniment partials
          for (let h = 1; h <= 8; h++) {
            const md = 69 + 12 * Math.log2(fr / h / 440);
            if (md < LO - 0.5) break; if (md > HI) continue;
            const pos = (md - LO) * RES, b0 = Math.round(pos), w = amp * fw * HW[h - 1];
            for (let d = -2; d <= 2; d++) { const idx = b0 + d; if (idx >= 0 && idx < NB) { const g = 1 - Math.abs(idx - pos) / 2.5; if (g > 0) sal[idx] += w * g; } }
          }
        }
      }
      S.set(sal, f * NB);
    }
    // stationarity suppression: subtract the slow time-average of each pitch bin. Steady instruments
    // (bass, pads, held chords) cancel out; a sung line with vibrato / movement survives.
    const SUPP = 0.65; // tuned on song-like synthetic tests (see test/melody_test.js)
    const W = Math.max(4, Math.round(1.5 / hop)), avg = new Float32Array(F);
    for (let i = 0; i < NB; i++) {
      let sum = 0, lo = 0, hi = -1;
      for (let f = 0; f < F; f++) {
        const L = Math.max(0, f - W), R = Math.min(F - 1, f + W);
        while (hi < R) sum += S[(++hi) * NB + i];
        while (lo < L) sum -= S[(lo++) * NB + i];
        avg[f] = sum / (R - L + 1);
      }
      for (let f = 0; f < F; f++) { const o = f * NB + i; S[o] = Math.max(0, S[o] - SUPP * avg[f]); }
    }
    for (let f = 0; f < F; f++) {
      const sal = S.subarray(f * NB, f * NB + NB);
      // top-3 peaks at least one semitone apart
      for (let r = 0; r < 3; r++) {
        let bi = -1, bv = 0;
        for (let i = 1; i < NB - 1; i++) {
          if (sal[i] <= bv || sal[i] < sal[i - 1] || sal[i] < sal[i + 1]) continue;
          let clash = false; for (let q = 0; q < r; q++) if (Math.abs(top[f * 6 + q * 2] - i) < RES) clash = true;
          if (!clash) { bv = sal[i]; bi = i; }
        }
        let pos = bi;
        if (bi > 0 && bi < NB - 1) { const a = sal[bi - 1], b = sal[bi], c = sal[bi + 1], den = a - 2 * b + c; if (den < 0) pos = bi + 0.5 * (a - c) / den; }
        top[f * 6 + r * 2] = pos; top[f * 6 + r * 2 + 1] = bv;
      }
    }
    // voicing threshold + continuity
    const vals = []; for (let f = 0; f < F; f++) vals.push(top[f * 6 + 1]);
    const thr = 0.22 * percentile(vals, 0.9);
    const raw = new Float32Array(F).fill(NaN), salOut = new Float32Array(F);
    let prev = NaN, gap = 0;
    for (let f = 0; f < F; f++) {
      let c = 0;
      if (isFinite(prev) && gap < 8 && Math.abs(top[f * 6] - prev) > 2.5 * RES) {
        for (let r = 1; r < 3; r++) if (top[f * 6 + r * 2 + 1] >= 0.6 * top[f * 6 + 1] && Math.abs(top[f * 6 + r * 2] - prev) <= 2.5 * RES) { c = r; break; }
      }
      const pos = top[f * 6 + c * 2], v = top[f * 6 + c * 2 + 1];
      if (pos >= 0 && v >= thr) { raw[f] = LO + pos / RES; salOut[f] = v; prev = pos; gap = 0; } else gap++;
    }
    // median filter (5 frames) on voiced frames; drop isolated blips
    const midi = new Float32Array(F).fill(NaN);
    for (let f = 0; f < F; f++) {
      if (!isFinite(raw[f])) continue;
      const w = []; for (let k = f - 2; k <= f + 2; k++) if (k >= 0 && k < F && isFinite(raw[k])) w.push(raw[k]);
      if (w.length < 3) continue;
      w.sort((a, b) => a - b); midi[f] = w[w.length >> 1];
    }
    // key estimate (Krumhansl-Schmuckler) from the melody's pitch classes
    const chroma = new Float64Array(12);
    for (let f = 0; f < F; f++) if (isFinite(midi[f])) chroma[((Math.round(midi[f]) % 12) + 12) % 12] += salOut[f];
    const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    const corr = (prof, t) => { let mx = 0, my = 0; for (let i = 0; i < 12; i++) { mx += chroma[(i + t) % 12]; my += prof[i]; } mx /= 12; my /= 12; let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < 12; i++) { const a = chroma[(i + t) % 12] - mx, b = prof[i] - my; sxy += a * b; sxx += a * a; syy += b * b; } return sxy / Math.sqrt(sxx * syy || 1); };
    let best = { r: -2 };
    for (let t = 0; t < 12; t++) for (const [mode, prof] of [['major', MAJ], ['minor', MIN]]) { const r = corr(prof, t); if (r > best.r) best = { r, tonic: t, mode }; }
    const steps = best.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, 11];
    const key = { tonic: best.tonic, mode: best.mode, name: KEY_NAMES[best.tonic] + (best.mode === 'major' ? ' major' : ' minor'), conf: best.r, scale: steps.map(s => (s + best.tonic) % 12) };
    let voiced = 0; for (let f = 0; f < F; f++) if (isFinite(midi[f])) voiced++;
    key.voiced = voiced / F;
    return { midi, raw, sal: salOut, hop, key, CH, BS, F, t0: (N / 2) / sr };
  }
  /** Chord per beat: 24 triads (major/minor) by chroma template matching + bass root, smoothed with Viterbi. */
  function estimateChords(mel, beats, musicStart, musicEnd) {
    const { CH, BS, hop, F } = mel, out = [];
    const segs = [];
    for (let i = 0; i < beats.length - 1; i++) { const a = beats[i], b = beats[i + 1]; if (b < musicStart || a > musicEnd) continue; segs.push([a, b]); }
    if (!segs.length) return out;
    const tmpl = [];
    for (let r = 0; r < 12; r++) for (const minor of [false, true]) { const v = new Float32Array(12); v[r] = 1; v[(r + (minor ? 3 : 4)) % 12] = 0.85; v[(r + 7) % 12] = 0.9; tmpl.push({ r, minor, v, pcs: [r, (r + (minor ? 3 : 4)) % 12, (r + 7) % 12] }); }
    const em = segs.map(([a, b]) => {
      const c = new Float64Array(12), bs = new Float64Array(12);
      for (let f = Math.max(0, Math.floor(a / hop)); f < Math.min(F, Math.ceil(b / hop)); f++) for (let k = 0; k < 12; k++) { c[k] += CH[f * 12 + k]; bs[k] += BS[f * 12 + k]; }
      let cn = 0, bn = 0; for (let k = 0; k < 12; k++) { cn += c[k] * c[k]; bn += bs[k]; } cn = Math.sqrt(cn) || 1;
      return tmpl.map(T => { let d = 0, tn = 0; for (let k = 0; k < 12; k++) { d += c[k] * T.v[k]; tn += T.v[k] * T.v[k]; } return d / (cn * Math.sqrt(tn)) + (bn > 0 ? 0.35 * bs[T.r] / bn : 0); });
    });
    const S = tmpl.length, SW = 0.12; // penalty for changing chord
    let score = em[0].slice(), back = [];
    for (let i = 1; i < em.length; i++) {
      let best = -1e9, bi = 0; for (let j = 0; j < S; j++) if (score[j] > best) { best = score[j]; bi = j; }
      const nb = new Int16Array(S), ns = new Array(S);
      for (let j = 0; j < S; j++) { const stay = score[j], sw = best - SW; if (stay >= sw) { ns[j] = stay + em[i][j]; nb[j] = j; } else { ns[j] = sw + em[i][j]; nb[j] = bi; } }
      back.push(nb); score = ns;
    }
    let j = 0; for (let k = 1; k < S; k++) if (score[k] > score[j]) j = k;
    const path = new Array(em.length); path[em.length - 1] = j;
    for (let i = em.length - 1; i > 0; i--) { j = back[i - 1][j]; path[i - 1] = j; }
    const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
    for (let i = 0; i < segs.length; i++) { const T = tmpl[path[i]], last = out[out.length - 1]; if (last && last.root === T.r && last.minor === T.minor && Math.abs(last.end - segs[i][0]) < 0.05) last.end = segs[i][1]; else out.push({ start: segs[i][0], end: segs[i][1], root: T.r, minor: T.minor, pcs: T.pcs, name: NAMES[T.r] + (T.minor ? 'm' : '') }); }
    return out;
  }
  /** Song key from the detected chords: each candidate major scale is scored by how much chord time fits it. */
  function keyFromChords(chords, fallback) {
    const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'], MAJ = [0, 2, 4, 5, 7, 9, 11];
    let best = null;
    for (let t = 0; t < 12; t++) {
      const sc = MAJ.map(x => (x + t) % 12); let fit = 0, tonic = 0, rel = 0;
      for (const c of chords) { const d = c.end - c.start; if (c.pcs.every(p => sc.includes(p))) fit += d; if (c.root === t && !c.minor) tonic += d; if (c.root === (t + 9) % 12 && c.minor) rel += d; }
      if (!best || fit > best.fit + 1e-6) best = { t, fit, tonic, rel, sc };
    }
    const minor = best.rel > best.tonic, tonic = minor ? (best.t + 9) % 12 : best.t;
    const scale = minor ? [...best.sc, (tonic + 11) % 12] : best.sc; // minor: allow the raised 7th
    return Object.assign({}, fallback || {}, { tonic, mode: minor ? 'minor' : 'major', name: NAMES[tonic] + (minor ? ' minor' : ' major'), scale, fromChords: true });
  }
  function chordAt(an, t) { const c = an.chords; if (!c || !c.length) return null; let lo = 0, hi = c.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (c[m].start <= t + 0.03) lo = m; else hi = m - 1; } return c[lo]; }
  /** Pitch for a key sound at time t: the sung melody when it is clearly there, otherwise a tone of the chord sounding now
      (closest to the melody / previous key sound), so a key sound is never out of harmony with the song. */
  function keyPitchAt(an, t, prev) {
    const ch = chordAt(an, t);
    if (!ch || !an.melody) return melodyAt(an, t, prev);
    const m = an.melody, hop = an.melHop, a = Math.max(0, Math.floor((t - 0.01) / hop)), b = Math.min(m.length - 1, Math.ceil((t + 0.16) / hop));
    const v = []; for (let i = a; i <= b; i++) if (isFinite(m[i])) v.push(m[i]);
    let target = prev != null ? prev : 67, melody = null;
    if (v.length) {
      v.sort((p, q) => p - q); const med = v[v.length >> 1]; target = med;
      // a non-chord melody note is kept only when it is clearly, steadily sung and belongs to the song's scale
      const confident = v.length >= 0.6 * (b - a + 1) && v[v.length - 1] - v[0] <= 1.3; // tuned on test/melody_test.js
      const n = Math.round(med), pc = ((n % 12) + 12) % 12;
      if (ch.pcs.includes(pc) || (confident && an.key && an.key.scale.includes(pc))) melody = n;
    }
    let n;
    if (melody != null) n = melody;
    else { let best = null, bd = 1e9; for (let k = 52; k <= 86; k++) if (ch.pcs.includes(k % 12)) { const d = Math.abs(k - target) + (prev != null ? 0.15 * Math.abs(k - prev) : 0); if (d < bd) { bd = d; best = k; } } n = best; }
    while (n < 55) n += 12; while (n > 84) n -= 12;
    return n;
  }
  /** Split the tracked melody (vocal line) into notes: {t, end, midi, sal}. A note ends when the voice stops
      or the pitch moves by more than ~0.6 semitone and stays there; vibrato and short dropouts are bridged.
      Start times are refined to the nearest detected attack or beat subdivision. */
  function melodyNotes(an, beats) {
    const m = an.melody, sal = an.melSal, hop = an.melHop, t0 = an.melT0 != null ? an.melT0 : 0.093, F = m ? m.length : 0, out = [];
    if (!F) return out;
    const time = f => f * hop + t0;
    let i = 0;
    while (i < F) {
      if (!isFinite(m[i])) { i++; continue; }
      let j = i, seg = [m[i]], gap = 0, sumS = sal[i] || 0;
      const ref = () => { const w = seg.slice(-6).slice().sort((a, b) => a - b); return w[w.length >> 1]; };
      for (let k = i + 1; k < F; k++) {
        if (!isFinite(m[k])) { if (++gap > 2) break; continue; }
        const r = ref();
        if (Math.abs(m[k] - r) > 0.6) { // pitch change: confirm it holds for 2 frames
          const nx = m[k + 1]; if (isFinite(nx) && Math.abs(nx - r) > 0.6) break;
          continue;
        }
        gap = 0; j = k; seg.push(m[k]); sumS += sal[k] || 0;
      }
      const start = time(i) - 0.035, end = time(j) + 0.03;
      if (end - start >= 0.1) {
        const srt = seg.slice().sort((a, b) => a - b);
        out.push({ t: start, end, midi: Math.round(srt[srt.length >> 1]), sal: sumS / seg.length, frames: seg.length });
      }
      i = j + 1;
    }
    // clean-up: brief slips inside a sung note (the tracker grabbing accompaniment or a vibrato edge for ~0.1 s)
    // are folded into the surrounding note or dropped; weak short blips are dropped.
    const MINF = 6, WEAK = 0.7, SLIP = 10; // tuned on test/melody_test.js
    const sals = out.filter(n => n.frames >= 8).map(n => n.sal).sort((a, b) => a - b), medSal = sals.length ? sals[sals.length >> 1] : 1;
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < out.length; k++) {
        const n = out[k], prev = out[k - 1], next = out[k + 1];
        if (!n || n.frames >= SLIP) continue;
        const touchesPrev = prev && n.t - prev.end < 0.08, touchesNext = next && next.t - n.end < 0.08;
        // a slip between two parts of the same longer note, or hanging on to one: absorb it
        if (touchesPrev && prev.frames > n.frames && (Math.abs(prev.midi - n.midi) <= 1 || (touchesNext && next.midi === prev.midi) || n.sal < WEAK * medSal)) { prev.end = Math.max(prev.end, n.end); prev.frames += n.frames; out.splice(k--, 1); continue; }
        if (touchesNext && next.frames > n.frames && Math.abs(next.midi - n.midi) <= 1) { next.t = n.t; next.frames += n.frames; out.splice(k--, 1); continue; }
      }
      // re-join a note split in two by a slip that was absorbed
      for (let k = 1; k < out.length; k++) { const a = out[k - 1], b = out[k]; if (a.midi === b.midi && b.t - a.end < 0.08 && b.frames < SLIP) { a.end = b.end; a.frames += b.frames; out.splice(k--, 1); } }
    }
    for (let k = out.length - 1; k >= 0; k--) { const n = out[k]; if (n.frames < MINF || (n.frames < SLIP && n.sal < WEAK * medSal)) out.splice(k, 1); }
    // accompaniment picked up between sung phrases is clearly less salient than the voice around it: compare locally (±8 s)
    const LOC = 0.85;
    const keep = out.filter(n => { const near = out.filter(o => Math.abs(o.t - n.t) <= 8).map(o => o.sal).sort((a, b) => a - b); return n.sal >= LOC * near[near.length >> 1]; });
    out.length = 0; out.push(...keep);
    // refine start: nearest audio attack within 80 ms, else nearest 1/4-beat within 70 ms
    const on = an.onsets.map(o => o.t);
    const near = (arr, t) => { let lo = 0, hi = arr.length - 1; if (hi < 0) return null; while (hi - lo > 1) { const md = (lo + hi) >> 1; if (arr[md] <= t) lo = md; else hi = md; } return Math.abs(arr[lo] - t) < Math.abs(arr[hi] - t) ? arr[lo] : arr[hi]; };
    for (const n of out) {
      const a = near(on, n.t);
      if (a != null && Math.abs(a - n.t) <= 0.08) n.t = a;
      else if (beats && beats.length > 1) { const g = snapTime(beats, n.t, 4); if (Math.abs(g - n.t) <= 0.07) n.t = g; }
    }
    // drop overlaps created by snapping, keep order
    out.sort((a, b) => a.t - b.t);
    const res = []; for (const n of out) { const l = res[res.length - 1]; if (l && n.t - l.t < 0.06) { if (n.frames > l.frames) res[res.length - 1] = n; continue; } res.push(n); }
    return res;
  }
  /** Chart that follows the sung melody: every note is a note of the vocal line, carrying its exact pitch. */
  function melodyChart(an, diff, lanes, opt) {
    opt = opt || {};
    const beats = opt.beats || an.beats;
    // built-in songs may ship notes extracted offline from the separated vocals (an.vocalNotes: [[start, end, midi], ...])
    const fromVocals = Array.isArray(an.vocalNotes) && an.vocalNotes.length >= 8;
    const notes = fromVocals ? an.vocalNotes.map(([t, end, midi]) => { while (midi < 50) midi += 12; while (midi > 86) midi -= 12; return { t, end, midi, sal: 1, frames: Math.max(1, Math.round((end - t) / 0.023)) }; }) : melodyNotes(an, beats);
    if (notes.length < 8) return generateChart(an, diff, lanes, opt); // no clear vocal line: fall back to rhythm chart
    const salN = notes.map(n => n.sal).sort((a, b) => a - b)[Math.floor(notes.length * 0.9)] || 1;
    // safety: a pitch outside the song's scale is almost always a tracking slip -> nearest tone of the current chord
    if (!fromVocals) for (const n of notes) {
      const pc = ((n.midi % 12) + 12) % 12, ch = chordAt(an, n.t);
      if (an.key && an.key.scale && !an.key.scale.includes(pc) && ch && !ch.pcs.includes(pc)) { let best = n.midi, bd = 99; for (let k = n.midi - 3; k <= n.midi + 3; k++) if (ch.pcs.includes(((k % 12) + 12) % 12) && Math.abs(k - n.midi) < bd) { bd = Math.abs(k - n.midi); best = k; } n.midi = best; }
    }
    const onsets = notes.map((n, i) => {
      const nx = notes[i + 1], dur = n.end - n.t;
      const ch = chordAt(an, n.t), alt = [];
      if (ch) { let k = n.midi; for (let c = 0; c < 2; c++) { do { k--; } while (!ch.pcs.includes(((k % 12) + 12) % 12)); alt.push({ midi: k, id: -1, vel: 90, dur }); } }
      return { t: n.t, s: Math.min(1.5, 0.45 + Math.min(1, dur / 0.6) * 0.4 + Math.min(1, n.sal / salN) * 0.35), low: 0, mid: 1, high: 0.5,
        pitch: Math.log2(440 * Math.pow(2, (n.midi - 69) / 12)), sustain: nx ? Math.min(dur, nx.t - n.t) : dur,
        midi: n.midi, vel: 100, program: null, ids: [], alt, noteDur: dur };
    });
    const an2 = Object.assign({}, an, { onsets });
    const ch = generateChart(an2, diff, lanes, Object.assign({}, opt, { melody: true, exact: fromVocals }));
    ch.source = fromVocals ? 'vocals' : 'melody';
    return ch;
  }
  /** Melody pitch (MIDI, snapped to the song's scale) sounding at time t, or null. */
  function melodyAt(an, t, prevMidi) {
    const m = an.melody; if (!m) return null;
    const hop = an.melHop, a = Math.max(0, Math.floor((t - 0.01) / hop)), b = Math.min(m.length - 1, Math.ceil((t + 0.16) / hop));
    let v = []; for (let i = a; i <= b; i++) if (isFinite(m[i])) v.push(m[i]);
    if (!v.length) { // nearest voiced frame within 0.35 s
      const c = Math.round(t / hop), R = Math.ceil(0.35 / hop);
      for (let d = 1; d <= R && !v.length; d++) { if (isFinite(m[c + d])) v.push(m[c + d]); else if (isFinite(m[c - d])) v.push(m[c - d]); }
    }
    if (!v.length) return null;
    v.sort((p, q) => p - q);
    const raw = v[v.length >> 1];
    let n = Math.round(raw);
    const sc = an.key && an.key.scale;
    if (sc && !sc.includes(((n % 12) + 12) % 12)) {
      const up = n + 1, dn = n - 1, inUp = sc.includes(((up % 12) + 12) % 12), inDn = sc.includes(((dn % 12) + 12) % 12);
      if (inUp && inDn) n = raw >= n ? up : (raw < n ? dn : (prevMidi != null && prevMidi > n ? up : dn)); else if (inUp) n = up; else if (inDn) n = dn;
    }
    while (n < 50) n += 12; while (n > 86) n -= 12;
    return n;
  }

  /* ---------- manual BPM override: uniform beat grid ---------- */
  function uniformBeats(bpm, firstBeat, duration) {
    const p = 60 / bpm, out = [];
    let t = firstBeat; while (t - p >= 0) t -= p;
    for (; t < duration + p; t += p) out.push(t);
    return out;
  }

  /* ---------- helpers ---------- */
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function beatIndexAt(beats, t) {
    let lo = 0, hi = beats.length - 1;
    if (t <= beats[0]) return 0;
    if (t >= beats[hi]) return hi - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
    return lo;
  }
  function snap(beats, t, sub) {
    const k = beatIndexAt(beats, t);
    const a = beats[k], b = beats[k + 1] !== undefined ? beats[k + 1] : a + (beats[1] - beats[0]);
    const fr = (t - a) / (b - a), q = Math.round(fr * sub);
    return { t: a + (q / sub) * (b - a), k, q, sub, beatPos: k + q / sub };
  }
  function snapTime(beats, t, sub) { return sub > 0 ? snap(beats, t, sub).t : t; }

  const DIFF = {
    easy:   { sub: 1, gapB: 0.95, minGap: 0.30, keepPct: 0.35, rawKeep: 99, chord: 0, chordInt: 1, holdMinB: 2.0, holdMin: 0.9, stream: false, jack: 0.45, overlapHold: false },
    normal: { sub: 2, gapB: 0.48, minGap: 0.18, keepPct: 0.12, rawKeep: 99, chord: 0.10, chordInt: 0.5, holdMinB: 1.2, holdMin: 0.6, stream: true, streamGapB: 0.55, streamMax: 0.19, streamMin: 4, jack: 0.3, overlapHold: true },
    hard:   { sub: 4, gapB: 0.24, minGap: 0.085, keepPct: 0.0, triplet: true, chord: 0.18, chordInt: 0.35, holdMinB: 0.8, holdMin: 0.4, stream: true, streamGapB: 0.3, streamMax: 0.15, streamMin: 4, jack: 0.16, overlapHold: true }
  };

  function generateChart(an, diff, lanes, opt) {
    opt = opt || {};
    const P0 = DIFF[diff] || DIFF.normal;
    const beats = opt.beats || an.beats;
    const downPhase = opt.downPhase != null ? opt.downPhase : an.downPhase;
    const period = (beats[beats.length - 1] - beats[0]) / Math.max(1, beats.length - 1);
    const rnd = mulberry32((opt.seed || 7) + lanes * 131 + diff.length * 17);
    const silences = an.silences || [];
    const inSilence = t => silences.some(s => t > s[0] + 0.03 && t < s[1] - 0.03) || t < an.musicStart - 0.05 || t > an.musicEnd + 0.05;
    const intensityAt = t => { const b = an.bars; let lo = 0, hi = b.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m].start <= t) lo = m; else hi = m - 1; } return b[lo] ? b[lo].intensity : 0.5; };
    const subLen = period / P0.sub;
    const tol = opt.melody ? Math.max(0.045, Math.min(0.09, subLen * 0.45)) : Math.min(0.07, subLen * 0.35);
    const minGap = Math.max(P0.minGap, period * P0.gapB);

    // candidates
    let cands = [];
    for (const o of an.onsets) {
      if (inSilence(o.t)) continue;
      let sn = snap(beats, o.t, P0.sub);
      if (P0.triplet) { const s3 = snap(beats, o.t, 3); if (Math.abs(s3.t - o.t) < Math.abs(sn.t - o.t)) sn = s3; }
      const onGrid = Math.abs(sn.t - o.t) <= tol;
      if (!onGrid) continue; // never place notes off the rhythmic grid
      // the grid only decides WHICH hits are rhythmic; the note stays exactly where the sound is (robust to live tempo drift)
      const t = opt.exact ? o.t : Math.abs(sn.t - o.t) <= (opt.melody ? 0.03 : 0.012) ? sn.t : o.t; // vocal data: keep the singer's exact timing
      const q = onGrid ? sn.q % sn.sub : -1;
      const beatK = sn.k + Math.floor(sn.q / sn.sub);
      const onBeat = onGrid && q === 0;
      const down = onBeat && ((beatK - downPhase) % 4 + 4) % 4 === 0;
      const halfB = onGrid && sn.sub >= 2 && q * 2 === sn.sub;
      const inten = intensityAt(t);
      const sc = Math.min(1.2, o.s) + (onBeat ? 0.45 : 0) + (down ? 0.35 : 0) + (halfB ? 0.15 : 0) + 0.25 * Math.min(1, o.low) + 0.35 * inten;
      cands.push({ t, src: o.t, score: sc, pitch: o.pitch, sustain: o.sustain, onBeat, down, inten, strength: o.s, m: o.midi != null ? o : null });
    }
    cands.sort((a, b) => a.t - b.t);
    // merge duplicates snapped to same time
    const merged = [];
    for (const c of cands) { const l = merged[merged.length - 1]; if (l && Math.abs(l.t - c.t) < 0.02) { if (c.score > l.score) merged[merged.length - 1] = c; } else merged.push(c); }
    cands = merged;
    if (!cands.length) return { lanes, diff, notes: [] };
    const cut = P0.keepPct > 0 ? percentile(cands.map(c => c.score), P0.keepPct) : -1e9;
    // greedy selection by score with min gap
    const order = cands.filter(c => c.score >= cut).sort((a, b) => b.score - a.score);
    const chosenT = [];
    const insertPos = t => { let lo = 0, hi = chosenT.length; while (lo < hi) { const m = (lo + hi) >> 1; if (chosenT[m] < t) lo = m + 1; else hi = m; } return lo; };
    const sel = [];
    for (const c of order) {
      const i = insertPos(c.t);
      if (i > 0 && c.t - chosenT[i - 1] < minGap - 1e-4) continue;
      if (i < chosenT.length && chosenT[i] - c.t < minGap - 1e-4) continue;
      chosenT.splice(i, 0, c.t); sel.push(c);
    }
    sel.sort((a, b) => a.t - b.t);

    // holds
    const holdMin = Math.max(P0.holdMin, period * P0.holdMinB);
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (c.sustain >= holdMin) {
        let end = snapTime(beats, c.src + c.sustain, P0.sub);
        if (end > c.src + c.sustain + 0.02) end -= subLen;
        if (end - c.t >= holdMin * 0.8) c.end = end;
      }
    }
    if (!P0.overlapHold) { /* drop notes inside holds for EASY */
      const out = []; let holdEnd = -1;
      for (const c of sel) { if (c.t < holdEnd + minGap * 0.5) continue; out.push(c); if (c.end) holdEnd = c.end; }
      sel.length = 0; sel.push(...out);
    }
    // streams
    if (P0.stream) {
      const sg = Math.min(P0.streamMax, period * P0.streamGapB) + 0.005;
      let i = 0;
      while (i < sel.length) {
        let j = i;
        while (j + 1 < sel.length && sel[j + 1].t - sel[j].t <= sg && !sel[j].end) j++;
        if (j - i + 1 >= P0.streamMin) for (let k = i; k <= j; k++) { if (!sel[k].end) sel[k].stream = true; }
        i = j + 1;
      }
    }
    // chords
    if (P0.chord > 0) {
      const scores = sel.filter(c => !c.stream && !c.end).map(c => c.score);
      const th = percentile(scores, 1 - P0.chord);
      for (const c of sel) if (!c.stream && !c.end && c.score >= th && c.inten >= P0.chordInt && (c.onBeat || c.strength > 1)) c.chord = (lanes >= 5 && diff === 'hard' && c.score >= percentile(scores, 0.97)) ? 3 : 2;
    }

    // lane assignment
    const occ = new Array(lanes).fill(-1); // occupied until time
    const notes = [];
    const lastT = new Array(lanes).fill(-1e9);
    let prevLane = Math.floor(lanes / 2), prevPitch = NaN, dir = 1, prevT = -1e9, prevStream = false, prev2Lane = prevLane;
    const pitchWindow = (t) => { let lo = Infinity, hi = -Infinity; for (const c of sel) { if (c.t < t - 3) continue; if (c.t > t + 3) break; if (isFinite(c.pitch)) { if (c.pitch < lo) lo = c.pitch; if (c.pitch > hi) hi = c.pitch; } } return [lo, hi]; };
    const free = (l, t) => occ[l] < t - 0.02 && t - lastT[l] >= (P0.jack);
    const nearestFree = (target, t, avoid) => {
      for (let dd = 0; dd < lanes; dd++) for (const s of [1, -1]) { const l = target + dd * s * (dir || 1); if (l >= 0 && l < lanes && !(avoid && avoid.includes(l)) && free(l, t)) return l; }
      for (let l = 0; l < lanes; l++) if (!(avoid && avoid.includes(l)) && occ[l] < t - 0.02) return l;
      return -1;
    };
    let id = 1;
    for (const c of sel) {
      let lane;
      const [plo, phi] = pitchWindow(c.t);
      const pn = isFinite(c.pitch) && phi > plo ? (c.pitch - plo) / (phi - plo) : rnd();
      const dp = isFinite(c.pitch) && isFinite(prevPitch) ? c.pitch - prevPitch : 0;
      if (Math.abs(dp) > 0.04) dir = dp > 0 ? 1 : -1;
      if (c.stream && prevStream && c.t - prevT < 0.3) {
        // staircase following melody; trill when pitch steady
        let cand = Math.abs(dp) <= 0.04 ? prev2Lane : prevLane + dir;
        if (cand < 0 || cand >= lanes) { dir = -dir; cand = prevLane + dir; }
        if (cand === prevLane) cand = prevLane + (prevLane + 1 < lanes ? 1 : -1);
        lane = (cand >= 0 && cand < lanes && occ[cand] < c.t - 0.02) ? cand : nearestFree(cand, c.t, [prevLane]);
      } else {
        let target = Math.min(lanes - 1, Math.max(0, Math.floor(pn * lanes * 0.999)));
        if (rnd() < 0.18) target = Math.min(lanes - 1, Math.max(0, target + (rnd() < 0.5 ? -1 : 1)));
        lane = free(target, c.t) ? target : nearestFree(target, c.t);
      }
      if (lane < 0) continue;
      const n = { id: id++, t: c.t, lane, type: c.end ? 'hold' : (c.stream ? 'stream' : 'tap') };
      if (c.m) { n.midi = c.m.midi; n.vel = c.m.vel; n.program = c.m.program; n.ids = c.m.ids; n.ndur = c.m.noteDur; } // MIDI songs: exact note
      if (c.end) n.end = c.end;
      notes.push(n);
      occ[lane] = c.end ? c.end + 0.05 : c.t; lastT[lane] = c.end || c.t;
      if (c.chord) {
        const used = [lane];
        for (let k = 1; k < c.chord; k++) {
          let want = lane < lanes / 2 ? lane + Math.ceil(lanes / 2) : lane - Math.ceil(lanes / 2);
          want = Math.max(0, Math.min(lanes - 1, want));
          const l2 = (!used.includes(want) && occ[want] < c.t - 0.02) ? want : nearestFree(want, c.t, used);
          if (l2 < 0) break;
          used.push(l2);
          const pn = { id: id++, t: c.t, lane: l2, type: 'tap' }, alt = c.m && c.m.alt && c.m.alt[k - 1];
          if (alt) Object.assign(pn, { midi: alt.midi, vel: alt.vel, program: alt.program, ids: [alt.id], ndur: alt.dur });
          else if (c.m) Object.assign(pn, { midi: c.m.midi - 12, vel: c.m.vel, program: c.m.program, ids: [], ndur: c.m.noteDur });
          notes.push(pn);
          occ[l2] = c.t; lastT[l2] = c.t;
        }
      }
      prev2Lane = prevLane; prevLane = lane; prevPitch = isFinite(c.pitch) ? c.pitch : prevPitch; prevT = c.t; prevStream = !!c.stream;
    }
    markChords(notes);
    return { lanes, diff, notes, generated: true };
  }
  function markChords(notes) {
    notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
    for (const n of notes) n.chord = false;
    for (let i = 0; i < notes.length; i++) {
      let j = i; while (j + 1 < notes.length && Math.abs(notes[j + 1].t - notes[i].t) < 0.003) j++;
      if (j > i) for (let k = i; k <= j; k++) notes[k].chord = true;
      i = j;
    }
    return notes;
  }

  /* ---------- verification: how well do chart notes line up with detected audio onsets ---------- */
  function verifyChart(an, chart) {
    const on = an.onsets.map(o => o.t);
    const errs = [];
    const times = [...new Set(chart.notes.map(n => Math.round(n.t * 1000)))].map(v => v / 1000);
    for (const t of times) {
      let lo = 0, hi = on.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (on[m] <= t) lo = m; else hi = m; }
      const e = Math.min(Math.abs(on[lo] - t), Math.abs((on[hi] ?? 1e9) - t));
      errs.push(e);
    }
    const within = ms => errs.length ? errs.filter(e => e <= ms / 1000).length / errs.length : 0;
    errs.sort((a, b) => a - b);
    let inSil = 0; for (const n of chart.notes) if ((an.silences || []).some(s => n.t > s[0] + 0.03 && n.t < s[1] - 0.03)) inSil++;
    // beat alignment of tracker: fraction of beats (in music) near an onset
    const bIn = an.beats.filter(b => b > an.musicStart && b < an.musicEnd);
    let bHit = 0; for (const b of bIn) if (on.some(t => Math.abs(t - b) < 0.05)) bHit++;
    return {
      noteCount: chart.notes.length,
      within20: within(20), within35: within(35), within60: within(60),
      medianErrMs: errs.length ? errs[errs.length >> 1] * 1000 : 0,
      notesInSilence: inSil,
      beatOnsetMatch: bIn.length ? bHit / bIn.length : 0,
      nps: chart.notes.length / Math.max(1, an.musicEnd - an.musicStart)
    };
  }

  return { analyze, melodyAt, keyPitchAt, chordAt, trackMelody, melodyNotes, melodyChart, generateChart, verifyChart, uniformBeats, snapTime, markChords, DIFF, VERSION, ONSET_BIAS_REF: () => ONSET_BIAS };
})();
if (typeof module !== 'undefined') module.exports = RSAnalysis;
