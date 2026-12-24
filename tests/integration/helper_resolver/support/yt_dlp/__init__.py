"""TEST SHIM replacing ONLY the external download step of the real resolver.

The real resolver (resolver-service/app.py) imports `yt_dlp`. In this integration test this module is
placed first on sys.path, so `yt_dlp.YoutubeDL(...).extract_info(url, download=True)` writes a pre-generated
audio file (or a configured fault) where yt-dlp/FFmpeg would have produced `<id>.mp3`. Everything else in the
resolver - URL validation, Host/auth middleware, locking, atomic publish, caching - is the real code.
This establishes NOTHING about YouTube access, yt-dlp or FFmpeg compatibility.
"""
import json
import os
import shutil
import time

from . import utils  # noqa: F401  (resolver calls yt_dlp.utils.match_filter_func)


def _mode_for(video_id: str) -> str:
    path = os.environ.get("DHUN_E2E_SHIM_CONTROL", "")
    if path and os.path.exists(path):
        try:
            with open(path) as f:
                return json.load(f).get(video_id, "ok")
        except Exception:
            return "ok"
    return "ok"


def _log(entry: dict) -> None:
    path = os.environ.get("DHUN_E2E_SHIM_LOG", "")
    if path:
        with open(path, "a") as f:
            f.write(json.dumps(entry) + "\n")


class YoutubeDL:
    def __init__(self, opts):
        self.opts = opts

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def extract_info(self, url, download=True):
        video_id = url.split("v=")[1]
        mode = _mode_for(video_id)
        _log({"ts": time.time(), "event": "shim_extract_info", "url": url, "video_id": video_id, "mode": mode,
              "outtmpl": self.opts.get("outtmpl"), "noplaylist": self.opts.get("noplaylist")})
        out_dir = os.path.dirname(self.opts["outtmpl"])
        dest = os.path.join(out_dir, f"{video_id}.mp3")
        if mode == "ok":
            shutil.copyfile(os.environ["DHUN_E2E_AUDIO_FIXTURE"], dest)
        elif mode == "ok2":  # a second, genuinely different track (124 BPM, different pitch) so the cache cannot dedupe it
            shutil.copyfile(os.environ["DHUN_E2E_AUDIO_FIXTURE_2"], dest)
        elif mode == "garbage":  # large enough to pass the resolver's size check, but not audio
            with open(dest, "wb") as f:
                f.write(b"THIS IS NOT AUDIO. " * 600)
        elif mode == "tiny":  # fails the resolver's own minimum-size check
            with open(dest, "wb") as f:
                f.write(b"x" * 10)
        elif mode == "error":
            raise RuntimeError("simulated downloader failure")
        else:
            raise ValueError(f"unknown shim mode {mode}")
        return {"id": video_id, "title": f"E2E Fixture {video_id}", "duration": 16}
