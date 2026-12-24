"""Authority of transition plans: Rust owns the approved plan; browser-derived plans must not displace it.

Real helper + real resolver processes (see README). Uses two generated-audio tracks so the Rust planner has a real pair.
Planned transitions (plans) are kept separate from executed ones (outcomes).
"""
import time
from types import SimpleNamespace

import httpx
import pytest

from conftest import KEY, Helper

A_ID, B_ID = "nnnnnnnAU01", "oooooooAU02"
assert len(A_ID) == 11 and len(B_ID) == 11
yt = lambda vid: f"https://www.youtube.com/watch?v={vid}"  # noqa: E731
INJECTED_TECHNIQUE = "browser_injected_cut"


@pytest.fixture(scope="module")
def pair(stack):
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


def engine_plan_for(snapshot, a_id, b_id):
    return next((p for p in snapshot["adjacent_plans"] if p["from_submission_id"] == a_id and p["to_submission_id"] == b_id), None)


def browser_plan(room_id, from_id, to_id):
    """Exactly the shape src/store/useDhunStore.ts posts for a NON-authoritative (browser-planned) fallback."""
    return {"id": f"plan_{int(time.time()*1000)}_inj", "room_id": room_id, "from_submission_id": from_id, "to_submission_id": to_id,
            "from_cue_out_sec": 8.0, "to_cue_in_sec": 0.0, "primary_technique": INJECTED_TECHNIQUE, "primary_duration_sec": 0.5,
            "alternative_techniques_json": "[]", "tempo_compatibility": 1.0, "beatgrid_confidence": 0.99, "downbeat_aligned": True,
            "beat_phase_aligned": True, "transient_aligned": True, "phrase_compatible": True, "vocal_overlap_safe": True,
            "energy_progression": "stable", "confidence": 0.99, "is_safe_beatmix": True, "fallback_technique": "safe_quick_cut",
            "status": "verified", "beatmix_ready": True, "fallback_ready": True, "transition_executable": True,
            "created_at": int(time.time() * 1000) + 60_000}


def outcome(room_id, from_id, to_id):
    return {"id": f"tx_executed_{int(time.time()*1000)}", "room_id": room_id, "from_submission_id": from_id, "to_submission_id": to_id,
            "planned_technique": "x", "actual_technique": "x", "planned_duration_sec": 8.0, "actual_duration_sec": 8.0,
            "planned_execution_sec": 0.0, "actual_execution_sec": 0.0, "timing_deviation_ms": 0.0, "status": "executed",
            "beat_alignment_maintained": True, "vocal_phrase_cut": False, "interrupted": False, "host_skipped": False,
            "confidence": 1.0, "feedback_score": 1.0, "created_at": int(time.time() * 1000)}


def test_rust_builds_an_engine_plan_for_the_pair(pair):
    snap = rolling(pair.h)
    p = engine_plan_for(snap, pair.a["id"], pair.b["id"])
    print("\nENGINE PLAN:", {k: p[k] for k in ("id", "primary_technique", "status", "transition_executable", "bpm_relationship", "primary_duration_sec")} if p else snap.keys())
    assert p is not None, f"no Rust plan for the pair; snapshot keys={list(snap)}; adjacent={len(snap['adjacent_plans'])}"
    assert p["primary_technique"] != INJECTED_TECHNIQUE


@pytest.mark.parametrize("path,make", [("/dj/transition-plan", browser_plan), ("/dj/transition-outcome", outcome)])
def test_dj_write_endpoints_require_the_host_token(pair, path, make):
    h = pair.h
    r = h.http.post(f"/api/local/rooms/{h.room_id}{path}", json=make(h.room_id, pair.a["id"], pair.b["id"]))  # NO host token
    assert r.status_code in (401, 403), f"{path} accepted an unauthenticated write: {r.status_code} {r.text[:120]}"


def test_browser_posted_plan_cannot_displace_the_rust_engine_plan(pair):
    h = pair.h
    before = engine_plan_for(rolling(h), pair.a["id"], pair.b["id"])
    assert before is not None
    r = h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-plan", json=browser_plan(h.room_id, pair.a["id"], pair.b["id"]), headers=h.hdr)
    print("\nPOST browser plan ->", r.status_code, r.text[:160])
    after = engine_plan_for(rolling(h), pair.a["id"], pair.b["id"])
    print("PLAN AFTER INJECTION:", after["id"], after["primary_technique"], after["status"])
    assert after["primary_technique"] != INJECTED_TECHNIQUE, "a browser-derived plan replaced the Rust engine's plan for the pair"
    assert after["id"] == before["id"], "the approved Rust plan record changed after a browser-posted plan"


def test_authorised_outcome_recording_still_works_and_is_kept_separate_from_plans(pair):
    """Legitimate telemetry path preserved: outcomes (what happened) are stored independently of plans (what was intended)."""
    h = pair.h
    plans_before = len(rolling(h)["adjacent_plans"])
    r = h.http.post(f"/api/local/rooms/{h.room_id}/dj/transition-outcome", json=outcome(h.room_id, pair.a["id"], pair.b["id"]), headers=h.hdr)
    assert r.status_code == 200 and r.json()["success"] is True
    assert len(rolling(h)["adjacent_plans"]) == plans_before, "recording an outcome must not create or change plans"
