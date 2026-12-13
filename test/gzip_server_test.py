# Reproduces GitHub Pages behaviour: responses gzip-compressed, Content-Length = compressed size.
import asyncio, functools, gzip, http.server, threading, sys, os
from playwright.async_api import async_playwright
ROOT = sys.argv[1]
class GZ(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def send_head(self):
        path = self.translate_path(self.path)
        if os.path.isdir(path): path = os.path.join(path, 'index.html')
        if not os.path.isfile(path): self.send_error(404); return None
        data = gzip.compress(open(path, 'rb').read(), 6)
        self.send_response(200); self.send_header('Content-Type', self.guess_type(path)); self.send_header('Content-Encoding', 'gzip')
        self.send_header('Content-Length', str(len(data))); self.end_headers()
        import io; return io.BytesIO(data)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8898), functools.partial(GZ, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--autoplay-policy=no-user-gesture-required'])
        pg = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        await pg.goto('http://127.0.0.1:8898/'); await pg.wait_for_timeout(400)
        await pg.click('#btnSettings'); await pg.select_option('#instSelect', 'sf:strings:0:42')
        await pg.wait_for_function("__nova.SFM.fonts.every(f=>f.state==='ready'||f.state==='error')", timeout=60000)
        print(ROOT, '->', await pg.evaluate("document.querySelector('#sfStatus').innerText.replace(/\\n/g,' | ')"))
        await b.close()
asyncio.run(main()); srv.shutdown()
