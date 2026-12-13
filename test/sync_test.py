# First-play sync prompt, calibration with simulated 200 ms Bluetooth delay, pause-menu sync buttons, note/vocal alignment with offset.
import asyncio, json, mimetypes, pathlib
from playwright.async_api import async_playwright
ROOT = pathlib.Path('/tmp/newsite')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = ROOT / path
            await (route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'}) if f.is_file() else route.fulfill(status=404, body='nf'))
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://nova.test/'); await pg.wait_for_timeout(300)
        await pg.click('#btnSongs'); await pg.click('.song[data-id=song2] [data-a=play]'); await pg.click('#btnPlay'); await pg.wait_for_timeout(400)
        print('first play prompt:', await pg.evaluate("document.querySelector('#infoTitle').textContent"), '| visible', await pg.is_visible('#infoModal'))
        await pg.click('#infoModal [data-i="1"]'); await pg.wait_for_selector('#calibModal:not(.hidden)')
        # bot taps 200 ms after every click (like earphones that play 200 ms late)
        await pg.evaluate("""(()=>{const AE=__nova.AE,pad=document.getElementById('calibPad');const t0=AE.ctx.currentTime+1.0-0.0;let k=0;
          const loop=()=>{const heard=AE.heardTime(performance.now());const beat=Math.round((heard-(window.__t0))/0.6);
            if(window.__next===undefined)window.__next=4; const due=window.__t0+window.__next*0.6+0.2; if(heard>=due&&window.__next<20){pad.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));window.__next++;} if(window.__next<20)requestAnimationFrame(loop);};
          window.__t0=AE.ctx.currentTime+1.0;requestAnimationFrame(loop);})()""")
        await pg.wait_for_timeout(14000)
        print('calibration result:', await pg.evaluate("document.querySelector('#calibCount').textContent"), '| S.offset =', await pg.evaluate("__nova.S.offset"))
        await pg.click('#calibClose')
        await pg.click('#btnPlay'); await pg.wait_for_timeout(5000)
        await pg.click('#btnPause'); await pg.wait_for_timeout(200)
        v0 = await pg.evaluate("document.querySelector('#syncVal').textContent")
        await pg.click('[data-sync="10"]'); await pg.click('[data-sync="10"]'); await pg.click('[data-sync="-10"]')
        print('pause sync:', v0, '->', await pg.evaluate("document.querySelector('#syncVal').textContent"), '| S.offset', await pg.evaluate("__nova.S.offset"))
        await pg.screenshot(path='/tmp/shots/sync_pause.png')
        await pg.click('#btnResume'); await pg.wait_for_timeout(3600)
        # with offset O the note at time t must reach the judge line when the device clock says audio position t+O
        r = await pg.evaluate("(()=>{const G=__nova.G,S=__nova.S;const perf=performance.now();const audioPos=__nova.AE.heardTime(perf)-G.ctxStart;return {songTime:+G.clk.as.toFixed(3),audioPos:+audioPos.toFixed(3),diff_ms:Math.round((audioPos-G.clk.as)*1000),offset:S.offset}})()")
        print('alignment:', r)
        print('ERRORS', errs); await b.close()
asyncio.run(main())
