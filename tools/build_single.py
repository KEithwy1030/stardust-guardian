#!/usr/bin/env python3
"""把现有 dist 打成单文件 index.html（CrazyGames 逐文件拖放用）。
不改游戏逻辑：内联 JS bundle、字体 data URI、图片 base64 映射，
注入垫片拦截 Image src（Phaser loader）与 DOM img（MutationObserver 改写）。
"""
import base64, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")
OUT = os.path.join(ROOT, "crazygames-single")
os.makedirs(OUT, exist_ok=True)

html = open(os.path.join(DIST, "index.html"), encoding="utf-8").read()

# 字体内联
for name in ("noto-sans-sc-bold.woff2", "huangyou.woff2"):
    data = base64.b64encode(open(os.path.join(DIST, "fonts", name), "rb").read()).decode()
    html = html.replace(f'url("fonts/{name}")', f'url("data:font/woff2;base64,{data}")')
assert "fonts/" not in html, "font url left"

# favicon 内联（单文件不留外链）
fav = os.path.join(DIST, "favicon.png")
if os.path.exists(fav):
    data = base64.b64encode(open(fav, "rb").read()).decode()
    html = html.replace('href="favicon.png"', f'href="data:image/png;base64,{data}"')

# 图片映射（仅顶层被引用的 png）
assets = {}
for fn in sorted(os.listdir(os.path.join(DIST, "assets"))):
    if fn.endswith(".png"):
        data = base64.b64encode(open(os.path.join(DIST, "assets", fn), "rb").read()).decode()
        assets[f"assets/{fn}"] = f"data:image/png;base64,{data}"

shim = """
<script>
(function(){
  // CrazyGames 包强制默认英文：无 ?lang= 时注入 lang=en（压过浏览器语言与存档选择）；
  // 显式 ?lang=zh 保留中文（老k试玩链接靠它），?lang=en 不动。
  try {
    var q = new URLSearchParams(location.search);
    if (!q.has('lang')) {
      q.set('lang', 'en');
      history.replaceState(null, '', location.pathname + '?' + q.toString() + location.hash);
    }
  } catch (e) { /* 沙箱 iframe 禁 replaceState 时退回存档强制 */ 
    try {
      var k = 'stardust-guardian:profile-v2';
      var p = JSON.parse(localStorage.getItem(k) || '{}');
      if (!new URLSearchParams(location.search).has('lang')) { p.lang = 'en'; localStorage.setItem(k, JSON.stringify(p)); }
    } catch (e2) {}
  }
  var MAP = __ASSET_MAP__;
  function resolve(v){
    if (typeof v !== 'string') return v;
    var k = v.replace(/^\\.\\//, '');
    return MAP[k] || v;
  }
  // Phaser loader 走 XHR 拉图片 blob：改写请求 URL 到 data URI
  var xhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url){
    arguments[1] = resolve(url);
    return xhrOpen.apply(this, arguments);
  };
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function(input, init){
      if (typeof input === 'string') input = resolve(input);
      return origFetch.call(this, input, init);
    };
  }
  // Phaser loader: new Image(); img.src = 'assets/x.png'
  var desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    get: desc.get,
    set: function(v){ desc.set.call(this, resolve(v)); },
    configurable: true, enumerable: desc.enumerable
  });
  // DOM innerHTML <img src="assets/x.png" onerror=...>: 解析器绕过 setter，
  // 用 MutationObserver 在 error 事件前改写属性。
  function fix(img){
    var s = img.getAttribute('src');
    if (s && MAP[s.replace(/^\\.\\//,'')]) img.setAttribute('src', resolve(s));
  }
  function scan(root){
    if (root.nodeType !== 1) return;
    if (root.tagName === 'IMG') fix(root);
    var imgs = root.querySelectorAll ? root.querySelectorAll('img') : [];
    for (var i = 0; i < imgs.length; i++) fix(imgs[i]);
  }
  new MutationObserver(function(muts){
    for (var i = 0; i < muts.length; i++) {
      var added = muts[i].addedNodes;
      for (var j = 0; j < added.length; j++) scan(added[j]);
      if (muts[i].type === 'attributes' && muts[i].target.tagName === 'IMG') fix(muts[i].target);
    }
  }).observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['src']});
})();
</script>
""".replace("__ASSET_MAP__", json.dumps(assets))

# JS bundle 内联
m = re.search(r'<script type="module" crossorigin src="\./assets/([^"]+\.js)"></script>', html)
assert m, "bundle script tag not found"
bundle = open(os.path.join(DIST, "assets", m.group(1)), encoding="utf-8").read()
bundle = bundle.replace("</script", "<\\/script")
html = html[:m.start()] + shim + '<script type="module">\n' + bundle + "\n</script>" + html[m.end():]

out_path = os.path.join(OUT, "index.html")
open(out_path, "w", encoding="utf-8").write(html)
print(f"{out_path} {os.path.getsize(out_path)/1048576:.2f} MB, {len(assets)} images inlined")
