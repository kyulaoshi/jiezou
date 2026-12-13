/* ===================== NOVA BEAT — game ===================== */
(function () {
'use strict';
const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const fmtDur = s => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const fmtMs = s => { const neg = s < 0; s = Math.abs(s); return (neg ? '-' : '') + Math.floor(s / 60) + ':' + (s % 60).toFixed(3).padStart(6, '0'); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hashStr = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const DIFFS = ['easy', 'normal', 'hard'], DIFF_LABEL = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD' };
let toastT = 0;
function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms || 2200); }

/* ---------- local storage (safe) ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('nova_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('nova_' + k, JSON.stringify(v)); } catch (e) { } }
};
const DEFAULTS = { musicVol: 85, sfxVol: 60, hitSound: 'synth', keyInst: 'strings:0:40', midiMode: 'play', chartMode: 'melody', showLyrics: true, sv: 2, speed: 5, lanes: 4, offset: 0, fastSlow: true, bgFx: true, hiDpi: true, wPerfect: 50, wGreat: 100, wGood: 150, wBad: 200 };
const S = Object.assign({}, DEFAULTS, LS.get('settings', {}));
if (!S.sv || S.sv < 2) { S.sv = 2; if (S.hitSound === 'sf') S.hitSound = 'synth'; S.keyInst = 'strings:0:40'; }
const saveSettings = () => LS.set('settings', S);
const sel = Object.assign({ songId: null, diff: 'normal' }, LS.get('sel', {}));
const saveSel = () => LS.set('sel', sel);

/* ---------- IndexedDB (songs meta + audio blobs) ---------- */
const DB = {
  db: null, mem: { songs: new Map(), audio: new Map() },
  async open() {
    if (this.db !== null) return;
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open('novabeat', 1);
        r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('songs', { keyPath: 'id' }); d.createObjectStore('audio'); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    } catch (e) { console.warn('IndexedDB unavailable, using memory', e); this.db = false; }
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => { const t = this.db.transaction(store, mode); const s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); });
  },
  async put(store, val, key) { if (!this.db) { this.mem[store].set(key || val.id, val); return; } try { await this.tx(store, 'readwrite', s => key ? s.put(val, key) : s.put(val)); } catch (e) { console.warn(e); this.mem[store].set(key || val.id, val); toast('저장 공간이 부족해 이번 세션에만 유지됩니다'); } },
  async get(store, key) { if (!this.db) return this.mem[store].get(key); try { const v = await this.tx(store, 'readonly', s => s.get(key)); return v !== undefined ? v : this.mem[store].get(key); } catch (e) { return this.mem[store].get(key); } },
  async all(store) { if (!this.db) return [...this.mem[store].values()]; try { const v = await this.tx(store, 'readonly', s => s.getAll()); return v.concat([...this.mem[store].values()].filter(m => !v.some(x => x.id === m.id))); } catch (e) { return [...this.mem[store].values()]; } },
  async del(store, key) { this.mem[store].delete(key); if (this.db) try { await this.tx(store, 'readwrite', s => s.delete(key)); } catch (e) { } }
};

/* ---------- Audio engine ---------- */
const AE = {
  ctx: null, music: null, sfx: null, src: null, tickBuf: null, pv: null,
  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { this.ctx = new AC(); }
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { }
      this.music = this.ctx.createGain(); this.music.connect(this.ctx.destination);
      this.sfx = this.ctx.createGain(); this.sfx.connect(this.ctx.destination);
      // short percussive tick used only as hit / assist / metronome feedback (not music)
      const sr = this.ctx.sampleRate, n = Math.floor(sr * 0.05), b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) { const t = i / sr; d[i] = (Math.sin(2 * Math.PI * 2100 * t) * 0.6 + Math.sin(2 * Math.PI * 1050 * t) * 0.4) * Math.exp(-t * 90); }
      this.tickBuf = b;
      this.applyVol();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => { });
    return this.ctx;
  },
  applyVol() { if (!this.ctx) return; this.music.gain.value = Math.pow(S.musicVol / 100, 1.6); this.sfx.gain.value = Math.pow(S.sfxVol / 100, 1.6) * 0.9; },
  decode(ab) {
    this.init();
    return new Promise((res, rej) => { try { const p = this.ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); } catch (e) { rej(e); } });
  },
  /** Context time currently being heard at performance time `perf` (ms). */
  heardTime(perf) {
    const c = this.ctx;
    const fb = c.currentTime - (c.outputLatency || c.baseLatency || 0) + (perf - performance.now()) / 1000;
    if (c.getOutputTimestamp) {
      const ts = c.getOutputTimestamp();
      if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
        const v = ts.contextTime + (perf - ts.performanceTime) / 1000;
        // a stale output timestamp (audio glitch, device change, heavy load) would extrapolate far off: ignore it
        if (Math.abs(v - fb) < 0.2) return v;
      }
    }
    return fb;
  },
  /** Start buffer so that song position `pos` is heard at ctx time `when`. Returns ctxStart (= ctx time of song position 0). */
  play(buf, pos, when, onEnd) {
    this.stop();
    if (buf && buf.isMidi) { MP.start(buf.mid, pos, when, buf.excl || null, onEnd); this.src = { midi: true }; return when - pos; }
    const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(this.music);
    if (pos >= 0) s.start(when, pos); else s.start(when - pos, 0);
    s.onended = () => { if (this.src === s) { this.src = null; onEnd && onEnd(); } };
    this.src = s;
    return when - pos;
  },
  stop() { MP.stop(); if (this.src) { const s = this.src; this.src = null; if (s.midi) return; try { s.onended = null; s.stop(); } catch (e) { } try { s.disconnect(); } catch (e) { } } },
  sfVoices: [],
  /** SoundFont note on the key-sound bus (or `dest`). */
  sfNote(pr, key, vel, when, dest) {
    const v = RSSF2.noteOn(this.ctx, dest || this.sfx, pr.font, pr.preset, key, clamp(Math.round(vel), 1, 127), when, { gain: pr.gain || 1, onEnd: x => { const i = this.sfVoices.indexOf(x); if (i >= 0) this.sfVoices.splice(i, 1); } });
    this.sfVoices.push(v); if (this.sfVoices.length > 40) this.sfVoices[0].release();
    return v;
  },
  tick(when, vol) {
    const s = this.ctx.createBufferSource(); s.buffer = this.tickBuf;
    const g = this.ctx.createGain(); g.gain.value = vol == null ? 1 : vol; s.connect(g); g.connect(this.sfx);
    s.start(Math.max(this.ctx.currentTime, when || 0));
  },
  voices: [],
  /** Synth voice at MIDI pitch. when: ctx time (0 = now). hold: keep sustaining until release(). */
  synth(midi, vel, hold, when) {
    const c = this.ctx, t = Math.max(c.currentTime, when || 0), f = 440 * Math.pow(2, (midi - 69) / 12);
    const out = c.createGain(), flt = c.createBiquadFilter(), sub = c.createGain();
    flt.type = 'lowpass'; flt.Q.value = 5;
    flt.frequency.setValueAtTime(Math.min(16000, f * 10), t);
    flt.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2.2), t + 0.28);
    const o1 = c.createOscillator(), o2 = c.createOscillator(), o3 = c.createOscillator();
    o1.type = 'sawtooth'; o2.type = 'sawtooth'; o3.type = 'triangle';
    o1.frequency.value = f; o2.frequency.value = f; o3.frequency.value = f / 2;
    o1.detune.value = -9; o2.detune.value = 9; sub.gain.value = 0.5;
    o1.connect(flt); o2.connect(flt); o3.connect(sub); sub.connect(flt); flt.connect(out); out.connect(this.sfx);
    const peak = 0.16 * vel, g = out.gain;
    g.setValueAtTime(0, t); g.linearRampToValueAtTime(peak, t + 0.006);
    g.exponentialRampToValueAtTime(hold ? peak * 0.55 : peak * 0.25, t + 0.12);
    let end = t + 0.55;
    if (!hold) g.exponentialRampToValueAtTime(0.0005, end); else end = t + 30;
    [o1, o2, o3].forEach(o => { o.start(t); o.stop(end + 0.05); });
    const v = { o: [o1, o2, o3], g, done: false, release: () => { if (v.done) return; v.done = true; const n = c.currentTime; try { g.cancelScheduledValues(n); g.setValueAtTime(Math.max(0.0005, g.value), n); g.exponentialRampToValueAtTime(0.0005, n + 0.18); v.o.forEach(o => o.stop(n + 0.22)); } catch (e) { } } };
    o1.onended = () => { v.done = true; const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1); try { out.disconnect(); } catch (e) { } };
    this.voices.push(v);
    if (this.voices.length > 14) this.voices[0].release();
    return v;
  },
  stopVoices() { for (const v of this.voices.slice()) v.release(); for (const v of this.sfVoices.slice()) v.release(); },
  preview(buf, start, onStop) {
    this.stopPreview();
    if (buf.isMidi) {
      this.init(); MP.start(buf.mid, start, this.ctx.currentTime + 0.1, null, null);
      const timer = setTimeout(() => this.stopPreview(), 15000);
      this.pv = { midi: true, timer, onStop }; return;
    }
    const c = this.init(), s = c.createBufferSource(), g = c.createGain();
    s.buffer = buf; s.connect(g); g.connect(this.music);
    const t = c.currentTime + 0.05, len = Math.min(15, buf.duration - start);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.8);
    g.gain.setValueAtTime(1, t + len - 1.5); g.gain.linearRampToValueAtTime(0, t + len);
    s.start(t, start, len); s.onended = () => { if (this.pv && this.pv.s === s) { this.pv = null; onStop && onStop(); } };
    this.pv = { s, g, onStop };
  },
  stopPreview() { if (this.pv) { const p = this.pv; this.pv = null; if (p.midi) { clearTimeout(p.timer); MP.stop(); } else { try { p.s.stop(); } catch (e) { } } p.onStop && p.onStop(); } }
};

/* ---------- binary loader: .sf2/.mid as-is, or packed as {"encoding":"base64","data":...} JSON (.b64.json) ---------- */
async function fetchBinary(url, onP) {
  const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
  // Content-Length may be the COMPRESSED size (GitHub Pages / CDNs gzip responses), so never trust it as the
  // real length: collect chunks as they come and use it only for the progress bar.
  const total = +r.headers.get('content-length') || 0;
  let bytes;
  if (r.body && r.body.getReader) {
    const rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onP && total) onP(Math.min(0.99, got / total)); }
    bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
  } else bytes = new Uint8Array(await r.arrayBuffer());
  onP && onP(1);
  if (/\.b64\.json$/i.test(url)) {
    const j = JSON.parse(new TextDecoder().decode(bytes)), bin = atob(j.data), o = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
    return o.buffer;
  }
  return bytes.buffer;
}
/* ---------- SoundFonts (local files in assets/audio/soundfonts; users can add their own .sf2) ---------- */
const SF_BUILTIN = Array.isArray(window.NOVA_SOUNDFONTS) ? window.NOVA_SOUNDFONTS : [
  { id: 'strings', name: '현악기 가상악기 (FluidR3_GM)', file: 'assets/audio/soundfonts/NovaStrings_FluidR3.sf2', license: 'MIT', author: 'Frank Wen (FluidR3_GM)', gain: 1 }
];
// key-sound instruments offered in settings: synthesizer + string presets of the bundled SoundFont
const KEY_SOUNDS = [
  { v: 'synth', label: '신디사이저' },
  { v: 'sf:strings:0:40', label: '바이올린' }, { v: 'sf:strings:0:41', label: '비올라' }, { v: 'sf:strings:0:42', label: '첼로' },
  { v: 'sf:strings:0:43', label: '콘트라베이스' }, { v: 'sf:strings:0:48', label: '현악 합주' }, { v: 'sf:strings:0:44', label: '현악 트레몰로' },
  { v: 'sf:strings:0:45', label: '피치카토' }, { v: 'tick', label: '클릭' }, { v: 'off', label: '끄기' }
];
const keySoundValue = () => S.hitSound === 'sf' ? 'sf:' + S.keyInst : S.hitSound;
const GM_NAMES = ['Acoustic Grand Piano','Bright Piano','Electric Grand','Honky-tonk','Electric Piano 1','Electric Piano 2','Harpsichord','Clavinet','Celesta','Glockenspiel','Music Box','Vibraphone','Marimba','Xylophone','Tubular Bells','Dulcimer','Drawbar Organ','Percussive Organ','Rock Organ','Church Organ','Reed Organ','Accordion','Harmonica','Bandoneon','Nylon Guitar','Steel Guitar','Jazz Guitar','Clean Guitar','Muted Guitar','Overdrive Guitar','Distortion Guitar','Guitar Harmonics','Acoustic Bass','Finger Bass','Pick Bass','Fretless Bass','Slap Bass 1','Slap Bass 2','Synth Bass 1','Synth Bass 2','Violin','Viola','Cello','Contrabass','Tremolo Strings','Pizzicato Strings','Orchestral Harp','Timpani','String Ensemble 1','String Ensemble 2','Synth Strings 1','Synth Strings 2','Choir Aahs','Voice Oohs','Synth Voice','Orchestra Hit','Trumpet','Trombone','Tuba','Muted Trumpet','French Horn','Brass Section','Synth Brass 1','Synth Brass 2','Soprano Sax','Alto Sax','Tenor Sax','Baritone Sax','Oboe','English Horn','Bassoon','Clarinet','Piccolo','Flute','Recorder','Pan Flute'];
const SFM = {
  fonts: [],
  init() {
    this.fonts = SF_BUILTIN.map(b => Object.assign({ state: 'idle', p: 0 }, b));
    for (const u of LS.get('userFonts', [])) this.fonts.push(Object.assign({ state: 'idle', p: 0, user: true, license: '사용자 추가', author: '-' }, u));
  },
  async fetchProgress(url, onP) {
    const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || 0;
    if (!r.body || !r.body.getReader || !total) return await r.arrayBuffer();
    const rd = r.body.getReader(), out = new Uint8Array(total); let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, got); got += value.length; onP && onP(got / total); }
    return out.buffer;
  },
  async load(f, onP) {
    if (f.state === 'ready') return f;
    if (f.loading) return f.loading;
    f.state = 'loading'; f.p = 0; renderSoundUI();
    f.loading = (async () => {
      try {
        let ab;
        if (f.user) { const blob = await DB.get('audio', 'sf:' + f.id); if (!blob) throw new Error('저장된 파일 없음'); ab = await blob.arrayBuffer(); }
        else ab = await fetchBinary(f.file, p => { f.p = p; onP && onP(p); renderSoundUI(); });
        f.font = RSSF2.parse(ab, f.name); f.state = 'ready'; f.size = ab.byteLength;
      } catch (e) { f.state = 'error'; f.err = e.message; console.warn('SoundFont load failed', f.name, e); }
      f.loading = null; renderSoundUI(); return f;
    })();
    return f.loading;
  },
  async ensure(ui) {
    const todo = this.fonts.filter(f => f.state !== 'ready');
    if (!todo.length) return true;
    if (ui) showLoading('악기 음원(SoundFont) 불러오는 중', '');
    try { for (let i = 0; i < todo.length; i++) await this.load(todo[i], p => ui && setLoading((i + p) / todo.length, todo[i].name)); }
    finally { if (ui) hideLoading(); }
    return this.fonts.some(f => f.state === 'ready');
  },
  ready() { return this.fonts.filter(f => f.state === 'ready'); },
  wrap(f, p) { return p ? { font: f.font, preset: p, gain: f.gain || 1, key: f.id + ':' + p.bank + ':' + p.program, label: p.name, fontName: f.name } : null; },
  list() { const out = []; for (const f of this.ready()) for (const p of f.font.presets) if (p.bank !== 128) out.push(this.wrap(f, p)); return out.sort((a, b) => a.preset.program - b.preset.program); },
  byKey(k) { const [id, bank, prog] = String(k).split(':'); const f = this.fonts.find(x => x.id === id && x.state === 'ready'); return f ? this.wrap(f, RSSF2.findPreset(f.font, +bank, +prog)) : null; },
  /** Best preset for a General MIDI program: exact match, then same GM family, then piano. */
  forProgram(prog) {
    prog = prog || 0;
    const rdy = this.ready(); if (!rdy.length) return null;
    const cache = this._c || (this._c = new Map()), ck = prog + '|' + rdy.map(f => f.id).join(',');
    if (cache.has(ck)) return cache.get(ck);
    let r = null;
    const sal = rdy.find(f => f.id === 'salamander');
    if (prog <= 3 && sal) r = this.wrap(sal, sal.font.presets[0]);
    for (const f of rdy) { if (r) break; const p = RSSF2.findPreset(f.font, 0, prog); if (p) r = this.wrap(f, p); }
    for (const f of rdy) { if (r) break; const p = f.font.presets.find(p => p.bank === 0 && (p.program >> 3) === (prog >> 3)); if (p) r = this.wrap(f, p); }
    if (!r) { const f = sal || rdy[0]; r = this.wrap(f, f.font.presets.find(p => p.bank !== 128) || f.font.presets[0]); }
    cache.set(ck, r); return r;
  },
  keyPreset(n) {
    if (S.keyInst && S.keyInst !== 'auto') { const p = this.byKey(S.keyInst); if (p) return p; }
    return this.forProgram(n && n.program != null ? n.program : 40);
  },
  async addUser(file) {
    const ab = await file.arrayBuffer();
    const font = RSSF2.parse(ab, file.name); // validates
    const id = 'u' + Date.now().toString(36);
    await DB.put('audio', file, 'sf:' + id);
    const meta = { id, name: file.name.replace(/\.sf2$/i, ''), size: ab.byteLength };
    const L = LS.get('userFonts', []); L.push(meta); LS.set('userFonts', L);
    const f = Object.assign({ state: 'ready', p: 1, user: true, license: '사용자 추가', author: '-', font }, meta);
    this.fonts.push(f); this._c = null; return f;
  },
  async removeUser(f) { this.fonts = this.fonts.filter(x => x !== f); LS.set('userFonts', LS.get('userFonts', []).filter(x => x.id !== f.id)); await DB.del('audio', 'sf:' + f.id); this._c = null; }
};

