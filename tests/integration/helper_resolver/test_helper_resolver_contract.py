"""Rust helper <-> Python resolver integration test (real processes, real HTTP).

WHAT THIS ESTABLISHES: the HTTP contract between the real helper binary and the real (unmodified) resolver app,
including auth/Host handling, provider-identity checking, and that the helper ingests + analyses the returned
audio and never creates cache entries for failures.
WHAT IT DOES NOT ESTABLISH: YouTube access, yt-dlp compatibility, real FFmpeg conversion, or deployment readiness.
The generated MP3 replaces ONLY the external download step (see support/yt_dlp).
"""
import json
import os
from types import SimpleNamespace

import httpx
import pytest

from conftest import KEY, WRONG_KEY, read_jsonl, resolver_posts, set_shim_modes, sha256_file, shim_calls

OK, ERR, GARB, TINY, BADKEY_ID, FRESH = "aaaaaaaaOK1", "bbbbbbbbER2", "ccccccccGB3", "ddddddddTN4", "eeeeeeeeBK5", "fffffffNOA1"
FAULT_IDS = {"bad_json": "gggggggBJ01", "missing_field": "hhhhhhhMF02", "raw_garbage": "iiiiiiiRG03",
             "url_404": "jjjjjjjU404", "non_audio": "kkkkkkkNA05", "http500": "lllllllH500"}
assert all(len(v) == 11 for v in [OK, ERR, GARB, TINY, BADKEY_ID, FRESH, *FAULT_IDS.values()])
yt = lambda vid: f"https://www.youtube.com/watch?v={vid}"  # noqa: E731
AUTH = {"Authorization": f"Bearer {KEY}"}


# ------------------------------------------------------------------ module fixtures: drive the real system once
@pytest.fixture(scope="module")
def ok_run(stack):
    before = stack.good.cache_stats()
    r = stack.good.submit(yt(OK))
    assert r.status_code == 200, r.text
    return SimpleNamespace(before=before, response=r.json(), sub=stack.good.wait_terminal(OK))


@pytest.fixture(scope="module")
def fail_runs(stack, ok_run):
    set_shim_modes(stack, {ERR: "error", GARB: "garbage", TINY: "tiny"})
    before = stack.good.cache_stats()
    for vid in (ERR, GARB, TINY):
        assert stack.good.submit(yt(vid)).status_code == 200
    bad = {BADKEY_ID: "ok"}
    set_shim_modes(stack, bad)
    assert stack.badkey.submit(yt(BADKEY_ID)).status_code == 200
    out = {vid: stack.good.wait_terminal(vid) for vid in (ERR, GARB, TINY)}
    out[BADKEY_ID] = stack.badkey.wait_terminal(BADKEY_ID)
    return SimpleNamespace(before=before, subs=out)


@pytest.fixture(scope="module")
def fault_runs(stack):
    stack.fault_control.write_text(json.dumps({v: k for k, v in FAULT_IDS.items()}))
    for vid in FAULT_IDS.values():
        assert stack.faulty.submit(yt(vid)).status_code == 200
    return {mode: stack.faulty.wait_terminal(vid) for mode, vid in FAULT_IDS.items()}


# ------------------------------------------------------------------ 0. provenance of what is under test
def test_resolver_under_test_is_the_unmodified_repo_file(stack):
    start = [r for r in read_jsonl(stack.rec) if r.get("event") == "resolver_start"][0]
    from conftest import REPO
    assert start["app_py_sha256"] == sha256_file(REPO / "resolver-service" / "app.py")
    assert sha256_file(stack.resolver_workdir / "app.py") == start["app_py_sha256"]


# ------------------------------------------------------------------ 1 + 4. real HTTP contract and ingestion/analysis
def test_success_is_ingested_and_analysed(stack, ok_run):
    s = ok_run.sub
    assert s["acquisition_status"] == "cached_authorized", s
    assert s["cache_id"], "a cache/library entry must exist"
    assert s["metadata_source"] == "local_analysis"
    assert s["bpm"] is not None and abs(s["bpm"] - 120.0) <= 1.0, f"analysis BPM {s['bpm']} != generated 120"
    assert s["camelot_key"], "key analysis must have run"
    assert abs(s["duration_ms"] - 16000) <= 200


