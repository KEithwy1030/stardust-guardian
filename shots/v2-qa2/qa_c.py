import json, os, threading, http.server, functools, time
from playwright.sync_api import sync_playwright

ROOT = os.path.expanduser('~/workspace/research/ai-game-factory/stardust-guardian')
OUT = os.path.join(ROOT, 'shots/v2-qa2'); os.makedirs(OUT, exist_ok=True)
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT,'dist'))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8934), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8934/?debug=1&renderer=canvas'

BOT = r"""(pref, mobile) => {
  if (window.__botTimer) clearInterval(window.__botTimer);
  const B = window.__bot = {choices:[], hurts:0, hurtDmg:0, lastHp:null, dashes:0, evoAt:null, bossAt:null};
  const down = new Set();
  const key = (code, isDown) => window.dispatchEvent(new KeyboardEvent(isDown?'keydown':'keyup', {code, bubbles:true}));
  const setKeys = want => {
    for (const k of [...down]) if (!want.has(k)) { key(k,false); down.delete(k); }
    for (const k of want) if (!down.has(k)) { key(k,true); down.add(k); }
  };
  let joyDown = false;
  const ptr = (type,x,y) => {
    const el = document.getElementById('app');
    const ev = new PointerEvent(type, {pointerId:7, clientX:x, clientY:y, bubbles:true, pointerType:'touch', isPrimary:true});
    (type==='pointerdown'?el:window).dispatchEvent(ev);
  };
  window.__botTimer = setInterval(() => {
    const s = window.__sim && window.__sim.state; if (!s) return;
    if (B.lastHp !== null && s.player.hp < B.lastHp - 0.01) { B.hurts++; B.hurtDmg += B.lastHp - s.player.hp; }
    B.lastHp = s.player.hp;
    if (s.evolvedWeapons.length && B.evoAt === null) B.evoAt = s.time;
    if (s.boss && B.bossAt === null) B.bossAt = s.time;
    if (s.pendingChoices && s.pendingChoices.length) {
      let bi=0, bs=999;
      s.pendingChoices.forEach((c,i)=>{ const sc = pref.indexOf(c.id); const v = sc<0?50:sc; if(v<bs){bs=v;bi=i;} });
      B.choices.push({t:Math.round(s.time), opts:s.pendingChoices.map(c=>c.name||c.id),
                      picked:s.pendingChoices[bi].name||s.pendingChoices[bi].id});
      key('Digit'+(bi+1), true); key('Digit'+(bi+1), false);
      return;
    }
    if (s.phase !== 'playing') { setKeys(new Set()); return; }
    const px=s.player.pos.x, py=s.player.pos.y;
    let fx=0, fy=0, danger=0, nearest=1e9;
    for (const e of s.enemies) {
      const dx=e.pos.x-px, dy=e.pos.y-py, d=Math.hypot(dx,dy)||1;
      nearest=Math.min(nearest,d);
      if (d<360) { const w=((360-d)/360)**1.5 * (e.elite||e.kind==='boss'?2.4:1) * (e.charging?1.8:1);
        fx-=dx/d*w; fy-=dy/d*w; danger=Math.max(danger,w); }
    }
    for (const p of (s.enemyProjectiles||[])) {
      const dx=p.pos.x-px, dy=p.pos.y-py, d=Math.hypot(dx,dy)||1;
      if (d<170) { fx-=dx/d*0.9; fy-=dy/d*0.9; }
    }
    let tx=0, ty=0, hasT=false;
    if (s.chests && s.chests.length) { tx=s.chests[0].pos.x-px; ty=s.chests[0].pos.y-py; hasT=true; }
    else if (danger<0.45 && s.gems.length) {
      let bd=1e18; for (const g of s.gems){const d=(g.pos.x-px)**2+(g.pos.y-py)**2; if(d<bd){bd=d;tx=g.pos.x-px;ty=g.pos.y-py;}}
      hasT = bd>3600;
    }
    if (hasT) { const d=Math.hypot(tx,ty)||1; fx+=tx/d*0.65; fy+=ty/d*0.65; }
    const ox=-fy*0.4, oy=fx*0.4; fx+=ox; fy+=oy;
    if (Math.abs(fx)<0.05 && Math.abs(fy)<0.05) fx=1;
    if (nearest<78 && s.dashCooldown<=0) { key('Space',true); key('Space',false); B.dashes++; }
    if (mobile) {
      const cx=innerWidth/2, cy=innerHeight*0.62, m=Math.hypot(fx,fy)||1;
      if (!joyDown) { ptr('pointerdown',cx,cy); joyDown=true; }
      ptr('pointermove', cx+fx/m*58, cy+fy/m*58);
    } else {
      const want=new Set();
      if (fx>0.22) want.add('KeyD'); if (fx<-0.22) want.add('KeyA');
      if (fy>0.22) want.add('KeyS'); if (fy<-0.22) want.add('KeyW');
      setKeys(want);
    }
  }, 50);
}"""

