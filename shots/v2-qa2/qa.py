import json, math, os, threading, http.server, functools, time
from playwright.sync_api import sync_playwright

ROOT = os.path.expanduser('~/workspace/research/ai-game-factory/stardust-guardian')
OUT = os.path.join(ROOT, 'shots/v2-qa2'); os.makedirs(OUT, exist_ok=True)
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.path.join(ROOT,'dist'))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8931), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8931/?debug=1&renderer=canvas'

SNAP = """() => { const s = window.__sim && window.__sim.state; if(!s) return null;
 return {phase:s.phase, time:s.time, kills:s.kills, hp:s.player.hp, maxHp:s.player.maxHp,
  lv:s.player.level, enemies:s.enemies.length, combo:s.combo, result:s.result,
  weapons:s.weapons.map(w=>w.id+':'+w.level), passives:s.passives.map(p=>p.id+':'+p.level),
  evolved:s.evolvedWeapons, stardust:s.stardust, newUnlocks:s.newUnlocks,
  boss: s.boss? {hp:s.boss.hp, maxHp:s.boss.maxHp, phase:s.boss.phase}:null,
  choices: s.pendingChoices? s.pendingChoices.map(c=>({id:c.id,name:c.name||c.title||''})):null,
  px:s.player.pos.x, py:s.player.pos.y, dashCd:s.dashCooldown,
  near: s.enemies.map(e=>({dx:e.pos.x-s.player.pos.x, dy:e.pos.y-s.player.pos.y, elite:e.elite, kind:e.kind}))
        .sort((a,b)=>(a.dx*a.dx+a.dy*a.dy)-(b.dx*b.dx+b.dy*b.dy)).slice(0,14),
  gems: s.gems.slice(0,40).map(g=>({dx:g.pos.x-s.player.pos.x, dy:g.pos.y-s.player.pos.y, v:g.value}))}; }"""

PREF1 = ['blades','nova','chain','cannon','amp','spread','haste','magnet','vitality','armor']
PREF2 = ['meteor','gravity','comets','field','nova','chain','blades','cannon','haste','spread']

def pick(choices, pref):
    best, bs = 0, 999
    for i,c in enumerate(choices):
        s = pref.index(c['id']) if c['id'] in pref else 50
        if s < bs: bs, best = s, i
    return best

def play(page, label, pref, cap_s, mobile=False):
    log = {'label':label,'samples':[],'choices':[],'events':[]}
    shots_done = set(); t0 = time.time(); last_sample = -99; keys_down = set()
    def shot(name):
        if name not in shots_done:
            shots_done.add(name)
            page.screenshot(path=os.path.join(OUT, f'{label}-{name}.jpg'), type='jpeg', quality=70)
    while time.time()-t0 < cap_s:
        st = page.evaluate(SNAP)
        if not st:
            page.wait_for_timeout(300); continue
        if st['choices']:
            i = pick(st['choices'], pref)
            log['choices'].append({'t':round(st['time'],1),'opts':[c['name'] or c['id'] for c in st['choices']],
                                   'picked':st['choices'][i]['name'] or st['choices'][i]['id']})
            page.keyboard.press(str(i+1)); page.wait_for_timeout(350); continue
        if st['phase'] in ('dead','victory') or st['result']:
            log['end'] = {k:st[k] for k in ('phase','time','kills','lv','result','stardust','newUnlocks','weapons','evolved')}
            page.wait_for_timeout(1500); shot('settlement')
            log['settlement_text'] = page.evaluate("()=>document.body.innerText.slice(0,1500)")
            break
        if st['time'] - last_sample >= 10:
            last_sample = st['time']
            log['samples'].append({k:st[k] for k in ('time','kills','hp','lv','enemies','combo','weapons','stardust','boss')})
            json.dump(log, open(os.path.join(OUT,f'{label}-partial.json'),'w'), ensure_ascii=False)
        if st['time'] > 8: shot('10s')
        if st['time'] > 148: shot('150s-turnaround')
        if st['evolved']: shot('evolution')
        if st['boss']: shot('boss')
        # movement: flee weighted + tangent orbit + gem pull when safe
        fx = fy = 0.0; danger = 0
        for e in st['near']:
            d = math.hypot(e['dx'], e['dy']) or 1
            if d < 300:
                w = (300-d)/300 * (2.2 if e['elite'] or e['kind']=='boss' else 1)
                fx -= e['dx']/d*w; fy -= e['dy']/d*w; danger = max(danger, w)
        if danger < 0.35 and st['gems']:
            g = min(st['gems'], key=lambda g: g['dx']**2+g['dy']**2)
            d = math.hypot(g['dx'], g['dy']) or 1
            if d > 60: fx += g['dx']/d*0.7; fy += g['dy']/d*0.7
        # orbit tangent so we don't pin against walls / keep kiting circle
        fx += -fy*0.45; fy += fx*0.45
        if abs(fx) < 0.08 and abs(fy) < 0.08: fx = 1
        want = set()
        if fx > 0.25: want.add('d')
        if fx < -0.25: want.add('a')
        if fy > 0.25: want.add('s')
        if fy < -0.25: want.add('w')
        if mobile:
            # virtual joystick drag from center toward vector
            cx, cy = 195, 560; m = math.hypot(fx,fy) or 1
            page.mouse.move(cx, cy); page.mouse.down()
            page.mouse.move(cx+fx/m*55, cy+fy/m*55, steps=3); page.mouse.up()
        else:
            for k in keys_down - want: page.keyboard.up(k)
            for k in want - keys_down: page.keyboard.down(k)
            keys_down = want
            if danger > 1.5 and st['dashCd'] <= 0: page.keyboard.press(' ')
        page.wait_for_timeout(140)
    for k in keys_down: page.keyboard.up(k)
    log.setdefault('end', {'timeout':True, 'last': log['samples'][-1] if log['samples'] else None})
    return log

