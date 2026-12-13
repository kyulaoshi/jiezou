// Real songs, melody-following charts: note counts and the notes of the chorus for listening clips.
const A = require('../src/analysis.js'), fs = require('fs');
(async () => {
  const out = [];
  for (let i = 1; i <= 4; i++) {
    const b = fs.readFileSync(`/tmp/songs/s${i}.f32`), x = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    const an = await A.analyze([x], 44100);
    const mn = A.melodyNotes(an, an.beats), dur = an.musicEnd - an.musicStart;
    const charts = {}; for (const d of ['easy', 'normal', 'hard']) charts[d] = A.melodyChart(an, d, 4, { seed: 1 });
    const n = charts.normal.notes.slice().sort((a, b) => a.t - b.t);
    const sec = an.previewStart;
    out.push({ i, start: sec, notes: n.filter(r => r.t >= sec && r.t < sec + 25).map(r => ({ t: r.t, end: r.end || r.t + Math.min(0.5, r.ndur || 0.4), nw: r.midi })) });
    const rng = n.map(r => r.midi); 
    console.log(`#${i} key ${an.key.name} | sung notes found ${mn.length} (${(mn.length / dur).toFixed(1)}/s) | EASY ${charts.easy.notes.length} NORMAL ${charts.normal.notes.length} HARD ${charts.hard.notes.length} | holds(NORMAL) ${n.filter(r => r.type === 'hold').length} | range ${Math.min(...rng)}-${Math.max(...rng)} | source ${charts.normal.source}`);
  }
  fs.writeFileSync('/tmp/songs/keyclips_mel.json', JSON.stringify(out));
})();