/* ---------- MIDI accompaniment player: schedules SoundFont notes on the audio clock (look-ahead) ---------- */
const MP = {
  mid: null, ctxStart: 0, idx: 0, voices: [], excl: null, timer: 0, onEnd: null,
  start(mid, pos, when, excl, onEnd) {
    this.stop(); this.mid = mid; this.ctxStart = when - pos; this.excl = excl; this.onEnd = onEnd;
    const N = mid.notes; let i = 0;
    while (i < N.length && N[i].t < pos) { const n = N[i]; if (n.t + n.keyDur > pos + 0.25 && !this.skip(n)) this.play(n, when, this.ctxStart + n.t + n.keyDur, 0.8); i++; }
    this.idx = i; this.pump(); this.timer = setInterval(() => this.pump(), 40);
  },
  skip(n) { return n.ch === 9 || (this.excl && this.excl.has(n.id)); },
  play(n, at, off, g) {
    const pr = SFM.forProgram(n.program); if (!pr) return;
    const v = RSSF2.noteOn(AE.ctx, AE.music, pr.font, pr.preset, n.midi, n.vel, at, { gain: (pr.gain || 1) * (g || 1) });
    v.release(off); this.voices.push({ v, off });
  },
  pump() {
    if (!this.mid) return;
    const c = AE.ctx, horizon = c.currentTime + 0.6, N = this.mid.notes;
    while (this.idx < N.length && this.ctxStart + N[this.idx].t < horizon) { const n = N[this.idx++]; if (!this.skip(n)) this.play(n, this.ctxStart + n.t, this.ctxStart + n.t + Math.max(0.05, n.keyDur)); }
    if (this.voices.length > 96) this.voices = this.voices.filter(x => x.off > c.currentTime - 2);
    if (this.idx >= N.length && c.currentTime > this.ctxStart + this.mid.duration + 0.8) { const cb = this.onEnd; this.stop(); cb && cb(); }
  },
  stop() { clearInterval(this.timer); this.timer = 0; for (const x of this.voices) x.v.stop(); this.voices = []; this.mid = null; }
};

/* ---------- MIDI library (local files in assets/audio/midi; see assets/licenses/MIDI_LICENSES.md) ---------- */
const MIDI_LIBRARY = Array.isArray(window.NOVA_MIDI) ? window.NOVA_MIDI : [];
if (window.NOVA_MIDI_SUFFIX) MIDI_LIBRARY.forEach(m => { if (!m.file.endsWith(window.NOVA_MIDI_SUFFIX)) m.file += window.NOVA_MIDI_SUFFIX; });

/* ---------- Song library ---------- */
// To ship songs with a deployment, define window.NOVA_SONGS = [{ id, title, url, chart?: 'charts/x.json' }] before this script.
const MANIFEST = Array.isArray(window.NOVA_SONGS) ? window.NOVA_SONGS : [];
const Lib = {
  songs: [], buffers: new Map(), gen: new Map(),
  async load() {
    await DB.open();
    this.songs = (await DB.all('songs')).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
    for (const m of MANIFEST) {
      const s = this.songs.find(x => x.id === m.id);
      // built-in songs: the manifest is the source of truth for where the file lives (songs saved by an older version keep their analysis and edited charts)
      if (s) Object.assign(s, { title: m.title, url: m.url, chartUrl: m.chart, lyricsUrl: m.lyrics, melodyUrl: m.melody, duration: s.duration || m.duration, builtin: true });
      else this.songs.unshift({ id: m.id, title: m.title, url: m.url, chartUrl: m.chart, lyricsUrl: m.lyrics, melodyUrl: m.melody, duration: m.duration, builtin: true, addedAt: 0, charts: {} });
    }
    for (const m of MIDI_LIBRARY) { let s = this.songs.find(x => x.id === m.id); if (!s) { s = { id: m.id, charts: {}, addedAt: -1 }; this.songs.unshift(s); } Object.assign(s, { kind: 'midi', title: m.title, composer: m.composer, url: m.file, license: m.license, by: m.by, builtin: true, duration: s.duration || m.duration }); }
  },
  byId(id) { return this.songs.find(s => s.id === id); },
  async buffer(song) {
    if (this.buffers.has(song.id)) return this.buffers.get(song.id);
    let ab;
    if (song.url) { try { ab = await fetchBinary(song.url); } catch (e) { throw new Error('음악 파일을 불러올 수 없습니다'); } }
    else { const blob = await DB.get('audio', song.id); if (!blob) throw new Error('저장된 음악 데이터를 찾을 수 없습니다. 다시 추가해 주세요.'); ab = await blob.arrayBuffer(); }
    if (song.kind === 'midi') { const mid = RSMidi.parse(ab); const src = { isMidi: true, mid, duration: mid.duration + 1.5, excl: null }; this.buffers.clear(); this.buffers.set(song.id, src); return src; }
    const buf = await AE.decode(ab);
    this.buffers.clear(); this.buffers.set(song.id, buf); // keep only one decoded track in memory
    return buf;
  },
  async ensureAnalysis(song) {
    if (song.kind === 'midi') {
      if (!song.analysis || song.analysis.version !== RSAnalysis.VERSION) { const src = await this.buffer(song); song.analysis = RSMidi.toAnalysis(src.mid); song.duration = src.duration; this.gen.clear(); if (!song.builtin) await this.save(song); }
      return song.analysis;
    }
    if (song.analysis && song.analysis.version === RSAnalysis.VERSION) { await this.loadVocals(song); return song.analysis; }
    const buf = await this.buffer(song);
    showLoading('음악 분석 중', '');
    try {
      const ch = []; for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
      song.analysis = await RSAnalysis.analyze(ch, buf.sampleRate, (p, step) => setLoading(p, step));
      song.duration = buf.duration;
      if (song.chartUrl) { try { const j = await (await fetch(song.chartUrl)).json(); importChartData(song, j); } catch (e) { } }
      this.gen.clear();
      await this.loadVocals(song);
      await this.save(song);
    } finally { hideLoading(); }
    return song.analysis;
  },
  /** Built-in songs: melody notes extracted offline from the separated vocals (assets/melody/*.json).
      A small global offset (decoder differences) is found by lining the note starts up with this device's detected attacks. */
  async loadVocals(song) {
    const an = song.analysis, VER = 2; if (!song.melodyUrl || !an || (an.vocalNotes && an.vocalVer === VER)) return;
    try {
      const r = await fetch(song.melodyUrl, { cache: 'no-cache' }); if (!r.ok) return;
      const j = await r.json(), notes = j.notes; if (!Array.isArray(notes) || !notes.length) return;
      // the data was timed on one MP3 decoder; this phone's decoder may start a few ms differently: measure it
      let shift = 0;
      if (j.fingerprint) { try { shift = decoderOffset(await this.buffer(song), j.fingerprint); } catch (e) { console.warn('offset check failed', e); } }
      an.vocalNotes = notes.map(n => [+(n[0] + shift).toFixed(3), +(n[1] + shift).toFixed(3), n[2]]);
      an.vocalShift = shift; an.vocalVer = VER;
      this.gen.clear();
      await this.save(song);
    } catch (e) { console.warn('melody data not loaded', e); }
  },
  async save(song) { const c = Object.assign({}, song); await DB.put('songs', c); },
  beats(song) { return song.grid ? RSAnalysis.uniformBeats(song.grid.bpm, song.grid.beat0, song.analysis.duration) : song.analysis.beats; },
  bpm(song) { return song.grid ? song.grid.bpm : song.analysis.bpm; },
  chart(song, diff, lanes) {
    const key = diff + '_' + lanes;
    if (song.charts && song.charts[key]) return song.charts[key];
    const melodyMode = S.chartMode !== 'rhythm' && !song.analysis.fromMidi && song.analysis.melody;
    const gk = song.id + key + (melodyMode ? 'm' : 'r') + (song.grid ? song.grid.bpm + '/' + song.grid.beat0 : '');
    const opt = { seed: hashStr(song.id), beats: this.beats(song), downPhase: song.grid ? 0 : song.analysis.downPhase };
    if (!this.gen.has(gk)) this.gen.set(gk, melodyMode ? RSAnalysis.melodyChart(song.analysis, diff, lanes, opt) : RSAnalysis.generateChart(song.analysis, diff, lanes, opt));
    return this.gen.get(gk);
  },
  level(song, diff) {
    if (!song.analysis) return '?';
    const ch = this.chart(song, diff, S.lanes), an = song.analysis;
    const nps = ch.notes.length / Math.max(10, an.musicEnd - an.musicStart);
    return clamp(Math.round(1 + nps * 2.1 + (diff === 'hard' ? 1 : 0)), 1, 15);
  },
  async addFile(file) {
    AE.init();
    if (/\.midi?$/i.test(file.name) || /midi/.test(file.type)) {
      try {
        const ab = await file.arrayBuffer(), mid = RSMidi.parse(ab);
        if (!mid.notes.length) throw new Error('음표가 없는 MIDI입니다');
        const id = 'm' + Date.now().toString(36), song = { id, kind: 'midi', title: file.name.replace(/\.[^.]+$/, ''), fileName: file.name, addedAt: Date.now(), charts: {}, license: '사용자 추가' };
        await DB.put('audio', file, id);
        this.buffers.clear(); this.buffers.set(id, { isMidi: true, mid, duration: mid.duration + 1.5, excl: null });
        song.analysis = RSMidi.toAnalysis(mid); song.duration = mid.duration + 1.5;
        await this.save(song); this.songs.push(song); return song;
      } catch (e) { toast('MIDI를 읽을 수 없습니다: ' + e.message, 4000); return null; }
    }
    showLoading('음악 불러오는 중', file.name);
    let buf;
    try { buf = await AE.decode(await file.arrayBuffer()); }
    catch (e) { hideLoading(); toast('이 브라우저에서 재생할 수 없는 오디오 형식입니다 (mp3/m4a/wav 권장)', 4000); return null; }
    const id = 's' + Date.now().toString(36) + (hashStr(file.name + file.size) % 1e6).toString(36);
    const song = { id, title: file.name.replace(/\.[^.]+$/, ''), fileName: file.name, size: file.size, addedAt: Date.now(), charts: {} };
    this.buffers.clear(); this.buffers.set(id, buf);
    try {
      setLoading(0.02, '분석 준비');
      const ch = []; for (let c = 0; c < buf.numberOfChannels; c++) ch.push(buf.getChannelData(c));
      $('#loadTitle').textContent = '음악 분석 중';
      song.analysis = await RSAnalysis.analyze(ch, buf.sampleRate, (p, step) => setLoading(p, step));
      song.duration = buf.duration;
    } catch (e) { hideLoading(); console.error(e); toast('분석 중 오류: ' + e.message, 4000); return null; }
    await DB.put('audio', file, id);
    await this.save(song);
    this.songs.push(song);
    hideLoading();
    return song;
  },
  async remove(song) { await DB.del('songs', song.id); await DB.del('audio', song.id); this.songs = this.songs.filter(s => s !== song); this.buffers.delete(song.id); }
};

/** Offset (s) between this device's decode of a song and the reference decode used to time the melody data:
    cross-correlates a 1 s fingerprint (mono, 11025 Hz) within +-0.25 s. Positive = this device plays it later. */
function decoderOffset(buf, fp) {
  const bin = atob(fp.data), n = bin.length >> 1, ref = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8); if (v > 32767) v -= 65536; ref[i] = v / 32768; }
  const R = fp.sr || 11025, span = Math.round(0.25 * R), sr = buf.sampleRate, step = sr / R, chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  const start = fp.t0 * R - span, len = n + 2 * span, dev = new Float32Array(len);
  for (let i = 0; i < len; i++) { // average over one output sample period (simple anti-alias) at this device's rate
    const a = Math.floor((start + i) * step), b = Math.max(a + 1, Math.floor((start + i + 1) * step)); let s = 0, k = 0;
    for (let q = a; q < b; q++) { if (q < 0 || q >= chs[0].length) continue; for (const ch of chs) s += ch[q]; k += chs.length; }
    dev[i] = k ? s / k : 0;
  }
  let rn = 0; for (let i = 0; i < n; i++) rn += ref[i] * ref[i];
  const corr = L => { let s = 0, dn = 0; for (let i = 0; i < n; i++) { const v = dev[i + L]; s += ref[i] * v; dn += v * v; } return dn > 0 ? s / Math.sqrt(rn * dn) : 0; };
  let best = span, bv = -1;
  for (let L = 0; L <= 2 * span; L += 4) { const v = corr(L); if (v > bv) { bv = v; best = L; } }
  for (let L = Math.max(0, best - 4); L <= Math.min(2 * span, best + 4); L++) { const v = corr(L); if (v > bv) { bv = v; best = L; } }
  return bv > 0.5 ? (best - span) / R : 0; // only trust a clear match
}
/* ---------- records ---------- */
const recKey = (id, d, l) => id + '|' + d + '|' + l;
const Rec = {
  all: LS.get('records', {}),
  get(id, d, l) { return this.all[recKey(id, d, l)]; },
  submit(id, d, l, r) { const k = recKey(id, d, l), old = this.all[k]; const nb = !old || r.score > old.score; if (nb) this.all[k] = r; else { old.plays = (old.plays || 1) + 1; } if (nb) r.plays = (old ? old.plays || 1 : 0) + 1; LS.set('records', this.all); const h = LS.get('history', []); h.unshift(Object.assign({ id, d, l }, r)); LS.set('history', h.slice(0, 50)); return nb; },
  clear() { this.all = {}; LS.set('records', {}); LS.set('history', []); }
};

