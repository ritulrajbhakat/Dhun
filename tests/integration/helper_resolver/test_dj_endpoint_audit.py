"""Audit of every /dj/* endpoint: classification, host auth, LAN/Host-header protection, frontend-caller compatibility,
and outcome integrity (fabricated / duplicate / malformed writes). Real helper process."""
import re
import sqlite3
import time
from types import SimpleNamespace

import pytest

from conftest import KEY, REPO, Helper, set_shim_modes

A_ID, B_ID = "rrrrrrrAD01", "sssssssAD02"
assert len(A_ID) == len(B_ID) == 11
yt = lambda v: f"https://www.youtube.com/watch?v={v}"  # noqa: E731
ROUTES_SRC = (REPO / "src-tauri/src/network/local_helper_routes.rs").read_text()
CLIENT_SRC = (REPO / "src/api/client.ts").read_text()

# EVERY /dj/* route must be listed here with an explicit classification (a new route fails test_every_dj_route_is_classified).
CLASSIFICATION = {
    "evaluate": ("POST", "state-changing: reconciles queue/plans"),
    "playback-event": ("POST", "state-changing: records playback"),
    "rolling-queue": ("GET", "STATE-CHANGING GET: reconciles queue and persists Rust plans"),
    "transition-plan": ("POST", "advisory only: validates, never persists"),
    "transition-outcome": ("POST", "state-changing: records actual execution + bounded adaptation"),
    "adaptations": ("GET", "read-only"),
}


@pytest.fixture(scope="module")
def pair(stack):
    set_shim_modes(stack, {A_ID: "ok", B_ID: "ok2"})
    h = Helper("helper_dj_audit", stack.work, f"{stack.resolver_base}/resolve", KEY)
    try:
        for v in (A_ID, B_ID):
            assert h.submit(yt(v)).status_code == 200
        a, b = h.wait_terminal(A_ID), h.wait_terminal(B_ID)
        yield SimpleNamespace(h=h, a=a, b=b)
    finally:
        h.stop()


def routes_in_source():
    found = {}
    for m in re.finditer(r'\.route\(\s*"/api/local/rooms/:room_id/dj/([\w-]+)",\s*(get|post)\(', ROUTES_SRC):
        found[m.group(1)] = m.group(2).upper()
    return found


def test_every_dj_route_is_classified():
    src = routes_in_source()
    assert set(src) == set(CLASSIFICATION), f"unclassified or removed /dj routes: {set(src) ^ set(CLASSIFICATION)}"
    for name, method in src.items():
        assert CLASSIFICATION[name][0] == method, f"{name}: source says {method}"


def test_frontend_callers_send_host_auth_on_every_dj_call():
    """Guards that server-side auth cannot break a legitimate workflow: every client method hitting /dj/ sends the host token."""
    seen = {}
    for m in re.finditer(r"public async (\w+)\([^)]*\)[^{]*\{(.*?)\n  \}\n", CLIENT_SRC, re.S):
        d = re.search(r"/dj/([\w-]+)", m.group(2))
        if d:
            seen[d.group(1)] = bool(re.search(r",\s*true\s*\)", m.group(2)))
    assert seen, "no /dj callers found"
    assert all(seen.values()), f"frontend calls without host auth: {[k for k, v in seen.items() if not v]}"


def outcome(h, from_id, to_id, **over):
    o = {"id": f"tx_{time.time_ns()}", "room_id": h.room_id, "from_submission_id": from_id, "to_submission_id": to_id,
         "planned_technique": "filter_sweep_drop", "actual_technique": "filter_sweep_drop", "planned_duration_sec": 8.0,
         "actual_duration_sec": 8.0, "planned_execution_sec": 0.0, "actual_execution_sec": 0.0, "timing_deviation_ms": 0.0,
         "status": "executed", "beat_alignment_maintained": True, "vocal_phrase_cut": False, "interrupted": False,
         "host_skipped": False, "confidence": 1.0, "feedback_score": 1.0, "created_at": int(time.time() * 1000)}
    o.update(over)
    return o


