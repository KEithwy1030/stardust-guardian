import base64, json, math, os, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.expanduser("~/workspace/research/ai-game-factory/stardust-guardian")
SHOTS = os.path.join(ROOT, "shots")
URL = "http://127.0.0.1:8931/?debug=1&seed=424242"
errors = []

def hook(page, tag):
    page.on("pageerror", lambda e: errors.append(f"{tag} PAGEERROR {e}"))
    page.on("console", lambda m: errors.append(f"{tag} CONSOLE {m.text}")
            if m.type == "error" and "ERR_TUNNEL" not in m.text and "favicon" not in m.text else None)

def shot(page, ctx, path):
    cdp = ctx.new_cdp_session(page)
    r = cdp.send("Page.captureScreenshot", {"format": "png", "fromSurface": True})
    open(path, "wb").write(base64.b64decode(r["data"]))
    print("shot", os.path.basename(path), flush=True)

def on(page, sel):
    return page.evaluate(f"document.querySelector('{sel}')?.classList.contains('on') ?? false")

def mclick(page, sel):
    page.evaluate("(sel) => document.querySelector(sel)?.scrollIntoView({block:'center'})", sel)
    page.wait_for_timeout(300)
    bb = page.evaluate("""(sel) => { const el = document.querySelector(sel);
      if (!el) return null; const r = el.getBoundingClientRect();
      return {x: r.x, y: r.y, width: r.width, height: r.height}; }""", sel)
    assert bb and bb["width"] > 0, f"no box {sel} {bb}"
    page.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2)

STATE = """() => { const s = window.__sim?.state; if (!s) return null;
  return {phase: s.phase, time: +s.time.toFixed(1), kills: s.kills, hp: Math.round(s.player.hp),
    level: s.player.level, enemies: s.enemies.length, px: Math.round(s.player.pos.x), py: Math.round(s.player.pos.y)}; }"""

FF = """(target) => {
  const sim = window.__sim, s = sim.state;
  let guard = 0;
  const end = Math.min(target, s.time + 30);
  while (s.time < end && guard++ < 60 * 400) {
    if (s.phase !== 'playing') break;
    if (s.player.hp < 45) s.player.hp = 45; // QA保命下限，只为走到商人/结算验UI
    const p = s.player.pos; let fx = 0, fy = 0, nd = 1e9;
    for (const e of s.enemies) {
      const dx = p.x - e.pos.x, dy = p.y - e.pos.y, d = Math.hypot(dx, dy) || 1;
      if (d < nd) nd = d;
      if (d < 350) { const w = (350 - d) / 350; fx += dx / d * w * w * 3.2; fy += dy / d * w * w * 3.2; }
    }
    let tx = null, ty = null;
    if (s.chests.length) { tx = s.chests[0].pos.x; ty = s.chests[0].pos.y; }
    else if (nd > 145 && s.gems.length) {
      let best = null, bd = 1e18;
      for (const g of s.gems) { const d = (g.pos.x-p.x)**2 + (g.pos.y-p.y)**2; if (d < bd) { bd = d; best = g; } }
      if (best && bd < 420*420) { tx = best.pos.x; ty = best.pos.y; }
    }
    if (tx !== null) { fx += (tx - p.x) / 160; fy += (ty - p.y) / 160; }
    fx += -p.y / 900 - p.x / 1400; fy += p.x / 900 - p.y / 1400;
    const m = Math.hypot(fx, fy) || 1;
    const ev = sim.step(1/30, {moveX: fx/m, moveY: fy/m, dash: nd < 115 && s.dashCooldown <= 0});
    const ui = ev.filter(e => ['levelup','chestOpen','choice','choiceResolved','story','eventWarning','randomEvent','evolution','death','victory','eventPickup'].includes(e.type));
    if (ui.length) window.__dispatch(ui);
  }
  return {phase: s.phase, time: +s.time.toFixed(1), kills: s.kills, hp: Math.round(s.player.hp),
          level: s.player.level, enemies: s.enemies.length};
}"""

def ff_until(page, target, tag, pick_key="1", levelup_shot=None):
    for i in range(300):
        st = page.evaluate(FF, target)
        print(tag, "ff->", st, flush=True)
        if st["phase"] == "playing" and st["time"] >= target: return st
        if st["phase"] == "levelup":
            page.wait_for_timeout(900)
            if levelup_shot:
                shot(page, levelup_shot[0], levelup_shot[1])
                print(tag, "cards:", json.dumps(page.evaluate("document.querySelector('#cards')?.innerText"), ensure_ascii=False), flush=True)
                levelup_shot = None
            if on(page, "#levelup-overlay"):
                page.keyboard.press(pick_key); page.wait_for_timeout(500)
            continue
        if st["phase"] in ("choice", "dead", "victory", "dying"): return st
        page.wait_for_timeout(300)
    return page.evaluate(STATE)

