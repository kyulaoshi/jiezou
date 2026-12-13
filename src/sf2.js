/* ===== SoundFont 2 engine for Web Audio (no external libraries) =====
   Parses .sf2 (RIFF sfbk), resolves preset/instrument zones and generators per the SF2.04 spec,
   and plays voices with AudioBufferSourceNode: exact pitch (root key, scale tuning, coarse/fine tune,
   pitch correction), sample loops, volume envelope (delay/attack/hold/decay/sustain/release),
   initial attenuation, velocity, low-pass filter and pan. Works on any AudioContext, incl. OfflineAudioContext. */
const RSSF2 = (function () {
  'use strict';
  const G = { startAddrsOffset: 0, endAddrsOffset: 1, startloopAddrsOffset: 2, endloopAddrsOffset: 3, startAddrsCoarseOffset: 4,
    initialFilterFc: 8, initialFilterQ: 9, endAddrsCoarseOffset: 12, pan: 17, delayVolEnv: 33, attackVolEnv: 34, holdVolEnv: 35,
    decayVolEnv: 36, sustainVolEnv: 37, releaseVolEnv: 38, keynumToVolEnvHold: 39, keynumToVolEnvDecay: 40, instrument: 41,
    keyRange: 43, velRange: 44, startloopAddrsCoarseOffset: 45, keynum: 46, velocity: 47, initialAttenuation: 48,
    endloopAddrsCoarseOffset: 50, coarseTune: 51, fineTune: 52, sampleID: 53, sampleModes: 54, scaleTuning: 56, exclusiveClass: 57, overridingRootKey: 58 };
  const DEFAULTS = new Int16Array(61);
  DEFAULTS[G.initialFilterFc] = 13500; DEFAULTS[G.delayVolEnv] = -12000; DEFAULTS[G.attackVolEnv] = -12000; DEFAULTS[G.holdVolEnv] = -12000;
  DEFAULTS[G.decayVolEnv] = -12000; DEFAULTS[G.releaseVolEnv] = -12000; DEFAULTS[G.scaleTuning] = 100; DEFAULTS[G.overridingRootKey] = -1;
  DEFAULTS[G.keynum] = -1; DEFAULTS[G.velocity] = -1;
  // generators that are NOT added at preset level (ranges, indices, sample-only params)
  const NON_ADDITIVE = new Set([0, 1, 2, 3, 4, 12, 41, 43, 44, 45, 46, 47, 50, 53, 54, 57, 58]);

  function parse(ab, name) {
    const d = new DataView(ab); let sdta = null, sdtaLen = 0; const pd = {}; const info = {};
    const str = (o, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = d.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s; };
    if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'sfbk') throw new Error('SoundFont(.sf2) 파일이 아닙니다');
    if (d.getUint32(4, true) + 8 > d.byteLength) throw new Error('파일이 덜 받아졌습니다 (' + d.byteLength + ' / ' + (d.getUint32(4, true) + 8) + ' bytes)');
    const walk = (o, end, fn) => { while (o + 8 <= end) { const id = str(o, 4), sz = d.getUint32(o + 4, true); fn(id, o + 8, sz); o += 8 + sz + (sz & 1); } };
    walk(12, d.byteLength, (id, o, sz) => {
      if (id !== 'LIST') return;
      const kind = str(o, 4);
      walk(o + 4, o + sz, (id2, o2, sz2) => {
        if (kind === 'INFO') info[id2] = str(o2, sz2);
        else if (kind === 'sdta' && id2 === 'smpl') { sdta = o2; sdtaLen = sz2; }
        else if (kind === 'pdta') pd[id2] = { o: o2, sz: sz2 };
      });
    });
    if (sdta == null || !pd.phdr) throw new Error('SoundFont 구조가 올바르지 않습니다');
    if (sdta & 1) { /* unaligned sample data: copy so Int16Array view is valid */ }
    const samplesI16 = (sdta & 1) ? new Int16Array(ab.slice(sdta, sdta + sdtaLen)) : new Int16Array(ab, sdta, sdtaLen >> 1);
    const recs = (key, size, fn) => { const r = []; const c = pd[key]; for (let o = c.o; o + size <= c.o + c.sz; o += size) r.push(fn(o)); return r; };
    const phdr = recs('phdr', 38, o => ({ name: str(o, 20), program: d.getUint16(o + 20, true), bank: d.getUint16(o + 22, true), bag: d.getUint16(o + 24, true) }));
    const pbag = recs('pbag', 4, o => d.getUint16(o, true));
    const pgen = recs('pgen', 4, o => [d.getUint16(o, true), d.getInt16(o + 2, true), d.getUint8(o + 2), d.getUint8(o + 3)]);
    const inst = recs('inst', 22, o => ({ name: str(o, 20), bag: d.getUint16(o + 20, true) }));
    const ibag = recs('ibag', 4, o => d.getUint16(o, true));
    const igen = recs('igen', 4, o => [d.getUint16(o, true), d.getInt16(o + 2, true), d.getUint8(o + 2), d.getUint8(o + 3)]);
    const shdr = recs('shdr', 46, o => ({ name: str(o, 20), start: d.getUint32(o + 20, true), end: d.getUint32(o + 24, true), loopStart: d.getUint32(o + 28, true), loopEnd: d.getUint32(o + 32, true), rate: d.getUint32(o + 36, true), root: d.getUint8(o + 40), corr: d.getInt8(o + 41), link: d.getUint16(o + 42, true), type: d.getUint16(o + 44, true) }));
    const zone = (gens, from, to) => {
      const z = { gens: new Map(), keyLo: 0, keyHi: 127, velLo: 0, velHi: 127 };
      for (let i = from; i < to; i++) { const [op, amt, lo, hi] = gens[i]; if (op === G.keyRange) { z.keyLo = lo; z.keyHi = hi; } else if (op === G.velRange) { z.velLo = lo; z.velHi = hi; } else z.gens.set(op, amt); }
      return z;
    };
    const instruments = [];
    for (let i = 0; i < inst.length - 1; i++) {
      const zs = []; let global = null;
      for (let b = inst[i].bag; b < inst[i + 1].bag; b++) {
        const z = zone(igen, ibag[b], ibag[b + 1]);
        if (!z.gens.has(G.sampleID)) { if (b === inst[i].bag) global = z; continue; }
        zs.push(z);
      }
      instruments.push({ name: inst[i].name, global, zones: zs });
    }
    const presets = [];
    for (let i = 0; i < phdr.length - 1; i++) {
      const zs = []; let global = null;
      for (let b = phdr[i].bag; b < phdr[i + 1].bag; b++) {
        const z = zone(pgen, pbag[b], pbag[b + 1]);
        if (!z.gens.has(G.instrument)) { if (b === phdr[i].bag) global = z; continue; }
        zs.push(z);
      }
      presets.push({ name: phdr[i].name, bank: phdr[i].bank, program: phdr[i].program, global, zones: zs });
    }
    return { name: name || info.INAM || 'SoundFont', info, presets, instruments, samples: shdr.slice(0, -1), data: samplesI16, bufCache: new Map(), size: ab.byteLength };
  }

  /** All voice descriptors (sample + merged generators) for a key/velocity on a preset. */
  function regions(font, preset, key, vel) {
    const out = [];
    for (const pz of preset.zones) {
      if (key < pz.keyLo || key > pz.keyHi || vel < pz.velLo || vel > pz.velHi) continue;
      const ins = font.instruments[pz.gens.get(G.instrument)]; if (!ins) continue;
      for (const iz of ins.zones) {
        if (key < iz.keyLo || key > iz.keyHi || vel < iz.velLo || vel > iz.velHi) continue;
        const g = Int16Array.from(DEFAULTS);
        if (ins.global) for (const [op, v] of ins.global.gens) g[op] = v;
        for (const [op, v] of iz.gens) g[op] = v;
        const add = (z) => { if (z) for (const [op, v] of z.gens) if (!NON_ADDITIVE.has(op)) g[op] += v; };
        add(preset.global); add(pz);
        const s = font.samples[g[G.sampleID]]; if (!s || s.type & 0x8000) continue;
        out.push({ g, s, sIndex: g[G.sampleID] });
      }
    }
    return out;
  }
  function sampleBuffer(ctx, font, si) {
    const key = si; let b = font.bufCache.get(key);
    if (b && b.ctx === ctx) return b.buf;
    const s = font.samples[si], n = Math.max(1, s.end - s.start);
    const buf = ctx.createBuffer(1, n, Math.min(192000, Math.max(3000, s.rate)));
    const ch = buf.getChannelData(0), src = font.data;
    for (let i = 0; i < n; i++) ch[i] = src[s.start + i] / 32768;
    font.bufCache.set(key, { ctx, buf }); return buf;
  }
  const tc2s = tc => tc <= -12000 ? 0 : Math.pow(2, tc / 1200);

  /** Start a note. Returns a voice handle with release(when) and stop(). */
  function noteOn(ctx, dest, font, preset, key, vel, when, opts) {
    opts = opts || {};
    const t0 = Math.max(when || 0, ctx.currentTime);
    const regs = regions(font, preset, key, vel);
    const parts = [];
    for (const { g, s, sIndex } of regs) {
      const buf = sampleBuffer(ctx, font, sIndex);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const root = g[G.overridingRootKey] >= 0 ? g[G.overridingRootKey] : s.root;
      const cents = (key - root) * g[G.scaleTuning] + g[G.coarseTune] * 100 + g[G.fineTune] + s.corr + (opts.detune || 0);
      src.playbackRate.value = Math.pow(2, cents / 1200);
      const off = g[G.startAddrsOffset] + 32768 * g[G.startAddrsCoarseOffset];
      const mode = g[G.sampleModes] & 3;
      if (mode === 1 || mode === 3) {
        const ls = s.loopStart - s.start + g[G.startloopAddrsOffset] + 32768 * g[G.startloopAddrsCoarseOffset];
        const le = s.loopEnd - s.start + g[G.endloopAddrsOffset] + 32768 * g[G.endloopAddrsCoarseOffset];
        if (le > ls + 2 && le <= buf.length) { src.loop = true; src.loopStart = ls / s.rate; src.loopEnd = le / s.rate; }
      }
      // gain: initial attenuation (EMU 0.4 factor, as FluidSynth) + velocity (concave curve)
      const attCb = g[G.initialAttenuation] * 0.4;
      const velAmp = Math.pow(vel / 127, 2);
      const peak = Math.pow(10, -attCb / 200) * velAmp * (opts.gain == null ? 1 : opts.gain);
      const delay = tc2s(g[G.delayVolEnv]), attack = tc2s(g[G.attackVolEnv]);
      const hold = tc2s(g[G.holdVolEnv] + (60 - key) * g[G.keynumToVolEnvHold]);
      const decay = tc2s(g[G.decayVolEnv] + (60 - key) * g[G.keynumToVolEnvDecay]);
      const sus = Math.pow(10, -Math.max(0, Math.min(1440, g[G.sustainVolEnv])) / 200);
      const release = Math.min(4, Math.max(0.02, tc2s(g[G.releaseVolEnv])));
      const amp = ctx.createGain(), A = amp.gain;
      A.setValueAtTime(0, t0); A.setValueAtTime(0, t0 + delay);
      A.linearRampToValueAtTime(peak, t0 + delay + Math.max(0.002, attack));
      const dStart = t0 + delay + Math.max(0.002, attack) + hold;
      A.setValueAtTime(peak, dStart);
      if (decay > 0 && sus < 1) A.setTargetAtTime(peak * sus, dStart, decay / 11.5);
      let node = src;
      const fc = g[G.initialFilterFc];
      if (fc < 13400) {
        const f = ctx.createBiquadFilter(); f.type = 'lowpass';
        f.frequency.value = Math.min(ctx.sampleRate / 2 - 100, 8.176 * Math.pow(2, fc / 1200));
        f.Q.value = Math.max(0.0001, Math.pow(10, (g[G.initialFilterQ] / 10) / 20) * 0.707);
        node.connect(f); node = f;
      }
      node.connect(amp); node = amp;
      const pan = Math.max(-1, Math.min(1, g[G.pan] / 500));
      if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); node = p; }
      node.connect(dest);
      src.start(t0, Math.max(0, off) / s.rate);
      parts.push({ src, A, peak, release, mode, out: node });
    }
    const v = {
      released: false, parts,
      release(when) {
        if (v.released) return; v.released = true;
        const t = Math.max(ctx.currentTime, when || 0);
        for (const p of parts) {
          try {
            if (p.A.cancelAndHoldAtTime) p.A.cancelAndHoldAtTime(t); else { p.A.cancelScheduledValues(t); }
            p.A.setTargetAtTime(0, t, p.release / 6);
            if (p.mode === 3) p.src.loop = false;
            p.src.stop(t + p.release + 0.05);
          } catch (e) { }
        }
      },
      stop() { for (const p of parts) { try { p.src.stop(); p.out.disconnect(); } catch (e) { } } }
    };
    if (parts[0]) parts[0].src.onended = () => { for (const p of parts) { try { p.out.disconnect(); } catch (e) { } } if (opts.onEnd) opts.onEnd(v); };
    return v;
  }
  function findPreset(font, bank, program) { return font.presets.find(p => p.bank === bank && p.program === program) || null; }
  return { parse, noteOn, findPreset, regions };
})();
if (typeof module !== 'undefined') module.exports = RSSF2;