/* ---------- screens / modals ---------- */
let curScreen = 'home';
const resetScroll = () => { try { window.scrollTo(0, 0); if (document.scrollingElement) document.scrollingElement.scrollTop = 0; document.body.scrollTop = 0; const app = document.getElementById('app'); app.scrollTop = 0; app.scrollLeft = 0; } catch (e) { } };
function show(id) { resetScroll(); $$('.screen').forEach(s => s.classList.toggle('active', s.id === id)); curScreen = id; if (id !== 'select') AE.stopPreview(); if (id === 'home') renderHome(); if (id === 'select') renderSongs(); }
function openModal(id) { $('#' + id).classList.remove('hidden'); }
function closeModal(id) { $('#' + id).classList.add('hidden'); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); resetScroll(); }
$$('[data-close]').forEach(b => b.onclick = () => closeModal(b.closest('.modal').id));
$$('[data-back]').forEach(b => b.onclick = () => show(b.dataset.back));
function showLoading(title, step) { $('#loadTitle').textContent = title; $('#loadStep').textContent = step || ''; $('#loadBar').style.width = '0%'; openModal('loading'); }
function setLoading(p, step) { $('#loadBar').style.width = Math.round(p * 100) + '%'; if (step) $('#loadStep').textContent = step + ' · ' + Math.round(p * 100) + '%'; }
function hideLoading() { closeModal('loading'); }
function info(title, html, buttons) {
  return new Promise(res => {
    $('#infoTitle').textContent = title;
    $('#infoBody').innerHTML = html + (buttons ? '<div class="res-btns" style="margin-top:14px">' + buttons.map((b, i) => `<button class="${b.cls || 'ghost-btn'}" data-i="${i}">${b.label}</button>`).join('') + '</div>' : '');
    const m = $('#infoModal');
    m.querySelectorAll('[data-i]').forEach(btn => btn.onclick = () => { closeModal('infoModal'); res(buttons[+btn.dataset.i].v); });
    m.querySelector('[data-close]').onclick = () => { closeModal('infoModal'); res(null); };
    openModal('infoModal');
  });
}
async function askNumber(title, label, def) {
  const v = await info(title, `<label class="set-row"><span>${label}</span><input type="number" id="askNum" value="${def}" step="any"></label>`, [{ label: '취소', v: null }, { label: '확인', v: 'ok', cls: 'primary-btn' }]);
  if (v !== 'ok') return null; const n = parseFloat($('#askNum').value); return isFinite(n) ? n : null;
}

/* ---------- HOME ---------- */
function curSong() { return Lib.byId(sel.songId) || Lib.songs[Lib.songs.length - 1] || null; }
function renderHome() {
  const s = curSong();
  $('#homeSongTitle').textContent = s ? s.title : '음악을 추가해 주세요';
  $('#homeSongMeta').textContent = s ? (s.analysis ? `${fmtDur(s.analysis.duration)} · ${Math.round(Lib.bpm(s))} BPM · ${S.lanes}레인` : '선택 시 자동 분석') : '내 음악 파일로 채보를 자동 생성합니다';
  $$('#homeDiff button').forEach(b => b.classList.toggle('on', b.dataset.d === sel.diff));
  const r = s && Rec.get(s.id, sel.diff, S.lanes);
  $('#homeBest').innerHTML = s ? (r ? `최고 기록 <b>${r.score.toLocaleString()}</b> · ${r.rank} · ${r.acc.toFixed(2)}%${r.fc ? ' · FULL COMBO' : ''}` : `${DIFF_LABEL[sel.diff]} 기록 없음${s.analysis ? ' · Lv.' + Lib.level(s, sel.diff) : ''}`) : '';
}
$$('#homeDiff button').forEach(b => b.onclick = () => { sel.diff = b.dataset.d; saveSel(); renderHome(); });
$('#homeSong').onclick = () => show('select');
$('#btnSongs').onclick = () => show('select');
$('#btnPlay').onclick = async () => {
  const s = curSong(); if (!s) { show('select'); toast('먼저 음악 파일을 추가해 주세요'); return; }
  if (!S.calibrated && !S.syncAsked) { // first play: sound delay of the phone/earphones is unknown to the browser
    S.syncAsked = true; saveSettings();
    const v = await info('싱크 맞추기 (처음 한 번)', `<p class="hint" style="text-align:left">휴대폰과 이어폰마다 소리가 늦게 들리는 정도가 달라요. 특히 <b>블루투스 이어폰(에어팟 등)</b>은 0.1~0.3초 늦게 들려서, 맞추지 않으면 노트가 보컬보다 먼저 내려오는 것처럼 보여요.<br><br>메트로놈 소리에 맞춰 16번 탭하면 자동으로 맞춰집니다 (약 15초). 이어폰을 바꾸면 설정에서 다시 할 수 있어요.</p>`, [{ label: '그냥 시작', v: 'skip' }, { label: '지금 맞추기', v: 'cal', cls: 'primary-btn' }]);
    if (v === 'cal') { Calib.run(); return; }
  }
  startGame(s, sel.diff);
};
$('#btnEditor').onclick = () => { const s = curSong(); if (!s) { show('select'); toast('먼저 음악 파일을 추가해 주세요'); return; } Editor.open(s, sel.diff); };

/* ---------- SONG SELECT ---------- */
let previewId = null;
function renderSongs() {
  const L = $('#songList');
  if (!Lib.songs.length) { L.innerHTML = `<div class="empty"><b>아직 음악이 없어요</b><br>휴대폰에 있는 음악 파일(mp3, m4a, wav 등)을 추가하면<br>BPM·비트·멜로디를 분석해 3개 난이도 채보를 자동으로 만듭니다.</div>`; return; }
  L.innerHTML = Lib.songs.slice().reverse().map(s => {
    const an = s.analysis, on = s.id === sel.songId;
    const lv = d => an ? Lib.level(s, d) : '-';
    const best = DIFFS.map(d => Rec.get(s.id, d, S.lanes)).map(r => r ? r.rank : '');
    return `<div class="song ${on ? 'sel' : ''}" data-id="${s.id}">
      <h3>${esc(s.title)}</h3>
      <div class="meta">${s.kind === 'midi' ? `<span class="tag">MIDI</span><span>${esc(s.composer || '')}</span>` : ''}<span>⏱ ${an ? fmtDur(an.duration) : s.duration ? fmtDur(s.duration) : '--:--'}</span><span>♩ ${an ? Math.round(Lib.bpm(s)) + ' BPM' : '첫 선택 시 자동 분석'}</span>${s.license ? `<span>${esc(s.license)}</span>` : ''}${s.builtin && s.kind !== 'midi' ? '<span>기본 수록</span>' : ''}</div>
      <div class="lv"><span class="e">EASY<b>${lv('easy')}</b>${best[0]}</span><span class="n">NORMAL<b>${lv('normal')}</b>${best[1]}</span><span class="h">HARD<b>${lv('hard')}</b>${best[2]}</span></div>
      <div class="acts"><button class="pv ${previewId === s.id ? 'on' : ''}" data-a="pv">${previewId === s.id ? '■ 정지' : '♪ 미리 듣기'}</button><button data-a="rep">분석</button><button class="ly ${s.lyrics && s.lyrics.length ? 'on' : ''}" data-a="ly">가사${s.lyrics && s.lyrics.length ? ' ✓' : ''}</button>${s.builtin ? '' : '<button data-a="del">삭제</button>'}<button class="go" data-a="play">플레이</button></div>
    </div>`;
  }).join('');
}
$('#songList').addEventListener('click', async e => {
  const card = e.target.closest('.song'); if (!card) return;
  const s = Lib.byId(card.dataset.id), a = e.target.closest('[data-a]');
  sel.songId = s.id; saveSel();
  if (!a) { renderSongs(); return; }
  try {
    if (a.dataset.a === 'play') { show('home'); return; }
    if (a.dataset.a === 'pv') {
      if (previewId === s.id) { AE.stopPreview(); return; }
      AE.init(); await Lib.ensureAnalysis(s); const buf = await Lib.buffer(s);
      previewId = s.id; AE.preview(buf, s.analysis.previewStart || 0, () => { previewId = null; if (curScreen === 'select') renderSongs(); });
      renderSongs(); return;
    }
    if (a.dataset.a === 'rep') { AE.init(); await Lib.ensureAnalysis(s); showReport(s); return; }
    if (a.dataset.a === 'ly') { Lyrics.open(s); return; }
    if (a.dataset.a === 'del') {
      const ok = await info('음악 삭제', `<p class="hint">「${esc(s.title)}」와 편집한 채보를 삭제할까요?</p>`, [{ label: '취소', v: 0 }, { label: '삭제', v: 1, cls: 'ghost-btn danger' }]);
      if (ok) { await Lib.remove(s); if (sel.songId === s.id) sel.songId = null; renderSongs(); }
    }
  } catch (err) { hideLoading(); toast(err.message || String(err), 4000); }
  renderSongs();
});
async function onFile(e) {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  const s = await Lib.addFile(f);
  if (s) { sel.songId = s.id; saveSel(); renderSongs(); showReport(s, true); }
}
$('#fileInput').onchange = onFile; $('#fileInput2').onchange = onFile;

/* ---------- analysis report ---------- */
function showReport(s, fresh) {
  const an = s.analysis, lanes = S.lanes;
  const longT = an.onsets.filter(o => o.sustain >= 0.5).length;
  const secCol = { low: '#3a4a8a', mid: '#7a5cff', high: '#ff3fd8' };
  const secs = an.sections.map(x => `<i style="width:${((x.end - x.start) / an.duration * 100).toFixed(2)}%;background:${secCol[x.level]}" title="${x.level}"></i>`).join('');
  const ver = DIFFS.map(d => { const ch = Lib.chart(s, d, lanes), v = RSAnalysis.verifyChart(an, ch); const c = { tap: 0, hold: 0, stream: 0, chord: 0 }; ch.notes.forEach(n => { c[n.type]++; if (n.chord) c.chord++; }); return { d, v, c }; });
  const html = `<div class="report">
    ${fresh ? '<p style="color:#4dffa6">✓ 분석 완료 — 3개 난이도 채보가 생성되었습니다.</p>' : ''}
    <table>
      ${s.kind === 'midi' ? `<tr><td>원본</td><td>MIDI · ${esc(s.license || '')}</td></tr><tr><td>음표 수 / 트랙</td><td>${(Lib.buffers.get(s.id) || { mid: { notes: [], tracks: [] } }).mid.notes.length} / ${(Lib.buffers.get(s.id) || { mid: { tracks: [] } }).mid.tracks.length}</td></tr>` : ''}
      <tr><td>재생 시간</td><td>${fmtMs(an.duration)}</td></tr>
      <tr><td>음악 시작 / 종료</td><td>${an.musicStart.toFixed(2)}s / ${an.musicEnd.toFixed(2)}s</td></tr>
      <tr><td>BPM (${s.grid ? '수동' : '자동'})</td><td>${Lib.bpm(s).toFixed(2)}${s.grid ? '' : ' · 신뢰도 ' + Math.round(an.bpmConfidence * 100) + '%'}</td></tr>
      <tr><td>검출된 비트 / 마디 첫 박 위상</td><td>${Lib.beats(s).filter(b => b >= an.musicStart && b <= an.musicEnd).length} / ${an.downPhase + 1}번째 박</td></tr>
      <tr><td>검출된 타격(온셋)</td><td>${an.onsets.length}개</td></tr>
      <tr><td>강한 비트(저음 타격)</td><td>${an.onsets.filter(o => o.low > 0.6).length}개</td></tr>
      <tr><td>지속음(롱톤 후보)</td><td>${longT}개</td></tr>
      <tr><td>무음/휴지 구간</td><td>${an.silences.length}개</td></tr>
    </table>
    <h4>구간별 강도</h4>
    <div class="sec-bar">${secs}</div>
    <p><span style="color:#7d8cff">■</span> 잔잔 <span style="color:#a48bff">■</span> 보통 <span style="color:#ff3fd8">■</span> 고조 — ${an.sections.length}개 구간</p>
    <h4>채보 검증 (${lanes}레인)</h4>
    <table>${ver.map(({ d, v, c }) => `<tr><td>${DIFF_LABEL[d]} · ${v.noteCount}노트 · ${v.nps.toFixed(1)}/s<br><small style="color:#8c8fb3">롱 ${c.hold} · 연속 ${c.stream} · 동시 ${c.chord}</small></td><td>±20ms ${Math.round(v.within20 * 100)}%<br><small>무음 구간 노트 ${v.notesInSilence}</small></td></tr>`).join('')}</table>
    <p>검증 방식: 생성된 모든 노트 시각이 실제 오디오에서 검출된 타격 시점과 얼마나 가까운지 측정합니다. 박자 격자(비트 트래킹) 위의 타격만 노트로 사용하므로 리듬과 어긋난 노트는 만들지 않습니다.</p>
    <h4>분석 방식과 한계</h4>
    <p>브라우저 안에서 직접 FFT 스펙트럼을 계산해 대역별(저/중/고음) 스펙트럴 플럭스로 타격을 찾고, 자기상관으로 BPM을 구한 뒤 동적 계획법 비트 트래킹으로 박자를 맞춥니다. 멜로디는 주요 주파수 피크의 높낮이로 근사해 레인 이동에 반영하고, 같은 음높이가 지속되는 구간을 롱노트로 만듭니다.</p>
    <p>한계: 악기·보컬 분리는 하지 않으므로 복잡한 곡에서는 멜로디 추적이 부정확할 수 있고, BPM이 절반/두 배로 잡히거나 템포가 바뀌는 곡은 격자가 어긋날 수 있습니다. 이 경우 <b>노트 편집</b>에서 BPM ×2/÷2, 수동 BPM, 노트 수정, 전체 이동으로 보정하세요. 기기별 출력 지연은 설정의 <b>탭 자동 보정</b>으로 맞춥니다.</p>
  </div>`;
  info('분석 리포트 — ' + s.title, html, fresh ? [{ label: '편집하기', v: 'ed' }, { label: '플레이', v: 'play', cls: 'primary-btn' }] : null)
    .then(v => { if (v === 'play') show('home'); if (v === 'ed') Editor.open(s, sel.diff); });
}

/* ---------- SETTINGS ---------- */
function bindSettings() {
  $$('[data-s]').forEach(el => {
    const k = el.dataset.s, out = el.parentElement.querySelector('output');
    const sync = () => { if (el.type === 'checkbox') el.checked = !!S[k]; else el.value = S[k]; if (out) out.textContent = k === 'offset' ? (S[k] > 0 ? '+' : '') + S[k] : k === 'speed' ? Number(S[k]).toFixed(1) : S[k]; };
    sync(); el._sync = sync;
    el.oninput = el.onchange = () => {
      S[k] = el.type === 'checkbox' ? el.checked : (el.type === 'range' || el.type === 'number' || (el.tagName === 'SELECT' && isFinite(+el.value))) ? Number(el.value) : el.value;
      if (k.startsWith('w')) normalizeWindows();
      sync(); saveSettings(); AE.applyVol(); if (k === 'lanes' || k === 'chartMode') Lib.gen.clear();
    };
  });
}
function normalizeWindows() { S.wPerfect = clamp(S.wPerfect || 50, 10, 150); S.wGreat = Math.max(S.wPerfect + 5, S.wGreat || 100); S.wGood = Math.max(S.wGreat + 5, S.wGood || 150); S.wBad = Math.max(S.wGood + 5, S.wBad || 200); }
const refreshSettingsUI = () => $$('[data-s]').forEach(el => el._sync && el._sync());
$('#btnSettings').onclick = () => { refreshSettingsUI(); renderSoundUI(); openModal('settingsModal'); };
$('#settingsModal [data-close]').addEventListener('click', () => { if (curScreen === 'home') renderHome(); });
$('#btnJudgeReset').onclick = () => { Object.assign(S, { wPerfect: 50, wGreat: 100, wGood: 150, wBad: 200 }); saveSettings(); refreshSettingsUI(); toast('판정 범위를 기본값으로 되돌렸습니다'); };
$('#btnClearRecords').onclick = async () => { const ok = await info('기록 초기화', '<p class="hint">모든 최고 기록을 삭제할까요?</p>', [{ label: '취소', v: 0 }, { label: '삭제', v: 1, cls: 'ghost-btn danger' }]); if (ok) { Rec.clear(); toast('기록을 초기화했습니다'); } openModal('settingsModal'); };

