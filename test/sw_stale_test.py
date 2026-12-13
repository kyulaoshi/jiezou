# Does a phone that already cached the OLD melody data get the NEW data after an update?
import asyncio, functools, http.server, json, shutil, threading, sys, os, subprocess
from playwright.async_api import async_playwright
OLD, NEW, SITE = '/tmp/sw_old', '/tmp/sw_new', '/tmp/sw_site'
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def swap(src):
    shutil.rmtree(SITE, ignore_errors=True); shutil.copytree(src, SITE)
swap(OLD)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8897), functools.partial(Q, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome')
        ctx = await b.new_context(); pg = await ctx.new_page()
        await pg.goto('http://localhost:8897/'); await pg.evaluate("navigator.serviceWorker.ready"); await pg.wait_for_timeout(1500)
        await pg.reload(); await pg.wait_for_timeout(800)
        r = await pg.evaluate("(async()=>{const s=__nova.Lib.byId('song2');await __nova.Lib.ensureAnalysis(s);return [s.analysis.vocalNotes[0][0], s.analysis.vocalVer||null]})()")
        print('old site     -> first sung note', r)
        swap(NEW)  # the update is deployed
        await pg.reload(); await pg.wait_for_timeout(1500); await pg.reload(); await pg.wait_for_timeout(1000)
        r = await pg.evaluate("(async()=>{const s=__nova.Lib.byId('song2');await __nova.Lib.ensureAnalysis(s);const j=await (await fetch(s.melodyUrl)).json();return [s.analysis.vocalNotes[0][0], s.analysis.vocalVer||null, j.refined||'(old file)']})()")
        print('after update -> first sung note', r, '(new data starts at 2.635)')
        await b.close()
asyncio.run(main()); srv.shutdown()
