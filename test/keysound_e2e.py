# Key sounds on the user's songs: violin (SoundFont) and synthesizer, at the song's melody pitch.
# Then offline: the page, the string SoundFont and an already-played song keep working without network.
import asyncio, functools, http.server, json, threading, sys
from playwright.async_api import async_playwright
ROOT = sys.argv[1] if len(sys.argv) > 1 else '/home/claude/proj'
BOT = open('/home/claude/rs/test/e2e.py').read().split("BOT='''")[1].split("'''")[0]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8899), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
HOOK = """(()=>{const AE=__nova.AE;window.__k=[];const o=AE.sfNote.bind(AE);AE.sfNote=(pr,k,v,w,d)=>{__k.push({k,name:pr.preset.name});return o(pr,k,v,w,d);};
const s=AE.synth.bind(AE);AE.synth=(m,v,h,w)=>{__k.push({k:m,name:'synth'});return s(m,v,h,w);};})()"""
RESULT = """(()=>{const G=__nova.G;const hit=G.notes.filter(n=>n.hj>=0&&n.hj<4);const a=__k.map(x=>x.k).sort((x,y)=>x-y).join(),b=hit.map(n=>n.midi).sort((x,y)=>x-y).join();
  return {song:G.song.title,cnt:G.st.cnt,sounds:[...new Set(__k.map(x=>x.name))],keySounds:__k.length,hits:hit.length,pitchMatch:a===b,first:__k.slice(0,8).map(x=>x.k)}})()"""

async def play(pg, secs):
    await pg.evaluate("window.__k=[]")
    await pg.evaluate('(()=>{' + BOT + ' return 1;})()')
    await pg.click('#btnPlay'); await pg.wait_for_timeout(400); await pg.evaluate('__bot()')
    await pg.wait_for_timeout(secs * 1000)
    r = await pg.evaluate(RESULT)
    await pg.click('#btnPause'); await pg.click('#btnQuit'); await pg.wait_for_timeout(300)
    return r

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        await pg.goto('http://localhost:8899/'); await pg.evaluate("navigator.serviceWorker.ready"); await pg.wait_for_timeout(1500)
        await pg.click('#btnSettings'); await pg.wait_for_timeout(200)
        print('instrument options:', await pg.evaluate("[...document.querySelectorAll('#instSelect option')].map(o=>o.textContent)"))
        print('default:', await pg.evaluate("document.querySelector('#instSelect').selectedOptions[0].textContent"))
        await pg.select_option('#instSelect', 'sf:strings:0:40')
        await pg.wait_for_function("__nova.SFM.fonts.every(f=>f.state==='ready')", timeout=60000)
        print('status:', await pg.evaluate("document.querySelector('#sfStatus').innerText.replace(/\\n/g,' | ')"))
        await pg.screenshot(path='/tmp/shots/k_settings.png')
        await pg.click('#settingsModal [data-close]')
        print('songs:', await pg.evaluate("__nova.Lib.songs.map(s=>s.title)"))
        await pg.click('#btnSongs'); await pg.click('.song[data-id="song2"] [data-a=play]'); await pg.click('#homeDiff [data-d=normal]')
        await pg.evaluate(HOOK)
        print('VIOLIN', json.dumps(await play(pg, 12), ensure_ascii=False))
        await pg.screenshot(path='/tmp/shots/k_home.png')
        await pg.evaluate("__nova.S.hitSound='synth'")
        print('SYNTH ', json.dumps(await play(pg, 8), ensure_ascii=False))
        await pg.evaluate("__nova.S.hitSound='sf'; __nova.S.keyInst='strings:0:42'")
        await ctx.set_offline(True); await pg.reload(); await pg.wait_for_timeout(800)
        await pg.evaluate(HOOK)
        print('OFFLINE page:', await pg.title())
        await pg.click('#btnSettings'); await pg.select_option('#instSelect', 'sf:strings:0:42'); await pg.click('#settingsModal [data-close]')
        await pg.click('#btnSongs'); await pg.click('.song[data-id="song2"] [data-a=play]')
        print('OFFLINE CELLO', json.dumps(await play(pg, 8), ensure_ascii=False))
        print('ERRORS', errs)
        await b.close()
asyncio.run(main()); srv.shutdown()