/* ---------- Sound (SoundFont / MIDI) settings ---------- */
function renderSoundUI() {
  const sel = $('#instSelect');
  if (sel) { const cur = keySoundValue(); sel.innerHTML = KEY_SOUNDS.map(k => `<option value="${k.v}" ${k.v === cur ? 'selected' : ''}>${k.label}</option>`).join(''); }
  const st = $('#sfStatus'); if (!st) return;
  const usesSf = S.hitSound === 'sf';
  st.innerHTML = SFM.fonts.map(f => `<div class="sf-row"><b>${esc(f.name)}</b><small>${f.state === 'ready' ? `✓ 준비됨 · 악기 ${f.font.presets.length}개 · ${(f.size / 1048576).toFixed(1)}MB` : f.state === 'loading' ? `불러오는 중 ${Math.round(f.p * 100)}%` : f.state === 'error' ? `✕ 불러오기 실패: ${esc(f.err || '')}` : usesSf ? '플레이를 시작할 때 불러옵니다' : '현악기를 고르면 불러옵니다 (신디사이저는 필요 없음)'} · ${esc(f.license)}</small></div>`).join('');
}
$('#instSelect').onchange = async e => {
  const v = e.target.value;
  if (v.startsWith('sf:')) { S.hitSound = 'sf'; S.keyInst = v.slice(3); } else S.hitSound = v;
  saveSettings(); renderSoundUI();
  if (S.hitSound === 'sf') { AE.init(); SFM.ensure(false); }
};
$('#btnSfTest').onclick = async () => {
  AE.init();
  const t = AE.ctx.currentTime + 0.05, seq = [60, 64, 67, 72];
  if (S.hitSound === 'synth') { seq.forEach((k, i) => AE.synth(k, 1, false, t + i * 0.28)); seq.forEach(k => AE.synth(k, 0.8, false, t + 1.25)); toast('테스트: 신디사이저 — 도미솔도 + 화음'); return; }
  if (S.hitSound !== 'sf') { AE.tick(t, 0.8); toast('테스트: ' + (S.hitSound === 'tick' ? '클릭' : '소리 끔')); return; }
  if (!SFM.ready().length) { closeModal('settingsModal'); await SFM.ensure(true); openModal('settingsModal'); renderSoundUI(); }
  const pr = SFM.keyPreset(null); if (!pr) { toast('현악기 음원을 불러오지 못했습니다'); return; }
  seq.forEach((k, i) => AE.sfNote(pr, k, 100, t + i * 0.3).release(t + i * 0.3 + 0.28));
  seq.forEach(k => AE.sfNote(pr, k, 90, t + 1.35).release(t + 2.8));
  toast('테스트: ' + (KEY_SOUNDS.find(k => k.v === keySoundValue()) || {}).label + ' — 도미솔도 + 화음');
};
function showCredits() {
  info('음원 정보 · 라이선스', `<div class="report"><h4>현악기 가상악기 (SoundFont)</h4>
    <p>FluidR3_GM © 2000-2002, 2008 Frank Wen — MIT 라이선스. 바이올린·비올라·첼로·콘트라베이스·현악 합주·트레몰로·피치카토 악기만 추출하고 샘플레이트를 낮췄습니다(음정 유지). 전문은 assets/licenses/SOUNDFONT_LICENSES.md.</p>
    <h4>신디사이저</h4><p>Web Audio로 실시간 합성하는 소리입니다 (외부 음원 없음).</p></div>`);
}
$('#btnCredits').onclick = () => { closeModal('settingsModal'); showCredits(); };

/* ---------- Calibration (tap to metronome) ---------- */
const Calib = {
  run() {
    const ctx = AE.init(); closeModal('settingsModal'); openModal('calibModal');
    const N = 16, P = 0.6, t0 = ctx.currentTime + 1.0, taps = [];
    for (let i = 0; i < N + 4; i++) AE.tick(t0 + i * P, i % 4 === 0 ? 1 : 0.6);
    const pad = $('#calibPad'), cnt = $('#calibCount');
    cnt.textContent = '0/' + N; $('#calibText').textContent = '첫 4박은 듣기만 하고, 5번째 박부터 소리에 맞춰 원을 탭하세요.';
    const end = () => { pad.onpointerdown = null; };
    pad.onpointerdown = e => {
      e.preventDefault();
      pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 80);
      const ts = Math.abs(e.timeStamp - performance.now()) < 500 ? e.timeStamp : performance.now();
      const heard = AE.heardTime(ts), k = Math.round((heard - t0) / P);
      if (k < 4 || k >= N + 4) return;
      taps.push(heard - (t0 + k * P)); cnt.textContent = taps.length + '/' + N;
      if (taps.length >= N) {
        end(); taps.sort((a, b) => a - b);
        const core = taps.slice(3, taps.length - 3), m = core.reduce((a, b) => a + b, 0) / core.length;
        S.offset = clamp(Math.round(m * 1000), -200, 600); S.calibrated = true; saveSettings();
        cnt.textContent = (S.offset > 0 ? '+' : '') + S.offset + 'ms';
        $('#calibText').textContent = '보정 완료! 오프셋이 ' + S.offset + 'ms로 설정되었습니다.';
      }
    };
    $('#calibClose').onclick = () => { end(); closeModal('calibModal'); refreshSettingsUI(); if (curScreen !== 'home') openModal('settingsModal'); else renderHome(); };
  }
};
$('#btnCalib').onclick = () => Calib.run();

/* =================== GAME ENGINE =================== */
const JUDGE = { PERFECT: 0, GREAT: 1, GOOD: 2, BAD: 3, MISS: 4 };
const J_NAME = ['PERFECT', 'GREAT', 'GOOD', 'BAD', 'MISS'];
const J_COL = ['#ffd84a', '#3ef0ff', '#4dffa6', '#b48cff', '#ff4d6d'];
const J_W = [1, 0.7, 0.4, 0.1, 0];
const cv = $('#gc'), cx = cv.getContext('2d', { alpha: false, desynchronized: true });
const G = {
  state: 'idle', song: null, an: null, chart: null, diff: 'normal', lanes: 4, notes: [], laneQ: [], laneI: [], drawI: 0,
  ctxStart: 0, pausePos: 0, cdEnd: 0, buf: null, test: null, total: 0, beats: [],
  st: null, pressed: [], ptr: new Map(), laneFlash: [], fx: { parts: [], rings: [], judge: null, comboT: 0 },
  clk: { ap: 0, as: 0, ok: false }, geo: {}, sprites: {}, raf: 0, stars: [], endShown: false, wake: null, lastNow: 0
};
const winS = () => ({ p: S.wPerfect / 1000, g: S.wGreat / 1000, gd: S.wGood / 1000, b: S.wBad / 1000 });

function resizeGame() {
  resetScroll();
  const dpr = S.hiDpi ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const W = cv.clientWidth || innerWidth, H = cv.clientHeight || innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = G.lanes, fw = Math.min(W * 0.97, H * 0.62, L * 120);
  const g = G.geo = { W, H, dpr, L, fw, left: (W - fw) / 2, lw: fw / L, judgeY: H * 0.83, topY: -20 };
  g.noteH = clamp(g.lw * 0.24, 12, 24);
  const pb = $('#btnPause').getBoundingClientRect(); g.safeT = Math.max(0, pb.top - 34);
  buildSprites();
  G.stars = Array.from({ length: 40 }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random() }));
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function buildSprites() {
  const g = G.geo, dpr = g.dpr, w = g.lw * 0.88, h = g.noteH, pad = 12;
  const mk = (c1, c2, kind) => {
    const can = document.createElement('canvas'); can.width = Math.ceil((w + pad * 2) * dpr); can.height = Math.ceil((h + pad * 2) * dpr);
    const c = can.getContext('2d'); c.scale(dpr, dpr);
    c.shadowColor = c1; c.shadowBlur = 12;
    const gr = c.createLinearGradient(0, pad, 0, pad + h); gr.addColorStop(0, c2); gr.addColorStop(0.5, c1); gr.addColorStop(1, c1);
    c.fillStyle = gr; roundRect(c, pad, pad, w, h, Math.min(8, h / 2)); c.fill();
    c.shadowBlur = 0; c.fillStyle = 'rgba(255,255,255,.85)'; roundRect(c, pad + 4, pad + 2.5, w - 8, Math.max(2, h * 0.18), 2); c.fill();
    if (kind === 'stream') { c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 2; const cx0 = pad + w / 2, cy0 = pad + h / 2; for (const dx of [-h * 0.55, h * 0.55]) { c.beginPath(); c.moveTo(cx0 + dx - h * 0.3, cy0 + h * 0.15); c.lineTo(cx0 + dx, cy0 - h * 0.2); c.lineTo(cx0 + dx + h * 0.3, cy0 + h * 0.15); c.stroke(); } }
    if (kind === 'hold') { c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.arc(pad + w / 2, pad + h / 2, h * 0.2, 0, 7); c.fill(); }
    if (kind === 'chord') { c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = 1.5; roundRect(c, pad + 1, pad + 1, w - 2, h - 2, Math.min(7, h / 2)); c.stroke(); }
    return { can, w: w + pad * 2, h: h + pad * 2 };
  };
  G.sprites = { tap: mk('#2fd9ff', '#e9fdff', 'tap'), stream: mk('#ff3fd8', '#ffd6f6', 'stream'), chord: mk('#ffc21f', '#fff6cf', 'chord'), hold: mk('#2dff9a', '#dcffee', 'hold'), dead: mk('#555a70', '#8a8fa6', 'tap') };
}

async function startGame(song, diff, opts) {
  opts = opts || {};
  try {
    AE.init();
    await Lib.ensureAnalysis(song);
    const buf = await Lib.buffer(song);
    if (S.hitSound === 'sf') { const ok = await SFM.ensure(true); if (!ok) toast('현악기 음원을 불러오지 못해 신디사이저로 대체합니다', 3500); }
    G.song = song; G.an = song.analysis; G.diff = diff; G.buf = buf; G.test = opts.test || null;
    G.lanes = opts.chart ? opts.chart.lanes : S.lanes;
    G.chart = opts.chart || Lib.chart(song, diff, G.lanes);
    G.beats = Lib.beats(song);
    G.lyrics = S.showLyrics ? await Lyrics.forSong(song) : null;
    show('game');
    resizeGame();
    resetRun(opts.startAt || 0);
    requestWake();
  } catch (e) { hideLoading(); console.error(e); toast(e.message || '시작할 수 없습니다', 4000); }
}
/* ---- melody pitch for hit sounds: the music's dominant pitch right after the note, snapped to a semitone ---- */
function pitchAt(an, t, prev) {
  if (an.chords && an.chords.length) return RSAnalysis.keyPitchAt(an, t, prev);
  if (an.melody) return RSAnalysis.melodyAt(an, t, prev);
  return null;
}
function midiPitchAt(an, t) {
  const o = an.onsets; if (!o.length) return null;
  let lo = 0, hi = o.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (o[m].t <= t + 0.05) lo = m; else hi = m - 1; }
  return o[lo].midi;
}
function assignPitches(an, notes) {
  if (an.fromMidi) { let last = 60; for (const n of notes) { if (n.midi == null) { const m = midiPitchAt(an, n.t); n.midi = m == null ? last : m; } last = n.midi; } return; }
  let last = 69;
  const byT = new Map();
  for (const n of notes) {
    n._given = n.midi != null;                  // melody charts carry the sung note
    if (!n._given) { const m = pitchAt(an, n.t, last); n.midi = m == null ? last : m; }
    last = n.midi;
    const k = Math.round(n.t * 1000); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(n);
  }
  for (const grp of byT.values()) if (grp.length > 1 && grp.some(n => !n._given)) {
    grp.sort((a, b) => a.lane - b.lane); const ch = RSAnalysis.chordAt(an, grp[0].t); let k = grp[0].midi;
    grp.forEach((n, i) => { if (i === 0) return; if (ch) { do { k++; } while (!ch.pcs.includes(k % 12)); n.midi = k; } else n.midi = grp[0].midi + [0, 7, 12, 16][i % 4]; }); // simultaneous notes: next tones of the current chord
  }
}
function hitSound(n, j) {
  if (S.hitSound === 'off' || S.sfxVol <= 0) return null;
  if (S.hitSound === 'tick') { AE.tick(0, 0.7); return null; }
  const vf = [1, 0.85, 0.7, 0.5][j] || 0.5;
  if (S.hitSound === 'sf') {
    if (G.buf && G.buf.isMidi && S.midiMode === 'auto') return null; // accompaniment already plays every note
    const pr = SFM.keyPreset(n);
    if (pr) {
      const v = AE.sfNote(pr, n.midi || 60, (n.vel || 100) * vf + 8, 0);
      if (n.type !== 'hold') v.release(AE.ctx.currentTime + clamp(n.ndur || 0.45, 0.12, 2.5));
      return v;
    }
  }
  return AE.synth(n.midi || 69, vf, n.type === 'hold');
}
function resetRun(startAt) {
  AE.stop();
  const notes = G.chart.notes.map(n => Object.assign({}, n, { lane: Math.min(n.lane, G.lanes - 1), hj: -1, tj: -1, holding: false, pid: null, voice: null, skip: n.t < startAt - 0.001 }));
  notes.sort((a, b) => a.t - b.t);
  assignPitches(G.an, notes); AE.stopVoices();
  // MIDI songs: the notes you play are removed from the accompaniment, so the melody is yours
  if (G.buf.isMidi) G.buf.excl = S.midiMode === 'play' ? new Set(notes.filter(n => !n.skip).flatMap(n => n.ids || [])) : null;
  G.notes = notes; G.laneQ = Array.from({ length: G.lanes }, () => []); G.laneI = new Array(G.lanes).fill(0);
  notes.forEach((n, i) => { if (!n.skip) G.laneQ[n.lane].push(n); });
  G.total = notes.reduce((s, n) => s + (n.skip ? 0 : n.type === 'hold' ? 2 : 1), 0) || 1;
  G.st = { cnt: [0, 0, 0, 0, 0], combo: 0, maxCombo: 0, sumW: 0, fast: 0, slow: 0, done: 0 };
  G.pressed = new Array(G.lanes).fill(0); G.ptr.clear(); G.laneFlash = new Array(G.lanes).fill(-9);
  G.fx = { parts: [], rings: [], judge: null, comboT: -9 }; G.drawI = 0; G.endShown = false;
  $('#btnSkip').classList.add('hidden');
  const travel = travelTime();
  const first = notes.find(n => !n.skip);
  const lead = Math.max(1.6, first ? travel + 0.6 - (first.t - startAt) : 1.6);
  G.startPos = startAt;
  const c = AE.ctx;
  G.ctxStart = AE.play(G.buf, startAt, c.currentTime + lead, null);
  G.clk.ok = false; updateClock(performance.now()); // clock valid immediately (input can arrive before the first frame)
  G.state = 'play';
  cancelAnimationFrame(G.raf); G.raf = requestAnimationFrame(frame);
}
const travelTime = () => 3.0 - S.speed * 0.24;
function rawSong(perf) { return AE.heardTime(perf) - G.ctxStart - S.offset / 1000; }
function songAt(perf) { return G.clk.as + (perf - G.clk.ap) / 1000; }
function updateClock(perf) {
  const raw = rawSong(perf), k = G.clk;
  if (!k.ok) { k.ap = perf; k.as = raw; k.ok = true; return raw; }
  const pred = k.as + (perf - k.ap) / 1000, err = raw - pred;
  k.as = Math.abs(err) > 0.04 ? raw : pred + err * 0.1; k.ap = perf;
  return k.as;
}

