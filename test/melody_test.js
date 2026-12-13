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
  for (const n of ch) harm(60 + n + TR, PAD, 4 * P - 0.05, 0.06, false)(t); // chord pad (C4-based, same chord as the bass)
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
  // ---- key sounds at actual CHART note times (what the player hears)
  const trueChordAt = t => { const bar = Math.floor((t + 0.03 - 1) / (4 * P)); if (bar < 0) return null; return prog[bar % 4].map(n => ((n + TR) % 12 + 12) % 12); };
  const trueMelAt = t => { let best = null; for (const g of truth) if (g.t <= t + 0.03) best = g; else break; return best && t < best.t + 1.2 ? ((best.m % 12) + 12) % 12 : null; };
  const chart = A.generateChart(an, 'normal', 4, { seed: 1 });
  let oc = 0, nc = 0, nn = 0, prevO = null, prevN = null, sc = 0, prevS = null, me = 0, me2 = 0;
  for (const n of chart.notes) {
    const ch = trueChordAt(n.t); if (!ch) continue; nn++;
    const mel = trueMelAt(n.t), ok = m => m != null && (ch.includes(m % 12) || m % 12 === mel);
    const o = A.melodyAt(an, n.t, prevO); if (ok(o)) oc++; prevO = o;
    const k = A.keyPitchAt(an, n.t, prevN); if (ok(k)) nc++; prevN = k;
    if (k != null && mel != null && k % 12 === mel) me++;
  }
  let cb = 0, ct = 0; for (let bar = 0; bar < 40; bar++) for (let bt = 0; bt < 4; bt++) { const t = 1 + (bar * 4 + bt + 0.5) * P; if (t > DUR - 3) continue; const c = A.chordAt(an, t), tc = trueChordAt(t); if (!c || !tc) continue; ct++; if (c.root === tc[0]) cb++; }
  console.log(`chords detected: root correct on ${(cb / ct * 100).toFixed(0)}% of beats`);
  console.log(`key: ${an.key.name}  | in harmony: OLD ${(oc / nn * 100).toFixed(1)}%  NEW ${(nc / nn * 100).toFixed(1)}%  | same note as the singer: NEW ${(me / nn * 100).toFixed(0)}%  (${nn} notes)`);
  // ---- melody-following chart: are the notes the sung notes, at the right time?
  const mn = A.melodyNotes(an, an.beats);
  let hit = 0, pitchOk = 0, terr = [];
  for (const g of truth) { let best = null, bd = 0.08; for (const n of mn) { const d = Math.abs(n.t - g.t); if (d < bd) { bd = d; best = n; } } if (best) { hit++; terr.push(bd); if (best.midi === g.m) pitchOk++; } }
  terr.sort((a, b) => a - b);
  console.log(`melody notes: found ${mn.length} for ${truth.length} sung  | recall ±80ms ${(hit / truth.length * 100).toFixed(0)}%  precision ${(hit / mn.length * 100).toFixed(0)}%  | exact pitch ${(pitchOk / hit * 100).toFixed(0)}%  | median timing err ${(terr[terr.length >> 1] * 1000).toFixed(0)}ms`);
  for (const d of ['easy', 'normal', 'hard']) {
    const c = A.melodyChart(an, d, 4, { seed: 1 }); let ok = 0, tim = 0, cnt = 0;
    for (const n of c.notes) { const near = truth.reduce((b, g) => Math.abs(g.t - n.t) < Math.abs(b.t - n.t) ? g : b); cnt++; if (Math.abs(near.t - n.t) <= 0.05) { tim++; if (n.midi === near.m || (n.chord && n.midi !== near.m)) ok++; } }
    const main = c.notes.filter((n, i, arr) => !(n.chord && arr.some(o => o !== n && Math.abs(o.t - n.t) < 0.003 && o.midi > n.midi)));
    let mok = 0; for (const n of main) { const near = truth.reduce((b, g) => Math.abs(g.t - n.t) < Math.abs(b.t - n.t) ? g : b); if (Math.abs(near.t - n.t) <= 0.05 && near.m === n.midi) mok++; }
    console.log(`  ${d.padEnd(6)} ${c.notes.length} notes (${(c.notes.length / 34).toFixed(1)}/s) | on a sung-note start ±50ms ${(tim / cnt * 100).toFixed(0)}% | melody notes with the singer's exact pitch ${(mok / main.length * 100).toFixed(0)}%`);
  }
  const N = truth.length, pct = v => (v / N * 100).toFixed(1) + '%';
  console.log(`melody notes=${N}  key detected: ${an.key.name} (true ${['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][(TR % 12 + 12) % 12]} major) conf=${an.key.conf.toFixed(2)} voiced=${(an.key.voiced * 100).toFixed(0)}%`);
  console.log(`OLD strongest-peak: correct note name ${pct(oldPc)}`);
  console.log(`NEW melody tracker: exact note ${pct(newEx)}  correct note name ${pct(newPc)}  (pitch found for ${pct(nNew)})`);
})();
