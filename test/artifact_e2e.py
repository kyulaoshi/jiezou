# claude.ai artifact variant: SoundFont packed as base64 JSON; add an audio file, pick violin, play.
import asyncio, json, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/home/claude/art')
AUDIO = sys.argv[2] if len(sys.argv) > 2 else '/tmp/t128.mp3'
BOT = open('/home/claude/rs/test/e2e.py').read().split("BOT='''")[1].split("'''")[0]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = ROOT / path
            if f.is_file(): await route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'})
            else: await route.fulfill(status=404, body='nf')
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        await pg.goto('http://nova.test/'); await pg.wait_for_timeout(400)
        await pg.click('#btnSongs'); await pg.set_input_files('#fileInput2', AUDIO)
        await pg.wait_for_selector('#infoModal:not(.hidden)', timeout=30000); await pg.click('#infoModal [data-close]')
        print('songs:', await pg.evaluate("__nova.Lib.songs.map(s=>s.title)"))
        await pg.click('#select [data-back]'); await pg.click('#btnSettings'); await pg.select_option('#instSelect', 'sf:strings:0:40')
        await pg.wait_for_function("__nova.SFM.fonts.every(f=>f.state==='ready'||f.state==='error')", timeout=60000)
        print('status:', await pg.evaluate("document.querySelector('#sfStatus').innerText.replace(/\\n/g,' | ')"))
        await pg.screenshot(path='/tmp/shots/a_settings.png'); await pg.click('#settingsModal [data-close]')
        await pg.evaluate("(()=>{const AE=__nova.AE;window.__k=[];const o=AE.sfNote.bind(AE);AE.sfNote=(pr,k,v,w,d)=>{__k.push({k,name:pr.preset.name});return o(pr,k,v,w,d);};})()")
        await pg.evaluate('(()=>{' + BOT + ' return 1;})()')
        await pg.click('#btnPlay'); await pg.wait_for_timeout(400); await pg.evaluate('__bot()'); await pg.wait_for_timeout(9000)
        print(json.dumps(await pg.evaluate("(()=>{const G=__nova.G;const hit=G.notes.filter(n=>n.hj>=0&&n.hj<4);return {cnt:G.st.cnt,sounds:[...new Set(__k.map(x=>x.name))],pitchMatch:__k.map(x=>x.k).sort().join()===hit.map(n=>n.midi).sort().join(),hits:hit.length}})()"), ensure_ascii=False))
        print('ERRORS', errs); await b.close()
asyncio.run(main())