def real_keyboard_segment(page, ctx, lang, seconds=60):
    down = set()
    def set_dir(dx, dy):
        want = set()
        if dx < -0.35: want.add("a")
        if dx > 0.35: want.add("d")
        if dy < -0.35: want.add("w")
        if dy > 0.35: want.add("s")
        for k in down - want: page.keyboard.up(k)
        for k in want - down: page.keyboard.down(k)
        down.clear(); down.update(want)
    t0 = time.time(); start = page.evaluate(STATE)
    while time.time() - t0 < seconds:
        if on(page, "#levelup-overlay"):
            for k in list(down): page.keyboard.up(k)
            down.clear(); page.keyboard.press("1"); page.wait_for_timeout(500); continue
        st = page.evaluate("""() => { const s = __sim.state, p = s.player.pos;
          let fx=0, fy=0, nd=1e9;
          for (const e of s.enemies) { const dx=p.x-e.pos.x, dy=p.y-e.pos.y, d=Math.hypot(dx,dy)||1;
            nd=Math.min(nd,d); if (d<350){const w=(350-d)/350; fx+=dx/d*w*w*3.2; fy+=dy/d*w*w*3.2;} }
          if (nd>160 && s.gems.length){ let b=s.gems[0],bd=1e18;
            for(const g of s.gems){const d=(g.pos.x-p.x)**2+(g.pos.y-p.y)**2; if(d<bd){bd=d;b=g;}}
            fx+=(b.pos.x-p.x)/160; fy+=(b.pos.y-p.y)/160; }
          const m=Math.hypot(fx,fy)||1;
          return {dx:fx/m, dy:fy/m, nd, kills:s.kills, time:+s.time.toFixed(1)}; }""")
        set_dir(st["dx"], st["dy"])
        if st["nd"] < 115: page.keyboard.press("Space")
        if st["kills"] >= 10 and st["time"] > 15: break
        page.wait_for_timeout(200)
    for k in list(down): page.keyboard.up(k)
    end = page.evaluate(STATE)
    print(lang, "keyboard segment:", start, "->", end,
          "moved:", round(math.hypot(end["px"]-start["px"], end["py"]-start["py"])), flush=True)
    shot(page, ctx, f"{SHOTS}/v4-qa-{lang}-combat.png")
    return end

def die_settle_download(page, ctx, lang):
    page.evaluate("""() => { const s = __sim.state;
      s.player.hp = 1; s.player.invulnUntil = 0; s.player.shield = false;
      for (const e of s.enemies) { e.pos.x = s.player.pos.x + 8; e.pos.y = s.player.pos.y; } }""")
    t0 = time.time(); clicked = False
    while time.time() - t0 < 180:
        # 低帧率环境 dying 演出推不动 sim：页内步进 dying/playing 直到 death 事件派发
        page.evaluate("""() => { const sim = __sim, s = sim.state;
          for (let i = 0; i < 90 && (s.phase === 'dying' || s.phase === 'playing'); i++) {
            const ev = sim.step(1/30, {moveX:0, moveY:0, dash:false});
            if (ev.length) window.__dispatch(ev);
          } }""")
        if on(page, "#revive-overlay"):
            shot(page, ctx, f"{SHOTS}/v4-qa-{lang}-revive.png")
            try:
                mclick(page, "#revive-skip-btn"); clicked = True
            except AssertionError:
                print(lang, "revive countdown expired before skip click", flush=True)
            break
        if on(page, "#death-overlay"): break
        if on(page, "#levelup-overlay"):
            page.keyboard.press("1")
        page.wait_for_timeout(250)
    print(lang, "revive skip clicked:", clicked, flush=True)
    page.wait_for_selector("#death-overlay.on", timeout=60000)
    page.wait_for_timeout(1200)
    shot(page, ctx, f"{SHOTS}/v4-qa-{lang}-settlement.png")
    txt = page.evaluate("document.querySelector('#death-panel')?.innerText")
    print(lang, "SETTLE:", json.dumps(txt, ensure_ascii=False), flush=True)
    with page.expect_download(timeout=30000) as dl:
        mclick(page, "#download-card-btn")
    path = f"{SHOTS}/v4-qa-{lang}-sharecard.png"
    dl.value.save_as(path)
    print(lang, "sharecard downloaded", os.path.getsize(path), "bytes", flush=True)

