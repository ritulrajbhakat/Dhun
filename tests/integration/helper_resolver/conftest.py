"""Process orchestration + evidence capture for the Rust-helper <-> Python-resolver integration test.

Real processes, real HTTP on loopback:
  * resolver   : the UNMODIFIED resolver-service/app.py (support/run_resolver.py copies it byte-for-byte and records traffic)
  * helper     : the real `dhun-local-helper` binary (one instance per scenario, each with its own DB/cache)
  * shim       : support/yt_dlp replaces ONLY the external download step
  * fault stub : support/fault_resolver.py (NOT the real resolver) - only for malformed/hostile responses
"""
import hashlib
import json
import os
import pathlib
import platform
import shutil
import socket
import subprocess
import sys
import time

import httpx
import pytest

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[2]
SUPPORT = HERE / "support"
HELPER_BIN = pathlib.Path(os.environ.get("DHUN_HELPER_BIN", REPO / "target" / "debug" / "dhun-local-helper"))
KEY = "e2e-resolver-key-3f9a"
WRONG_KEY = "e2e-WRONG-key-0000"
TERMINAL = {"cached_authorized", "failed", "restricted_by_provider"}


def sha256_file(path) -> str:
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def read_jsonl(path):
    p = pathlib.Path(path)
    if not p.exists():
        return []
    return [json.loads(line) for line in p.read_text().splitlines() if line.strip()]


def wait_http(url, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if httpx.get(url, timeout=1).status_code == 200:
                return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"{url} did not become healthy within {timeout}s")


class Helper:
    def __init__(self, name, work, resolver_url, resolver_key):
        self.name, self.port = name, free_port()
        self.dir = work / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.cache_dir = self.dir / "cache"
        self.db_path = self.dir / "helper.db"
        self.log_path = self.dir / "helper.log"
        env = {k: v for k, v in os.environ.items() if not k.startswith("DHUN_FIREBASE") and k != "DHUN_GLOBAL_CATALOGUE_URL"}
        env.update(
            DHUN_LOCAL_PORT=str(self.port), DHUN_HELPER_DATA_DIR=str(self.dir / "data"), DHUN_LOCAL_DB_PATH=str(self.db_path),
            DHUN_CACHE_DIR=str(self.cache_dir), DHUN_AUDIO_RESOLVER_URL=resolver_url, DHUN_DISABLE_AUTO_RESOLVER="1",
            DHUN_ALLOW_LOOPBACK_RESOLVER="1", RUST_LOG="info", NO_COLOR="1",
        )
        if resolver_key:
            env["DHUN_AUDIO_RESOLVER_KEY"] = resolver_key
        self.proc = subprocess.Popen([str(HELPER_BIN)], env=env, cwd=self.dir, stdout=open(self.log_path, "w"), stderr=subprocess.STDOUT)
        self.base = f"http://127.0.0.1:{self.port}"
        self.http = httpx.Client(base_url=self.base, timeout=30)
        wait_http(f"{self.base}/api/local/health")
        r = self.http.post("/api/local/rooms", json={"party_name": f"E2E {name}", "dj_level": 2, "auto_seed": False})
        assert r.status_code == 200, r.text
        body = r.json()
        self.room_id, self.hdr = body["room"]["room_id"], {"X-Host-Token": body["host_token"]}

    def submit(self, url):
        return self.http.post(f"/api/local/rooms/{self.room_id}/submissions", json={"url": url}, headers=self.hdr)

    def dashboard(self):
        r = self.http.get(f"/api/local/rooms/{self.room_id}", headers=self.hdr)
        assert r.status_code == 200, r.text
        return r.json()

    def sub(self, video_id):
        return next((s for s in self.dashboard()["submissions"] if s["provider_video_id"] == video_id), None)

    def wait_terminal(self, video_id, timeout=90):
        end, last = time.time() + timeout, None
        while time.time() < end:
            d = self.dashboard()
            last = next((s for s in d["submissions"] if s["provider_video_id"] == video_id), None)
            if last and last["acquisition_status"] in TERMINAL and d["pending_intake_jobs"] == 0:
                return last
            time.sleep(1)
        raise AssertionError(f"{video_id} never reached a terminal state on {self.name}; last={last}")

    def cache_stats(self):
        return self.dashboard()["cache_stats"]

    def audio_files(self):
        return sorted(p for p in self.cache_dir.rglob("*") if p.is_file() and p.suffix.lower() in {".mp3", ".wav", ".m4a", ".ogg", ".flac"})

    def outbox(self):
        import sqlite3
        con = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)
        try:
            return [json.loads(r[0]) | {"_entity_id": r[1]} for r in con.execute("select payload_json, entity_id from sync_outbox")]
        finally:
            con.close()

    def stop(self):
        self.http.close()
        if self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(8)
            except subprocess.TimeoutExpired:
                self.proc.kill()


class Stack:
    pass


