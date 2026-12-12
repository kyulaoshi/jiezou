// Synthetic test: known ground-truth timings -> measure analysis accuracy.
const A = require('../src/analysis.js');
const SR = 44100, DUR = 40, BPM = Number(process.argv[2] || 128);
const P = 60 / BPM, T0 = 1.0;
const x = new Float32Array(SR * DUR);
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const truth = []; // all onset times
const add = (t, fn, len) => { const s = Math.round(t * SR); for (let i = 0; i < len * SR && s + i < x.length; i++) x[s + i] += fn(i / SR); };
const kick = t => add(t, u => Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-u * 30)) * u) * Math.exp(-u * 12) * 0.8, 0.3);
const hat = t => add(t, u => (rnd() * 2 - 1) * Math.exp(-u * 60) * 0.15, 0.08);
const snare = t => add(t, u => ((rnd() * 2 - 1) * 0.5 + Math.sin(2 * Math.PI * 190 * u) * 0.5) * Math.exp(-u * 18) * 0.45, 0.2);
const tone = (t, hz, len) => add(t, u => { const env = Math.min(1, u / 0.005) * (u > len - 0.05 ? Math.max(0, (len - u) / 0.05) : 1) * Math.exp(-u * 0.3); return env * 0.22 * (Math.sin(2 * Math.PI * hz * u) + 0.5 * Math.sin(4 * Math.PI * hz * u) + 0.25 * Math.sin(6 * Math.PI * hz * u)); }, len);
const scale = [261.6, 293.7, 329.6, 349.2, 392, 440, 493.9, 523.3, 587.3, 659.3];
const longTones = [];
function section(kStart, kEnd, dense) {
  for (let k = kStart; k < kEnd; k++) {
    const t = T0 + k * P;
    kick(t); truth.push(t);
    if (k % 2 === 1) snare(t);
    hat(t + P / 2); truth.push(t + P / 2);
    const bar = Math.floor(k / 4), pos = k % 4;
    if (bar % 4 === 3) { if (pos === 0) { tone(t, scale[(bar * 3) % 10], P * 3.6); longTones.push([t, t + P * 3.6]); } continue; }
    const mi = (k * 3 + bar) % 10;
    tone(t, scale[mi], P * 0.45);
    if (dense && bar % 4 === 2) { for (let q = 1; q < 4; q++) { tone(t + q * P / 4, scale[(mi + q) % 10], P * 0.2); truth.push(t + q * P / 4); } }
    else { tone(t + P / 2, scale[(mi + 2) % 10], P * 0.4); }
  }
}
const kB = Math.floor((17 - T0) / P);         // first section beats
const kC = Math.ceil((20.2 - T0) / P);        // restart after silence (on grid)
const kD = Math.floor((38 - T0) / P);
section(0, kB, false); section(kC, kD, true);
const silence = [T0 + kB * P + 0.4, T0 + kC * P];
const truthU = [...new Set(truth.map(t => Math.round(t * 1e4)))].map(v => v / 1e4).sort((a, b) => a - b);

(async () => {
  const t0 = Date.now();
  const an = await A.analyze([x], SR);
  const ms = Date.now() - t0;
  // onset precision / recall
  const det = an.onsets.map(o => o.t);
  let tp = 0, biasSum = 0; const used = new Set();
  for (const g of truthU) { let best = -1, bd = 1; det.forEach((d, i) => { const e = Math.abs(d - g); if (e < bd && !used.has(i)) { bd = e; best = i; } }); if (bd <= 0.03) { tp++; used.add(best); biasSum += det[best] - g; } }
  const trueBeats = []; for (let k = 0; k < kD; k++) if (k < kB || k >= kC) trueBeats.push(T0 + k * P);
  let bHit = 0, bErr = [], bS=0; for (const b of trueBeats) { let e=1e9,se=0; for(const x of an.beats){ if(Math.abs(x-b)<e){e=Math.abs(x-b);se=x-b;} } if (e < 0.05) { bHit++; bErr.push(e); bS+=se; } } console.log("signed beat err ms", (bS/bHit*1000).toFixed(1));
  console.log(`analysis ${ms}ms  BPM true=${BPM} detected=${an.bpm.toFixed(2)} conf=${an.bpmConfidence.toFixed(2)}`);
  console.log(`onsets: truth=${truthU.length} detected=${det.length} recall=${(tp / truthU.length * 100).toFixed(1)}% precision=${(tp / det.length * 100).toFixed(1)}% meanBias=${(biasSum / tp * 1000).toFixed(1)}ms`);
  console.log(`beats within 50ms: ${(bHit / trueBeats.length * 100).toFixed(1)}%  meanErr=${(bErr.reduce((a, b) => a + b, 0) / bErr.length * 1000).toFixed(1)}ms  downPhase=${an.downPhase}`);
  console.log(`music ${an.musicStart.toFixed(2)}-${an.musicEnd.toFixed(2)} (true ${T0}-~${(T0 + kD * P).toFixed(2)}), silences:`, an.silences.map(s => s.map(v => v.toFixed(2)).join('-')).join(', '), ' true silence', silence.map(v => v.toFixed(2)).join('-'));
  console.log('sections:', an.sections.map(s => `${s.start.toFixed(1)}-${s.end.toFixed(1)}:${s.level}`).join(' '));
  const lt = an.onsets.filter(o => o.sustain > 1.0).map(o => o.t.toFixed(2) + '(' + o.sustain.toFixed(2) + ')');
  console.log('long tones true:', longTones.map(l => l[0].toFixed(2)).join(' '), '\n  detected sustain>1s:', lt.join(' '));
  for (const d of ['easy', 'normal', 'hard']) {
    const ch = A.generateChart(an, d, 4, { seed: 1 });
    const v = A.verifyChart(an, ch);
    // check against TRUE events
    const times = [...new Set(ch.notes.map(n => n.t))];
    const errs = times.map(t => Math.min(...truthU.map(g => Math.abs(g - t)))).sort((a, b) => a - b);
    const w25 = errs.filter(e => e <= 0.025).length / errs.length;
    const cnt = { tap: 0, hold: 0, stream: 0, chord: 0 }; ch.notes.forEach(n => { cnt[n.type]++; if (n.chord) cnt.chord++; });
    const inSil = ch.notes.filter(n => n.t > silence[0] && n.t < silence[1]).length;
    console.log(`${d.padEnd(6)} notes=${ch.notes.length} nps=${v.nps.toFixed(2)} vsTrue≤25ms=${(w25 * 100).toFixed(1)}% medianErrTrue=${(errs[errs.length >> 1] * 1000).toFixed(1)}ms maxErr=${(errs[errs.length - 1] * 1000).toFixed(0)}ms inSilence=${inSil}`, cnt);
  }
})();
if (process.argv[3]) (async()=>{ const an=await A.analyze([x],SR); const fp=an.onsets.filter(o=>!truthU.some(g=>Math.abs(g-o.t)<0.03)); console.log('FP', fp.map(o=>o.t.toFixed(3)+' s'+o.s.toFixed(2)+' m'+o.mid.toFixed(2)).join(' | ')); const T=(t)=>((t-T0)/P).toFixed(2); console.log('beatpos', fp.map(o=>T(o.t)).join(' '));})();
