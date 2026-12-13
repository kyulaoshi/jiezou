# Renders notes through OUR Web Audio SF2 engine in headless Chrome (OfflineAudioContext) and measures
# the output pitch against the requested MIDI note. Also tests polyphony (a 4-note chord).
import asyncio, base64, pathlib, sys, numpy as np
from playwright.async_api import async_playwright
sys.path.insert(0, '/home/claude/rs/tools')
ROOT = pathlib.Path('/home/claude/proj')
SR = 44100
ENGINE = open('/home/claude/rs/src/sf2.js').read()
TESTS = [('NovaStrings_FluidR3', 40, 'Violin'), ('NovaStrings_FluidR3', 41, 'Viola'), ('NovaStrings_FluidR3', 42, 'Cello'), ('NovaStrings_FluidR3', 43, 'Contrabass'), ('NovaStrings_FluidR3', 48, 'Strings'), ('NovaStrings_FluidR3', 44, 'Tremolo'), ('NovaStrings_FluidR3', 45, 'Pizzicato')]
NOTES = {'Contrabass': [33, 40, 45, 52], 'Cello': [36, 43, 50, 57], 'Timpani': [40, 43, 45, 48], 'Viola': [48, 55, 62, 69]}

def cents_off(seg, expect):
    n = 1 << 16; X = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n)); hz = SR / n; best = None
    for h in (1, 2, 3, 4):
        f = expect * h; lo, hi = int(f * 2 ** (-100 / 1200) / hz), int(f * 2 ** (100 / 1200) / hz) + 1
        if hi >= len(X) - 1: break
        k = lo + int(np.argmax(X[lo:hi])); a, b, c = np.log(X[k - 1] + 1e-12), np.log(X[k] + 1e-12), np.log(X[k + 1] + 1e-12)
        den = a - 2 * b + c; kk = k + (0.5 * (a - c) / den if den else 0)
        if best is None or X[k] > best[0]: best = (X[k], 1200 * np.log2(kk * hz / f))
    return best[1]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        ctx = await b.new_context()
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1] or 'x.html'
            f = ROOT / path
            if path == 'x.html': await route.fulfill(body='<html><body>t</body></html>', content_type='text/html')
            elif f.is_file(): await route.fulfill(body=f.read_bytes())
            else: await route.fulfill(status=404, body='nf')
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); await pg.goto('http://nova.test/x.html')
        await pg.add_script_tag(content=ENGINE)
        allc = []
        for font, prog, label in TESTS:
            notes = NOTES.get(label, [57, 64, 69, 76])
            data = await pg.evaluate('''async ([font, prog, notes]) => {
              const ab = await (await fetch('assets/audio/soundfonts/' + font + '.sf2')).arrayBuffer();
              const sf = RSSF2.parse(ab); const pr = sf.presets.find(p => p.program === prog) || sf.presets[0];
              const oc = new OfflineAudioContext(1, 44100 * 6, 44100);
              notes.forEach((k, i) => { const v = RSSF2.noteOn(oc, oc.destination, sf, pr, k, 100, i * 1.0 + 0.01); v.release(i * 1.0 + 0.8); });
              // polyphony: C major chord at 4.5 s
              [60, 64, 67, 72].forEach(k => RSSF2.noteOn(oc, oc.destination, sf, pr, k, 90, 4.5).release(5.6));
              const buf = await oc.startRendering(); const x = buf.getChannelData(0);
              let s = ''; const u8 = new Uint8Array(x.buffer); for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
              return { name: pr.name, b64: btoa(s) };
            }''', [font, prog, notes])
            x = np.frombuffer(base64.b64decode(data['b64']), dtype=np.float32)
            cs = [cents_off(x[int((i + 0.15) * SR): int((i + 0.7) * SR)], 440 * 2 ** ((k - 69) / 12)) for i, k in enumerate(notes)]
            chord = x[int(4.6 * SR): int(5.4 * SR)]
            cc = [cents_off(chord, 440 * 2 ** ((k - 69) / 12)) for k in (60, 64, 67)]
            rms = float(np.sqrt(np.mean(x[int(0.1 * SR): int(0.6 * SR)] ** 2)))
            allc += cs
            print(f"{label:15s} [{data['name']:18s}] notes {notes}: " + ' '.join(f'{c:+5.1f}' for c in cs) + f" cents | chord C-E-G: " + ' '.join(f'{c:+5.1f}' for c in cc) + f" | level {20*np.log10(rms+1e-9):5.1f} dBFS")
        print(f'max |error| over all single notes: {max(abs(c) for c in allc):.1f} cents')
        await b.close()
asyncio.run(main())
