import threading, http.server, functools, os
from playwright.sync_api import sync_playwright

ROOT = os.path.expanduser("~/workspace/research/ai-game-factory/stardust-guardian")
OUT = os.path.join(ROOT, "covers", "raw")
os.makedirs(OUT, exist_ok=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

handler = functools.partial(Quiet, directory=os.path.join(ROOT, "dist"))
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()

FF_JS = """
(targetT) => {
  const sim = window.__sim, dispatch = window.__dispatch;
  const s = sim.state;
  function botInput(t) {
    const p = s.player.pos; let fx = 0, fy = 0, nd = 1e9;
    for (const e of s.enemies) {
      const dx = p.x - e.pos.x, dy = p.y - e.pos.y, d = Math.hypot(dx, dy) || 1;
      if (d < nd) nd = d;
      if (d < 350) { const w = (350 - d) / 350; fx += (dx / d) * w * w * 3.2; fy += (dy / d) * w * w * 3.2; }
    }
    let tx = null, ty = null;
    if (s.chests.length) { tx = s.chests[0].pos.x; ty = s.chests[0].pos.y; }
    else if (nd > 145 && s.gems.length) {
      let bd = 1e18;
      for (const g of s.gems) { const d = (g.pos.x-p.x)**2 + (g.pos.y-p.y)**2; if (d < bd) { bd = d; tx = g.pos.x; ty = g.pos.y; } }
      if (bd > 420*420) tx = null;
    }
    if (tx !== null) { fx += (tx - p.x) / 160; fy += (ty - p.y) / 160; }
    for (const h of s.hazards) {
      const dx = p.x - h.pos.x, dy = p.y - h.pos.y, d = Math.hypot(dx, dy) || 1;
      if (d < h.radius + 90) { fx += (dx / d) * 3.5; fy += (dy / d) * 3.5; }
    }
    fx += -p.y / 900 + Math.cos(t * 0.35) * 0.35;
    fy += p.x / 900 + Math.sin(t * 0.35) * 0.35;
    fx += -p.x / 1400; fy += -p.y / 1400;
    const m = Math.hypot(fx, fy) || 1;
    return { moveX: fx / m, moveY: fy / m, dash: nd < 115 && s.dashCooldown <= 0 };
  }
  const PREF = { split:6, crit:5, amp:5, haste:5, cannon:5, blades:5, chain:4, comets:4, meteor:4, nova:3, gravity:3, scatter:3, spread:4, field:3 };
  let guard = 0;
  while (s.time < targetT && guard++ < 30000) {
    if (s.phase === 'levelup' && s.pendingChoices) {
      let best = 0, bs = -1e9;
      s.pendingChoices.forEach((o, i) => {
        let sc = (PREF[o.id] || 2) + (o.isNew ? 2 : 0) + (o.kind === 'weapon' ? 1 : 0);
        if (sc > bs) { bs = sc; best = i; }
      });
      dispatch(sim.chooseOption(best));
      continue;
    }
    if (s.phase !== 'playing') break;
    const evs = sim.step(1/30, botInput(s.time));
    if (evs.length) dispatch(evs);
  }
  return { time: s.time, phase: s.phase, kills: s.kills, level: s.player.level, enemies: s.enemies.length };
}
"""

HIDE_JS = """() => {
  const d = document.getElementById('debug'); if (d) d.style.display = 'none';
  document.querySelectorAll('.overlay.on').forEach(e => e.classList.remove('on'));
  document.querySelectorAll('body > *').forEach(e => {
    if (e.tagName !== 'CANVAS' && !e.querySelector('canvas')) e.style.visibility = 'hidden';
  });
}"""

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=swiftshader"])
    for w, h, name in [(1920, 1080, "clean-land"), (800, 1200, "clean-port")]:
        page = b.new_page(viewport={"width": w, "height": h})
        page.goto(f"http://127.0.0.1:{port}/?debug=1")
        page.wait_for_selector("#start-btn", timeout=90000, state="attached")
        for _ in range(12):
            page.wait_for_timeout(3000)
            page.evaluate("() => document.getElementById('start-btn').click()")
            try:
                page.wait_for_function("() => !!window.__sim", timeout=4000)
                break
            except Exception:
                continue
        page.wait_for_timeout(1200)
        st = page.evaluate(FF_JS, 115)
        print(name, st, flush=True)
        page.evaluate("""() => { const s = window.__sim.state;
          if (s.phase === 'levelup') window.__dispatch(window.__sim.chooseOption(0)); }""")
        page.evaluate(HIDE_JS)
        page.keyboard.down("d"); page.wait_for_timeout(800); page.keyboard.up("d")
        page.keyboard.down("s"); page.wait_for_timeout(600); page.keyboard.up("s")
        page.screenshot(timeout=90000, path=os.path.join(OUT, f"cover-{name}.png"))
        print(" shot", name, flush=True)
        page.close()
    b.close()
srv.shutdown()
print("done")
