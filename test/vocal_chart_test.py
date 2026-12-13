# Built-in songs use the melody notes extracted from the separated vocals.
import asyncio, json, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/newsite')
BOT = open('/home/claude/rs/test/e2e.py').read().split("BOT='''")[1].split("'''")[0]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = ROOT / path
            await (route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'}) if f.is_file() else route.fulfill(status=404, body='nf'))
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        await pg.goto('http://nova.test/'); await pg.wait_for_timeout(300)
        for sid in ['song1', 'song2', 'song3', 'song4']:
            r = await pg.evaluate("""async (sid)=>{const L=__nova.Lib,s=L.byId(sid);await L.ensureAnalysis(s);const an=s.analysis;const out={};
              for(const d of ['easy','normal','hard']){const c=L.chart(s,d,4);const vs=an.vocalNotes||[];
                const onVocal=c.notes.filter(n=>vs.some(v=>Math.abs(v[0]-n.t)<0.06)).length;
                const sungNow=c.notes.filter(n=>vs.some(v=>v[0]-0.06<=n.t&&n.t<=v[1])).length;
                out[d]={source:c.source,notes:c.notes.length,onSungNoteStart:Math.round(onVocal/c.notes.length*100)+'%',duringSinging:Math.round(sungNow/c.notes.length*100)+'%'};}
              return {vocalNotes:(an.vocalNotes||[]).length,shift_ms:Math.round((an.vocalShift||0)*1000),...out};}""", sid)
            print(sid, json.dumps(r, ensure_ascii=False))
        await pg.click('#btnSongs'); await pg.click('.song[data-id=song3] [data-a=play]'); await pg.click('#homeDiff [data-d=normal]')
        await pg.evaluate("(()=>{const AE=__nova.AE;window.__k=[];const s=AE.synth.bind(AE);AE.synth=(m,v,h,w)=>{__k.push(m);return s(m,v,h,w);};})()")
        await pg.evaluate('(()=>{' + BOT + ' return 1;})()')
        await pg.click('#btnPlay'); await pg.wait_for_timeout(400); await pg.evaluate('__bot()'); await pg.wait_for_timeout(45000)
        print('play song3:', await pg.evaluate("(()=>{const G=__nova.G;const hit=G.notes.filter(n=>n.hj>=0&&n.hj<4);return {cnt:G.st.cnt,keySounds:__k.length,pitchMatch:__k.slice().sort().join()===hit.map(n=>n.midi).sort().join(),first:__k.slice(0,10)}})()"))
        print('ERRORS', errs); await b.close()
asyncio.run(main())
