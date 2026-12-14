"""DHUN local audio resolver.

Hardening notes (see docs/SECURITY.md):
  * Only YouTube URLs are accepted; the service re-validates even though the
    Rust helper validates first (defence in depth - this port is reachable by
    any local process and, via DNS rebinding, by web pages).
  * Host header is allow-listed (blocks DNS rebinding).
  * Optional bearer key via DHUN_RESOLVER_API_KEY.
  * Blocking yt-dlp work runs in the threadpool (sync handlers), so /health and
    /cache stay responsive during downloads.
  * One download per video id at a time; files are written to a temp dir and
    atomically moved into the cache, so a half-converted MP3 is never served.
"""
import asyncio
import contextlib
import hmac
import os
import re
import shutil
import sys
import tempfile
import threading
from contextlib import asynccontextmanager
from urllib.parse import parse_qs, urlparse

# Make the venv's ffmpeg/ffprobe visible to yt-dlp's subprocesses.
venv_bin_path = os.path.dirname(os.path.abspath(sys.executable))
if venv_bin_path not in os.environ.get("PATH", ""):
    os.environ["PATH"] = venv_bin_path + os.pathsep + os.environ.get("PATH", "")

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import yt_dlp

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
os.makedirs(CACHE_DIR, exist_ok=True)

VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_HOSTS = {
    "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
    "youtube-nocookie.com", "www.youtube-nocookie.com", "youtu.be",
}
MAX_DURATION_SECONDS = int(os.environ.get("DHUN_RESOLVER_MAX_SECONDS", "1200"))
MIN_VALID_MP3_BYTES = 1000


def parse_youtube_url(url: str):
    """Return the 11-char video id for a YouTube URL, else None."""
    try:
        parsed = urlparse((url or "").strip())
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password:
        return None
    host = (parsed.hostname or "").lower()
    if host not in YOUTUBE_HOSTS:
        return None
    candidate = None
    parts = [p for p in parsed.path.split("/") if p]
    if host == "youtu.be":
        candidate = parts[0] if parts else None
    elif parts and parts[0] == "watch":
        candidate = (parse_qs(parsed.query).get("v") or [None])[0]
    elif len(parts) >= 2 and parts[0] in ("shorts", "embed", "live", "v"):
        candidate = parts[1]
    return candidate if candidate and VIDEO_ID_RE.match(candidate) else None


def cached_path(video_id: str) -> str:
    return os.path.join(CACHE_DIR, f"{video_id}.mp3")


def is_cached(video_id: str) -> bool:
    path = cached_path(video_id)
    return os.path.isfile(path) and os.path.getsize(path) > MIN_VALID_MP3_BYTES


_locks_guard = threading.Lock()
_video_locks: dict = {}  # video_id -> [lock, active_users]; entries are removed when unused

MAX_CONCURRENT_DOWNLOADS = max(1, int(os.environ.get("DHUN_RESOLVER_MAX_CONCURRENT", "2")))
DOWNLOAD_SLOT_WAIT_SECONDS = float(os.environ.get("DHUN_RESOLVER_QUEUE_WAIT_SECONDS", "120"))
_download_slots = threading.BoundedSemaphore(MAX_CONCURRENT_DOWNLOADS)


@contextlib.contextmanager
def _video_lock(video_id: str):
    """Per-video mutual exclusion whose registry entry is freed as soon as nobody uses it."""
    with _locks_guard:
        entry = _video_locks.setdefault(video_id, [threading.Lock(), 0])
        entry[1] += 1
    try:
        with entry[0]:
            yield
    finally:
        with _locks_guard:
            entry[1] -= 1
            if entry[1] == 0:
                _video_locks.pop(video_id, None)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = None
    pid = os.environ.get("DHUN_PARENT_PID", "")
    if pid.isdigit():
        task = asyncio.create_task(_parent_watchdog(int(pid)))
    yield
    if task:
        task.cancel()


def _parent_alive(pid: int) -> bool:
    if os.name == "nt":
        import ctypes
        try:
            handle = ctypes.windll.kernel32.OpenProcess(0x00100000 | 0x1000, False, pid)
            if not handle:
                return True  # cannot open (permissions): do not kill prematurely
            res = ctypes.windll.kernel32.WaitForSingleObject(handle, 0)
            ctypes.windll.kernel32.CloseHandle(handle)
            return res == 0x00000102  # WAIT_TIMEOUT => still running
        except Exception:
            return True
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