/* ----- judgement ----- */
function addJudge(j, n, dt, lane) {
  const st = G.st; st.cnt[j]++; st.sumW += J_W[j]; st.done++;
  if (j === JUDGE.MISS) st.combo = 0;
  else { st.combo++; if (st.combo > st.maxCombo) st.maxCombo = st.combo; G.fx.comboT = performance.now(); }
  let fs = '';
  if (dt != null && j !== JUDGE.PERFECT && j !== JUDGE.MISS) { if (dt < 0) { st.fast++; fs = 'FAST'; } else { st.slow++; fs = 'SLOW'; } }
  G.fx.judge = { j, t0: performance.now(), fs };
  if (j < JUDGE.MISS) hitFx(lane, j);
}
function judgeOf(adt) { const w = winS(); return adt <= w.p ? 0 : adt <= w.g ? 1 : adt <= w.gd ? 2 : adt <= w.b ? 3 : 4; }
function laneHead(l) { const q = G.laneQ[l]; let i = G.laneI[l]; while (i < q.length && q[i].hj >= 0 && !q[i].holding) i++; G.laneI[l] = i; return q[i]; }
function pressLane(l, t, pid) {
  G.pressed[l]++; G.laneFlash[l] = performance.now();
  const w = winS(); const q = G.laneQ[l];
  for (let i = G.laneI[l]; i < q.length; i++) {
    const n = q[i];
    if (n.hj >= 0) continue;
    const dt = t - n.t;
    if (dt > w.b) continue; // already late (will be auto-missed)
    if (dt < -w.b) break;    // too early: ignore tap
    const j = judgeOf(Math.abs(dt));
    n.hj = j; addJudge(j, n, dt, l);
    const voice = j < JUDGE.MISS ? hitSound(n, j) : null;
    if (n.type === 'hold') { if (j < JUDGE.MISS) { n.holding = true; n.pid = pid; n.voice = voice; } else if (voice) voice.release(); else { n.tj = JUDGE.MISS; addJudge(JUDGE.MISS, n, null, l); } }
    return;
  }
}
function releasePointer(pid, t) {
  const l = G.ptr.get(pid); if (l == null) return;
  G.ptr.delete(pid); G.pressed[l] = Math.max(0, G.pressed[l] - 1);
  for (const n of G.laneQ[l]) if (n.holding && n.pid === pid) {
    const w = winS(); n.holding = false; if (n.voice) n.voice.release();
    const early = n.end - t;
    const j = early <= w.g ? JUDGE.PERFECT : early <= w.gd ? JUDGE.GREAT : early <= w.b ? JUDGE.GOOD : JUDGE.MISS;
    n.tj = j; addJudge(j, n, null, l);
  }
}
function laneFromX(x) { const g = G.geo; return clamp(Math.floor((x - g.left) / g.lw), 0, G.lanes - 1); }
const evTime = e => (e.timeStamp > 0 && Math.abs(e.timeStamp - performance.now()) < 500) ? e.timeStamp : performance.now();
cv.addEventListener('pointerdown', e => {
  e.preventDefault();
  if (G.state !== 'play') return;
  try { cv.setPointerCapture(e.pointerId); } catch (_) { }
  const r = cv.getBoundingClientRect(), l = laneFromX(e.clientX - r.left);
  G.ptr.set(e.pointerId, l);
  pressLane(l, songAt(evTime(e)), e.pointerId);
}, { passive: false });
const onUp = e => { if (G.state === 'play') releasePointer(e.pointerId, songAt(evTime(e))); else { const l = G.ptr.get(e.pointerId); if (l != null) { G.ptr.delete(e.pointerId); G.pressed[l] = Math.max(0, G.pressed[l] - 1); } } };
cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp); cv.addEventListener('lostpointercapture', onUp);
cv.addEventListener('contextmenu', e => e.preventDefault());
// keyboard support for desktop testing: D F J K (and more for more lanes)
const KEYMAP = { 3: 'fjk', 4: 'dfjk', 5: 'dfjkl', 6: 'sdfjkl', 9: 'asdfghjkl' };
addEventListener('keydown', e => {
  if (curScreen !== 'game') return;
  if (e.key === 'Escape') { if (G.state === 'play') pauseGame(); return; }
  if (e.repeat || G.state !== 'play') return;
  const l = (KEYMAP[G.lanes] || '').indexOf(e.key.toLowerCase()); if (l < 0) return;
  G.ptr.set('k' + e.key, l); pressLane(l, songAt(evTime(e)), 'k' + e.key);
});
addEventListener('keyup', e => { if (curScreen === 'game' && G.ptr.has('k' + e.key)) releasePointer('k' + e.key, G.state === 'play' ? songAt(evTime(e)) : 0); });

/* ----- effects ----- */
function hitFx(l, j) {
  const g = G.geo, x = g.left + (l + 0.5) * g.lw, y = g.judgeY, col = J_COL[j];
  const n = j === 0 ? 16 : j === 1 ? 10 : 5;
  const P = G.fx.parts;
  for (let i = 0; i < n && P.length < 260; i++) {
    const a = -Math.PI * Math.random(), sp = 120 + Math.random() * (j === 0 ? 420 : 260);
    P.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.35 + Math.random() * 0.35, col: j === 0 && i % 3 === 0 ? '#ffffff' : col, sz: 1.5 + Math.random() * (j === 0 ? 3.5 : 2.5) });
  }
  G.fx.rings.push({ x, y, t0: performance.now(), col, big: j === 0 });
  if (G.fx.rings.length > 30) G.fx.rings.shift();
}

/* ----- main loop ----- */
function frame(perf) {
  G.raf = requestAnimationFrame(frame);
  perf = performance.now();
  let now;
  if (G.state === 'play') now = updateClock(perf);
  else if (G.state === 'countdown') {
    const left = G.cdEnd - perf; now = G.pausePos;
    const n = Math.ceil(left / 1000); $('#countdown').textContent = n > 0 ? n : '';
    if (left <= 0) { G.state = 'play'; $('#countdown').classList.add('hidden'); G.clk.ok = false; now = updateClock(perf); }
  } else now = G.pausePos;
  if (G.state === 'play') logic(now);
  render(now, perf);
  G.lastNow = now;
}
function logic(now) {
  const w = winS();
  for (let l = 0; l < G.lanes; l++) {
    const q = G.laneQ[l];
    for (let i = G.laneI[l]; i < q.length; i++) {
      const n = q[i];
      if (n.t - now > w.b) break;
      if (n.hj < 0 && now - n.t > w.b) { n.hj = JUDGE.MISS; addJudge(JUDGE.MISS, n, null, l); if (n.type === 'hold') { n.tj = JUDGE.MISS; addJudge(JUDGE.MISS, n, null, l); } }
      if (n.holding && now >= n.end) { n.holding = false; if (n.voice) n.voice.release(); n.tj = JUDGE.PERFECT; addJudge(JUDGE.PERFECT, n, null, l); }
      else if (n.holding && Math.random() < 0.25) hitFxHold(l);
    }
    laneHead(l);
  }
  const allDone = G.st.done >= G.total;
  const dur = G.buf.duration;
  if (allDone && !G.endShown && dur - now > 2.5) { G.endShown = true; $('#btnSkip').classList.remove('hidden'); }
  if (now >= dur + 0.3 || (allDone && G.test && now > lastNoteTime() + 1)) finishGame();
}
function hitFxHold(l) { const g = G.geo, P = G.fx.parts; if (P.length > 240) return; P.push({ x: g.left + (l + 0.2 + Math.random() * 0.6) * g.lw, y: g.judgeY, vx: (Math.random() - 0.5) * 60, vy: -150 - Math.random() * 200, life: 0, max: 0.4, col: '#4dffa6', sz: 2 }); }
const lastNoteTime = () => G.notes.reduce((m, n) => Math.max(m, n.end || n.t), 0);

function render(now, perf) {
  const g = G.geo, c = cx, W = g.W, H = g.H, L = G.lanes, travel = travelTime();
  const yOf = t => g.judgeY - (t - now) / travel * (g.judgeY - g.topY);
  // beat pulse
  let pulse = 0, down = false, energy = 0.5;
  if (G.beats.length) {
    let lo = 0, hi = G.beats.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (G.beats[m] <= now) lo = m; else hi = m - 1; }
    const b = G.beats[lo]; if (b <= now) { pulse = Math.exp(-(now - b) * 7); down = ((lo - G.an.downPhase) % 4 + 4) % 4 === 0 && !G.song.grid; }
    const ei = Math.floor(now / 0.05); energy = G.an.energy[clamp(ei, 0, G.an.energy.length - 1)] || 0;
  }
  if (now < G.an.musicStart || now > G.an.musicEnd) pulse = 0;
  // background
  c.fillStyle = '#05040b'; c.fillRect(0, 0, W, H);
  if (S.bgFx) {
    const amp = (down ? 1 : 0.55) * pulse * (0.4 + energy * 0.6);
    const gr = c.createRadialGradient(W / 2, g.judgeY, 10, W / 2, g.judgeY, H * 0.9);
    gr.addColorStop(0, `rgba(120,60,255,${0.18 + amp * 0.25})`); gr.addColorStop(1, 'rgba(5,4,11,0)');
    c.fillStyle = gr; c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(255,255,255,.5)';
    const sp = 30 + energy * 160;
    for (const s of G.stars) { s.y += sp * (0.3 + s.z) / 60; if (s.y > H) { s.y = 0; s.x = Math.random() * W; } c.globalAlpha = 0.15 + s.z * 0.4; c.fillRect(s.x, s.y, 1 + s.z, 1 + s.z * 2); }
    c.globalAlpha = 1;
    // side neon bars reacting to beat
    const sideA = 0.15 + amp * 0.7;
    for (const sx of [g.left - 3, g.left + g.fw + 1]) { const sg = c.createLinearGradient(0, 0, 0, H); sg.addColorStop(0, 'rgba(62,240,255,0)'); sg.addColorStop(0.75, `rgba(62,240,255,${sideA})`); sg.addColorStop(1, `rgba(255,63,216,${sideA})`); c.fillStyle = sg; c.fillRect(sx, 0, 2, H); }
  }
  // lanes
  c.fillStyle = 'rgba(16,14,34,.82)'; c.fillRect(g.left, 0, g.fw, H);
  for (let l = 0; l < L; l++) {
    const x = g.left + l * g.lw;
    if (l % 2 === 1) { c.fillStyle = 'rgba(255,255,255,.022)'; c.fillRect(x, 0, g.lw, H); }
    const fl = clamp(1 - (perf - G.laneFlash[l]) / 260, 0, 1), held = G.pressed[l] > 0;
    if (held || fl > 0) {
      const a = held ? 0.32 : fl * 0.3, lg = c.createLinearGradient(0, g.judgeY, 0, g.judgeY - H * 0.45);
      lg.addColorStop(0, `rgba(62,240,255,${a})`); lg.addColorStop(1, 'rgba(62,240,255,0)');
      c.fillStyle = lg; c.fillRect(x, g.judgeY - H * 0.45, g.lw, H * 0.45);
    }
    if (l > 0) { c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(x - 0.5, 0, 1, H); }
  }
  // bar lines (faint) to help read rhythm
  if (G.beats.length) {
    c.fillStyle = 'rgba(255,255,255,.07)';
    const dp = G.song.grid ? 0 : G.an.downPhase;
    for (let k = 0; k < G.beats.length; k++) { const b = G.beats[k]; if (b < now - 0.2) continue; if (b > now + travel) break; if (((k - dp) % 4 + 4) % 4) continue; if (b < G.an.musicStart || b > G.an.musicEnd) continue; c.fillRect(g.left, yOf(b), g.fw, 1); }
  }
  // notes
  const N = G.notes, sp = G.sprites;
  while (G.drawI < N.length && (N[G.drawI].skip || ((N[G.drawI].end || N[G.drawI].t) < now - 0.4 && !N[G.drawI].holding))) G.drawI++;
  const nw = g.lw * 0.88;
  // hold bodies first
  for (let i = G.drawI; i < N.length; i++) {
    const n = N[i]; if (n.t > now + travel + 0.1) break;
    if (n.type !== 'hold' || n.skip || n.tj >= 0) continue;
    const x = g.left + n.lane * g.lw + g.lw / 2;
    const y1 = n.holding ? g.judgeY : yOf(n.t), y2 = Math.max(-10, yOf(n.end));
    if (y1 <= y2) continue;
    const dead = n.hj === JUDGE.MISS || (!n.holding && n.hj >= 0);
    const bw = nw * 0.5;
    const bg = c.createLinearGradient(0, y2, 0, y1);
    bg.addColorStop(0, dead ? 'rgba(90,90,110,.3)' : 'rgba(45,255,154,.18)'); bg.addColorStop(1, dead ? 'rgba(90,90,110,.4)' : n.holding ? 'rgba(45,255,154,.6)' : 'rgba(45,255,154,.38)');
    c.fillStyle = bg; c.fillRect(x - bw / 2, y2, bw, y1 - y2);
    c.fillStyle = dead ? 'rgba(130,130,150,.6)' : 'rgba(160,255,210,.85)'; c.fillRect(x - bw / 2, y2, 2, y1 - y2); c.fillRect(x + bw / 2 - 2, y2, 2, y1 - y2);
    // tail cap
    const ts = dead ? sp.dead : sp.hold; c.globalAlpha = 0.75; c.drawImage(ts.can, x - ts.w / 2, y2 - ts.h / 2, ts.w, ts.h); c.globalAlpha = 1;
  }
  // chord connectors
  let prevChord = null;
  for (let i = G.drawI; i < N.length; i++) {
    const n = N[i]; if (n.t > now + travel + 0.1) break;
    if (n.skip || n.hj >= 0 || !n.chord) { continue; }
    if (prevChord && Math.abs(prevChord.t - n.t) < 0.003) { const y = yOf(n.t); c.fillStyle = 'rgba(255,216,74,.35)'; const x1 = g.left + (prevChord.lane + 0.5) * g.lw, x2 = g.left + (n.lane + 0.5) * g.lw; c.fillRect(Math.min(x1, x2), y - 1.5, Math.abs(x2 - x1), 3); }
    prevChord = n;
  }
  for (let i = G.drawI; i < N.length; i++) {
    const n = N[i]; if (n.t > now + travel + 0.1) break;
    if (n.skip) continue;
    if (n.hj >= 0 && !(n.type === 'hold' && n.holding)) continue;
    const x = g.left + n.lane * g.lw + g.lw / 2;
    const y = n.holding ? g.judgeY : yOf(n.t);
    if (y < -30) continue;
    const s = n.type === 'hold' ? sp.hold : n.type === 'stream' ? sp.stream : n.chord ? sp.chord : sp.tap;
    c.drawImage(s.can, x - s.w / 2, y - s.h / 2, s.w, s.h);
  }
  // judge line + pads
  const jl = c.createLinearGradient(g.left, 0, g.left + g.fw, 0);
  jl.addColorStop(0, '#ff3fd8'); jl.addColorStop(0.5, '#ffffff'); jl.addColorStop(1, '#3ef0ff');
  c.fillStyle = 'rgba(62,240,255,.12)'; c.fillRect(g.left, g.judgeY - 10, g.fw, 20);
  c.fillStyle = jl; c.fillRect(g.left, g.judgeY - 2, g.fw, 4);
  c.fillStyle = 'rgba(8,7,20,.9)'; c.fillRect(g.left, g.judgeY + 12, g.fw, H - g.judgeY);
  for (let l = 0; l < L; l++) {
    const x = g.left + l * g.lw, on = G.pressed[l] > 0;
    c.fillStyle = on ? 'rgba(62,240,255,.35)' : 'rgba(255,255,255,.05)';
    roundRect(c, x + 4, g.judgeY + 18, g.lw - 8, Math.min(70, H - g.judgeY - 30), 10); c.fill();
    if (on) { c.strokeStyle = 'rgba(62,240,255,.9)'; c.lineWidth = 1.5; c.stroke(); }
  }
  // rings & particles
  const dt = Math.min(0.05, (perf - (G._lp || perf)) / 1000); G._lp = perf;
  G.fx.rings = G.fx.rings.filter(r => {
    const a = (perf - r.t0) / (r.big ? 420 : 300); if (a >= 1) return false;
    c.strokeStyle = r.col; c.globalAlpha = 1 - a; c.lineWidth = r.big ? 4 * (1 - a) + 1 : 2;
    c.beginPath(); c.ellipse(r.x, r.y, g.lw * (0.3 + a * (r.big ? 0.9 : 0.6)), g.lw * (0.12 + a * (r.big ? 0.4 : 0.25)), 0, 0, 7); c.stroke();
    if (r.big && a < 0.5) { c.globalAlpha = (0.5 - a) * 1.4; c.fillStyle = '#fff6cf'; c.fillRect(r.x - g.lw * 0.45, r.y - 3, g.lw * 0.9, 6); }
    c.globalAlpha = 1; return true;
  });
  const P = G.fx.parts;
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i]; p.life += dt; if (p.life >= p.max) { P[i] = P[P.length - 1]; P.pop(); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 600 * dt;
    c.globalAlpha = 1 - p.life / p.max; c.fillStyle = p.col; c.fillRect(p.x - p.sz / 2, p.y - p.sz / 2, p.sz, p.sz);
  }
  c.globalAlpha = 1;
  // top fade so incoming notes never fight with the HUD (taller when lyrics are shown)
  const fadeH = G.lyrics && G.lyrics.length ? 165 : 90;
  const tf = c.createLinearGradient(0, 0, 0, fadeH); tf.addColorStop(0, 'rgba(5,4,11,.95)'); tf.addColorStop(fadeH > 90 ? 0.6 : 0, 'rgba(5,4,11,.85)'); tf.addColorStop(1, 'rgba(5,4,11,0)');
  c.fillStyle = tf; c.fillRect(0, 0, W, fadeH);
  if (G.lyrics && G.lyrics.length) drawLyrics(c, W, now + S.offset / 1000, 34 + (g.safeT || 0) + 44);
  // HUD
  const st = G.st, done = Math.max(1, st.done);
  const score = calcScore(), acc = st.done ? st.sumW / done * 100 : 100;
  const top = 34 + (g.safeT || 0);
  c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(0, 0, W, 3);
  c.fillStyle = '#3ef0ff'; c.fillRect(0, 0, W * clamp(now / G.buf.duration, 0, 1), 3);
  c.textAlign = 'right'; c.textBaseline = 'top';
  c.fillStyle = '#fff'; c.font = '800 22px -apple-system,system-ui,sans-serif'; c.fillText(String(score).padStart(7, '0'), W - 14, top - 4);
  c.fillStyle = '#8c8fb3'; c.font = '600 12px -apple-system,system-ui,sans-serif'; c.fillText(acc.toFixed(2) + '%', W - 14, top + 22);
  c.textAlign = 'center'; c.fillStyle = 'rgba(255,255,255,.55)'; c.font = '600 11px -apple-system,system-ui,sans-serif';
  { let lab = (G.test ? '[테스트] ' : '') + DIFF_LABEL[G.diff] + ' · ' + G.song.title; const maxW = Math.max(60, W - 2 * 140);
    if (c.measureText(lab).width > maxW) { while (lab.length > 4 && c.measureText(lab + '…').width > maxW) lab = lab.slice(0, -1); lab += '…'; }
    c.fillText(lab, W / 2, top + 4); }
  // combo
  if (st.combo >= 3) {
    const a = clamp((perf - G.fx.comboT) / 140, 0, 1), sc = 1 + (1 - a) * 0.25;
    const big = st.combo >= 100 ? '#ffd84a' : st.combo >= 50 ? '#ff7be6' : '#ffffff';
    c.save(); c.translate(W / 2, H * 0.36); c.scale(sc, sc);
    c.fillStyle = 'rgba(255,255,255,.5)'; c.font = '800 12px -apple-system,system-ui,sans-serif'; c.fillText('COMBO', 0, -34);
    c.fillStyle = big; c.font = '900 italic 52px -apple-system,system-ui,sans-serif'; c.textBaseline = 'middle'; c.fillText(st.combo, 0, 4);
    c.restore();
  }
  // judgement text
  const jd = G.fx.judge;
  if (jd) {
    const a = (perf - jd.t0) / 520;
    if (a < 1) {
      const pop = a < 0.12 ? 1.35 - a * 2.9 : 1, y = g.judgeY - 120;
      c.save(); c.translate(W / 2, y); c.scale(pop, pop); c.globalAlpha = a > 0.7 ? (1 - a) / 0.3 : 1;
      c.textBaseline = 'middle'; c.font = '900 italic 34px -apple-system,system-ui,sans-serif';
      if (jd.j === 0) {
        const gr = c.createLinearGradient(-90, -18, 90, 18); const sh = ((perf / 400) % 1);
        gr.addColorStop(0, '#ffd84a'); gr.addColorStop(clamp(sh, 0.05, 0.95), '#ffffff'); gr.addColorStop(1, '#3ef0ff');
        c.shadowColor = '#ffd84a'; c.shadowBlur = 18; c.fillStyle = gr;
      } else { c.fillStyle = J_COL[jd.j]; c.shadowColor = J_COL[jd.j]; c.shadowBlur = 8; }
      c.fillText(J_NAME[jd.j], 0, 0);
      c.shadowBlur = 0;
      if (S.fastSlow && jd.fs) { c.font = '800 13px -apple-system,system-ui,sans-serif'; c.fillStyle = jd.fs === 'FAST' ? '#6fb4ff' : '#ff8a6f'; c.fillText(jd.fs, 0, 28); }
      c.restore();
    }
  }
  if (now < 0 && G.state === 'play') { c.fillStyle = 'rgba(255,255,255,.6)'; c.font = '700 14px -apple-system,system-ui,sans-serif'; c.textAlign = 'center'; c.fillText('READY', W / 2, H * 0.5); }
}
const trunc = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
/* karaoke-style lyrics: current line fills with colour as it is sung; next line below */
function fitFont(c, text, weight, size, maxW) { let s = size; c.font = `${weight} ${s}px -apple-system,system-ui,sans-serif`; while (s > 10 && c.measureText(text).width > maxW) { s -= 1; c.font = `${weight} ${s}px -apple-system,system-ui,sans-serif`; } return s; }
function drawLyrics(c, W, t, y) {
  const L = G.lyrics; let i = -1;
  { let lo = 0, hi = L.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (L[m].t <= t + 0.05) { i = m; lo = m + 1; } else hi = m - 1; } }
  const cur = i >= 0 ? L[i] : null, nxt = L[i + 1];
  const maxW = W - 28;
  c.save(); c.textAlign = 'center'; c.textBaseline = 'top';
  if (cur && cur.text) {
    const end = nxt ? Math.min(nxt.t, cur.t + 8) : cur.t + 5, p = clamp((t - cur.t) / Math.max(0.3, end - cur.t - 0.15), 0, 1);
    const parts = cur.text.split('\n'), main = parts[0], sub = parts.slice(1).join(' ');
    const fs = fitFont(c, main, 800, 19, maxW), tw = c.measureText(main).width, x0 = W / 2 - tw / 2;
    c.fillStyle = 'rgba(255,255,255,.55)'; c.fillText(main, W / 2, y);
    c.save(); c.beginPath(); c.rect(x0, y - 2, tw * p, fs + 6); c.clip();
    c.fillStyle = '#7df6ff'; c.shadowColor = 'rgba(62,240,255,.6)'; c.shadowBlur = 8; c.fillText(main, W / 2, y); c.restore();
    y += fs + 5;
    if (sub) { fitFont(c, sub, 600, 13, maxW); c.fillStyle = 'rgba(255,255,255,.75)'; c.fillText(sub, W / 2, y); y += 18; }
  } else if (!cur && nxt && nxt.t - t > 4) { c.restore(); return; }
  if (nxt && nxt.text && nxt.t - t < 12) { const nt = nxt.text.split('\n')[0]; fitFont(c, nt, 600, 13, maxW); c.fillStyle = 'rgba(255,255,255,.38)'; c.fillText(nt, W / 2, y + 2); }
  c.restore();
}
function calcScore() { const st = G.st; return Math.round(900000 * st.sumW / G.total + 100000 * st.maxCombo / G.total); }
function rankOf(acc) { return acc >= 99 ? 'SSS' : acc >= 97 ? 'SS' : acc >= 94 ? 'S' : acc >= 88 ? 'A' : acc >= 80 ? 'B' : acc >= 70 ? 'C' : 'D'; }

