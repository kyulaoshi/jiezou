# Plays a built-in song from the package (served through Playwright routing, no server needed)
import asyncio, mimetypes, pathlib, sys
from playwright.async_api import async_playwright
BOT = open('/home/claude/rs/test/e2e.py').read().split("BOT='''")[1].split("'''")[0]
ROOT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else '/home/claude/proj')
SONG = sys.argv[1] if len(sys.argv) > 1 else 'song2'

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
        async def serve(route):
            path = route.request.url.split('nova.test/', 1)[1].split('?')[0] or 'index.html'
            f = ROOT / path
            if f.is_file():
                await route.fulfill(status=200, body=f.read_bytes(), content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
            else:
                await route.fulfill(status=404, body='not found')
        await ctx.route('http://nova.test/**', serve)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
        await pg.goto('http://nova.test/'); await pg.wait_for_timeout(600)
        await pg.click('#btnSongs'); await pg.wait_for_timeout(300)
        await pg.click(f'.song[data-id={SONG}] [data-a=rep]')
        await pg.wait_for_selector('#infoModal:not(.hidden)', timeout=60000); await pg.wait_for_timeout(300)
        await pg.screenshot(path=f'/tmp/shots/b_report_{SONG}.png')
        await pg.click('#infoModal [data-close]'); await pg.wait_for_timeout(300)
        await pg.screenshot(path='/tmp/shots/b_list.png')
        await pg.click(f'.song[data-id={SONG}] [data-a=play]'); await pg.click('#homeDiff [data-d=normal]')
        await pg.screenshot(path='/tmp/shots/b_home.png')
        await pg.evaluate('(()=>{' + BOT + ' return 1;})()')
        await pg.click('#btnPlay'); await pg.wait_for_timeout(300); await pg.evaluate('__bot()')
        await pg.wait_for_timeout(40000); await pg.screenshot(path=f'/tmp/shots/b_game_{SONG}.png')
        print(await pg.evaluate('JSON.stringify({cnt:__nova.G.st.cnt,combo:__nova.G.st.combo,title:__nova.G.song.title,notes:__nova.G.notes.length})'))
        print('ERR', errs)
        await b.close()

asyncio.run(main())
