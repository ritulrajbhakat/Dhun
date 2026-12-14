"""FAULT-INJECTION STUB (NOT the real resolver). Used only to produce malformed/hostile resolver responses
that the real resolver can never emit. Modes are chosen per provider_video_id via a JSON control file.
Usage: fault_resolver.py <port> <control.json> <jsonl>"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, control, record = int(sys.argv[1]), sys.argv[2], sys.argv[3]


def mode(video_id):
    try:
        return json.load(open(control)).get(video_id, "http500")
    except Exception:
        return "http500"


def rec(**kw):
    with open(record, "a") as f:
        f.write(json.dumps({"ts": time.time(), **kw}) + "\n")


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, ctype, body):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        vid = json.loads(raw or b"{}").get("provider_video_id", "")
        m = mode(vid)
        rec(event="post", path=self.path, video_id=vid, mode=m)
        if m == "bad_json":
            return self._send(200, "application/json", b"{this is not json")
        if m == "missing_field":
            return self._send(200, "application/json", json.dumps({"status": "success"}).encode())
        if m == "raw_garbage":
            return self._send(200, "audio/mpeg", b"NOT AUDIO " * 800)
        if m in ("url_404", "non_audio"):
            return self._send(200, "application/json", json.dumps({
                "direct_https_audio_url": f"http://127.0.0.1:{port}/cache/{vid}.mp3",
                "license_or_authorization_note": "stub", "status": "success"}).encode())
        return self._send(500, "text/plain", b"stub failure")

    def do_GET(self):
        vid = self.path.rsplit("/", 1)[-1].replace(".mp3", "")
        m = mode(vid)
        rec(event="get", path=self.path, video_id=vid, mode=m)
        if m == "non_audio":
            return self._send(200, "audio/mpeg", b"<html>nope</html>" * 400)
        return self._send(404, "text/plain", b"missing")


ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