async def _parent_watchdog(pid: int):
    while True:
        await asyncio.sleep(1.0)
        if not _parent_alive(pid):
            print(f"[Watchdog] Parent DHUN process ({pid}) terminated. Shutting down resolver.")
            os._exit(0)


app = FastAPI(title="DHUN Local Audio Resolver", lifespan=lifespan)
# Blocks DNS-rebinding: a page on evil.example resolving to 127.0.0.1 still
# sends "Host: evil.example", which is rejected here.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]", "::1"])
app.mount("/cache", StaticFiles(directory=CACHE_DIR), name="cache")


class ResolveRequest(BaseModel):
    source_url: str
    provider_video_id: str = ""
    title: str = ""
    artist: str = ""
    version_tag: str = "original"


def _require_api_key(request: Request):
    expected = os.environ.get("DHUN_RESOLVER_API_KEY", "")
    if not expected:
        return
    supplied = request.headers.get("authorization", "")
    if supplied.lower().startswith("bearer "):
        supplied = supplied[7:]
    if not hmac.compare_digest(supplied.strip().encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="invalid resolver credentials")


def _response(request: Request, video_id: str, note: str, title: str, duration):
    base = str(request.base_url).rstrip("/")
    return {
        "direct_https_audio_url": f"{base}/cache/{video_id}.mp3",
        "license_or_authorization_note": note,
        "expected_sha256": None,
        "status": "success",
        "title": title or video_id,
        "duration": duration,
    }


@app.post("/resolve")
def resolve_audio(req: ResolveRequest, request: Request):
    """Sync on purpose: FastAPI runs it in a worker thread so the loop never blocks."""
    _require_api_key(request)

    video_id = parse_youtube_url(req.source_url)
    if not video_id:
        raise HTTPException(status_code=400, detail="only YouTube URLs are supported")
    hinted = req.provider_video_id.strip()
    if hinted and hinted != video_id:
        raise HTTPException(status_code=400, detail="provider_video_id does not match source_url")

    if is_cached(video_id):
        return _response(request, video_id, "Cached locally", req.title, None)

    canonical = f"https://www.youtube.com/watch?v={video_id}"
    with _video_lock(video_id):
        if is_cached(video_id):  # another request finished while we waited
            return _response(request, video_id, "Cached locally", req.title, None)
        # Bound total simultaneous downloads (different ids) so a local caller cannot exhaust CPU/disk/bandwidth.
        if not _download_slots.acquire(timeout=DOWNLOAD_SLOT_WAIT_SECONDS):
            raise HTTPException(status_code=503, detail="resolver busy, try again shortly")
        tmp_dir = tempfile.mkdtemp(prefix=f"{video_id}_", dir=CACHE_DIR)
        try:
            opts = {
                "format": "bestaudio/best",
                "noplaylist": True,
                "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "192"}],
                "outtmpl": os.path.join(tmp_dir, "%(id)s.%(ext)s"),
                "ffmpeg_location": venv_bin_path,
                "match_filter": yt_dlp.utils.match_filter_func(f"!is_live & duration<={MAX_DURATION_SECONDS}"),
                "quiet": True,
                "no_warnings": True,
            }
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(canonical, download=True) or {}
            produced = os.path.join(tmp_dir, f"{video_id}.mp3")
            if not (os.path.isfile(produced) and os.path.getsize(produced) > MIN_VALID_MP3_BYTES):
                raise HTTPException(status_code=422, detail="download rejected (live, too long, or unavailable)")
            os.replace(produced, cached_path(video_id))  # atomic publish
            return _response(request, video_id, "Resolved and converted locally", info.get("title") or req.title, info.get("duration"))
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"resolution failed: {type(exc).__name__}")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            _download_slots.release()


@app.get("/api/local/health")
async def health_check():
    return {"status": "healthy", "version": "2.2.0"}


if __name__ == "__main__":
    import argparse
    import uvicorn
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args, _ = parser.parse_known_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")
