"""Authority of transition plans: Rust owns the approved plan; browser-derived plans must not displace or influence it.

Real helper + real resolver processes (see README). Two DIFFERENT generated tracks (identical audio is deduplicated by the cache
and the pair would never resolve). "What the engine consumes" is simulated with the exact rule in
src/store/useDhunStore.ts:616-620 and src/audio/WebAudioEngine.ts:778-794: dashboard.active_adjacent_plans if non-empty, else
rolling-queue.adjacent_plans; superseded skipped; LAST plan per pair wins. The Rust database is also inspected directly.
NOTE: the rolling-queue snapshot alone is NOT a sufficient proof of authority (an earlier version of this test used it and
missed a real adoption of a browser plan).
"""
import json
import sqlite3
import time
from types import SimpleNamespace

import pytest

from conftest import KEY, Helper, set_shim_modes

A_ID, B_ID = "nnnnnnnAU01", "oooooooAU02"
assert len(A_ID) == 11 and len(B_ID) == 11
yt = lambda vid: f"https://www.youtube.com/watch?v={vid}"  # noqa: E731
INJECTED_TECHNIQUE = "browser_injected_cut"
IDENTITY_FIELDS = ("id", "primary_technique", "status", "transition_executable", "queue_revision", "from_audio_fingerprint",
                   "to_audio_fingerprint", "from_analysis_version", "to_analysis_version", "primary_duration_sec", "dj_level", "mood_id")


@pytest.fixture(scope="module")
def pair(stack):
    set_shim_modes(stack, {A_ID: "ok", B_ID: "ok2"})
    h = Helper("helper_authority", stack.work, f"{stack.resolver_base}/resolve", KEY)
    try:
        for vid in (A_ID, B_ID):
            assert h.submit(yt(vid)).status_code == 200
        a, b = h.wait_terminal(A_ID), h.wait_terminal(B_ID)
        assert a["acquisition_status"] == b["acquisition_status"] == "cached_authorized"
        yield SimpleNamespace(h=h, a=a, b=b)
    finally:
        h.stop()


def rolling(h, headers=True):
    r = h.http.get(f"/api/local/rooms/{h.room_id}/dj/rolling-queue", headers=h.hdr if headers else {})
    assert r.status_code == 200, r.text
    return r.json()


def consumed_by_engine(h, a_id, b_id):
    dash = h.dashboard()
    plans = dash["active_adjacent_plans"] or rolling(h)["adjacent_plans"]
    chosen = None
    for p in plans:
        if p.get("superseded"):
            continue
        if (p["from_submission_id"], p["to_submission_id"]) == (a_id, b_id):
            chosen = p  # last wins, exactly like nextMap.set(...)
    return chosen, dash


def db_rows(h, a_id, b_id):
    con = sqlite3.connect(f"file:{h.db_path}?mode=ro", uri=True)
    try:
        cur = con.execute("select id, primary_technique, status, transition_executable, queue_revision, coalesce(superseded,0) "
                          "from pairwise_transition_plans where room_id=? and from_submission_id=? and to_submission_id=?", (h.room_id, a_id, b_id))
        return [dict(zip(("id", "technique", "status", "executable", "revision", "superseded"), r)) for r in cur]
    finally:
        con.close()


def browser_plan(room_id, from_id, to_id):
    """Exactly the shape src/store/useDhunStore.ts used to post for a NON-authoritative (browser-planned) fallback."""
    return {"id": f"plan_{int(time.time()*1000)}_inj", "room_id": room_id, "from_submission_id": from_id, "to_submission_id": to_id,
            "from_cue_out_sec": 8.0, "to_cue_in_sec": 0.0, "primary_technique": INJECTED_TECHNIQUE, "primary_duration_sec": 0.5,
            "alternative_techniques_json": "[]", "tempo_compatibility": 1.0, "beatgrid_confidence": 0.99, "downbeat_aligned": True,
            "beat_phase_aligned": True, "transient_aligned": True, "phrase_compatible": True, "vocal_overlap_safe": True,
            "energy_progression": "stable", "confidence": 0.99, "is_safe_beatmix": True, "fallback_technique": "safe_quick_cut",
            "status": "verified", "beatmix_ready": True, "fallback_ready": True, "transition_executable": True,
            "created_at": int(time.time() * 1000) + 60_000}


def outcome(room_id, from_id, to_id):
    return {"id": f"tx_executed_{time.time_ns()}", "room_id": room_id, "from_submission_id": from_id, "to_submission_id": to_id,
            "planned_technique": "x", "actual_technique": "x", "planned_duration_sec": 8.0, "actual_duration_sec": 8.0,
            "planned_execution_sec": 0.0, "actual_execution_sec": 0.0, "timing_deviation_ms": 0.0, "status": "executed",
            "beat_alignment_maintained": True, "vocal_phrase_cut": False, "interrupted": False, "host_skipped": False,
            "confidence": 1.0, "feedback_score": 1.0, "created_at": int(time.time() * 1000)}


@pytest.mark.parametrize("path,make", [("/dj/transition-plan", browser_plan), ("/dj/transition-outcome", outcome)])
def test_dj_write_endpoints_require_the_host_token(pair, path, make):
    h = pair.h
    r = h.http.post(f"/api/local/rooms/{h.room_id}{path}", json=make(h.room_id, pair.a["id"], pair.b["id"]))  # NO host token
    assert r.status_code in (401, 403), f"{path} accepted an unauthenticated write: {r.status_code} {r.text[:120]}"


