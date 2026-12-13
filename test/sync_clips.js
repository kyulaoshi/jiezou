// Writes a click track (one click per NORMAL-chart note) for 25 s of each song's chorus, for listening checks.
const A = require('../src/analysis.js'), fs = require('fs');
(async () => {
  const meta = [];
  for (let i = 1; i <= 4; i++) {
    const b = fs.readFileSync(`/tmp/songs/s${i}.f32`), x = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    const an = await A.analyze([x], 44100);
    const ch = A.generateChart(an, 'normal', 4, { seed: 1 });
    const start = Math.max(0, Math.min(an.previewStart, an.duration - 26)), len = 25, SR = 44100;
    const out = new Float32Array(SR * len);
    for (const n of ch.notes) {
      const t = n.t - start; if (t < 0 || t >= len) continue;
      const s0 = Math.round(t * SR), hz = n.chord ? 2600 : 1800;
      for (let k = 0; k < SR * 0.03 && s0 + k < out.length; k++) out[s0 + k] += Math.sin(2 * Math.PI * hz * k / SR) * Math.exp(-k / SR * 120) * 0.5;
    }
    fs.writeFileSync(`/tmp/songs/click${i}.f32`, Buffer.from(out.buffer));
    meta.push({ i, start: +start.toFixed(3), notes: ch.notes.filter(n => n.t >= start && n.t < start + len).length });
  }
  fs.writeFileSync('/tmp/songs/clips.json', JSON.stringify(meta));
  console.log(meta);
})();
