# The game measures the phone's MP3 decoder offset from a fingerprint and shifts the vocal notes by it.
import asyncio, json, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
async def run(root, sids):
    ROOT = pathlib.Path(root)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        ctx = await b.new_context()
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = ROOT / path
            await (route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'}) if f.is_file() else route.fulfill(status=404, body='nf'))
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); await pg.goto('http://nova.test/'); await pg.wait_for_timeout(300)
        for sid in sids:
            r = await pg.evaluate("""async (sid)=>{const L=__nova.Lib,s=L.byId(sid);await L.ensureAnalysis(s);const an=s.analysis;
              const raw=(await (await fetch(s.melodyUrl)).json()).notes;const c=L.chart(s,'normal',4);
              const exact=c.notes.filter(n=>an.vocalNotes.some(v=>Math.abs(v[0]-n.t)<0.0015)).length;
              return {measured_ms:+(an.vocalShift*1000).toFixed(1),firstNote:[raw[0][0],an.vocalNotes[0][0]],chartSource:c.source,chartNotesExactlyOnSungStart:Math.round(exact/c.notes.length*100)+'%'}}""", sid)
            print(root.split('/')[-1], sid, json.dumps(r))
        await b.close()
asyncio.run(run(sys.argv[1], sys.argv[2].split(',')))
