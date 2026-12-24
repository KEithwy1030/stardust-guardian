#!/usr/bin/env python3
"""Deploy Stardust Guardian: source -> main, dist -> gh-pages, enable Pages.
Auth via vault PAT surrogate (custom.github-pat), same pattern as connector gh.py.
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response  # noqa: E402

CRED = "custom.github-pat"
HOSTS = ["api.github.com"]
BASE = "https://api.github.com"
ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = "stardust-guardian"


def call(method, path, payload=None, ok_codes=()):
    import http.client
    import time

    url = BASE + path
    data = json.dumps(payload).encode() if payload is not None else None
    last_err = None
    for attempt in range(4):
        req = urllib.request.Request(url, data=data, method=method.upper())
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("X-GitHub-Api-Version", "2022-11-28")
        if data:
            req.add_header("Content-Type", "application/json")
        add_surrogate_to_request(req, CRED, allowed_hosts=HOSTS)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status == 204:
                    return {"ok": True, "status": 204}
                return read_json_response(resp)
        except urllib.error.HTTPError as e:
            if e.code in ok_codes:
                return {"ok": False, "status": e.code}
            if e.code >= 500 and attempt < 3:
                last_err = e
                time.sleep(2 * (attempt + 1))
                continue
            body = e.read().decode("utf-8", "replace")[:500]
            raise SystemExit(f"error: {method} {path} HTTP {e.code}: {body}")
        except (http.client.RemoteDisconnected, urllib.error.URLError, TimeoutError) as e:
            last_err = e
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise SystemExit(f"error: {method} {path} network: {e}")
    raise SystemExit(f"error: {method} {path} retries exhausted: {last_err}")


def collect(base, skip_dirs=(), skip_files=()):
    out = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in skip_dirs]
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, base)
            if rel in skip_files:
                continue
            out.append((rel.replace(os.sep, "/"), full))
    return sorted(out)


def push_tree(owner, files, branch, message):
    # blob 复用（2026-12-24）：全量逐文件上传 657 文件/130MB 被超时杀掉、gh-pages 没轮到。
    # 先拉分支现有 tree，本地算 git blob sha，未变文件直接引用已有 sha，只上传变更/新增。
    ref = call("GET", f"/repos/{owner}/{REPO}/git/ref/heads/{branch}",
               ok_codes=(404,))
    parents = [ref["object"]["sha"]] if ref.get("object") else []
    existing = {}
    if parents:
        commit0 = call("GET", f"/repos/{owner}/{REPO}/git/commits/{parents[0]}")
        tree0 = call("GET", f"/repos/{owner}/{REPO}/git/trees/"
                     f"{commit0['tree']['sha']}?recursive=1")
        existing = {i["path"]: i["sha"] for i in tree0.get("tree", [])
                    if i.get("type") == "blob"}
    import hashlib
    tree_items = []
    uploaded = 0
    seen = set()
    for rel, full in files:
        seen.add(rel)
        with open(full, "rb") as f:
            raw = f.read()
        sha = hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest()
        if existing.get(rel) == sha:
            continue  # 未变：base_tree 里已有，不进增量清单
        blob = call("POST", f"/repos/{owner}/{REPO}/git/blobs",
                    {"content": base64.b64encode(raw).decode(),
                     "encoding": "base64"})
        uploaded += 1
        tree_items.append({"path": rel, "mode": "100644",
                           "type": "blob", "sha": blob["sha"]})
    # 本地已删文件：增量 tree 里 sha=null 表示删除
    for rel in existing:
        if rel not in seen:
            tree_items.append({"path": rel, "mode": "100644",
                               "type": "blob", "sha": None})
    print(f"{branch}: {len(files)} files, {uploaded} blobs uploaded, "
          f"{len(tree_items)} tree changes", flush=True)
    if parents and not tree_items:
        print(f"{branch}: no changes, already at {parents[0][:10]}", flush=True)
        return
    # 增量建 tree（base_tree+变更项）：全量 655 项建 tree 实测 422 超时
    payload = {"tree": tree_items}
    if parents:
        payload["base_tree"] = commit0["tree"]["sha"]
    tree = call("POST", f"/repos/{owner}/{REPO}/git/trees", payload)
    commit = call("POST", f"/repos/{owner}/{REPO}/git/commits",
                  {"message": message, "tree": tree["sha"], "parents": parents})
    if parents:
        call("PATCH", f"/repos/{owner}/{REPO}/git/refs/heads/{branch}",
             {"sha": commit["sha"], "force": True})
    else:
        call("POST", f"/repos/{owner}/{REPO}/git/refs",
             {"ref": f"refs/heads/{branch}", "sha": commit["sha"]})
    print(f"{branch}: {len(files)} files -> {commit['sha'][:10]}")


def main():
    owner = call("GET", "/user")["login"]
    print("owner:", owner)
    r = call("POST", "/user/repos",
             {"name": REPO, "private": False, "auto_init": True,
              "description": "Stardust Guardian - top-down arena survival, built with OpenAI game-studio skill"},
             ok_codes=(422,))
    print("repo:", "created" if r.get("id") else "already exists")

    # 先推构建上线，再推源码：源码推送出问题不许挡住站点更新。
    # crazygames-single 是构建产物（8.7MB 单文件），不进源码树。
    dist = collect(os.path.join(ROOT, "dist"))
    push_tree(owner, dist, "gh-pages", "Stardust Guardian build")

    source = collect(ROOT, skip_dirs=("node_modules", "dist", "assets-raw",
                                      "__pycache__", "crazygames-single"),
                     skip_files=("deploy.py",))
    # deploy.py itself belongs in source too
    source.append(("deploy.py", os.path.join(ROOT, "deploy.py")))
    push_tree(owner, source, "main", "Stardust Guardian source")

    pages = call("POST", f"/repos/{owner}/{REPO}/pages",
                 {"source": {"branch": "gh-pages", "path": "/"}},
                 ok_codes=(409,))
    print("pages:", pages.get("html_url") or pages)
    print(f"URL: https://{owner.lower()}.github.io/{REPO}/")


if __name__ == "__main__":
    main()
