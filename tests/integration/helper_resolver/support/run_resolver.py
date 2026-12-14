"""Runs the REAL, UNMODIFIED resolver app (copied byte-for-byte into an isolated work dir so its cache is
isolated) with a pass-through ASGI recorder in front of it. Usage: run_resolver.py <workdir> <port> <jsonl>"""
import hashlib
import json
import os
import shutil
import sys
import time

workdir, port, record_path = sys.argv[1], int(sys.argv[2]), sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__))
repo_app = os.path.abspath(os.path.join(here, "..", "..", "..", "..", "resolver-service", "app.py"))
os.makedirs(workdir, exist_ok=True)
shutil.copyfile(repo_app, os.path.join(workdir, "app.py"))
sha = hashlib.sha256(open(repo_app, "rb").read()).hexdigest()
sha_copy = hashlib.sha256(open(os.path.join(workdir, "app.py"), "rb").read()).hexdigest()
assert sha == sha_copy
with open(record_path, "a") as f:
    f.write(json.dumps({"event": "resolver_start", "app_py_sha256": sha, "port": port}) + "\n")

sys.path.insert(0, workdir)
sys.path.insert(0, os.path.join(here))  # support/ holds the yt_dlp shim; must shadow the real package
import app as resolver  # noqa: E402  (the real module)
import yt_dlp  # noqa: E402
assert os.path.abspath(yt_dlp.__file__).startswith(here), "shim is not shadowing yt_dlp"
import uvicorn  # noqa: E402

KEY = os.environ.get("DHUN_RESOLVER_API_KEY", "")


class Recorder:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        body, status = b"", None

        async def recv():
            nonlocal body
            m = await receive()
            if m["type"] == "http.request":
                body += m.get("body", b"")
            return m

        async def snd(m):
            nonlocal status
            if m["type"] == "http.response.start":
                status = m["status"]
            await send(m)

        try:
            await self.app(scope, recv, snd)
        finally:
            h = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
            auth = h.get("authorization", "")
            with open(record_path, "a") as f:
                f.write(json.dumps({
                    "ts": time.time(), "event": "http", "method": scope["method"], "path": scope["path"],
                    "host": h.get("host"), "has_auth": bool(auth),
                    "auth_matches_configured_key": bool(KEY) and auth == f"Bearer {KEY}",
                    "content_type": h.get("content-type"),
                    "body": body.decode("utf-8", "replace")[:2000] if scope["method"] == "POST" else "",
                    "status": status}) + "\n")


resolver.app.add_middleware(Recorder)  # outermost: also records Host-header rejections
uvicorn.run(resolver.app, host="127.0.0.1", port=port, log_level="info")