def test_helper_to_resolver_http_contract_is_exactly_as_specified(stack, ok_run):
    posts = resolver_posts(stack, OK)
    helper_posts = [p for p in posts if p["has_auth"]]
    assert helper_posts, "helper never called the resolver"
    p = helper_posts[0]
    body = json.loads(p["body"])
    assert set(body) == {"source_url", "provider_video_id", "title", "artist", "version_tag"}
    assert body["provider_video_id"] == OK and body["source_url"] == yt(OK)
    assert p["content_type"] == "application/json"
    assert p["host"] == f"127.0.0.1:{stack.resolver_port}"
    assert p["auth_matches_configured_key"] is True
    assert p["status"] == 200
    gets = [r for r in read_jsonl(stack.rec) if r.get("event") == "http" and r["method"] == "GET" and r["path"] == f"/cache/{OK}.mp3"]
    assert gets and gets[0]["status"] == 200, "helper must fetch the resolver-provided loopback audio URL"
    calls = shim_calls(stack, OK)
    assert len(calls) == 1 and calls[0]["url"] == yt(OK) and calls[0]["noplaylist"] is True


def test_generated_audio_flows_unchanged_into_the_helper_library(stack, ok_run):
    after = stack.good.cache_stats()
    assert after["track_count"] - ok_run.before["track_count"] == 1
    assert after["total_bytes"] - ok_run.before["total_bytes"] == stack.fixture_size
    resolver_copy = stack.resolver_cache / f"{OK}.mp3"
    assert resolver_copy.exists() and sha256_file(resolver_copy) == stack.fixture_sha
    streamed = stack.good.http.get(f"/api/local/rooms/{stack.good.room_id}/cache/{ok_run.sub['cache_id']}/stream", headers=stack.good.hdr)
    assert streamed.status_code in (200, 206)
    import hashlib
    assert hashlib.sha256(streamed.content).hexdigest() == stack.fixture_sha, "helper cache bytes differ from the generated file"
    assert len(stack.good.audio_files()) == 1
    assert [p for p in stack.resolver_cache.iterdir() if p.is_dir()] == [], "no leftover temp download dirs"


# ------------------------------------------------------------------ 2. provider identity (real HTTP, payload captured from the helper)
def test_provider_identity_match_accepted_and_mismatch_rejected(stack, ok_run):
    recorded = json.loads([p for p in resolver_posts(stack, OK) if p["has_auth"]][0]["body"])
    matching = dict(recorded)
    if os.environ.get("DHUN_E2E_MUTATE_PROVIDER_ID"):  # deliberate sabotage used to prove this test can fail
        matching["provider_video_id"] = recorded["provider_video_id"][:-1] + "X"
    ok = httpx.post(f"{stack.resolver_base}/resolve", json=matching, headers=AUTH, timeout=30)
    assert ok.status_code == 200, f"matching identity must be accepted, got {ok.status_code}: {ok.text}"
    assert ok.json()["direct_https_audio_url"] == f"{stack.resolver_base}/cache/{OK}.mp3"
    calls_before = len(shim_calls(stack))
    mismatch = dict(recorded, provider_video_id="zzzzzzzzzzz")
    bad = httpx.post(f"{stack.resolver_base}/resolve", json=mismatch, headers=AUTH, timeout=30)
    assert bad.status_code == 400 and "does not match" in bad.text
    assert len(shim_calls(stack)) == calls_before, "a rejected identity must never reach the downloader"
    traversal = httpx.post(f"{stack.resolver_base}/resolve", json=dict(recorded, provider_video_id="../../etc/passwd"), headers=AUTH, timeout=30)
    assert traversal.status_code == 400


# ------------------------------------------------------------------ 3. request security (real HTTP)
def test_resolver_bearer_key_and_host_header_enforcement(stack, ok_run):
    payload = {"source_url": yt(FRESH), "provider_video_id": FRESH, "title": "t", "artist": "a", "version_tag": "original"}
    url = f"{stack.resolver_base}/resolve"
    assert httpx.post(url, json=payload, timeout=30).status_code == 401                                    # missing key
    assert httpx.post(url, json=payload, headers={"Authorization": f"Bearer {WRONG_KEY}"}, timeout=30).status_code == 401  # invalid key
    assert httpx.post(url, json=payload, headers={"Authorization": f"Basic {KEY}"}, timeout=30).status_code == 401        # wrong scheme
    assert shim_calls(stack, FRESH) == [], "unauthenticated requests must never trigger a download"
    for evil in ("evil.example", "127.0.0.1.evil.example", "localhost.evil.example"):                       # DNS-rebinding style hosts
        r = httpx.post(url, json=payload, headers={**AUTH, "Host": evil}, timeout=30)
        assert r.status_code == 400, f"Host {evil} must be rejected, got {r.status_code}"
    assert shim_calls(stack, FRESH) == []
    good = httpx.post(url, json=payload, headers=AUTH, timeout=30)
    assert good.status_code == 200 and len(shim_calls(stack, FRESH)) == 1
    traffic = [r for r in read_jsonl(stack.rec) if r.get("event") == "http" and r["method"] == "POST" and r["path"] == "/resolve"]
    evil_hosts = {"evil.example", "127.0.0.1.evil.example", "localhost.evil.example"}
    # (Host-rejected requests are answered before the body is read, so they are matched by Host header, not body.)
    assert [r["status"] for r in traffic if r["host"] in evil_hosts] == [400, 400, 400]
    assert [r["status"] for r in traffic if FRESH in r["body"]] == [401, 401, 401, 200]


