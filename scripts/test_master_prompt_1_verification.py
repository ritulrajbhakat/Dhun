import json
import urllib.request
import urllib.error
import sqlite3
import sys

BASE_URL = "http://127.0.0.1:47821"

def req(path, method="GET", data=None, headers=None):
    url = f"{BASE_URL}{path}"
    h = {"Content-Type": "application/json"}
    if headers:
        h.update(headers)
    body = json.dumps(data).encode("utf-8") if data else None
    request = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(request) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        err_body = e.read().decode("utf-8")
        try:
            return e.code, json.loads(err_body)
        except:
            return e.code, err_body

def main():
    print("=== DHUN MASTER PROMPT 1 E2E VERIFICATION ===")

    # 1. Health check
    status, health = req("/api/local/health")
    assert status == 200, f"Health check failed: {status}"
    print(f"[OK] Local Helper healthy: v{health['version']} on port {health['port']}")

    # 2. Create party room
    create_payload = {
        "party_name": "Autonomous DJ Verification Party",
        "dj_level": 3,
        "primary_mood_id": "baraat",
        "party_size": "10-25",
        "attendee_count": 15,
        "music_style": "Open Format Commercial Bollywood & Punjabi",
        "seed_catalogue_starter": True
    }
    status, room_res = req("/api/local/rooms", method="POST", data=create_payload)
    assert status == 200, f"Create room failed: {status} {room_res}"
    room = room_res["room"]
    room_id = room["room_id"]
    host_token = room_res["host_token"]
    host_headers = {"X-Host-Token": host_token, "Authorization": f"Bearer {host_token}"}
    print(f"[OK] Room created: {room_id} with host token {host_token[:8]}...")

    # 3. Seed starter catalogue tracks (if needed)
    status, seed_res = req(f"/api/local/rooms/{room_id}/seed", method="POST", data={"mood_id": "baraat", "count": 6}, headers=host_headers)
    print(f"[OK] Seed result: {seed_res}")

    # 4. Fetch Rolling Queue
    status, rq = req(f"/api/local/rooms/{room_id}/dj/rolling-queue", headers=host_headers)
    assert status == 200, f"Get rolling queue failed: {status} {rq}"
    
    playing = rq.get("playing")
    upcoming_1 = rq.get("upcoming_1")
    upcoming_2 = rq.get("upcoming_2")
    mutable = rq.get("mutable_queue", [])

    print(f"[OK] Rolling Queue Snapshot:")
    print(f"     [0] Playing:    {playing['title'] if playing else 'None'} (protected={playing.get('is_protected') if playing else None})")
    print(f"     [1] Upcoming 1: {upcoming_1['title'] if upcoming_1 else 'None'} (protected={upcoming_1.get('is_protected') if upcoming_1 else None})")
    print(f"     [2] Upcoming 2: {upcoming_2['title'] if upcoming_2 else 'None'} (protected={upcoming_2.get('is_protected') if upcoming_2 else None})")
    print(f"     Mutable tracks count: {len(mutable)}")

    assert playing is not None, "Playing track must be populated in window slot 0"
    assert upcoming_1 is not None, "Upcoming 1 must be populated in window slot 1"
    assert upcoming_2 is not None, "Upcoming 2 must be populated in window slot 2"
    assert playing["is_protected"] is True, "Slot 0 must be protected"
    assert upcoming_1["is_protected"] is True, "Slot 1 must be protected"
    assert upcoming_2["is_protected"] is True, "Slot 2 must be protected"

    # 5. TEST HOST VETO PROTECTION RULE:
    # Attempt to veto protected track at slot 1
    print("\n[TEST] Attempting host veto on protected slot 1 track...")
    status, veto_err = req(f"/api/local/rooms/{room_id}/submissions/{upcoming_1['id']}/veto", method="POST", headers=host_headers)
    assert status == 403, f"Expected 403 Forbidden when vetoing protected track, got {status} {veto_err}"
    print(f"[OK] Protected track veto successfully blocked by helper: {veto_err}")

    # 6. TEST GUEST IMMUTABILITY RULE:
    # Authenticate as guest using LAN guest portal join endpoint
    print("\n[TEST] Authenticating guest via LAN guest join...")
    join_payload = {
        "nickname": "Rohan Guest",
        "room_code": room["room_code"]
    }
    status, join_res = req(f"/api/local/rooms/{room_id}/guests/join", method="POST", data=join_payload)
    assert status == 200, f"Guest join failed: {status} {join_res}"
    guest_token = join_res["guest_token"]
    guest_headers = {"X-Guest-Token": guest_token}
    print(f"[OK] Guest authenticated: guest_id={join_res['guest_id']}")

    # Submit a guest track
    print("[TEST] Submitting guest request with X-Guest-Token...")
    guest_sub_payload = {
        "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    }
    status, guest_sub_res = req(f"/api/local/rooms/{room_id}/submissions", method="POST", data=guest_sub_payload, headers=guest_headers)
    assert status == 200, f"Guest submission failed: {status} {guest_sub_res}"
    guest_sub_id = guest_sub_res["id"]
    print(f"[OK] Guest track submitted: {guest_sub_id} (submitted_by_type={guest_sub_res['submitted_by_type']})")

    # Attempt to veto the guest track as host
    print("[TEST] Attempting host veto on accepted guest request...")
    status, guest_veto_err = req(f"/api/local/rooms/{room_id}/submissions/{guest_sub_id}/veto", method="POST", headers=host_headers)
    assert status == 403, f"Expected 403 Forbidden when host attempts to veto guest track, got {status} {guest_veto_err}"
    print(f"[OK] Guest request removal successfully blocked: {guest_veto_err}")

    # 7. TEST VETO ON MUTABLE RECOMMENDATION:
    if len(mutable) > 0:
        mutable_target = mutable[0]
        print(f"\n[TEST] Host vetoing mutable recommendation #{mutable_target.get('queue_position')} ({mutable_target['title']})...")
        status, veto_ok = req(f"/api/local/rooms/{room_id}/submissions/{mutable_target['id']}/veto", method="POST", headers=host_headers)
        assert status == 200, f"Host veto failed: {status} {veto_ok}"
        print(f"[OK] Host veto succeeded: {veto_ok['message']}")

        # Verify that protected window [0, 1, 2] tracks are completely preserved!
        new_rq = veto_ok.get("rolling_queue")
        assert new_rq["playing"]["id"] == playing["id"], "Playing track was corrupted by veto!"
        assert new_rq["upcoming_1"]["id"] == upcoming_1["id"], "Upcoming 1 was corrupted by veto!"
        assert new_rq["upcoming_2"]["id"] == upcoming_2["id"], "Upcoming 2 was corrupted by veto!"
        # Verify vetoed track is not in the mutable queue
        mutable_ids = [m["id"] for m in new_rq["mutable_queue"]]
        assert mutable_target["id"] not in mutable_ids, "Vetoed track must not appear in upcoming queue!"
        print("[OK] Protected window 100% preserved after mutable queue veto and replacement.")

    # 8. TEST PAIRWISE TRANSITION PLAN PERSISTENCE:
    print("\n[TEST] Saving pairwise transition plan...")
    plan_record = {
        "id": f"pw_plan_{playing['id']}_{upcoming_1['id']}",
        "room_id": room_id,
        "from_submission_id": playing["id"],
        "to_submission_id": upcoming_1["id"],
        "from_cue_out_sec": 160.0,
        "to_cue_in_sec": 8.0,
        "primary_technique": "timed_bass_swap",
        "primary_duration_sec": 8.5,
        "alternative_techniques_json": json.dumps(["filter_sweep_drop", "eq3_handover"]),
        "tempo_compatibility": 0.94,
        "beatgrid_confidence": 0.88,
        "downbeat_aligned": True,
        "beat_phase_aligned": True,
        "transient_aligned": True,
        "phrase_compatible": True,
        "vocal_overlap_safe": True,
        "energy_progression": "build",
        "confidence": 0.92,
        "is_safe_beatmix": True,
        "fallback_technique": "phrase_fade",
        "created_at": 1795955000000
    }
    status, plan_res = req(f"/api/local/rooms/{room_id}/dj/transition-plan", method="POST", data=plan_record, headers=host_headers)
    assert status == 200, f"Save transition plan failed: {status} {plan_res}"
    print(f"[OK] Pairwise transition plan persisted: {plan_res}")

    # 9. TEST TRANSITION OUTCOME FEEDBACK PERSISTENCE:
    print("\n[TEST] Recording transition execution outcome feedback...")
    outcome_record = {
        "id": f"tx_outcome_{playing['id']}_{upcoming_1['id']}",
        "room_id": room_id,
        "from_submission_id": playing["id"],
        "to_submission_id": upcoming_1["id"],
        "planned_technique": "timed_bass_swap",
        "actual_technique": "timed_bass_swap",
        "planned_duration_sec": 8.5,
        "actual_duration_sec": 8.5,
        "beat_alignment_maintained": True,
        "vocal_phrase_cut": False,
        "interrupted": False,
        "interruption_reason": None,
        "host_skipped": False,
        "error_detail": None,
        "confidence": 0.92,
        "feedback_score": 1.0,
        "created_at": 1795955010000
    }
    status, outcome_res = req(f"/api/local/rooms/{room_id}/dj/transition-outcome", method="POST", data=outcome_record, headers=host_headers)
    assert status == 200, f"Record transition outcome failed: {status} {outcome_res}"
    print(f"[OK] Transition outcome feedback recorded: {outcome_res}")

    # 10. TEST EXPOSURE TRACKING & ROLLING QUEUE ADVANCE ON 'PLAYED':
    print(f"\n[TEST] Simulating track 0 completion (45.2s listening, 24.5s hook exposure)...")
    event_payload = {
        "submission_id": playing["id"],
        "event": "played",
        "deck_id": 0,
        "listening_seconds": 45.2,
        "hook_exposure_sec": 24.5,
        "meaningful_exposure_sec": 45.2
    }
    status, event_res = req(f"/api/local/rooms/{room_id}/dj/playback-event", method="POST", data=event_payload, headers=host_headers)
    assert status == 200, f"Playback event failed: {status} {event_res}"
    print(f"[OK] Playback event 'played' processed.")

    # Verify SQLite DB records for exposure & rolling queue progression:
    conn = sqlite3.connect("./dhun_local_helper.db")
    cur = conn.cursor()
    cur.execute("SELECT dj_status, queue_position, listening_seconds, hook_exposure_sec FROM local_room_submissions WHERE id = ?", (playing["id"],))
    played_row = cur.fetchone()
    print(f"[OK] DB Played track verified: status='{played_row[0]}', queue_pos={played_row[1]}, listening_sec={played_row[2]}, hook_sec={played_row[3]}")
    assert played_row[0] == "played", "Track must be marked 'played'"
    assert played_row[1] is None, "Played track must have null queue_position"
    assert played_row[2] == 45.2, "listening_seconds must be persisted"
    assert played_row[3] == 24.5, "hook_exposure_sec must be persisted"

    # Fetch updated rolling queue:
    status, advanced_rq = req(f"/api/local/rooms/{room_id}/dj/rolling-queue", headers=host_headers)
    print(f"[OK] Advanced Rolling Queue Snapshot:")
    new_playing = advanced_rq.get("playing")
    new_up_1 = advanced_rq.get("upcoming_1")
    new_up_2 = advanced_rq.get("upcoming_2")
    print(f"     [0] New Playing:    {new_playing['title'] if new_playing else 'None'} (id={new_playing['id'] if new_playing else None})")
    print(f"     [1] New Upcoming 1: {new_up_1['title'] if new_up_1 else 'None'} (id={new_up_1['id'] if new_up_1 else None})")
    print(f"     [2] New Upcoming 2: {new_up_2['title'] if new_up_2 else 'None'} (id={new_up_2['id'] if new_up_2 else None})")

    assert new_playing["id"] == upcoming_1["id"], f"Expected upcoming_1 ({upcoming_1['id']}) to become playing, got {new_playing['id']}"
    assert new_up_1["id"] == upcoming_2["id"], f"Expected upcoming_2 ({upcoming_2['id']}) to become upcoming_1, got {new_up_1['id']}"
    assert new_up_2 is not None, "Upcoming 2 must be replenished from mutable pool"
    print("[OK] Exact Rolling Queue progression verified: [0] -> played, [1] -> [0], [2] -> [1], mutable -> [2]!")

    # Verify pairwise plans and outcomes in SQLite:
    cur.execute("SELECT COUNT(*) FROM pairwise_transition_plans WHERE room_id = ?", (room_id,))
    pw_count = cur.fetchone()[0]
    cur.execute("SELECT COUNT(*) FROM transition_outcomes WHERE room_id = ?", (room_id,))
    out_count = cur.fetchone()[0]
    print(f"[OK] SQLite verification: {pw_count} pairwise transition plans, {out_count} transition outcomes.")
    assert pw_count >= 1, "Pairwise plan must be present in SQLite"
    assert out_count >= 1, "Transition outcome must be present in SQLite"

    conn.close()
    print("\n*** ALL DHUN MASTER PROMPT 1 VERIFICATION TESTS PASSED SUCCESSFULLY! ***")

if __name__ == "__main__":
    main()
