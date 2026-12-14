import os
import threading
import time

import pytest
from fastapi.testclient import TestClient

import app as resolver

VID = "dQw4w9WgXcQ"
WATCH = f"https://www.youtube.com/watch?v={VID}"


class FakeYDL:
    calls = []
    delay = 0.0
    active = 0
    max_active = 0
    _guard = threading.Lock()

    def __init__(self, opts):
        self.opts = opts

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def extract_info(self, url, download=True):
        vid = url.split("v=")[1]
        with FakeYDL._guard:
            FakeYDL.calls.append(url)
            FakeYDL.active += 1
            FakeYDL.max_active = max(FakeYDL.max_active, FakeYDL.active)
        try:
            time.sleep(FakeYDL.delay)
            out_dir = os.path.dirname(self.opts["outtmpl"])
            with open(os.path.join(out_dir, f"{vid}.mp3"), "wb") as f:
                f.write(b"\x00" * 5000)
            return {"id": vid, "title": "T", "duration": 200}
        finally:
            with FakeYDL._guard:
                FakeYDL.active -= 1


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(resolver, "CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(resolver.yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.delenv("DHUN_RESOLVER_API_KEY", raising=False)
    FakeYDL.calls = []
    FakeYDL.delay = 0.0
    FakeYDL.active = 0
    FakeYDL.max_active = 0
    resolver._video_locks.clear()


@pytest.fixture
def client():
    return TestClient(resolver.app, base_url="http://127.0.0.1:8123")


@pytest.mark.parametrize("url", [
    "https://evil.com/watch?v=" + VID,
    "https://youtube.com.evil.com/watch?v=" + VID,
    "https://evil.com/?x=youtube.com&v=" + VID,
    "http://127.0.0.1:9999/secret.mp3",
    "file:///etc/passwd",
    "https://user:pw@www.youtube.com/watch?v=" + VID,
    "https://www.youtube.com/watch?v=short",
])
def test_rejects_non_youtube_or_malformed_urls(client, url):
    r = client.post("/resolve", json={"source_url": url})
    assert r.status_code == 400
    assert FakeYDL.calls == []  # yt-dlp must never be reached


def test_rejects_dns_rebinding_host_header(client):
    r = client.post("/resolve", json={"source_url": WATCH}, headers={"host": "evil.example"})
    assert r.status_code == 400
    assert FakeYDL.calls == []


def test_rejects_traversal_in_provider_video_id(client):
    r = client.post("/resolve", json={"source_url": WATCH, "provider_video_id": "../../etc/x"})
    assert r.status_code == 400


def test_download_then_cache_hit_uses_request_port(client):
    r = client.post("/resolve", json={"source_url": WATCH})
    assert r.status_code == 200
    assert r.json()["direct_https_audio_url"] == f"http://127.0.0.1:8123/cache/{VID}.mp3"
    assert len(FakeYDL.calls) == 1
    assert FakeYDL.calls[0] == WATCH  # canonical URL, not raw input
    r2 = client.post("/resolve", json={"source_url": WATCH + "&list=PLxxx"})
    assert r2.status_code == 200 and len(FakeYDL.calls) == 1  # cache hit


def test_no_partial_files_left_behind(client, tmp_path):
    client.post("/resolve", json={"source_url": WATCH})
    leftovers = [p for p in os.listdir(tmp_path) if p != f"{VID}.mp3"]
    assert leftovers == []


def test_api_key_enforced_when_configured(client, monkeypatch):
    monkeypatch.setenv("DHUN_RESOLVER_API_KEY", "s3cret")
    assert client.post("/resolve", json={"source_url": WATCH}).status_code == 401
    bad = client.post("/resolve", json={"source_url": WATCH}, headers={"authorization": "Bearer nope"})
    assert bad.status_code == 401
    ok = client.post("/resolve", json={"source_url": WATCH}, headers={"authorization": "Bearer s3cret"})
    assert ok.status_code == 200


def test_health_stays_responsive_during_slow_download():
    """Uses a real uvicorn server: TestClient creates a loop per request and cannot detect loop blocking."""
    import httpx
    import uvicorn

    FakeYDL.delay = 1.5
    srv = uvicorn.Server(uvicorn.Config(resolver.app, host="127.0.0.1", port=18911, log_level="error"))
    th = threading.Thread(target=srv.run, daemon=True)
    th.start()
    while not srv.started:
        time.sleep(0.05)
    try:
        t = threading.Thread(target=lambda: httpx.post("http://127.0.0.1:18911/resolve", json={"source_url": WATCH}, timeout=15))
        t.start()
        time.sleep(0.3)
        start = time.time()
        assert httpx.get("http://127.0.0.1:18911/api/local/health", timeout=5).status_code == 200
        assert time.time() - start < 0.5, "event loop was blocked by the download"
        t.join()
    finally:
        srv.should_exit = True
        th.join(timeout=3)


def test_concurrent_requests_download_once(client):
    FakeYDL.delay = 0.6
    results = []
    threads = [threading.Thread(target=lambda: results.append(client.post("/resolve", json={"source_url": WATCH}).status_code)) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert results == [200] * 4
    assert len(FakeYDL.calls) == 1


def _ids(n):
    return [f"aaaaaaaaa{i:02d}" for i in range(n)]


def _url(vid):
    return f"https://www.youtube.com/watch?v={vid}"


def test_lock_registry_is_released_after_use(client):
    for vid in _ids(5):
        assert client.post("/resolve", json={"source_url": _url(vid)}).status_code == 200
    assert resolver._video_locks == {}, "per-video lock registry must not grow without bound"


def test_lock_registry_released_even_when_download_fails(client, monkeypatch):
    class Boom(FakeYDL):
        def extract_info(self, url, download=True):
            raise RuntimeError("network down")
    monkeypatch.setattr(resolver.yt_dlp, "YoutubeDL", Boom)
    assert client.post("/resolve", json={"source_url": WATCH}).status_code == 502
    assert resolver._video_locks == {}


def test_global_concurrency_is_bounded_across_different_videos(client, monkeypatch):
    monkeypatch.setattr(resolver, "_download_slots", threading.BoundedSemaphore(2))
    FakeYDL.delay = 0.3
    codes = []
    threads = [threading.Thread(target=lambda v=v: codes.append(client.post("/resolve", json={"source_url": _url(v)}).status_code)) for v in _ids(6)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert codes == [200] * 6
    assert FakeYDL.max_active <= 2, f"{FakeYDL.max_active} downloads ran at once"


def test_saturated_resolver_answers_503(client, monkeypatch):
    slots = threading.BoundedSemaphore(1)
    slots.acquire()  # someone else holds the only slot
    monkeypatch.setattr(resolver, "_download_slots", slots)
    monkeypatch.setattr(resolver, "DOWNLOAD_SLOT_WAIT_SECONDS", 0.2)
    r = client.post("/resolve", json={"source_url": WATCH})
    assert r.status_code == 503
    assert resolver._video_locks == {}