def valid_body(pair, name):
    """A well-formed body per POST route, so auth/Host checks - not JSON extraction - decide the response."""
    h, a, b = pair.h, pair.a["id"], pair.b["id"]
    if name == "playback-event":
        return {"submission_id": a, "event": "prepared", "deck_id": 0}
    if name == "transition-plan":
        now = int(time.time() * 1000)
        # NOTE: the record's serde default for queue_revision is 1, so an OMITTED field reads as "revision 1"; send the real one.
        rev = h.http.get(f"/api/local/rooms/{h.room_id}/dj/rolling-queue", headers=h.hdr).json()["queue_revision"]
        return {"queue_revision": rev, "id": "plan_audit_1", "room_id": h.room_id, "from_submission_id": a, "to_submission_id": b,
                "from_cue_out_sec": 8.0, "to_cue_in_sec": 0.0, "primary_technique": "safe_quick_cut", "primary_duration_sec": 0.3,
                "alternative_techniques_json": "[]", "tempo_compatibility": 1.0, "beatgrid_confidence": 0.5, "downbeat_aligned": False,
                "beat_phase_aligned": False, "transient_aligned": False, "phrase_compatible": True, "vocal_overlap_safe": True,
                "energy_progression": "stable", "confidence": 0.5, "is_safe_beatmix": False, "fallback_technique": "safe_quick_cut",
                "status": "fallback_required", "beatmix_ready": False, "fallback_ready": True, "transition_executable": True, "created_at": now}
    if name == "transition-outcome":
        return outcome(h, a, b)
    return None  # evaluate takes no body


def call(pair, name, headers=None, host=None):
    h = pair.h
    method = CLASSIFICATION[name][0]
    hdr = dict(headers or {})
    if host:
        hdr["Host"] = host
    url = f"/api/local/rooms/{h.room_id}/dj/{name}"
    if method == "GET":
        return h.http.get(url, headers=hdr)
    body = valid_body(pair, name)
    return h.http.post(url, json=body, headers=hdr) if body is not None else h.http.post(url, headers=hdr)


@pytest.mark.parametrize("name", sorted(CLASSIFICATION))
def test_dj_route_rejects_requests_without_host_token(pair, name):
    r = call(pair, name)
    assert r.status_code in (401, 403), f"/dj/{name} ({CLASSIFICATION[name][1]}) answered {r.status_code} without a host token"


@pytest.mark.parametrize("name", sorted(CLASSIFICATION))
def test_dj_route_rejects_dns_rebinding_host_header_even_with_valid_token(pair, name):
    r = call(pair, name, headers=pair.h.hdr, host="evil.example")
    assert r.status_code in (400, 403), f"/dj/{name} accepted Host: evil.example (status {r.status_code})"


@pytest.mark.parametrize("name", sorted(CLASSIFICATION))
def test_dj_route_still_works_for_the_authenticated_host(pair, name):
    r = call(pair, name, headers=pair.h.hdr)
    assert r.status_code == 200, f"/dj/{name} broke for the legitimate host: {r.status_code} {r.text[:100]}"


# ----------------------------------------------------------------------------------------------- outcome integrity
def post_outcome(h, o):
    return h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-outcome", json=o, headers=h.hdr)


def outcome_rows(h, oid):
    con = sqlite3.connect(f"file:{h.db_path}?mode=ro", uri=True)
    try:
        return con.execute("select count(*) from transition_outcomes where id=?", (oid,)).fetchone()[0]
    finally:
        con.close()


def test_outcome_for_unknown_submissions_is_rejected(pair):
    r = post_outcome(pair.h, outcome(pair.h, "sub_ghost_1", "sub_ghost_2"))
    assert r.status_code == 404, f"fabricated outcome for non-existent submissions was accepted: {r.status_code}"


def test_outcome_cannot_be_attributed_to_another_room(pair):
    r = post_outcome(pair.h, outcome(pair.h, pair.a["id"], pair.b["id"], room_id="room_someone_else"))
    assert r.status_code == 422, f"cross-room attribution accepted: {r.status_code}"


def test_duplicate_outcome_id_is_idempotent(pair):
    h = pair.h
    o = outcome(h, pair.a["id"], pair.b["id"])
    codes = [post_outcome(h, o).status_code for _ in range(3)]
    assert codes == [200, 200, 200], f"duplicate outcome posts must be a safe no-op, got {codes}"
    assert outcome_rows(h, o["id"]) == 1


@pytest.mark.parametrize("over", [{"actual_duration_sec": -5.0}, {"planned_duration_sec": 1e9}, {"timing_deviation_ms": 1e12},
                                  {"actual_technique": "x" * 300}, {"actual_technique": "'; DROP TABLE transition_outcomes;--"}])
def test_malformed_outcome_values_are_rejected(pair, over):
    r = post_outcome(pair.h, outcome(pair.h, pair.a["id"], pair.b["id"], **over))
    assert r.status_code == 422, f"{over} accepted with {r.status_code}"


def test_outcome_without_an_approved_plan_is_still_recordable_as_emergency_fallback(pair):
    """Preserved workflow: when Rust has no approved plan the emergency safe cut still executes and must still be recorded."""
    r = post_outcome(pair.h, outcome(pair.h, pair.b["id"], pair.a["id"], planned_technique="safe_quick_cut", actual_technique="safe_quick_cut"))
    assert r.status_code == 200