@pytest.fixture(scope="module")
def baseline(pair, stack):
    h = pair.h
    rolling(h)  # let Rust plan
    p, _ = consumed_by_engine(h, pair.a["id"], pair.b["id"])
    assert p is not None
    (stack.work / "authority_baseline_rust_plan.json").write_text(json.dumps({k: p.get(k) for k in IDENTITY_FIELDS}, indent=2))
    return p


def test_baseline_rust_plan_is_resolved_and_executable(pair, baseline):
    p = baseline
    print("\nRUST PLAN:", {k: p[k] for k in IDENTITY_FIELDS})
    assert p["status"] in ("verified", "fallback_required"), f"plan not resolved: {p['status']}"
    assert p["transition_executable"] is True
    assert p["primary_technique"] != "pending" and p["from_audio_fingerprint"] and p["to_audio_fingerprint"]
    assert p["from_analysis_version"] >= 1 and p["to_analysis_version"] >= 1 and p["queue_revision"] >= 1
    assert len(db_rows(pair.h, pair.a["id"], pair.b["id"])) == 1, "exactly one persisted plan record before any browser write"


def variant(base, kind):
    """A conflicting browser-generated plan. Identity fields are copied from the Rust plan unless the variant corrupts them."""
    now = int(time.time() * 1000)
    p = dict(base)
    p.update(id=f"plan_{now}_browser", primary_technique=INJECTED_TECHNIQUE, primary_duration_sec=0.5, status="verified",
             beatmix_ready=True, fallback_ready=True, transition_executable=True, is_safe_beatmix=True, confidence=0.99,
             beatgrid_confidence=0.99, created_at=now + 3_600_000, superseded=False)
    if kind == "same_id_as_rust_plan":
        p["id"] = base["id"]
    elif kind == "higher_queue_revision":
        p["queue_revision"] = base["queue_revision"] + 5
    elif kind == "stale_queue_revision":
        p["queue_revision"] = max(0, base["queue_revision"] - 1)
    elif kind == "invalid_fingerprints":
        p["from_audio_fingerprint"], p["to_audio_fingerprint"] = "deadbeef" * 8, "cafebabe" * 8
    elif kind == "mismatched_analysis_versions":
        p["from_analysis_version"], p["to_analysis_version"] = 99, 99
    elif kind == "unknown_submissions":
        p["from_submission_id"], p["to_submission_id"] = "sub_does_not_exist_1", "sub_does_not_exist_2"
    return p


MUST_REJECT = {"stale_queue_revision", "higher_queue_revision", "invalid_fingerprints", "mismatched_analysis_versions", "unknown_submissions"}


@pytest.mark.parametrize("kind", ["new_id_identity_copied", "same_id_as_rust_plan", "higher_queue_revision", "stale_queue_revision",
                                  "invalid_fingerprints", "mismatched_analysis_versions", "unknown_submissions"])
def test_conflicting_browser_plan_cannot_replace_or_influence_the_rust_plan(pair, baseline, kind):
    h, a, b = pair.h, pair.a["id"], pair.b["id"]
    before, _ = consumed_by_engine(h, a, b)
    rows_before = db_rows(h, a, b)
    r = h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-plan", json=variant(baseline, kind), headers=h.hdr)  # VALID host auth
    print(f"\n[{kind}] POST -> {r.status_code} {r.text[:110]}")
    if kind in MUST_REJECT:
        assert r.status_code in (400, 404, 409, 422), f"{kind} must be rejected, got {r.status_code}"
    for _ in range(2):  # reconcile several times; Rust's own planner must not adopt anything the browser wrote
        rolling(h)
    after, dash = consumed_by_engine(h, a, b)
    assert after["primary_technique"] != INJECTED_TECHNIQUE, f"{kind}: the engine would now execute the browser's technique"
    assert {k: after[k] for k in IDENTITY_FIELDS} == {k: before[k] for k in IDENTITY_FIELDS}, f"{kind}: the plan consumed by the engine changed"
    if dash.get("authoritative_plan"):
        assert dash["authoritative_plan"]["primary_technique"] != INJECTED_TECHNIQUE
    rows = db_rows(h, a, b)
    assert not [x for x in rows if x["technique"] == INJECTED_TECHNIQUE and not x["superseded"]], f"{kind}: browser plan persisted as an active plan: {rows}"
    assert [x["id"] for x in rows] == [x["id"] for x in rows_before], f"{kind}: plan records changed: {rows_before} -> {rows}"


def test_duplicate_browser_plan_posts_are_idempotent(pair, baseline):
    h, a, b = pair.h, pair.a["id"], pair.b["id"]
    body = variant(baseline, "new_id_identity_copied")
    n0 = len(db_rows(h, a, b))
    codes = [h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-plan", json=body, headers=h.hdr).status_code for _ in range(3)]
    assert len(db_rows(h, a, b)) == n0, f"duplicate posts changed the number of persisted plans (codes={codes})"


def test_authorised_outcome_recording_still_works_and_is_kept_separate_from_plans(pair):
    """Legitimate telemetry path preserved: outcomes (what happened) are stored independently of plans (what was intended)."""
    h = pair.h
    plans_before = len(rolling(h)["adjacent_plans"])
    r = h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-outcome", json=outcome(h.room_id, pair.a["id"], pair.b["id"]), headers=h.hdr)
    assert r.status_code == 200 and r.json()["success"] is True
    assert len(rolling(h)["adjacent_plans"]) == plans_before, "recording an outcome must not create or change plans"
