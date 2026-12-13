// Song-like synthetic test: vocal-like melody (weak fundamental, vibrato) over loud harmonic bass, chord pad and drums.
// Ground-truth melody notes are known -> compare old (strongest-peak) vs new (harmonic salience + key) pitch.
const A = require('../src/analysis.js');
const SR = 44100, DUR = 40, BPM = 100, P = 60 / BPM;
const x = new Float32Array(SR * DUR);
let seed = Number(process.argv[2] || 3); const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const hz = m => 440 * Math.pow(2, (m - 69) / 12);
const add = (t, len, fn) => { const s = Math.round(t * SR); for (let i = 0; i < len * SR && s + i < x.length; i++) x[s + i] += fn(i / SR); };
const harm = (m, amps, len, vol, vib) => (t0) => add(t0, len, u => {
  const env = Math.min(1, u / 0.02) * Math.min(1, (len - u) / 0.05);
  const f = hz(m) * (vib ? Math.pow(2, 0.3 / 12 * Math.sin(2 * Math.PI * 5.5 * u) * Math.min(1, u / 0.3)) : 1);
  let s = 0; for (let h = 0; h < amps.length; h++) s += amps[h] * Math.sin(2 * Math.PI * f * (h + 1) * u + h);
  return s * env * vol;
});
const scale = [0, 2, 4, 5, 7, 9, 11]; // C major (key = transposed by argv[3])
const TR = Number(process.argv[3] || 0);
const prog = [[0, 4, 7], [9, 0, 4], [5, 9, 0], [7, 11, 2]];
const VOC = [0.5, 1, 0.75, 0.55, 0.4, 0.3, 0.2, 0.12, 0.08];
const BASS = [1, 0.5, 0.33, 0.25, 0.2, 0.17, 0.14, 0.12];
const PAD = [1, 0.4, 0.2, 0.1];
const truth = [];
for (let bar = 0; bar < Math.floor((DUR - 2) / (4 * P)); bar++) {
  const t = 1 + bar * 4 * P, ch = prog[bar % 4];
  harm(36 + ch[0] + TR, BASS, 4 * P - 0.05, 0.22, false)(t);          // loud bass
  for (const n of ch) harm(57 + n + TR, PAD, 4 * P - 0.05, 0.06, false)(t); // chord pad
  for (let b = 0; b < 4; b++) { const tb = t + b * P; add(tb, 0.25, u => Math.sin(2 * Math.PI * (50 + 70 * Math.exp(-u * 30)) * u) * Math.exp(-u * 12) * 0.7); add(tb + P / 2, 0.06, u => (rnd() * 2 - 1) * Math.exp(-u * 60) * 0.12); }
  // melody: random walk on the scale, varied durations, some rests
  let tm = t, end = t + 4 * P;
  while (tm < end - 0.2) {
    const durs = [P / 2, P, P * 1.5, P / 2];
    const d = Math.min(durs[Math.floor(rnd() * durs.length)], end - tm);
    if (rnd() < 0.15) { tm += d; continue; }
    const deg = Math.floor(rnd() * 10);
    const m = 60 + TR + scale[deg % 7] + 12 * Math.floor(deg / 7);
    harm(m, VOC, d * 0.92, 0.11, true)(tm);
    truth.push({ t: tm, m });
    tm += d;
  }
}
(async () => {
  const an = await A.analyze([x], SR);
  let oldPc = 0, newEx = 0, newPc = 0, newOct = 0, nNew = 0;
  for (const g of truth) {
    // old method (dominant 150-2000 Hz peak)
    const tr = an.pitch, hop = an.hop, v = [];
    for (let i = Math.floor((g.t + 0.015) / hop); i <= Math.ceil((g.t + 0.12) / hop); i++) if (isFinite(tr[i])) v.push(tr[i]);
    v.sort((a, b) => a - b);
    if (v.length) { const mo = Math.round(69 + 12 * (v[v.length >> 1] - Math.log2(440))); if (((mo - g.m) % 12 + 12) % 12 === 0) oldPc++; }
    const mn = A.melodyAt(an, g.t);
    if (mn != null) { nNew++; if (mn === g.m) newEx++; if (((mn - g.m) % 12 + 12) % 12 === 0) newPc++; }
  }
  const N = truth.length, pct = v => (v / N * 100).toFixed(1) + '%';
  console.log(`melody notes=${N}  key detected: ${an.key.name} (true ${['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][(TR % 12 + 12) % 12]} major) conf=${an.key.conf.toFixed(2)} voiced=${(an.key.voiced * 100).toFixed(0)}%`);
  console.log(`OLD strongest-peak: correct note name ${pct(oldPc)}`);
  console.log(`NEW melody tracker: exact note ${pct(newEx)}  correct note name ${pct(newPc)}  (pitch found for ${pct(nNew)})`);
})();