@pytest.fixture(scope="session")
def stack():
    if not HELPER_BIN.exists():
        pytest.skip(f"helper binary not built: {HELPER_BIN} (cargo build --manifest-path src-tauri/Cargo.toml --bin dhun-local-helper)")
    if shutil.which("lame") is None:
        pytest.skip("`lame` is required to encode the generated MP3 fixture")
    run_id = time.strftime("%Y%m%d-%H%M%S")
    work = pathlib.Path(os.environ.get("DHUN_E2E_ARTIFACTS", HERE / "_artifacts")) / run_id
    work.mkdir(parents=True, exist_ok=True)
    s = Stack()
    s.work = work
    s.fixture = work / "fixture.mp3"
    subprocess.run([sys.executable, str(SUPPORT / "make_audio.py"), str(s.fixture)], check=True)
    s.fixture_sha, s.fixture_size = sha256_file(s.fixture), s.fixture.stat().st_size
    s.fixture2 = work / "fixture2.mp3"
    subprocess.run([sys.executable, str(SUPPORT / "make_audio.py"), str(s.fixture2), "124", "49"], check=True)
    s.control = work / "shim_control.json"
    s.control.write_text("{}")
    s.shim_log, s.rec = work / "shim.jsonl", work / "resolver_traffic.jsonl"
    s.resolver_port = free_port()
    s.resolver_workdir = work / "resolver"
    env = dict(os.environ, DHUN_RESOLVER_API_KEY=KEY, DHUN_E2E_SHIM_CONTROL=str(s.control), DHUN_E2E_SHIM_LOG=str(s.shim_log),
               DHUN_E2E_AUDIO_FIXTURE=str(s.fixture), DHUN_E2E_AUDIO_FIXTURE_2=str(s.fixture2), PYTHONUNBUFFERED="1")
    s.resolver = subprocess.Popen([sys.executable, str(SUPPORT / "run_resolver.py"), str(s.resolver_workdir), str(s.resolver_port), str(s.rec)],
                                  env=env, stdout=open(work / "resolver.log", "w"), stderr=subprocess.STDOUT)
    s.resolver_base = f"http://127.0.0.1:{s.resolver_port}"
    wait_http(f"{s.resolver_base}/api/local/health")
    s.resolver_cache = s.resolver_workdir / "cache"
    s.fault_port, s.fault_control, s.fault_rec = free_port(), work / "fault_control.json", work / "fault_stub_traffic.jsonl"
    s.fault_control.write_text("{}")
    s.fault = subprocess.Popen([sys.executable, str(SUPPORT / "fault_resolver.py"), str(s.fault_port), str(s.fault_control), str(s.fault_rec)],
                               stdout=open(work / "fault_stub.log", "w"), stderr=subprocess.STDOUT)
    wait_ready = time.time() + 10
    while time.time() < wait_ready:
        try:
            socket.create_connection(("127.0.0.1", s.fault_port), 1).close()
            break
        except OSError:
            time.sleep(0.1)
    s.good = Helper("helper_good_key", work, f"{s.resolver_base}/resolve", KEY)
    s.badkey = Helper("helper_wrong_key", work, f"{s.resolver_base}/resolve", WRONG_KEY)
    s.faulty = Helper("helper_vs_fault_stub", work, f"http://127.0.0.1:{s.fault_port}/resolve", None)
    (work / "run_summary.json").write_text(json.dumps({
        "python": sys.version.split()[0], "platform": platform.platform(), "helper_binary": str(HELPER_BIN),
        "helper_binary_sha256": sha256_file(HELPER_BIN), "resolver_app_py_sha256": sha256_file(REPO / "resolver-service" / "app.py"),
        "fixture_sha256": s.fixture_sha, "fixture_bytes": s.fixture_size, "resolver_port": s.resolver_port,
        "helper_ports": {h.name: h.port for h in (s.good, s.badkey, s.faulty)}}, indent=2))
    yield s
    for h in (s.good, s.badkey, s.faulty):
        h.stop()
    for p in (s.resolver, s.fault):
        p.terminate()
        try:
            p.wait(8)
        except subprocess.TimeoutExpired:
            p.kill()
    print(f"\n[e2e] evidence directory: {work}")


def set_shim_modes(stack, modes: dict):
    cur = json.loads(stack.control.read_text())
    cur.update(modes)
    stack.control.write_text(json.dumps(cur))


def resolver_posts(stack, video_id=None):
    out = [r for r in read_jsonl(stack.rec) if r.get("event") == "http" and r["method"] == "POST" and r["path"] == "/resolve"]
    if video_id:
        out = [r for r in out if video_id in r["body"]]
    return out


def shim_calls(stack, video_id=None):
    out = [r for r in read_jsonl(stack.shim_log) if r.get("event") == "shim_extract_info"]
    return [r for r in out if r["video_id"] == video_id] if video_id else out