SNAP = """() => { const s = window.__sim && window.__sim.state; if(!s) return null;
 return {phase:s.phase,time:s.time,kills:s.kills,hp:s.player.hp,lv:s.player.level,
  enemies:s.enemies.length,combo:s.combo,result:s.result,stardust:s.stardust,
  weapons:s.weapons.map(w=>w.id+':'+w.level),passives:s.passives.map(p=>p.id+':'+p.level),
  evolved:s.evolvedWeapons,newUnlocks:s.newUnlocks,
  boss:s.boss?{hp:Math.round(s.boss.hp),maxHp:s.boss.maxHp,phase:s.boss.phase}:null,
  bot:window.__bot?{hurts:window.__bot.hurts,hurtDmg:Math.round(window.__bot.hurtDmg),
    dashes:window.__bot.dashes,evoAt:window.__bot.evoAt,bossAt:window.__bot.bossAt,
    choices:window.__bot.choices}:null}; }"""

PREF1 = ['blades','nova','chain','cannon','amp','spread','haste','vitality','armor','magnet']
PREF2 = ['meteor','gravity','comets','field','scatter','nova','chain','blades','cannon','haste','spread','amp']

def play(page, label, pref, cap_s, mobile=False):
    log = {'label':label,'samples':[]}; shots=set(); t0=time.time(); last=-99
    def shot(name):
        if name not in shots:
            shots.add(name); page.screenshot(path=os.path.join(OUT,f'{label}-{name}.jpg'),type='jpeg',quality=70)
    page.evaluate(BOT, [pref, mobile])
    while time.time()-t0 < cap_s:
        st = page.evaluate(SNAP)
        if not st: page.wait_for_timeout(500); continue
        if st['time']-last >= 15:
            last = st['time']; log['samples'].append(st)
            json.dump(log, open(os.path.join(OUT,f'{label}-partial.json'),'w'), ensure_ascii=False)
        if st['time']>8: shot('10s')
        if st['time']>148: shot('150s-turnaround')
        if st['time']>295: shot('300s')
        if st['evolved']: shot('evolution')
        if st['boss']: shot('boss')
        if st['phase'] in ('dead','victory') or st['result']:
            page.wait_for_timeout(2000); shot('settlement')
            log['end'] = st
            log['settlement_text'] = page.evaluate("()=>document.body.innerText.slice(0,1600)")
            break
        page.wait_for_timeout(700)
    else:
        log['end'] = {'timeout':True,'last':log['samples'][-1] if log['samples'] else None}
        shot('timeout')
    json.dump(log, open(os.path.join(OUT,f'{label}-partial.json'),'w'), ensure_ascii=False)
    return log

def click_text(page, pat):
    page.evaluate("""(pat)=>{const els=[...document.querySelectorAll('button,div')];
      const el=els.find(e=>new RegExp(pat).test(e.innerText||'')&&e.innerText.length<30);
      if(el)el.click();}""", pat)

result={'errors':[],'failed':[],'runs':[]}
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=swiftshader'])
    ctx=b.new_context(viewport={'width':1024,'height':640})
    page=ctx.new_page()
    page.on('console',lambda m: result['errors'].append(m.text[:200]) if m.type=='error' else None)
    page.on('pageerror',lambda e: result['errors'].append(str(e)[:200]))
    page.on('requestfailed',lambda r: result['failed'].append(r.url))
    page.goto(URL); page.wait_for_timeout(3500)
    page.screenshot(path=os.path.join(OUT,'title.jpg'),type='jpeg',quality=70)
    result['title_text']=page.evaluate("()=>document.body.innerText.slice(0,1000)")
    for label,pref,cap in [('run3',PREF1,900)]:
        click_text(page,'开始守卫'); page.wait_for_timeout(2000)
        result['runs'].append(play(page,label,pref,cap,mobile=True))
        json.dump(result,open(os.path.join(OUT,'qa2c-log.json'),'w'),ensure_ascii=False)
        page.wait_for_timeout(800)
        result[f'after_{label}']=page.evaluate("()=>document.body.innerText.slice(0,1400)")
        click_text(page,'放弃'); page.wait_for_timeout(1500); result[f'after_abandon_{label}']=page.evaluate("()=>document.body.innerText.slice(0,1400)"); page.screenshot(path=os.path.join(OUT,f'settlement2-{label}.jpg'),type='jpeg',quality=70); click_text(page,'返回|主页|回标题|再来一局'); page.wait_for_timeout(1500)
        page.screenshot(path=os.path.join(OUT,f'title-after-{label}.jpg'),type='jpeg',quality=70)
        result[f'title_after_{label}']=page.evaluate("()=>document.body.innerText.slice(0,1000)")
        json.dump(result,open(os.path.join(OUT,'qa2c-log.json'),'w'),ensure_ascii=False)
    ctx.close()
    ctx2=b.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    mp=ctx2.new_page()
    mp.on('pageerror',lambda e: result['errors'].append('mobile:'+str(e)[:200]))
    mp.goto(URL); mp.wait_for_timeout(3500)
    mp.screenshot(path=os.path.join(OUT,'mobile-title.jpg'),type='jpeg',quality=70)
    click_text(mp,'开始守卫'); mp.wait_for_timeout(2000)
    result['mobile']={'label':'mobile','end':'skipped','samples':[]}
    b.close()
json.dump(result,open(os.path.join(OUT,'qa2c-log.json'),'w'),ensure_ascii=False)
print('DONE errors',len(result['errors']),'failed',len(result['failed']))
for r in result['runs']+[result['mobile']]: print(r['label'],r['end'])
