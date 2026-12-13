/* ===== Standard MIDI File parser (format 0/1): tracks, tempo map, programs, sustain pedal ===== */
const RSMidi = (function () {
  'use strict';
  function parse(ab) {
    const d = new DataView(ab instanceof ArrayBuffer ? ab : ab.buffer.slice(ab.byteOffset, ab.byteOffset + ab.byteLength));
    let p = 0;
    const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); return s; };
    if (str(4) !== 'MThd') throw new Error('MIDI 파일이 아닙니다 (MThd 없음)');
    const hlen = d.getUint32(4); const format = d.getUint16(8), ntr = d.getUint16(10), div = d.getUint16(12);
    if (div & 0x8000) throw new Error('SMPTE 타임코드 MIDI는 지원하지 않습니다');
    const ppq = div; p = 8 + hlen;
    const tracks = [];
    for (let ti = 0; ti < ntr && p + 8 <= d.byteLength; ti++) {
      const id = str(4), len = d.getUint32(p + 4); p += 8;
      const end = Math.min(d.byteLength, p + len);
      if (id !== 'MTrk') { p = end; ti--; continue; }
      const ev = []; let tick = 0, rs = 0, name = '';
      const vlq = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80 && p < end); return v; };
      while (p < end) {
        tick += vlq();
        let st = d.getUint8(p);
        if (st & 0x80) p++; else st = rs;            // running status
        if (st === 0xff) {
          const type = d.getUint8(p++), l = vlq(), o = p; p += l;
          if (type === 0x51 && l === 3) ev.push({ tick, type: 'tempo', us: (d.getUint8(o) << 16) | (d.getUint8(o + 1) << 8) | d.getUint8(o + 2) });
          else if (type === 0x58 && l >= 2) ev.push({ tick, type: 'timesig', num: d.getUint8(o), den: 1 << d.getUint8(o + 1) });
          else if (type === 0x03 || type === 0x04) { let s = ''; for (let i = 0; i < l; i++) s += String.fromCharCode(d.getUint8(o + i)); if (!name) name = s; }
          else if (type === 0x2f) break;
          continue;
        }
        if (st === 0xf0 || st === 0xf7) { const l = vlq(); p += l; continue; }
        rs = st;
        const hi = st & 0xf0, ch = st & 0x0f;
        const a = d.getUint8(p++), b = (hi === 0xc0 || hi === 0xd0) ? 0 : d.getUint8(p++);
        if (hi === 0x90 && b > 0) ev.push({ tick, type: 'on', ch, key: a, vel: b });
        else if (hi === 0x80 || (hi === 0x90 && b === 0)) ev.push({ tick, type: 'off', ch, key: a });
        else if (hi === 0xc0) ev.push({ tick, type: 'program', ch, program: a });
        else if (hi === 0xb0) ev.push({ tick, type: 'cc', ch, cc: a, value: b });
      }
      p = end;
      tracks.push({ name, events: ev });
    }
    // tempo map (seconds per tick piecewise)
    const tempos = [];
    for (const t of tracks) for (const e of t.events) if (e.type === 'tempo') tempos.push({ tick: e.tick, us: e.us });
    tempos.sort((a, b) => a.tick - b.tick);
    if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
    let acc = 0; for (let i = 0; i < tempos.length; i++) { if (i > 0) acc += (tempos[i].tick - tempos[i - 1].tick) * tempos[i - 1].us / 1e6 / ppq; tempos[i].time = acc; }
    const t2s = tick => { let lo = 0, hi = tempos.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tempos[m].tick <= tick) lo = m; else hi = m - 1; } const T = tempos[lo]; return T.time + (tick - T.tick) * T.us / 1e6 / ppq; };
    const timesigs = [];
    for (const t of tracks) for (const e of t.events) if (e.type === 'timesig') timesigs.push({ tick: e.tick, num: e.num, den: e.den });
    timesigs.sort((a, b) => a.tick - b.tick);
    if (!timesigs.length || timesigs[0].tick > 0) timesigs.unshift({ tick: 0, num: 4, den: 4 });
    // notes: pair on/off per (track, ch, key) FIFO; sustain pedal (CC64) extends releases
    const notes = []; let maxTick = 0;
    tracks.forEach((t, ti) => {
      const prog = new Array(16).fill(0), open = new Map(), pedal = new Array(16).fill(false), held = Array.from({ length: 16 }, () => []);
      const events = t.events.slice().sort((a, b) => a.tick - b.tick || (a.type === 'off' ? -1 : 1));
      const close = (n, tick) => { n.offTick = tick; };
      for (const e of events) {
        maxTick = Math.max(maxTick, e.tick);
        if (e.type === 'program') prog[e.ch] = e.program;
        else if (e.type === 'cc' && e.cc === 64) { const on = e.value >= 64; if (pedal[e.ch] && !on) { for (const n of held[e.ch]) close(n, e.tick); held[e.ch] = []; } pedal[e.ch] = on; }
        else if (e.type === 'on') {
          const k = e.ch * 128 + e.key; if (!open.has(k)) open.set(k, []);
          const n = { track: ti, ch: e.ch, midi: e.key, vel: e.vel, program: prog[e.ch], onTick: e.tick, offTick: -1 };
          open.get(k).push(n); notes.push(n);
        } else if (e.type === 'off') {
          const q = open.get(e.ch * 128 + e.key); const n = q && q.shift(); if (!n) continue;
          if (pedal[e.ch]) { n.pedalOff = e.tick; held[e.ch].push(n); } else close(n, e.tick);
        }
      }
      for (const q of open.values()) for (const n of q) close(n, maxTick);
      for (const h of held) for (const n of h) close(n, maxTick);
    });
    for (const n of notes) { if (n.offTick <= n.onTick) n.offTick = n.onTick + ppq / 8; n.t = t2s(n.onTick); n.end = t2s(n.offTick); n.dur = n.end - n.t; n.keyDur = t2s(n.pedalOff != null ? n.pedalOff : n.offTick) - n.t; }
    notes.sort((a, b) => a.t - b.t || b.midi - a.midi);
    notes.forEach((n, i) => n.id = i);
    // beats (one per quarter of the current time signature denominator) — exact grid from the tempo map
    const beats = []; const endTick = maxTick + ppq * 4;
    for (let si = 0; si < timesigs.length; si++) {
      const ts = timesigs[si], next = si + 1 < timesigs.length ? timesigs[si + 1].tick : endTick, step = ppq * 4 / ts.den;
      for (let tk = ts.tick; tk < next; tk += step) beats.push({ t: t2s(tk), tick: tk, bar: Math.round((tk - ts.tick) / step) % ts.num === 0 });
    }
    return { format, ppq, tracks: tracks.map(t => ({ name: t.name })), tempos, timesigs, notes, beats, duration: notes.reduce((m, n) => Math.max(m, n.end), 0), bpm: 60e6 / tempos[0].us, t2s };
  }

  /** Build an "analysis" object (same shape as the audio analyzer's) from MIDI notes so the chart generator, editor and visuals all work unchanged. */
  function toAnalysis(mid) {
    const notes = mid.notes.filter(n => n.ch !== 9);
    const dur = mid.duration + 1.0, hop = 256 / 22050;
    // onset groups: everything that starts at the same instant
    const groups = [];
    for (const n of notes) { const g = groups[groups.length - 1]; if (g && n.t - g.t < 0.012) g.notes.push(n); else groups.push({ t: n.t, notes: [n] }); }
    const maxVel = Math.max(1, ...notes.map(n => n.vel));
    let lowest = 127; for (const n of notes) lowest = Math.min(lowest, n.midi);
    const onsets = groups.map((g, i) => {
      g.notes.sort((a, b) => b.midi - a.midi);
      const top = g.notes[0], next = groups[i + 1];
      const vel = Math.max(...g.notes.map(n => n.vel)) / maxVel;
      const bass = g.notes.some(n => n.midi < 55) ? 1 : 0;
      return {
        t: g.t, s: Math.min(1.5, 0.35 + vel * 0.6 + Math.min(4, g.notes.length) * 0.08), low: bass, mid: 1, high: 0.5,
        pitch: Math.log2(440 * Math.pow(2, (top.midi - 69) / 12)),
        sustain: Math.min(top.dur, next ? Math.max(top.dur, 0) : top.dur),
        midi: top.midi, vel: top.vel, program: top.program, ids: [top.id], alt: g.notes.slice(1).map(n => ({ midi: n.midi, id: n.id, vel: n.vel, program: n.program, dur: n.dur })), noteDur: top.dur
      };
    });
    const beats = mid.beats.map(b => b.t);
    let downPhase = 0; { const k = mid.beats.findIndex(b => b.bar); downPhase = k < 0 ? 0 : k % 4; }
    const musicStart = notes.length ? notes[0].t : 0, musicEnd = mid.duration;
    // silences: gaps where nothing sounds for > 0.8 s
    const silences = []; { let reach = 0; const byT = notes.slice().sort((a, b) => a.t - b.t); for (const n of byT) { if (n.t - reach > 0.8) silences.push([reach + 0.05, n.t - 0.05]); reach = Math.max(reach, n.end); } }
    // bars + intensity
    const bars = []; const bt = mid.beats.filter(b => b.bar).map(b => b.t);
    for (let i = 0; i < bt.length; i++) { const a = bt[i], b = bt[i + 1] || a + 2; if (a > musicEnd) break; let c = 0, v = 0; for (const n of notes) if (n.t >= a && n.t < b) { c++; v += n.vel; } bars.push({ start: a, end: b, raw: c ? (c / (b - a)) * 0.6 + (v / c / 127) * 2 : 0 }); }
    const sorted = bars.map(b => b.raw).filter(v => v > 0).sort((a, b) => a - b);
    bars.forEach(b => { let k = 0; while (k < sorted.length && sorted[k] < b.raw) k++; b.intensity = b.raw ? k / Math.max(1, sorted.length) : 0; });
    const lv = v => v >= 0.66 ? 'high' : v >= 0.33 ? 'mid' : 'low';
    const sections = []; for (const b of bars) { const l = sections[sections.length - 1]; if (l && l.level === lv(b.intensity)) l.end = b.end; else sections.push({ start: b.start, end: b.end, level: lv(b.intensity), intensity: b.intensity }); }
    // energy (visuals), envelope/peaks (editor strip)
    const ecN = Math.ceil(dur / 0.05), energy = new Float32Array(ecN);
    for (const n of notes) { const a = Math.floor(n.t / 0.05), b = Math.min(ecN - 1, Math.floor(n.end / 0.05)); for (let i = a; i <= b; i++) energy[i] += (n.vel / 127) * (i === a ? 1 : 0.35); }
    const emx = Math.max(1e-6, ...energy); for (let i = 0; i < ecN; i++) energy[i] = Math.min(1, energy[i] / emx * 1.2);
    const F = Math.ceil(dur / hop), env = new Float32Array(F), peaks = new Float32Array(F);
    for (const o of onsets) { const f = Math.round(o.t / hop); for (let k = -2; k <= 6; k++) if (f + k >= 0 && f + k < F) env[f + k] = Math.max(env[f + k], o.s / 1.5 * Math.exp(-Math.max(0, k) / 2)); }
    for (let f = 0; f < F; f++) peaks[f] = energy[Math.min(ecN - 1, Math.floor(f * hop / 0.05))];
    let previewStart = musicStart, best = -1;
    for (const b of bars) { let s = 0; for (const c of bars) if (c.start >= b.start && c.start < b.start + 15) s += c.intensity; if (s > best && b.start + 10 < musicEnd) { best = s; previewStart = b.start; } }
    // key from pitch classes (weighted by duration)
    const chroma = new Array(12).fill(0); for (const n of notes) chroma[n.midi % 12] += n.dur;
    return {
      version: (typeof RSAnalysis !== 'undefined' ? RSAnalysis.VERSION : 0), fromMidi: true, duration: dur, hop, frameCount: F, env, peaks, rmsDb: null,
      onsets, bpm: mid.bpm, bpmConfidence: 1, beats, downPhase, musicStart, musicEnd, silences,
      sections, bars: bars.map(b => ({ start: b.start, end: b.end, intensity: b.intensity })), energy, previewStart,
      melody: null, key: null, chroma
    };
  }
  return { parse, toAnalysis };
})();
if (typeof module !== 'undefined') module.exports = RSMidi;