def test_helper_configured_with_wrong_key_fails_cleanly(stack, fail_runs):
    s = fail_runs.subs[BADKEY_ID]
    assert s["acquisition_status"] == "failed" and "401" in s["acquisition_note"], s
    assert s["cache_id"] is None
    posts = [p for p in resolver_posts(stack, BADKEY_ID) if p["has_auth"]]
    assert posts and all(p["status"] == 401 and p["auth_matches_configured_key"] is False for p in posts)
    assert shim_calls(stack, BADKEY_ID) == []
    assert not (stack.resolver_cache / f"{BADKEY_ID}.mp3").exists()
    assert stack.badkey.cache_stats()["track_count"] == 0 and stack.badkey.audio_files() == []


# ------------------------------------------------------------------ 5. failure behaviour with the REAL resolver
@pytest.mark.parametrize("vid,resolver_status,note_fragment,resolver_keeps_file", [
    (ERR, 502, "502", False),        # downloader raised -> resolver 502
    (TINY, 422, "422", False),       # resolver's own minimum-size check
    (GARB, 200, "decodable", True),  # resolver passes size check; the HELPER must reject non-audio
])
def test_failures_never_create_a_cache_entry(stack, fail_runs, vid, resolver_status, note_fragment, resolver_keeps_file):
    s = fail_runs.subs[vid]
    assert s["acquisition_status"] == "failed", s
    assert note_fragment in s["acquisition_note"], s["acquisition_note"]
    assert s["cache_id"] is None and s["bpm"] is None and s["lifecycle_stage"] != "ready"
    assert [p["status"] for p in resolver_posts(stack, vid) if p["has_auth"]][0] == resolver_status
    assert (stack.resolver_cache / f"{vid}.mp3").exists() is resolver_keeps_file
    assert stack.good.cache_stats()["track_count"] == fail_runs.before["track_count"], "no new library entries"
    assert len(stack.good.audio_files()) == 1, "helper cache must hold only the one valid track"
    assert [p for p in stack.resolver_cache.iterdir() if p.is_dir()] == [], "no partial temp dirs left by the resolver"


def test_non_youtube_url_is_rejected_by_helper_before_reaching_resolver(stack, ok_run):
    before = len(read_jsonl(stack.rec))
    r = stack.good.submit(f"https://example.com/watch?v={OK}")
    assert r.status_code == 400
    assert len(read_jsonl(stack.rec)) == before, "resolver must not be contacted for an invalid URL"


# ------------------------------------------------------------------ 5b. malformed/hostile responses (FAULT-INJECTION STUB, not the real resolver)
@pytest.mark.parametrize("mode", list(FAULT_IDS))
def test_malformed_or_hostile_resolver_responses_never_create_cache_entries(stack, fault_runs, mode):
    s = fault_runs[mode]
    assert s["acquisition_status"] == "failed", f"{mode}: {s['acquisition_status']} / {s['acquisition_note']}"
    assert s["cache_id"] is None and s["bpm"] is None
    assert any(r.get("video_id") == FAULT_IDS[mode] and r["event"] == "post" for r in read_jsonl(stack.fault_rec)), "stub was never reached"
    assert stack.faulty.cache_stats()["track_count"] == 0
    assert stack.faulty.audio_files() == []


# ------------------------------------------------------------------ known defect found by this test (production code NOT changed)
@pytest.mark.xfail(strict=True, reason="KNOWN DEFECT: local_helper_routes.rs:1181 calls stage_6_sync_metadata_only unconditionally, so failed "
                   "acquisitions queue placeholder catalogue metadata ('YouTube Track (<id>)', no BPM), once per retry.")
def test_failed_acquisitions_do_not_queue_placeholder_catalogue_metadata(stack, fail_runs):
    stubs = [o for o in stack.good.outbox() if o["_entity_id"] in (ERR, GARB, TINY) and o.get("original_bpm") is None]
    assert stubs == [], f"{len(stubs)} placeholder entries queued for failed acquisitions"


# ------------------------------------------------------------------ final state: nothing partial anywhere
def test_final_state_has_exactly_one_valid_entry_and_no_partials(stack, ok_run, fail_runs, fault_runs):
    assert stack.good.cache_stats()["track_count"] == 1 and len(stack.good.audio_files()) == 1
    assert stack.badkey.cache_stats()["track_count"] == 0 and stack.badkey.audio_files() == []
    assert stack.faulty.cache_stats()["track_count"] == 0 and stack.faulty.audio_files() == []
    assert [p for p in stack.resolver_cache.iterdir() if p.is_dir()] == []