result = {'errors':[], 'failed':[], 'runs':[]}
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    ctx = b.new_context(viewport={'width':1280,'height':800})
    page = ctx.new_page()
    page.on('console', lambda m: result['errors'].append(m.text) if m.type=='error' else None)
    page.on('pageerror', lambda e: result['errors'].append(str(e)))
    page.on('requestfailed', lambda r: result['failed'].append(r.url))
    page.goto(URL); page.wait_for_timeout(3500)
    page.screenshot(path=os.path.join(OUT,'title.jpg'), type='jpeg', quality=70)
    result['title_text'] = page.evaluate("()=>document.body.innerText.slice(0,1200)")
    result['fps'] = page.evaluate("""()=>new Promise(res=>{let n=0;const t0=performance.now();
      const f=()=>{n++; if(performance.now()-t0<2000) requestAnimationFrame(f); else res(n/2)}; requestAnimationFrame(f)})""")
    for label, pref in [('run1',PREF1), ('run2',PREF2)]:
        # click start button (text match)
        page.evaluate("""()=>{const els=[...document.querySelectorAll('button,div')];
          const el=els.find(e=>/开始/.test(e.innerText||'') && e.innerText.length<30);
          if(el) el.click();}""")
        page.wait_for_timeout(2500)
        result['runs'].append(play(page, label, pref, cap_s=780))
        page.wait_for_timeout(1000)
        result[f'title_after_{label}'] = page.evaluate("()=>document.body.innerText.slice(0,1200)")
        page.screenshot(path=os.path.join(OUT,f'title-after-{label}.jpg'), type='jpeg', quality=70)
        # back to title if on settlement
        page.evaluate("""()=>{const els=[...document.querySelectorAll('button,div')];
          const el=els.find(e=>/返回|主页|标题/.test(e.innerText||'') && e.innerText.length<30);
          if(el) el.click();}""")
        page.wait_for_timeout(1500)
    ctx.close()
    # mobile fresh context
    ctx2 = b.new_context(viewport={'width':390,'height':844}, has_touch=True, is_mobile=True)
    mp = ctx2.new_page()
    mp.on('pageerror', lambda e: result['errors'].append('mobile:'+str(e)))
    mp.goto(URL); mp.wait_for_timeout(3500)
    mp.screenshot(path=os.path.join(OUT,'mobile-title.jpg'), type='jpeg', quality=70)
    mp.evaluate("""()=>{const els=[...document.querySelectorAll('button,div')];
      const el=els.find(e=>/开始/.test(e.innerText||'') && e.innerText.length<30);
      if(el) el.click();}""")
    mp.wait_for_timeout(2500)
    result['mobile'] = play(mp, 'mobile', PREF1, cap_s=330, mobile=True)
    b.close()

json.dump(result, open(os.path.join(OUT,'qa2-log.json'),'w'), ensure_ascii=False, indent=1)
print('DONE errors', len(result['errors']), 'failed', len(result['failed']), 'fps', result.get('fps'))
for r in result['runs']: print(r['label'], r['end'])
print('mobile', result['mobile']['end'])