def run_lang(browser, lang, merchant=True):
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True,
                              locale="zh-CN" if lang == "zh" else "en-US")
    page = ctx.new_page(); hook(page, lang)
    page.goto(URL); page.wait_for_timeout(3000)
    label = page.evaluate("document.querySelector('#lang-btn')?.textContent")
    if (lang == "zh" and label == "中文") or (lang == "en" and label == "EN"):
        mclick(page, "#lang-btn"); page.wait_for_timeout(700)
    shot(page, ctx, f"{SHOTS}/v4-qa-{lang}-title.png")
    print(lang, "start btn:", page.evaluate("document.querySelector('#start-btn')?.textContent"), flush=True)
    mclick(page, "#start-btn"); page.wait_for_timeout(1500)
    print(lang, "started:", page.evaluate(STATE), flush=True)
    real_keyboard_segment(page, ctx, lang, seconds=60)
    # 快进到升级卡截图（先停在 levelup 不自动选：ff_until 会自动选，故先小步快进）
    st = ff_until(page, 45, lang, levelup_shot=(ctx, f"{SHOTS}/v4-qa-{lang}-levelup.png"))
    print(lang, "post-ff45:", st, flush=True)
    if lang == "zh" and merchant:
        st = ff_until(page, 235, "zh")
        print("zh pre-merchant:", st, "choice on:", on(page, "#choice-overlay"), flush=True)
        if on(page, "#choice-overlay"):
            page.wait_for_timeout(800)
            shot(page, ctx, f"{SHOTS}/v4-qa-zh-merchant.png")
            print("zh MERCHANT:", json.dumps(page.evaluate("document.querySelector('#choice-overlay .panel')?.innerText"), ensure_ascii=False), flush=True)
            mclick(page, "#choice-options .choice-opt:first-child")
            page.wait_for_timeout(900)
            print("zh after merchant buy:", page.evaluate(STATE), "choice on:", on(page, "#choice-overlay"), flush=True)
            if on(page, "#choice-overlay"):
                mclick(page, "#choice-options .choice-opt:last-child"); page.wait_for_timeout(600)
    die_settle_download(page, ctx, lang)
    ctx.close()

def run_vfx(browser):
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="zh-CN")
    page = ctx.new_page(); hook(page, "vfx")
    page.goto(URL); page.wait_for_timeout(3000)
    label = page.evaluate("document.querySelector('#lang-btn')?.textContent")
    if label == "中文": mclick(page, "#lang-btn"); page.wait_for_timeout(600)
    mclick(page, "#start-btn"); page.wait_for_timeout(1200)
    for _ in range(6):
        st = ff_until(page, 405, "vfx")
        print("vfx ff done:", st, flush=True)
        if st["time"] >= 405: break
        if on(page, "#choice-overlay"):
            mclick(page, "#choice-options .choice-opt:last-child"); page.wait_for_timeout(500)
    page.evaluate("() => { __sim.state.player.hp = 99999; __sim.state.player.maxHp = 99999; }")
    page.keyboard.down("d")
    for i in range(5):
        page.wait_for_timeout(4000)
        if on(page, "#levelup-overlay"): page.keyboard.press("1")
        if on(page, "#choice-overlay"): mclick(page, "#choice-options .choice-opt:last-child")
        st = page.evaluate(STATE)
        print("vfx live", i, st, flush=True)
        shot(page, ctx, f"{SHOTS}/v4-qa-vfx-{i}.png")
        page.keyboard.up("d" if i % 2 == 0 else "a")
        page.keyboard.down("a" if i % 2 == 0 else "d")
    page.keyboard.up("a"); page.keyboard.up("d")
    ctx.close()

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path="/home/hatch/.cache/ms-playwright/chromium-1260/chrome-linux64/chrome",
        args=["--disable-dev-shm-usage", "--mute-audio", "--autoplay-policy=no-user-gesture-required"])
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    if which in ("all", "zh"): run_lang(browser, "zh")
    if which == "zh2": run_lang(browser, "zh", merchant=False)
    if which in ("all", "en"): run_lang(browser, "en")
    if which in ("all", "vfx"): run_vfx(browser)
    browser.close()
print("JS_ERRORS:", json.dumps(errors, ensure_ascii=False) if errors else "NONE", flush=True)
