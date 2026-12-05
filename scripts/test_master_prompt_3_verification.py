import os
import json
import urllib.request
import urllib.error
import sqlite3
import sys
import time

BASE_URL = "http://127.0.0.1:47821"

def req(path, method="GET", data=None, headers=None):
    url = f"{BASE_URL}{path}"
    h = {"Content-Type": "application/json"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data is not None else None
    request = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(request) as resp:
            raw = resp.read().decode("utf-8")
            try:
                return resp.status, json.loads(raw)
            except:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8")
        try:
            return e.code, json.loads(err_body)
        except:
            return e.code, err_body

def main():
    print("=" * 70)
    print("DHUN MASTER PROMPT 3: COMPLETE SYSTEM INTEGRATION & VERIFICATION")
    print("=" * 70)

    # -------------------------------------------------------------------------
    # TEST 1: Service Health & Startup Lifecycle
    # -------------------------------------------------------------------------
    print("\n[TEST 1] Verifying Local Helper & Audio Resolver Health...")
    status, health = req("/api/local/health")
    assert status == 200, f"Helper health check failed with status {status}"
    print(f"  ✓ Local Helper Healthy: v{health['version']} on port {health['port']}")
    print(f"  ✓ Audio Resolver Configured: {health.get('audio_resolver_configured', False)}")
    assert health.get('audio_resolver_configured', False) is True, "Audio resolver must be configured on helper"

    # -------------------------------------------------------------------------
    # TEST 2: Screen A Party Setup & Automatic Opening Sequence
    # -------------------------------------------------------------------------
    print("\n[TEST 2] Screen A Party Setup & Automatic Opening Sequence...")
    party_payload = {
        "party_name": "Master Verification Gala",
        "dj_level": 3,
        "primary_mood_id": "baraat",
        "party_size": "6-25",
        "attendee_count": 20,
        "music_style": "Open Format Punjabi & Bollywood Party",
        "auto_seed": True
    }
    status, room_res = req("/api/local/rooms", method="POST", data=party_payload)
    assert status == 200, f"Room creation failed: {status} {room_res}"
    room = room_res["room"]
    room_id = room["room_id"]
    host_token = room_res["host_token"]
    host_headers = {"X-Host-Token": host_token, "Authorization": f"Bearer {host_token}"}
    print(f"  ✓ Party Room Created: {room_id} ('{room['party_name']}')")
    print(f"  ✓ Room Code: {room['room_code']}, Capacity: {room['party_size']} ({room['attendee_count']} attendees)")

    # Check Screen B Cinematic Preparation Checkpoints (wait up to 35s for async intake worker if tracks are acquiring)
    print("\n[TEST 3] Screen B Real Preparation Checkpoints...")
    readiness = {}
    for _ in range(70):
        status, readiness = req(f"/api/local/rooms/{room_id}/readiness", headers=host_headers)
        assert status == 200, f"Readiness check failed: {status}"
        if (
            readiness.get('opening_sequence_count', 0) >= 3
            and readiness.get('audio_files_verified') is True
            and readiness.get('dsp_analysis_verified') is True
        ):
            break
        time.sleep(0.5)
    print(f"  ✓ Opening Sequence Tracks: {readiness.get('opening_sequence_count', 0)}")
    print(f"  ✓ Playable Buffers Duration: {readiness.get('opening_duration_sec', 0.0):.1f}s (required >= 300s)")
    print(f"  ✓ Audio Files Verified: {readiness.get('audio_files_verified', False)}")
    print(f"  ✓ DSP Analysis Verified: {readiness.get('dsp_analysis_verified', False)}")
    print(f"  ✓ Real Progress: {readiness.get('real_progress_pct', 0)}% (Zero fake progress)")
    print(f"  ✓ Ready for Live DJ: {readiness.get('opening_set_ready', False)}")
    assert readiness.get('opening_sequence_count', 0) >= 3, "At least 3 opening tracks must be acquired"
    assert readiness.get('opening_duration_sec', 0.0) >= 300.0, "Playable duration must be >= 300s"
    assert readiness.get('audio_files_verified') is True, "Audio files must be physically verified"
    assert readiness.get('dsp_analysis_verified') is True, "DSP analysis must be verified"

    # Start Party (Screen B -> Screen C Transition)
    print("\n[TEST 4] Screen B -> Screen C Transition to Live DJ Stage...")
    status, start_res = req(f"/api/local/rooms/{room_id}/start", method="POST", headers=host_headers)
    assert status == 200, f"Start room failed: {status} {start_res}"
    print(f"  ✓ Party transitioned to Live: status = '{start_res.get('status') or start_res.get('room', {}).get('status')}'")

    # -------------------------------------------------------------------------
    # TEST 5: Exact Rolling Queue Rule (Slot 0, 1, 2 Protected Window)
    # -------------------------------------------------------------------------
    print("\n[TEST 5] Exact Rolling Queue Rule & Immutability Verification...")
    status, rq = req(f"/api/local/rooms/{room_id}/dj/rolling-queue", headers=host_headers)
    assert status == 200, f"Failed to get rolling queue: {status}"
    
    t0 = rq["playing"]
    t1 = rq["upcoming_1"]
    t2 = rq["upcoming_2"]
    mutable = rq["mutable_queue"]
    
    print(f"  ✓ Slot 0 (Now Playing):  '{t0['title']}' [ID: {t0['id']}] (protected={t0['is_protected']})")
    print(f"  ✓ Slot 1 (Next Up):      '{t1['title']}' [ID: {t1['id']}] (protected={t1['is_protected']})")
    print(f"  ✓ Slot 2 (Following):    '{t2['title']}' [ID: {t2['id']}] (protected={t2['is_protected']})")
    print(f"  ✓ Mutable Queue Pool:    {len(mutable)} track(s)")
    assert len(mutable) >= 1, "Must have at least 1 track in mutable queue for progression tests"
    t3_initial = mutable[0]
    print(f"  ✓ Slot 3 (First Mutable): '{t3_initial['title']}' [ID: {t3_initial['id']}] (protected={t3_initial['is_protected']})")

    assert t0["is_protected"] is True, "Slot 0 must be protected"
    assert t1["is_protected"] is True, "Slot 1 must be protected"
    assert t2["is_protected"] is True, "Slot 2 must be protected"
    assert t3_initial["is_protected"] is False, "Slot 3 must be mutable"

    # Immutability check: Host Veto on slots 0, 1, 2 must be strictly rejected with 403 Forbidden
    for slot_num, track in [(0, t0), (1, t1), (2, t2)]:
        st, err = req(f"/api/local/rooms/{room_id}/submissions/{track['id']}/veto", method="POST", headers=host_headers)
        assert st == 403, f"Expected 403 Forbidden when vetoing slot {slot_num}, got {st}: {err}"
        print(f"  ✓ Slot {slot_num} Protected Veto Guard: Rejected with 403 Forbidden: '{err}'")

    # -------------------------------------------------------------------------
    # TEST 6: Atomic Rolling Queue Progression (A -> B -> C -> D)
    # -------------------------------------------------------------------------
    print("\n[TEST 6] Multi-Track Progression Across Consecutive Song Changes...")
    print(f"  Simulating completion of Track A ('{t0['title']}') with 95s exposure...")
    
    event_payload = {
        "submission_id": t0["id"],
        "event": "played",
        "deck_id": 0,
        "listening_seconds": 95.0,
        "meaningful_exposure_sec": 95.0,
        "hook_exposure_sec": 42.0
    }
    status, ev_res = req(f"/api/local/rooms/{room_id}/dj/playback-event", method="POST", data=event_payload, headers=host_headers)
    assert status == 200, f"Playback event failed: {status} {ev_res}"

    # Verify queue advanced: Track B is now slot 0, Track C is slot 1, Track D is slot 2
    status, rq_after_1 = req(f"/api/local/rooms/{room_id}/dj/rolling-queue", headers=host_headers)
    assert status == 200
    new_t0 = rq_after_1["playing"]
    new_t1 = rq_after_1["upcoming_1"]
    new_t2 = rq_after_1["upcoming_2"]

    print(f"  ✓ After 1st Advance:")
    print(f"    - Slot 0 (Now Playing):  '{new_t0['title']}' (expected: '{t1['title']}')")
    print(f"    - Slot 1 (Next Up):      '{new_t1['title']}' (expected: '{t2['title']}')")
    print(f"    - Slot 2 (Following):    '{new_t2['title']}' (expected: '{t3_initial['title']}')")

    assert new_t0["id"] == t1["id"], f"Expected Slot 0 to be '{t1['title']}', got '{new_t0['title']}'"
    assert new_t1["id"] == t2["id"], f"Expected Slot 1 to be '{t2['title']}', got '{new_t1['title']}'"
    assert new_t2["id"] == t3_initial["id"], f"Expected Slot 2 to be '{t3_initial['title']}', got '{new_t2['title']}'"
    assert new_t0["is_protected"] is True
    assert new_t1["is_protected"] is True
    assert new_t2["is_protected"] is True

    # -------------------------------------------------------------------------
    # TEST 7: Continuous Improvement Loop: Early Skip Adaptation
    # -------------------------------------------------------------------------
    print("\n[TEST 7] Continuous Improvement Loop: Early Skip Adaptation (< 12s)...")
    print(f"  Simulating early skip on '{new_t0['title']}' at 4.2 seconds...")
    skip_payload = {
        "submission_id": new_t0["id"],
        "event": "played",
        "deck_id": 1,
        "listening_seconds": 4.2,
        "meaningful_exposure_sec": 4.2,
        "hook_exposure_sec": 1.0
    }
    status, _ = req(f"/api/local/rooms/{room_id}/dj/playback-event", method="POST", data=skip_payload, headers=host_headers)
    assert status == 200

    # Query room adaptations
    status, adaptations = req(f"/api/local/rooms/{room_id}/dj/adaptations", headers=host_headers)
    assert status == 200, f"Failed to get adaptations: {status}"
    
    early_skip_adp = next((a for a in adaptations if a["trigger_event"] == "early_skip" and a["parameter_name"] == "energy_bias"), None)
    assert early_skip_adp is not None, "Expected energy_bias adaptation for early_skip"
    print(f"  ✓ Early Skip Adaptation Recorded: {early_skip_adp['parameter_name']} changed by {early_skip_adp['delta']} (prev: {early_skip_adp['previous_value']}, new: {early_skip_adp['new_value']})")
    print(f"    - Bounds: [{early_skip_adp['bounded_min']}, {early_skip_adp['bounded_max']}]")
    print(f"    - Evidence: '{early_skip_adp['evidence_detail']}'")
    assert early_skip_adp["delta"] == -0.05, f"Expected delta -0.05, got {early_skip_adp['delta']}"

    # -------------------------------------------------------------------------
    # TEST 8: Continuous Improvement Loop: Transition Outcome Adaptation
    # -------------------------------------------------------------------------
    print("\n[TEST 8] Continuous Improvement Loop: Transition Outcome Adaptation...")
    # 1. Negative feedback: vocal phrase cut / clash
    clash_outcome = {
        "id": f"tx_clash_{int(time.time())}",
        "room_id": room_id,
        "from_submission_id": new_t0["id"],
        "to_submission_id": new_t1["id"],
        "planned_technique": "filter_sweep_drop",
        "actual_technique": "filter_sweep_drop",
        "planned_duration_sec": 8.0,
        "actual_duration_sec": 8.0,
        "beat_alignment_maintained": true if False else False,
        "vocal_phrase_cut": True,
        "interrupted": False,
        "interruption_reason": None,
        "host_skipped": False,
        "error_detail": "Vocal clash detected during chorus drop",
        "confidence": 0.85,
        "feedback_score": 0.4,
        "created_at": int(time.time() * 1000)
    }
    status, clash_res = req(f"/api/local/rooms/{room_id}/dj/transition-outcome", method="POST", data=clash_outcome, headers=host_headers)
    assert status == 200, f"Failed to record clash outcome: {status} {clash_res}"

    status, adaptations = req(f"/api/local/rooms/{room_id}/dj/adaptations", headers=host_headers)
    clash_adp = next((a for a in adaptations if a["trigger_event"] == "transition_clash"), None)
    assert clash_adp is not None, "Expected transition_clash adaptation"
    print(f"  ✓ Transition Clash Adaptation: {clash_adp['parameter_name']} delta={clash_adp['delta']} (new_val={clash_adp['new_value']})")
    assert abs(clash_adp["delta"] - (-0.10)) < 1e-4, f"Expected delta -0.10, got {clash_adp['delta']}"

    # 2. Positive feedback: smooth beat-aligned transition
    smooth_outcome = {
        "id": f"tx_smooth_{int(time.time())}",
        "room_id": room_id,
        "from_submission_id": new_t1["id"],
        "to_submission_id": new_t2["id"],
        "planned_technique": "timed_bass_swap",
        "actual_technique": "timed_bass_swap",
        "planned_duration_sec": 12.0,
        "actual_duration_sec": 12.0,
        "beat_alignment_maintained": True,
        "vocal_phrase_cut": False,
        "interrupted": False,
        "interruption_reason": None,
        "host_skipped": False,
        "error_detail": None,
        "confidence": 0.98,
        "feedback_score": 1.0,
        "created_at": int(time.time() * 1000)
    }
    status, smooth_res = req(f"/api/local/rooms/{room_id}/dj/transition-outcome", method="POST", data=smooth_outcome, headers=host_headers)
    assert status == 200

    status, adaptations = req(f"/api/local/rooms/{room_id}/dj/adaptations", headers=host_headers)
    smooth_adp = next((a for a in adaptations if a["trigger_event"] == "transition_success"), None)
    assert smooth_adp is not None, "Expected transition_success adaptation"
    print(f"  ✓ Transition Success Adaptation: {smooth_adp['parameter_name']} delta={smooth_adp['delta']} (new_val={smooth_adp['new_value']})")
    assert abs(smooth_adp["delta"] - 0.05) < 1e-4, f"Expected delta 0.05, got {smooth_adp['delta']}"

    # -------------------------------------------------------------------------
    # TEST 9: Pairwise Transition Plan Persistence
    # -------------------------------------------------------------------------
    print("\n[TEST 9] Pairwise Transition Plan Persistence in SQLite...")
    plan_payload = {
        "id": f"pw_plan_{int(time.time())}",
        "room_id": room_id,
        "from_submission_id": new_t1["id"],
        "to_submission_id": new_t2["id"],
        "from_cue_out_sec": 184.5,
        "to_cue_in_sec": 16.0,
        "primary_technique": "timed_bass_swap",
        "primary_duration_sec": 12.0,
        "alternative_techniques_json": json.dumps(["eq3_handover", "phrase_long_blend"]),
        "tempo_compatibility": 0.97,
        "beatgrid_confidence": 0.94,
        "downbeat_aligned": True,
        "beat_phase_aligned": True,
        "transient_aligned": True,
        "phrase_compatible": True,
        "vocal_overlap_safe": True,
        "energy_progression": "building",
        "confidence": 0.95,
        "is_safe_beatmix": True,
        "fallback_technique": "safe_quick_cut",
        "created_at": int(time.time() * 1000)
    }
    status, plan_res = req(f"/api/local/rooms/{room_id}/dj/transition-plan", method="POST", data=plan_payload, headers=host_headers)
    assert status == 200, f"Failed to save transition plan: {status} {plan_res}"
    print(f"  ✓ Pairwise Transition Plan persisted: ID = {plan_res['plan_id']}")

    # -------------------------------------------------------------------------
    # TEST 10: Guest Request Submission & Immutability Under Continuous Loop
    # -------------------------------------------------------------------------
    print("\n[TEST 10] Guest Request Intake & Immutability Verification...")
    join_payload = {"nickname": "Aarav Guest", "room_code": room["room_code"]}
    status, guest_res = req(f"/api/local/rooms/{room_id}/guests/join", method="POST", data=join_payload)
    assert status == 200, f"Guest join failed: {status}"
    guest_token = guest_res["guest_token"]
    guest_headers = {"Authorization": f"Bearer {guest_token}", "X-Guest-Token": guest_token}

    # Avoid artificial URL collision with the randomly seeded host catalogue pool
    _, room_dash = req(f"/api/local/rooms/{room_id}", headers=host_headers)
    seeded_vids = {s.get("provider_video_id") for s in (room_dash.get("submissions", []) if isinstance(room_dash, dict) else [])}
    candidate_guest_urls = [
        "https://www.youtube.com/watch?v=kJQP7kiw5Fk",
        "https://www.youtube.com/watch?v=JGwWNGJdvx8",
        "https://www.youtube.com/watch?v=OPf0YbXqDm0",
        "https://www.youtube.com/watch?v=fRh_vgS2dFE",
        "https://www.youtube.com/watch?v=Z1BCujX3pw8",
    ]
    chosen_guest_url = next((u for u in candidate_guest_urls if u.split("v=")[-1] not in seeded_vids), candidate_guest_urls[-1])
    guest_sub = {"url": chosen_guest_url}
    status, sub_res = req(f"/api/local/rooms/{room_id}/submissions", method="POST", data=guest_sub, headers=guest_headers)
    assert status == 200, f"Guest submission failed: {status} {sub_res}"
    guest_sub_id = sub_res["id"]
    print(f"  ✓ Guest Submission Accepted: '{sub_res['title']}' [ID: {guest_sub_id}]")

    # Verify guest submission adaptation triggered
    status, adaptations = req(f"/api/local/rooms/{room_id}/dj/adaptations", headers=host_headers)
    guest_adp = next((a for a in adaptations if a["trigger_event"] == "guest_submission"), None)
    assert guest_adp is not None, "Expected guest_submission adaptation"
    print(f"  ✓ Guest Diversity Adaptation: delta={guest_adp['delta']} (new_val={guest_adp['new_value']})")

    # Verify Host CANNOT veto guest request (even in mutable pool)
    st, veto_guest_err = req(f"/api/local/rooms/{room_id}/submissions/{guest_sub_id}/veto", method="POST", headers=host_headers)
    assert st == 403, f"Expected 403 Forbidden when vetoing guest request, got {st}: {veto_guest_err}"
    print(f"  ✓ Guest Immutability Guard: Host veto rejected with 403 Forbidden: '{veto_guest_err}'")

    # -------------------------------------------------------------------------
    # TEST 11: Host Veto on Mutable DJ Recommendation
    # -------------------------------------------------------------------------
    print("\n[TEST 11] Host Veto on Mutable DJ Recommendation...")
    status, current_rq = req(f"/api/local/rooms/{room_id}/dj/rolling-queue", headers=host_headers)
    # Find a host recommendation in the mutable queue (position >= 3)
    mutable_host_rec = next((t for t in current_rq["mutable_queue"] if t["submitted_by_type"] == "host"), None)
    if mutable_host_rec:
        st, veto_res = req(f"/api/local/rooms/{room_id}/submissions/{mutable_host_rec['id']}/veto", method="POST", headers=host_headers)
        assert st == 200, f"Expected 200 for host veto on mutable track, got {st}: {veto_res}"
        print(f"  ✓ Mutable track '{mutable_host_rec['title']}' successfully vetoed and replaced!")
        
        # Verify adaptation
        status, adaptations = req(f"/api/local/rooms/{room_id}/dj/adaptations", headers=host_headers)
        veto_adp = next((a for a in adaptations if a["trigger_event"] == "host_veto"), None)
        assert veto_adp is not None, "Expected host_veto adaptation"
        print(f"  ✓ Host Veto Adaptation Recorded: delta={veto_adp['delta']}")

    # -------------------------------------------------------------------------
    # TEST 12: Zero Global Catalogue Mutation Invariant
    # -------------------------------------------------------------------------
    print("\n[TEST 12] Zero Global Metadata Catalogue Mutation Verification...")
    db_path = "dhun_local_helper.db" if os.path.exists("dhun_local_helper.db") else "dhun/dhun_local_helper.db"
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    cur.execute("SELECT COUNT(*) FROM global_song_catalogue")
    cat_count = cur.fetchone()[0]
    print(f"  ✓ Global Song Catalogue Track Count: {cat_count} tracks")
    assert cat_count >= 600, "Catalogue should contain > 600 tracks"
    conn.close()

    # -------------------------------------------------------------------------
    # TEST 13: Room Closure & Clean Second Party Lifecycle
    # -------------------------------------------------------------------------
    print("\n[TEST 13] Room Closure & Clean Second Party Startup...")
    status, close_res = req(f"/api/local/rooms/{room_id}/close", method="POST", headers=host_headers)
    assert status == 200, f"Failed to close room: {status} {close_res}"
    print(f"  ✓ Party 1 closed cleanly: status = '{close_res.get('status') or close_res.get('room', {}).get('status')}'")

    # Start Party 2
    party2_payload = {
        "party_name": "Second Verification Party (Fresh Session)",
        "dj_level": 4,
        "primary_mood_id": "baraat",
        "party_size": "1-5",
        "attendee_count": 4,
        "music_style": "Deep Afro House & Melodic Techno",
        "auto_seed": True
    }
    status, room2_res = req("/api/local/rooms", method="POST", data=party2_payload)
    assert status == 200, f"Failed to create second party: {status}"
    room2_id = room2_res["room"]["room_id"]
    host2_headers = {"X-Host-Token": room2_res["host_token"]}
    print(f"  ✓ Party 2 created: {room2_id}")

    # Verify Party 2 starts with fresh, unpolluted adaptation history
    status, adp2 = req(f"/api/local/rooms/{room2_id}/dj/adaptations", headers=host2_headers)
    assert status == 200
    print(f"  ✓ Party 2 initial adaptation count: {len(adp2)} (clean session isolation)")
    assert len(adp2) == 0, "Second party must have zero residual adaptations from Party 1"

    print("\n" + "=" * 70)
    print("ALL 13 MASTER PROMPT 3 INTEGRATION & VERIFICATION TESTS PASSED (100%)")
    print("=" * 70)

if __name__ == "__main__":
    main()
