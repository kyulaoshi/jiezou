# Upgrade path: a phone that used the OLD version (songs saved with url music/songN.mp3) opens the NEW version.
import asyncio, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
OLD, NEW = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
root = {'d': OLD}
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'; f = root['d'] / path
            if f.is_file(): await route.fulfill(status=200, body=f.read_bytes(), headers={'content-type': mimetypes.guess_type(str(f))[0] or 'application/octet-stream'})
            else: await route.fulfill(status=404, body='nf')
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); toasts = []
        await pg.goto('http://nova.test/'); await pg.click('#btnSongs')
        await pg.click('.song[data-id=song2] [data-a=rep]'); await pg.wait_for_selector('#infoModal:not(.hidden)', timeout=60000)
        print('old version: song2 analysed and saved')
        root['d'] = NEW
        await pg.reload(); await pg.wait_for_timeout(600)
        await pg.evaluate("new MutationObserver(()=>{const t=document.querySelector('#toast');if(t.classList.contains('show'))window.__t=(window.__t||[]).concat(t.textContent)}).observe(document.querySelector('#toast'),{attributes:true})")
        print('saved url now:', await pg.evaluate("__nova.Lib.byId('song2').url"))
        await pg.click('#btnSongs'); await pg.click('.song[data-id=song2] [data-a=play]'); await pg.click('#btnPlay')
        await pg.wait_for_timeout(4000)
        print('state:', await pg.evaluate("__nova.G.state"), '| toasts:', await pg.evaluate("window.__t||[]"))
        await b.close()
asyncio.run(main())
