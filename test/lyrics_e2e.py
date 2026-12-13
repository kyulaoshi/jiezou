# Lyrics: paste plain lines -> auto timing; LRC with translation lines; tap sync; karaoke display in game.
# Uses made-up placeholder lines only.
import asyncio, json, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/newsite')
PLAIN = '\n'.join(f'테스트 가사 {i + 1}번째 줄 예시 문장' for i in range(10))
LRC = '[00:02.00]第一行 示例\n[00:02.00]첫째 줄 번역 예시\n[00:05.50]第二行 示例\n[00:05.50]둘째 줄 번역 예시\n[00:09.00]第三行\n'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = ROOT / path
            await (route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'}) if f.is_file() else route.fulfill(status=404, body='nf'))
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        await pg.goto('http://nova.test/'); await pg.wait_for_timeout(300)
        await pg.click('#btnSongs')
        # 1) plain lines -> automatic timing on song2
        await pg.click('.song[data-id=song2] [data-a=ly]'); await pg.wait_for_selector('#lyricsModal:not(.hidden)')
        await pg.fill('#lyText', PLAIN); await pg.click('#lyAuto')
        await pg.wait_for_function("document.querySelector('#lyStatus').textContent.includes('저장 전')", timeout=60000)
        await pg.click('#lySave'); await pg.wait_for_timeout(300)
        r = await pg.evaluate("(()=>{const s=__nova.Lib.byId('song2'),an=s.analysis,mn=RSAnalysis.melodyNotes(an,an.beats);return {lines:s.lyrics.length,first:s.lyrics.slice(0,4).map(l=>+l.t.toFixed(2)),increasing:s.lyrics.every((l,i,a)=>!i||l.t>a[i-1].t),onPhraseStart:s.lyrics.filter(l=>mn.some(n=>Math.abs(n.t-l.t)<0.01)).length,musicStart:+an.musicStart.toFixed(2)}})()")
        print('AUTO   ', json.dumps(r, ensure_ascii=False))
        await pg.screenshot(path='/tmp/shots/ly_modal.png')
        await pg.click('#lyricsModal [data-close]')
        print('card button:', await pg.evaluate("document.querySelector('.song[data-id=song2] [data-a=ly]').textContent"))
        # 2) LRC with original + translation on the same timestamps (song3)
        await pg.click('.song[data-id=song3] [data-a=ly]'); await pg.fill('#lyText', LRC); await pg.click('#lySave'); await pg.wait_for_timeout(300)
        print('LRC    ', json.dumps(await pg.evaluate("__nova.Lib.byId('song3').lyrics"), ensure_ascii=False))
        # 3) tap sync on song4: 3 lines, taps ~1.5 s apart
        await pg.fill('#lyText', '탭 테스트 하나\n탭 테스트 둘\n탭 테스트 셋'); await pg.click('#lyricsModal [data-close]')
        await pg.click('.song[data-id=song4] [data-a=ly]'); await pg.fill('#lyText', '탭 테스트 하나\n탭 테스트 둘\n탭 테스트 셋')
        await pg.click('#lyTap'); await pg.wait_for_selector('#lyTapModal:not(.hidden)', timeout=30000)
        btn = pg.locator('#lyTapBtn'); await btn.dispatch_event('pointerdown')   # start playback
        for k in range(3): await pg.wait_for_timeout(1500); await btn.dispatch_event('pointerdown')
        await pg.screenshot(path='/tmp/shots/ly_tap.png')
        await pg.click('#lyTapDone'); await pg.wait_for_timeout(300)
        print('TAP    ', json.dumps(await pg.evaluate("__nova.Lib.byId('song4').lyrics.map(l=>[+l.t.toFixed(2),l.text])"), ensure_ascii=False))
        await pg.click('#lyricsModal [data-close]')
        # 4) play song2 and look at the karaoke line
        await pg.click('.song[data-id=song2] [data-a=play]'); await pg.click('#btnPlay')
        first = await pg.evaluate("__nova.Lib.byId('song2').lyrics[0].t")
        await pg.wait_for_function(f"__nova.G.state==='play' && __nova.G.clk.as > {first + 1.2}", timeout=120000)
        print('app scroll:', await pg.evaluate('[document.getElementById("app").scrollTop, document.getElementById("app").scrollLeft, document.getElementById("game").scrollTop]'), 'geo', await pg.evaluate('(()=>{const g=__nova.G.geo,c=document.getElementById("gc");return {W:g.W,H:g.H,dpr:g.dpr,left:Math.round(g.left),lw:Math.round(g.lw),cw:c.width,ch:c.height,cssW:c.clientWidth,cssH:c.clientHeight,inner:innerWidth}})()'))
        await pg.screenshot(path='/tmp/shots/ly_game.png')
        print('in game: lyrics loaded', await pg.evaluate("(__nova.G.lyrics||[]).length"), 'lines; song time', round(await pg.evaluate("__nova.G.clk.as"), 2))
        print('ERRORS', errs)
        await b.close()
asyncio.run(main())