/* ----- pause / resume / visibility ----- */
function pauseGame() {
  if (G.state !== 'play' && G.state !== 'countdown') return;
  G.pausePos = G.state === 'play' ? updateClock(performance.now()) : G.pausePos;
  AE.stop(); AE.stopVoices(); G.state = 'pause';
  // release all held pointers (holds will be judged on resume window)
  for (const [pid] of G.ptr) releasePointer(pid, G.pausePos);
  $('#countdown').classList.add('hidden');
  $('#pauseVol').value = S.musicVol; syncLabel();
  openModal('pauseModal');
}
function resumeGame() {
  closeModal('pauseModal'); AE.init();
  const lead = 3, pos = G.pausePos, off = S.offset / 1000;
  // songTime = audioPos - offset  ->  restart audio at (pos + offset), heard exactly when the countdown ends
  G.ctxStart = AE.play(G.buf, pos + off, AE.ctx.currentTime + lead, null);
  G.cdEnd = performance.now() + lead * 1000; G.state = 'countdown';
  $('#countdown').classList.remove('hidden');
}
$('#btnPause').onclick = pauseGame;
$('#btnResume').onclick = resumeGame;
$('#btnRestart').onclick = () => { closeModal('pauseModal'); AE.init(); resetRun(G.test ? G.test.startAt : 0); };
$('#btnQuit').onclick = () => { closeModal('pauseModal'); quitGame(); };
$('#pauseVol').oninput = e => { S.musicVol = +e.target.value; saveSettings(); AE.applyVol(); };
const syncLabel = () => { $('#syncVal').textContent = (S.offset > 0 ? '+' : '') + S.offset + 'ms'; };
$$('[data-sync]').forEach(b => b.onclick = () => { S.offset = clamp(S.offset + +b.dataset.sync, -200, 600); S.calibrated = true; saveSettings(); syncLabel(); });
$('#btnSkip').onclick = () => finishGame();
function quitGame() { AE.stop(); AE.stopVoices(); G.state = 'idle'; cancelAnimationFrame(G.raf); releaseWake(); if (G.test) Editor.back(); else show('home'); }
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (G.state === 'play' || G.state === 'countdown') pauseGame(); Editor.stopPlay(); AE.stopPreview(); } else if (G.state === 'play' || curScreen === 'game') requestWake(); });
addEventListener('pagehide', () => { if (G.state === 'play') pauseGame(); });
addEventListener('blur', () => { if (G.state === 'play' && document.hidden) pauseGame(); });
addEventListener('resize', () => { if (curScreen === 'game') resizeGame(); if (curScreen === 'editor') Editor.resize(); });
async function requestWake() { try { if ('wakeLock' in navigator && !G.wake) { G.wake = await navigator.wakeLock.request('screen'); G.wake.addEventListener('release', () => G.wake = null); } } catch (e) { } }
function releaseWake() { try { G.wake && G.wake.release(); } catch (e) { } G.wake = null; }

/* ----- results ----- */
function finishGame() {
  if (G.state === 'end') return;
  // any still-unjudged notes count as miss (e.g. skipped ending)
  for (const n of G.notes) { if (n.skip) continue; if (n.hj < 0) { n.hj = 4; addJudge(4, n, null, n.lane); if (n.type === 'hold') addJudge(4, n, null, n.lane); } else if (n.type === 'hold' && n.tj < 0) { n.tj = n.holding ? 0 : 4; n.holding = false; addJudge(n.tj, n, null, n.lane); } }
  G.state = 'end'; AE.stop(); AE.stopVoices(); cancelAnimationFrame(G.raf); releaseWake();
  const st = G.st, score = calcScore(), acc = st.sumW / G.total * 100, rank = rankOf(acc);
  const fc = st.cnt[4] === 0, ap = st.cnt[0] === G.total;
  $('#resSong').textContent = `${G.song.title} · ${DIFF_LABEL[G.diff]} · ${G.lanes}레인${G.test ? ' · 테스트' : ''}`;
  $('#resRank').textContent = rank;
  $('#resRank').style.animation = 'none'; void $('#resRank').offsetWidth; $('#resRank').style.animation = '';
  $('#resBadge').textContent = ap ? 'ALL PERFECT' : fc ? 'FULL COMBO' : '';
  $('#resAcc').textContent = acc.toFixed(2) + '%';
  $('#resCombo').textContent = st.maxCombo;
  $('#resJudges').innerHTML = J_NAME.map((n, i) => `<div style="color:${J_COL[i]}">${n}<b>${st.cnt[i]}</b></div>`).join('');
  $('#resFs').textContent = `FAST ${st.fast} · SLOW ${st.slow}` + (st.fast + st.slow > 8 && Math.abs(st.fast - st.slow) > (st.fast + st.slow) * 0.4 ? (st.fast > st.slow ? ' — 입력이 빠른 편이에요 (설정 → 오프셋 − 방향)' : ' — 입력이 느린 편이에요 (설정 → 오프셋 + 방향)') : '');
  // animated score count
  const t0 = performance.now(); const anim = () => { const a = Math.min(1, (performance.now() - t0) / 900); $('#resScore').textContent = Math.round(score * (1 - Math.pow(1 - a, 3))).toLocaleString(); if (a < 1) requestAnimationFrame(anim); }; anim();
  let nb = false;
  if (!G.test) nb = Rec.submit(G.song.id, G.diff, G.lanes, { score, acc, rank, maxCombo: st.maxCombo, fc, ap, cnt: st.cnt, date: Date.now() });
  $('#resNew').classList.toggle('hidden', !nb);
  $('#btnResSongs').textContent = G.test ? '에디터' : '음악 선택';
  show('result');
}
$('#btnRetry').onclick = () => { if (G.test) startGame(G.song, G.diff, G.test); else startGame(G.song, G.diff); };
$('#btnResHome').onclick = () => show('home');
$('#btnResSongs').onclick = () => { if (G.test) Editor.back(); else show('select'); };

