import asyncio, sys, json
from playwright.async_api import async_playwright
URL='file:///home/claude/rs/dist/index.html'
BOT='''window.__bot=()=>{const {G}=__nova;const cv=document.getElementById('gc');let i=0;const pend=[];let pid=100;window.__botErr=[];
function step(){if(G.state==='end')return;requestAnimationFrame(step);if(G.state!=='play')return;
const now=G.clk.as+(performance.now()-G.clk.ap)/1000;const N=G.notes;
while(i<N.length&&N[i].t<=now+0.004){const n=N[i++];if(n.skip)continue;const r=cv.getBoundingClientRect(),g=G.geo;const x=r.left+g.left+(n.lane+0.5)*g.lw,y=r.top+g.judgeY;const id=pid++;window.__botErr.push(now-n.t);
cv.dispatchEvent(new PointerEvent('pointerdown',{pointerId:id,clientX:x,clientY:y,bubbles:true,cancelable:true}));pend.push({id,x,y,at:n.end?n.end+0.03:now+0.04});}
for(let k=pend.length-1;k>=0;k--)if(pend[k].at<=now){const p=pend[k];cv.dispatchEvent(new PointerEvent('pointerup',{pointerId:p.id,clientX:p.x,clientY:p.y,bubbles:true}));pend.splice(k,1);}}
requestAnimationFrame(step);};'''
async def main():
    diff=sys.argv[1] if len(sys.argv)>1 else 'normal'
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--autoplay-policy=no-user-gesture-required'])
        ctx=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,has_touch=True,is_mobile=True)
        await ctx.add_init_script('localStorage.setItem("nova_settings", JSON.stringify({lanes:%s, speed:6}))' % (sys.argv[2] if len(sys.argv)>2 else 4))
        pg=await ctx.new_page(); errs=[]
        pg.on('console',lambda m: errs.append(m.text) if m.type in('error','warning') else None)
        pg.on('pageerror',lambda e: errs.append('PAGEERR '+str(e)))
        await pg.goto(URL); await pg.wait_for_timeout(500)
        await pg.screenshot(path='/tmp/shots/1_home.png')
        await pg.click('#btnSongs'); await pg.wait_for_timeout(300)
        await pg.set_input_files('#fileInput2','/tmp/t128.mp3')
        await pg.wait_for_selector('#infoModal:not(.hidden)',timeout=30000); await pg.wait_for_timeout(300)
        await pg.screenshot(path='/tmp/shots/2_report.png')
        await pg.click('#infoModal [data-close]'); await pg.wait_for_timeout(300)
        await pg.screenshot(path='/tmp/shots/3_select.png')
        await pg.click('#select [data-back]'); await pg.click(f'#homeDiff [data-d={diff}]'); await pg.wait_for_timeout(200)
        await pg.screenshot(path='/tmp/shots/4_home2.png')
        await pg.evaluate('(()=>{'+BOT+' return 1;})()')
        await pg.click('#btnPlay'); await pg.wait_for_timeout(300); await pg.evaluate("(()=>{const cv=document.getElementById('gc');window.__ev={};['pointerdown','pointerup','lostpointercapture','pointercancel'].forEach(t=>cv.addEventListener(t,e=>{__ev[t]=(__ev[t]||0)+1}))})()"); await pg.evaluate('__bot()')
        await pg.wait_for_timeout(9000); print('pressed', await pg.evaluate('JSON.stringify([__nova.G.pressed,[...__nova.G.ptr].length,__ev])')); await pg.screenshot(path='/tmp/shots/5_game.png')
        await pg.wait_for_timeout(2600); await pg.screenshot(path='/tmp/shots/5b_game.png')
        info=await pg.evaluate('({out:__nova.AE.ctx.outputLatency, base:__nova.AE.ctx.baseLatency, ts:__nova.AE.ctx.getOutputTimestamp()})'); print('audio',info)
        await pg.wait_for_selector('#result.active',timeout=60000); await pg.wait_for_timeout(1200)
        await pg.screenshot(path='/tmp/shots/6_result.png')
        st=await pg.evaluate('({cnt:__nova.G.st.cnt,max:__nova.G.st.maxCombo,total:__nova.G.total,score:document.querySelector("#resScore").textContent,rank:document.querySelector("#resRank").textContent, bot:(a=>({n:a.length,max:Math.max(...a),mean:a.reduce((x,y)=>x+y,0)/a.length}))(window.__botErr)})')
        print(json.dumps(st))
        # editor
        await pg.click('#btnResHome'); await pg.click('#btnEditor'); await pg.wait_for_timeout(600)
        await pg.screenshot(path='/tmp/shots/7_editor.png')
        await pg.click('#edMore'); await pg.click('#edPlay'); await pg.wait_for_timeout(2500); await pg.click('#edPlay')
        box=await pg.locator('#ec').bounding_box()
        await pg.mouse.click(box['x']+box['width']*0.5, box['y']+box['height']*0.4)
        await pg.screenshot(path='/tmp/shots/8_editor2.png')
        # pause flow test
        await pg.click('#edTest'); await pg.wait_for_timeout(1500); await pg.click('#btnPause'); await pg.wait_for_timeout(300)
        await pg.screenshot(path='/tmp/shots/9_pause.png')
        await pg.click('#btnResume'); await pg.wait_for_timeout(3500)
        s=await pg.evaluate('__nova.G.state'); print('after resume state',s)
        print('ERRORS',errs)
        await b.close()
asyncio.run(main())
