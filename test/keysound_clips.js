// For each real song: analysis, chords, how key-sound pitches are chosen; writes note lists for OLD/NEW listening clips.
const A = require('../src/analysis.js'), fs = require('fs');
(async () => {
  const out = [];
  for (let i = 1; i <= 4; i++) {
    const b = fs.readFileSync(`/tmp/songs/s${i}.f32`), x = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    const an = await A.analyze([x], 44100);
    const ch = A.generateChart(an, 'normal', 4, { seed: hash('song' + i) });
    const notes = ch.notes.slice().sort((a, b) => a.t - b.t || a.lane - b.lane);
    let pO = 69, pN = null, mel = 0, cht = 0;
    const res = [];
    for (let k = 0; k < notes.length; k++) {
      const n = notes[k], same = k > 0 && Math.abs(notes[k - 1].t - n.t) < 0.003;
      const o = A.melodyAt(an, n.t, pO); const old = o == null ? pO : o; pO = old;
      let nw;
      if (same) { const c = A.chordAt(an, n.t), base = res[res.length - 1].nw; let m = base; if (c) { do { m++; } while (!c.pcs.includes(m % 12)); } else m = base + 7; nw = m; }
      else { nw = A.keyPitchAt(an, n.t, pN); pN = nw; }
      const c = A.chordAt(an, n.t); if (c && c.pcs.includes(nw % 12)) cht++;
      res.push({ t: n.t, end: n.end || n.t + 0.4, old, nw });
    }
    const sec = an.previewStart;
    out.push({ i, start: sec, notes: res.filter(r => r.t >= sec && r.t < sec + 25) });
    const chords = an.chords.filter(c => c.start >= sec && c.start < sec + 12).map(c => c.name).join(' ');
    console.log(`#${i} key ${an.key.name} | chords ${an.chords.length} (chorus: ${chords}) | NEW key sounds that are chord tones ${(cht / res.length * 100).toFixed(0)}% | old≠new ${(res.filter(r => r.old % 12 !== r.nw % 12).length / res.length * 100).toFixed(0)}%`);
  }
  fs.writeFileSync('/tmp/songs/keyclips.json', JSON.stringify(out));
})();
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