/* =================== LYRICS (user-provided) =================== */
const Lyrics = {
  song: null, tap: null,
  parseLRC(text) {
    const out = []; let offset = 0;
    for (const raw of text.split(/\r?\n/)) {
      const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i); if (off) { offset = +off[1] / 1000; continue; }
      const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
      if (!tags.length) continue;
      const txt = raw.replace(/\[[^\]]*\]/g, '').trim();
      for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text: txt });
    }
    out.sort((a, b) => a.t - b.t);
    const merged = []; for (const l of out) { const p = merged[merged.length - 1]; if (p && Math.abs(p.t - l.t) < 0.02) { if (l.text) p.text = p.text ? p.text + '\n' + l.text : l.text; } else merged.push({ t: Math.max(0, l.t - offset), text: l.text }); }
    return merged;
  },
  isLRC(text) { return /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(text); },
  plainLines(text, pair) {
    const ls = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!pair) return ls;
    const out = []; for (let i = 0; i < ls.length; i += 2) out.push(ls[i] + (ls[i + 1] ? '\n' + ls[i + 1] : '')); return out;
  },
  /** Place lines on the sung phrases: the singing is split into phrases (gaps > 0.7 s); lines are spread over the
      sung time in proportion to their length and each start is pulled to the nearest phrase start. */
  autoTime(an, lines) {
    const notes = RSAnalysis.melodyNotes(an, an.beats);
    if (!notes.length || !lines.length) return lines.map((text, i) => ({ t: an.musicStart + i * 4, text }));
    const ph = []; for (const n of notes) { const p = ph[ph.length - 1]; if (p && n.t - p.end < 0.7) p.end = Math.max(p.end, n.end); else ph.push({ t: n.t, end: n.end }); }
    const starts = ph.map(p => p.t);
    let res;
    if (ph.length === lines.length) res = lines.map((text, i) => ({ t: ph[i].t, text }));
    else {
      const segs = ph.map(p => p.end - p.t), total = segs.reduce((a, b) => a + b, 0);
      const len = lines.map(l => Math.max(1, l.split('\n')[0].replace(/\s/g, '').length)), sumL = len.reduce((a, b) => a + b, 0);
      const at = v => { let acc = 0; for (let k = 0; k < ph.length; k++) { if (acc + segs[k] >= v) return ph[k].t + (v - acc); acc += segs[k]; } return ph[ph.length - 1].end; };
      let cum = 0; res = lines.map((text, i) => { const t = at(cum / sumL * total); cum += len[i]; return { t, text }; });
      for (const r of res) { let best = r.t, bd = 1.5; for (const s0 of starts) { const d = Math.abs(s0 - r.t); if (d < bd) { bd = d; best = s0; } } r.t = best; }
      for (let i = 1; i < res.length; i++) if (res[i].t <= res[i - 1].t + 0.3) res[i].t = res[i - 1].t + 0.3;
    }
    return res;
  },
  toLRC(lines) { const f = t => { const m = Math.floor(t / 60), s = t - m * 60; return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`; }; const out = []; for (const l of lines) for (const p of (l.text || '').split('\n')) out.push(f(l.t) + p); return out.join('\n'); },
  async forSong(song) {
    if (song.lyrics && song.lyrics.length) return song.lyrics;
    if (song.lyricsUrl) { try { const r = await fetch(song.lyricsUrl); if (r.ok) { const txt = await r.text(); if (this.isLRC(txt)) { song.lyrics = this.parseLRC(txt); return song.lyrics; } } } catch (e) { } }
    return null;
  },
  status() {
    const L = this.pending || this.song.lyrics;
    $('#lyStatus').textContent = L && L.length ? `${L.length}줄 · ${fmtMs(L[0].t)} ~ ${fmtMs(L[L.length - 1].t)}${this.pending ? ' · 저장 전' : ' · 저장됨'}` : '가사가 없습니다';
  },
  async open(song) {
    this.song = song; this.pending = null;
    $('#lyTitle').textContent = '가사 — ' + song.title;
    const cur = await this.forSong(song);
    $('#lyText').value = cur ? this.toLRC(cur) : '';
    this.status(); openModal('lyricsModal');
  },
  async build() {
    const txt = $('#lyText').value.trim(); if (!txt) return null;
    if (this.isLRC(txt)) return this.parseLRC(txt);
    AE.init(); await Lib.ensureAnalysis(this.song);
    return this.autoTime(this.song.analysis, this.plainLines(txt, $('#lyPair').checked));
  },
  async save(lines) {
    this.song.lyrics = lines; this.pending = null; await Lib.save(this.song);
    $('#lyText').value = lines ? this.toLRC(lines) : ''; this.status(); if (curScreen === 'select') renderSongs();
  },
  /* tap sync: play the song; each tap marks the start of the next line */
  async startTap() {
    const txt = $('#lyText').value.trim(); if (!txt) { toast('먼저 가사를 붙여넣어 주세요'); return; }
    const lines = this.isLRC(txt) ? this.parseLRC(txt).map(l => l.text) : this.plainLines(txt, $('#lyPair').checked);
    AE.init(); await Lib.ensureAnalysis(this.song); const buf = await Lib.buffer(this.song);
    this.tap = { lines, times: [], buf, playing: false };
    closeModal('lyricsModal'); openModal('lyTapModal'); this.tapUI();
  },
  tapUI() {
    const T = this.tap, i = T.times.length;
    $('#lyTapNow').textContent = T.playing ? (T.lines[i] || '끝 — 완료를 누르세요') : (T.lines[0] || '');
    $('#lyTapNext').textContent = T.playing ? (T.lines[i + 1] ? '다음: ' + T.lines[i + 1].split('\n')[0] : '') : `${T.lines.length}줄`;
    $('#lyTapBtn').textContent = T.playing ? (i < T.lines.length ? `이 줄 시작 (${i + 1}/${T.lines.length})` : '완료') : '▶ 시작';
    $('#lyTapHint').textContent = T.playing ? '가수가 위 줄을 부르기 시작하는 순간 탭하세요.' : '▶ 시작을 누르고, 각 줄을 부르기 시작할 때 큰 버튼을 탭하세요.';
  },
  tapPress(e) {
    const T = this.tap; if (!T) return;
    if (!T.playing) { const c = AE.ctx; T.ctxStart = AE.play(T.buf, 0, c.currentTime + 0.3, null); T.playing = true; this.tapUI(); return; }
    if (T.times.length >= T.lines.length) { this.tapDone(); return; }
    const ts = evTime(e), pos = AE.heardTime(ts) - T.ctxStart - 0.12; // typical reaction delay
    T.times.push(Math.max(0, pos)); this.tapUI();
  },
  async tapDone() {
    const T = this.tap; if (!T) return; AE.stop();
    closeModal('lyTapModal'); this.tap = null;
    if (T.times.length) {
      const lines = T.times.map((t, i) => ({ t, text: T.lines[i] }));
      await this.save(lines); toast(`${lines.length}줄의 타이밍을 저장했습니다`);
    }
    openModal('lyricsModal');
  }
};
$('#lyFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) { $('#lyText').value = await f.text(); toast('가사 파일을 불러왔습니다 — 저장을 누르세요'); } };
$('#lyAuto').onclick = async () => { const L = await Lyrics.build(); if (!L) { toast('가사를 붙여넣어 주세요'); return; } Lyrics.pending = L; $('#lyText').value = Lyrics.toLRC(L); Lyrics.status(); toast('노래하는 구간에 맞춰 배치했어요. 확인 후 저장하세요'); };
$('#lySave').onclick = async () => { const L = Lyrics.pending || await Lyrics.build(); await Lyrics.save(L && L.length ? L : null); toast(L && L.length ? '가사를 저장했습니다' : '가사를 지웠습니다'); };
$('#lyClear').onclick = async () => { $('#lyText').value = ''; await Lyrics.save(null); toast('가사를 지웠습니다'); };
$('#lyCopy').onclick = () => { const t = $('#lyText').value; try { navigator.clipboard.writeText(t).then(() => toast('LRC를 복사했습니다')); } catch (e) { $('#lyText').select(); toast('텍스트를 직접 복사하세요'); } };
$('#lyTap').onclick = () => Lyrics.startTap();
$('#lyTapBtn').addEventListener('pointerdown', e => { e.preventDefault(); Lyrics.tapPress(e); });
$('#lyTapUndo').onclick = () => { if (Lyrics.tap && Lyrics.tap.times.length) { Lyrics.tap.times.pop(); Lyrics.tapUI(); } };
$('#lyTapDone').onclick = () => Lyrics.tapDone();
$('#lyTapModal').addEventListener('click', e => { if (e.target.id === 'lyTapModal') { } });

/* =================== EDITOR =================== */
const ec = $('#ec'), ecx = ec.getContext('2d');
const Editor = {
  song: null, diff: 'normal', lanes: 4, notes: [], cur: 0, pps: 220, tool: 'select', snap: 4, selId: null, undo: [], dirty: false,
  playing: false, ctxStart: 0, tickUpTo: 0, raf: 0, drag: null, beats: [],
  async open(song, diff) {
    AE.init();
    try { await Lib.ensureAnalysis(song); await Lib.buffer(song); } catch (e) { toast(e.message, 4000); return; }
    this.song = song; this.diff = diff || 'normal'; this.lanes = S.lanes;
    $('#edSong').innerHTML = Lib.songs.map(s => `<option value="${s.id}" ${s.id === song.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('');
    $('#edDiff').value = this.diff;
    this.loadChart(); this.cur = Math.max(0, song.analysis.musicStart - 0.5);
    show('editor'); this.resize(); this.updateBpmUI(); this.loop();
  },
  back() { show('editor'); this.resize(); this.loop(); },
  loadChart() {
    const ch = Lib.chart(this.song, this.diff, this.lanes);
    this.notes = ch.notes.map(n => Object.assign({}, n)); this.undo = []; this.selId = null; this.dirty = false;
    this.beats = Lib.beats(this.song); this.selUI();
  },
  key() { return this.diff + '_' + this.lanes; },
  snapshot() { this.undo.push(JSON.stringify(this.notes)); if (this.undo.length > 60) this.undo.shift(); this.dirty = true; },
  async save(silent) {
    RSAnalysis.markChords(this.notes);
    this.song.charts = this.song.charts || {};
    this.song.charts[this.key()] = { lanes: this.lanes, diff: this.diff, notes: this.notes.map(n => { const o = { id: n.id, t: +n.t.toFixed(4), lane: n.lane, type: n.type }; if (n.end) o.end = +n.end.toFixed(4); for (const k of ['midi', 'vel', 'program', 'ids', 'ndur']) if (n[k] != null) o[k] = n[k]; return o; }), edited: true };
    RSAnalysis.markChords(this.song.charts[this.key()].notes);
    await Lib.save(this.song); this.dirty = false; if (!silent) toast('저장했습니다 (' + DIFF_LABEL[this.diff] + ', ' + this.lanes + '레인)');
  },
  resize() { const r = ec.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); ec.width = r.width * dpr; ec.height = r.height * dpr; ecx.setTransform(dpr, 0, 0, dpr, 0, 0); this.W = r.width; this.H = r.height; },
  geo() { const W = this.W, H = this.H, strip = 54, left = strip + 6, fw = Math.min(W - left - 8, this.lanes * 90); return { W, H, strip, left, fw, lw: fw / this.lanes, playY: H * 0.8 }; },
  tAtY(y) { const g = this.geo(); return this.cur + (g.playY - y) / this.pps; },
  yAtT(t) { const g = this.geo(); return g.playY - (t - this.cur) * this.pps; },
  snapT(t) { return this.snap > 0 ? RSAnalysis.snapTime(this.beats, t, this.snap) : t; },
  noteAt(x, y) {
    const g = this.geo(); const l = Math.floor((x - g.left) / g.lw); if (l < 0 || l >= this.lanes) return null;
    let best = null, bd = 14;
    for (const n of this.notes) { if (n.lane !== l) continue; const y0 = this.yAtT(n.t); const d = Math.abs(y0 - y); if (d < bd) { bd = d; best = n; } if (n.end && y <= y0 && y >= this.yAtT(n.end) - 8 && !best) best = n; }
    return best;
  },
  selected() { return this.notes.find(n => n.id === this.selId); },
  nextId() { return this.notes.reduce((m, n) => Math.max(m, n.id), 0) + 1; },
  selUI() {
    const n = this.selected(), box = $('#edSel');
    if (!n) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const tn = { tap: '일반', hold: '롱', stream: '연속' }[n.type];
    $('#edSelInfo').textContent = `선택: ${tn} 노트 · ${fmtMs(n.t)} · 레인 ${n.lane + 1}${n.end ? ' · 길이 ' + ((n.end - n.t) * 1000).toFixed(0) + 'ms' : ''}`;
  },
  updateBpmUI() { const s = this.song; $('#edBpm').textContent = Lib.bpm(s).toFixed(2) + (s.grid ? ' (수동)' : ' (자동, 신뢰도 ' + Math.round(s.analysis.bpmConfidence * 100) + '%)'); $('#edBpmIn').value = Lib.bpm(s).toFixed(2); $('#edBeat0').value = (s.grid ? s.grid.beat0 : this.beats.find(b => b >= s.analysis.musicStart - 0.01) || 0).toFixed(3); },
  playToggle() { if (this.playing) this.stopPlay(); else this.startPlay(); },
  async startPlay() {
    const buf = await Lib.buffer(this.song); AE.init();
    if (S.hitSound === 'sf') await SFM.ensure(true);
    if (buf.isMidi) buf.excl = new Set(this.notes.flatMap(n => n.ids || [])); // chart notes are voiced by the assist sound
    const when = AE.ctx.currentTime + 0.12;
    this.ctxStart = AE.play(buf, Math.max(0, this.cur), when, () => this.stopPlay());
    this.tickUpTo = this.cur; this.playing = true; $('#edPlay').textContent = '⏸';
  },
  stopPlay() { if (!this.playing) return; this.playing = false; AE.stop(); AE.stopVoices(); $('#edPlay').textContent = '▶'; },
  loop() {
    cancelAnimationFrame(this.raf);
    const step = () => {
      if (curScreen !== 'editor') { this.stopPlay(); return; }
      this.raf = requestAnimationFrame(step);
      if (this.playing) {
        this.cur = AE.heardTime(performance.now()) - this.ctxStart;
        // schedule assist ticks slightly ahead, sample-accurate with the music
        const ahead = AE.ctx.currentTime - this.ctxStart + 0.25;
        if ($('#edTick').checked) {
          const due = this.notes.filter(n => n.t > this.tickUpTo && n.t <= ahead);
          if (due.length) assignPitches(this.song.analysis, due);
          if (S.hitSound === 'sf' && SFM.ready().length && due.length) { for (const n of due) { const pr = SFM.keyPreset(n); if (pr) AE.sfNote(pr, n.midi, n.vel || 96, this.ctxStart + n.t).release(this.ctxStart + n.t + clamp(n.ndur || 0.45, 0.12, 2.5)); } }
          else if (S.hitSound === 'synth' && due.length) { for (const n of due) AE.synth(n.midi, 0.9, false, this.ctxStart + n.t); }
          else { const ts = new Set(due.map(n => n.t.toFixed(3))); for (const t of ts) AE.tick(this.ctxStart + parseFloat(t), 0.9); }
        }
        this.tickUpTo = Math.max(this.tickUpTo, ahead);
      }
      this.draw();
      $('#edTime').textContent = fmtMs(this.cur);
    };
    step();
  },
  draw() {
    const g = this.geo(), c = ecx, an = this.song.analysis, s = this.song;
    const t0 = this.tAtY(g.H), t1 = this.tAtY(0);
    c.fillStyle = '#08071a'; c.fillRect(0, 0, g.W, g.H);
    // silences
    c.fillStyle = 'rgba(255,77,109,.07)';
    for (const [a, b] of an.silences) { if (b < t0 || a > t1) continue; const ya = this.yAtT(a), yb = this.yAtT(b); c.fillRect(0, yb, g.W, ya - yb); }
    // waveform + onset envelope strip
    const hop = an.hop;
    c.fillStyle = 'rgba(62,240,255,.35)';
    for (let y = 0; y < g.H; y += 2) { const t = this.tAtY(y); if (t < 0 || t > an.duration) continue; const f = Math.floor(t / hop); const v = an.peaks[f] || 0; const w = v * (g.strip - 4); c.fillRect(g.strip / 2 - w / 2, y, w, 2); }
    c.strokeStyle = 'rgba(255,63,216,.85)'; c.lineWidth = 1; c.beginPath();
    for (let y = 0; y < g.H; y += 2) { const t = this.tAtY(y); if (t < 0 || t > an.duration) continue; const v = an.env[Math.floor(t / hop)] || 0; const x = 2 + v * (g.strip - 4); y === 0 ? c.moveTo(x, y) : c.lineTo(x, y); }
    c.stroke();
    // detected onsets as ticks in strip
    c.fillStyle = '#ffd84a';
    for (const o of an.onsets) { if (o.t < t0 || o.t > t1) continue; c.fillRect(g.strip - 8, this.yAtT(o.t) - 1, 8, 2); }
    // lanes
    c.fillStyle = 'rgba(255,255,255,.03)'; c.fillRect(g.left, 0, g.fw, g.H);
    for (let l = 1; l < this.lanes; l++) { c.fillStyle = 'rgba(255,255,255,.08)'; c.fillRect(g.left + l * g.lw, 0, 1, g.H); }
    // beat grid
    const dp = s.grid ? 0 : an.downPhase;
    c.font = '10px system-ui'; c.textAlign = 'right';
    for (let k = 0; k < this.beats.length - 1; k++) {
      const b = this.beats[k], b2 = this.beats[k + 1]; if (b2 < t0) continue; if (b > t1) break;
      const sub = this.snap > 0 ? this.snap : 1;
      for (let q = 0; q < sub; q++) {
        const t = b + (b2 - b) * q / sub, y = this.yAtT(t);
        const isBar = q === 0 && ((k - dp) % 4 + 4) % 4 === 0;
        c.fillStyle = isBar ? 'rgba(255,255,255,.45)' : q === 0 ? 'rgba(255,255,255,.2)' : 'rgba(138,92,255,.18)';
        c.fillRect(g.left, y, g.fw, isBar ? 1.5 : 1);
        if (isBar) { c.fillStyle = 'rgba(255,255,255,.45)'; c.fillText(Math.floor((k - dp) / 4) + 1, g.left + g.fw + 0, y - 2); }
      }
    }
    // sections strip
    const secCol = { low: '#3a4a8a', mid: '#7a5cff', high: '#ff3fd8' };
    for (const x of an.sections) { if (x.end < t0 || x.start > t1) continue; c.fillStyle = secCol[x.level]; const ya = this.yAtT(x.start), yb = this.yAtT(x.end); c.fillRect(g.W - 4, yb, 4, ya - yb); }
    // notes
    const nw = g.lw * 0.84, nh = 12;
    const sorted = this.notes;
    for (const n of sorted) {
      if ((n.end || n.t) < t0 - 0.1 || n.t > t1 + 0.1) continue;
      const x = g.left + n.lane * g.lw + (g.lw - nw) / 2, y = this.yAtT(n.t);
      const col = n.type === 'hold' ? '#2dff9a' : n.type === 'stream' ? '#ff3fd8' : n.chord ? '#ffc21f' : '#2fd9ff';
      if (n.end) { const ye = this.yAtT(n.end); c.fillStyle = 'rgba(45,255,154,.3)'; c.fillRect(x + nw * 0.25, ye, nw * 0.5, y - ye); c.fillStyle = col; c.fillRect(x + nw * 0.2, ye - 3, nw * 0.6, 6); }
      c.fillStyle = col; roundRect(c, x, y - nh / 2, nw, nh, 4); c.fill();
      if (n.id === this.selId) { c.strokeStyle = '#fff'; c.lineWidth = 2; roundRect(c, x - 2, y - nh / 2 - 2, nw + 4, nh + 4, 5); c.stroke(); }
    }
    // playhead
    c.fillStyle = '#fff'; c.fillRect(0, g.playY - 1, g.W, 2);
    c.fillStyle = 'rgba(62,240,255,.15)'; c.fillRect(0, g.playY - 8, g.W, 16);
  },
  laneAtX(x) { const g = this.geo(); return clamp(Math.floor((x - g.left) / g.lw), 0, this.lanes - 1); },
  addNote(t, lane, type) {
    this.snapshot();
    const n = { id: this.nextId(), t, lane, type };
    if (this.song.analysis.fromMidi) { const o = this.song.analysis.onsets.find(o => Math.abs(o.t - t) < 0.03); if (o) Object.assign(n, { midi: o.midi, vel: o.vel, program: o.program, ids: o.ids, ndur: o.noteDur }); }
    if (type === 'hold') { const k = RSAnalysis.snapTime(this.beats, t + 60 / Lib.bpm(this.song), this.snap || 4); n.end = Math.max(t + 0.2, k); }
    this.notes.push(n); RSAnalysis.markChords(this.notes); this.selId = n.id; this.selUI();
  },
  act(a) {
    const n = this.selected(); if (!n) return;
    this.snapshot();
    const subLen = 60 / Lib.bpm(this.song) / (this.snap || 4);
    if (a === 't-10' || a === 't+10') { const d = a === 't-10' ? -0.01 : 0.01; n.t += d; if (n.end) n.end += d; }
    if (a === 'l-1') n.lane = clamp(n.lane - 1, 0, this.lanes - 1);
    if (a === 'l+1') n.lane = clamp(n.lane + 1, 0, this.lanes - 1);
    if (a === 'type') { n.type = n.type === 'tap' ? 'stream' : n.type === 'stream' ? 'hold' : 'tap'; if (n.type === 'hold' && !n.end) n.end = n.t + 60 / Lib.bpm(this.song); if (n.type !== 'hold') delete n.end; }
    if (a === 'len+' && n.type === 'hold') n.end += subLen;
    if (a === 'len-' && n.type === 'hold') n.end = Math.max(n.t + subLen, n.end - subLen);
    if (a === 'del') { this.notes = this.notes.filter(x => x !== n); this.selId = null; }
    RSAnalysis.markChords(this.notes); this.selUI();
  }
};
// editor events
ec.addEventListener('pointerdown', e => {
  e.preventDefault(); try { ec.setPointerCapture(e.pointerId); } catch (_) { }
  const r = ec.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  const hit = Editor.noteAt(x, y);
  Editor.drag = { x, y, cur: Editor.cur, moved: false, hit, snap: null, pid: e.pointerId };
  if (Editor.tool === 'select' && hit) { Editor.selId = hit.id; Editor.drag.snap = JSON.stringify(Editor.notes); Editor.drag.orig = { t: hit.t, end: hit.end, lane: hit.lane }; Editor.selUI(); }
});
ec.addEventListener('pointermove', e => {
  const d = Editor.drag; if (!d || d.pid !== e.pointerId) return;
  const r = ec.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (!d.moved && Math.hypot(x - d.x, y - d.y) > 7) d.moved = true;
  if (!d.moved) return;
  if (d.orig) {
    const n = d.hit; const nt = Editor.snapT(d.orig.t + (d.y - y) / Editor.pps);
    const dt = nt - n.t; n.t = nt; if (n.end) n.end += dt; n.lane = Editor.laneAtX(x); Editor.selUI();
  } else { if (Editor.playing) Editor.stopPlay(); Editor.cur = Math.max(-1, d.cur + (y - d.y) / Editor.pps); }
});
const edUp = e => {
  const d = Editor.drag; if (!d || d.pid !== e.pointerId) return; Editor.drag = null;
  if (d.orig && d.moved) { Editor.undo.push(d.snap); Editor.dirty = true; RSAnalysis.markChords(Editor.notes); return; }
  if (d.moved || e.type === 'pointercancel') return;
  const t = Editor.snapT(Editor.tAtY(d.y)), lane = Editor.laneAtX(d.x), g = Editor.geo();
  if (d.x < g.left) { Editor.cur = Editor.tAtY(d.y); return; } // tap on waveform strip = seek
  const tool = Editor.tool;
  if (tool === 'erase') { if (d.hit) { Editor.snapshot(); Editor.notes = Editor.notes.filter(n => n !== d.hit); RSAnalysis.markChords(Editor.notes); Editor.selId = null; Editor.selUI(); } return; }
  if (tool === 'select') { Editor.selId = d.hit ? d.hit.id : null; Editor.selUI(); return; }
  if (d.hit) { Editor.selId = d.hit.id; Editor.selUI(); return; }
  if (t < 0 || t > Editor.song.analysis.duration) return;
  Editor.addNote(t, lane, tool);
};
ec.addEventListener('pointerup', edUp); ec.addEventListener('pointercancel', edUp);
ec.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey) { Editor.pps = clamp(Editor.pps * (e.deltaY < 0 ? 1.1 : 0.9), 60, 1200); return; } Editor.cur = Math.max(-1, Editor.cur - e.deltaY / Editor.pps); }, { passive: false });
$('#edBack').onclick = async () => { Editor.stopPlay(); if (Editor.dirty) { const v = await info('저장하지 않은 변경', '<p class="hint">편집한 내용을 저장할까요?</p>', [{ label: '버리기', v: 'no' }, { label: '저장', v: 'yes', cls: 'primary-btn' }]); if (v === 'yes') await Editor.save(); else if (v !== 'no') return; } show('home'); };
$('#edSong').onchange = async e => { Editor.stopPlay(); if (Editor.dirty) await Editor.save(true); const s = Lib.byId(e.target.value); sel.songId = s.id; saveSel(); Editor.open(s, Editor.diff); };
$('#edDiff').onchange = async e => { if (Editor.dirty) await Editor.save(true); Editor.diff = e.target.value; Editor.loadChart(); };
$('#edSave').onclick = () => Editor.save();
$('#edUndo').onclick = () => { const s = Editor.undo.pop(); if (s) { Editor.notes = JSON.parse(s); Editor.selId = null; Editor.selUI(); Editor.dirty = true; } else toast('되돌릴 작업이 없습니다'); };
$('#edTest').onclick = async () => { Editor.stopPlay(); RSAnalysis.markChords(Editor.notes); const chart = { lanes: Editor.lanes, diff: Editor.diff, notes: Editor.notes.map(n => Object.assign({}, n)) }; const startAt = Math.max(0, Editor.cur - 0.05); startGame(Editor.song, Editor.diff, { chart, startAt, test: { chart, startAt } }); };
$('#edPlay').onclick = () => Editor.playToggle();
$('#edSnap').onchange = e => Editor.snap = +e.target.value;
$('#edZoomIn').onclick = () => Editor.pps = clamp(Editor.pps * 1.25, 60, 1200);
$('#edZoomOut').onclick = () => Editor.pps = clamp(Editor.pps / 1.25, 60, 1200);
$$('#edTool button').forEach(b => b.onclick = () => { Editor.tool = b.dataset.t; $$('#edTool button').forEach(x => x.classList.toggle('on', x === b)); });
$('#edMore').onclick = () => { $('#edPanel').classList.toggle('hidden'); setTimeout(() => Editor.resize(), 0); };
$('#edSel').addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) Editor.act(a.dataset.a); });
const setGrid = async (grid) => { Editor.song.grid = grid; Lib.gen.clear(); await Lib.save(Editor.song); Editor.beats = Lib.beats(Editor.song); Editor.updateBpmUI(); };
$('#edBpmX2').onclick = () => { const s = Editor.song, b0 = parseFloat($('#edBeat0').value) || 0; setGrid({ bpm: Lib.bpm(s) * 2, beat0: b0 }); toast('BPM ×2 적용 — 필요하면 "이 난이도 자동 생성"을 누르세요'); };
$('#edBpmH').onclick = () => { const s = Editor.song, b0 = parseFloat($('#edBeat0').value) || 0; setGrid({ bpm: Lib.bpm(s) / 2, beat0: b0 }); toast('BPM ÷2 적용 — 필요하면 "이 난이도 자동 생성"을 누르세요'); };
$('#edBeatHere').onclick = () => $('#edBeat0').value = Editor.cur.toFixed(3);
$('#edApplyGrid').onclick = () => { const bpm = parseFloat($('#edBpmIn').value), b0 = parseFloat($('#edBeat0').value); if (!(bpm >= 30 && bpm <= 400) || !isFinite(b0)) { toast('BPM(30~400)과 첫 박 시간을 확인해 주세요'); return; } setGrid({ bpm, beat0: b0 }); toast('수동 그리드 적용'); };
$('#edAutoGrid').onclick = () => { setGrid(null); toast('자동 분석 그리드로 복원'); };
$('#edRegen').onclick = async () => {
  const v = await info('자동 생성', `<p class="hint">${DIFF_LABEL[Editor.diff]} (${Editor.lanes}레인) 채보를 현재 박자 그리드로 다시 생성합니다. 현재 노트는 교체됩니다 (되돌리기 가능).</p>`, [{ label: '취소', v: 0 }, { label: '생성', v: 1, cls: 'primary-btn' }]);
  if (!v) return; Editor.snapshot(); if (Editor.song.charts) delete Editor.song.charts[Editor.key()]; Lib.gen.clear();
  const ch = Lib.chart(Editor.song, Editor.diff, Editor.lanes); Editor.notes = ch.notes.map(n => Object.assign({}, n)); Editor.selId = null; Editor.selUI(); await Editor.save(true); toast('새 채보 생성 및 저장 완료 (' + ch.notes.length + '노트)');
};
$('#edReport').onclick = () => showReport(Editor.song);
$('#edShift').onclick = async () => { const ms = await askNumber('전체 노트 이동', '이동량(ms, +는 늦게)', 0); if (!ms) return; Editor.snapshot(); for (const n of Editor.notes) { n.t += ms / 1000; if (n.end) n.end += ms / 1000; } toast(`전체 노트를 ${ms}ms 이동했습니다`); };
function importChartData(song, j) {
  if (!j || !Array.isArray(j.notes)) throw new Error('채보 형식이 올바르지 않습니다');
  const lanes = j.lanes || 4, diff = j.diff || 'normal';
  song.charts = song.charts || {};
  song.charts[diff + '_' + lanes] = { lanes, diff, edited: true, notes: RSAnalysis.markChords(j.notes.map((n, i) => ({ id: n.id || i + 1, t: +n.t, lane: clamp(n.lane | 0, 0, lanes - 1), type: ['tap', 'hold', 'stream'].includes(n.type) ? n.type : 'tap', end: n.end ? +n.end : undefined, midi: n.midi, vel: n.vel, program: n.program, ndur: n.ndur }))) };
  if (j.grid) song.grid = j.grid;
  return { lanes, diff };
}
$('#edExport').onclick = () => {
  const s = Editor.song, data = { format: 'novabeat-chart', version: 1, title: s.title, diff: Editor.diff, lanes: Editor.lanes, bpm: +Lib.bpm(s).toFixed(3), grid: s.grid || null, notes: Editor.notes.map(n => { const o = { t: +n.t.toFixed(4), lane: n.lane, type: n.type }; if (n.end) o.end = +n.end.toFixed(4); for (const k of ['midi', 'vel', 'program', 'ndur']) if (n[k] != null) o[k] = n[k]; return o; }) };
  const txt = JSON.stringify(data), name = `${s.title.replace(/[^\w가-힣 .-]/g, '')}_${Editor.diff}_${Editor.lanes}L.json`;
  info('채보 내보내기', `<p class="hint" style="text-align:left">${esc(name)} · ${data.notes.length}노트</p><textarea class="json-box" readonly id="jsonOut"></textarea>`, (window.self !== window.top ? [{ label: '닫기', v: null }] : [{ label: '파일로 저장', v: 'dl' }]).concat([{ label: '복사', v: 'cp', cls: 'primary-btn' }])).then(v => {
    if (v === 'dl') { try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); toast('다운로드가 막혀 있으면 "복사"를 이용하세요'); } catch (e) { toast('이 환경에서는 다운로드가 막혀 있어요. 복사를 이용하세요'); } }
  });
  $('#jsonOut').value = txt;
  // copy must run inside the click itself
  const cp = $('#infoBody [data-i="1"]'); cp.addEventListener('click', () => { try { navigator.clipboard.writeText(txt).then(() => toast('채보 JSON을 복사했습니다'), () => { $('#jsonOut').select(); document.execCommand('copy'); toast('복사했습니다'); }); } catch (e) { toast('복사할 수 없습니다. 텍스트를 직접 선택하세요'); } }, { capture: true });
};
$('#edImport').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const j = JSON.parse(await f.text()); const r = importChartData(Editor.song, j); await Lib.save(Editor.song); Editor.diff = r.diff; $('#edDiff').value = r.diff; if (r.lanes !== Editor.lanes) { S.lanes = r.lanes; saveSettings(); Editor.lanes = r.lanes; } Editor.loadChart(); Editor.updateBpmUI(); toast('채보를 가져왔습니다'); }
  catch (err) { toast('가져오기 실패: ' + err.message, 4000); }
};
addEventListener('keydown', e => {
  if (curScreen !== 'editor' || e.target.tagName === 'INPUT') return;
  if (e.key === ' ') { e.preventDefault(); Editor.playToggle(); }
  if (e.key === 'Delete' || e.key === 'Backspace') Editor.act('del');
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') $('#edUndo').onclick();
  if (e.key === 'ArrowUp') Editor.cur += 0.1; if (e.key === 'ArrowDown') Editor.cur -= 0.1;
});

/* ---------- boot ---------- */
(async function boot() {
  normalizeWindows(); bindSettings(); SFM.init();
  // unlock audio on first gesture (iOS)
  const unlock = () => { AE.init(); removeEventListener('pointerdown', unlock, true); };
  addEventListener('pointerdown', unlock, true);
  await Lib.load();
  if (!Lib.byId(sel.songId) && Lib.songs.length) { sel.songId = Lib.songs[Lib.songs.length - 1].id; saveSel(); }
  renderHome(); renderSoundUI();
  // offline support when hosted (GitHub Pages etc.): cache the page and every local asset it uses
  try { if ('serviceWorker' in navigator && window.top === window && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) navigator.serviceWorker.register('sw.js').catch(() => { }); } catch (e) { }
  window.__nova = { G, Lib, AE, Editor, startGame, S, finishGame, show, SFM, MP }; // debug / automated tests
})();
})();
