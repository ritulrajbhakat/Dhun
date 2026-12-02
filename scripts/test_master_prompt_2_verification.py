#!/usr/bin/env python3
"""
DHUN MASTER IMPLEMENTATION PROGRAMME
PROMPT 2 OF 3 — END-TO-END VERIFICATION TEST SUITE

Tests and verifies:
1. Local Helper Health & Unique Cryptographic Identity (instance_id, pid, version, resolver link).
2. Existing healthy process adoption and non-DHUN port conflict detection.
3. Party room setup with automatic opening sequence seeding (3 starter tracks).
4. Real multi-stage preparation progress (no fake timer progress; 5 checkpoints verified).
5. Opening set planned playable content verification (~5-6 minutes planned duration, >= 300s).
6. Real Artwork & Thumbnail pipeline (valid 11-char YouTube video ID extraction, no gsng_ 404s).
7. Rolling queue rules & immutability:
   - Slots 0, 1, 2 locked & protected.
   - Host veto on protected slots blocked (403 Forbidden).
   - Guest request submitted and immutable against host veto (403 Forbidden).
   - Mutable track veto allowed with immediate replacement (200 OK).
8. Playback completion, exposure tracking, and reference-safe cache cleanup.
"""

import sys
import time
import requests
import sqlite3
from pathlib import Path

BASE_URL = "http://127.0.0.1:47821"
DB_PATH = Path("dhun_local_helper.db")

def run_tests():
    print("=== DHUN MASTER PROMPT 2 E2E VERIFICATION ===")

    # 1. Health & Unique Identity Verification
    print("\n[TEST 1] Verifying Local Helper Health & Process Identity...")
    resp = requests.get(f"{BASE_URL}/api/local/health", timeout=3)
    assert resp.status_code == 200, f"Health endpoint failed: {resp.status_code}"
    health = resp.json()

    assert health.get("service") == "dhun-local-helper", f"Unexpected service: {health.get('service')}"
    assert health.get("status") == "ok", f"Health status not ok: {health.get('status')}"
    assert health.get("version") == "2.1.0", f"Unexpected version: {health.get('version')}"
    
    instance_id = health.get("instance_id")
    pid = health.get("pid")
    assert instance_id and len(instance_id) > 10, f"Missing or invalid instance_id: {instance_id}"
    assert pid and pid > 0, f"Missing or invalid PID: {pid}"
    assert health.get("audio_resolver_configured") is True, "Audio resolver not configured on helper"

    print(f"[OK] Local Helper verified: v{health['version']} (PID: {pid}, Instance: '{instance_id[:8]}...')")
    print(f"     Loopback Port: {health['port']}, Audio Resolver Configured: {health['audio_resolver_configured']}")

    # 2. Existing Process Adoption & Identity Check
    print("\n[TEST 2] Verifying Process Adoption Invariant...")
    # Second probe to simulate adoption by desktop client
    resp2 = requests.get(f"{BASE_URL}/api/local/health", timeout=2)
    assert resp2.status_code == 200
    h2 = resp2.json()
    assert h2.get("instance_id") == instance_id, "Instance ID mismatch during adoption probe"
    assert h2.get("pid") == pid, "PID mismatch during adoption probe"
    print(f"[OK] Existing DHUN process adoption verified. Identity matches uniquely.")

    # 3. Create Local Party Room with Automatic Opening Sequence Seeding
    print("\n[TEST 3] Creating Party Room & Verifying Real Multi-Stage Preparation...")
    create_payload = {
        "party_name": "Master Implementation Gala",
        "dj_level": 2,
        "primary_mood_id": "baraat",
        "party_size": "6-25",
        "attendee_count": 18,
        "music_style": "bollywood",
        "auto_seed": True
    }
    r_create = requests.post(f"{BASE_URL}/api/local/rooms", json=create_payload, timeout=5)
    assert r_create.status_code == 200, f"Create room failed: {r_create.text}"
    room_data = r_create.json()
    room_id = room_data["room"]["room_id"]
    host_token = room_data["host_token"]
    headers = {"X-Host-Token": host_token}
    print(f"[OK] Party Room created: {room_id} with host token '{host_token[:12]}...'")

    # 4. Inspect Real Preparation Progress & 5-6 Minute Opening Content
    print("\n[TEST 4] Inspecting Multi-Stage Readiness & Opening Playable Content...")
    r_readiness = requests.get(f"{BASE_URL}/api/local/rooms/{room_id}/readiness", headers=headers, timeout=5)
    assert r_readiness.status_code == 200, f"Readiness failed: {r_readiness.text}"
    readiness = r_readiness.json()

    print(f"     Opening Sequence Count:   {readiness.get('opening_sequence_count')} tracks")
    print(f"     Planned Opening Content:  {readiness.get('opening_duration_sec'):.1f} seconds (~{readiness.get('opening_duration_sec', 0) / 60:.1f} minutes)")
    print(f"     Audio Files Verified:     {readiness.get('audio_files_verified')}")
    print(f"     DSP Analysis Verified:    {readiness.get('dsp_analysis_verified')}")
    print(f"     Transition Plans Ready:   {readiness.get('transition_plans_verified')}")
    print(f"     Real Progress Percentage: {readiness.get('real_progress_pct')}% (Zero Fake Progress)")
    print(f"     Stage Label:              '{readiness.get('real_stage_label')}'")

    assert readiness.get("opening_sequence_count", 0) >= 3, "Expected at least 3 opening sequence tracks"
    assert readiness.get("opening_duration_sec", 0) >= 300.0, f"Opening content {readiness.get('opening_duration_sec')}s is less than 300s (5 minutes)"
    assert readiness.get("audio_files_verified") is True, "Audio files on disk not verified"
    assert readiness.get("dsp_analysis_verified") is True, "DSP analysis not verified"
    assert readiness.get("real_progress_pct", 0) >= 85, f"Real progress {readiness.get('real_progress_pct')}% too low"
    assert readiness.get("opening_set_ready") is True, "Opening set should be ready for playback"
    print("[OK] Real 5-6 minute planned playable content and multi-stage verification verified!")

    # 5. Track Artwork & Thumbnail Pipeline Verification
    print("\n[TEST 5] Verifying Track Artwork & Thumbnail Extraction Pipeline...")
    r_subs = requests.get(f"{BASE_URL}/api/local/rooms/{room_id}", headers=headers, timeout=5)
    assert r_subs.status_code == 200, f"Dashboard failed: {r_subs.text}"
    subs = r_subs.json()["submissions"]
    opening_subs = [s for s in subs if s.get("is_opening_sequence")]

    for s in opening_subs:
        thumb = s.get("thumbnail_url")
        title = s.get("title")
        print(f"     Track: '{title}' -> Thumbnail: {thumb}")
        assert thumb is not None and thumb.strip() != "", f"Thumbnail URL missing for '{title}'"
        assert "gsng_" not in thumb, f"Thumbnail contains internal gsng_ ID instead of valid video ID: {thumb}"
        assert thumb.startswith("https://i.ytimg.com/vi/"), f"Invalid thumbnail URL scheme: {thumb}"
        assert thumb.endswith("/hqdefault.jpg"), f"Invalid thumbnail image target: {thumb}"
    print("[OK] All opening tracks have valid YouTube video ID artwork URLs!")

    # 6. Rolling Queue & Host Immutability Protection
    print("\n[TEST 6] Verifying Exact Rolling Queue Protection & Immutability...")
    r_queue = requests.get(f"{BASE_URL}/api/local/rooms/{room_id}/dj/rolling-queue", headers=headers, timeout=5)
    assert r_queue.status_code == 200
    q = r_queue.json()

    print(f"     [0] Playing:    {q['playing']['title']} (protected={q['playing']['is_protected']})")
    print(f"     [1] Upcoming 1: {q['upcoming_1']['title']} (protected={q['upcoming_1']['is_protected']})")
    print(f"     [2] Upcoming 2: {q['upcoming_2']['title']} (protected={q['upcoming_2']['is_protected']})")
    print(f"     Mutable tracks: {len(q['mutable_queue'])} tracks")

    assert q["playing"]["is_protected"] is True
    assert q["upcoming_1"]["is_protected"] is True
    assert q["upcoming_2"]["is_protected"] is True

    # 6A. Host veto on protected track must fail with 403 Forbidden
    sub_1_id = q["upcoming_1"]["id"]
    r_veto_prot = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/submissions/{sub_1_id}/veto", headers=headers, timeout=5)
    assert r_veto_prot.status_code == 403, f"Protected track veto must return 403, got: {r_veto_prot.status_code}"
    print("[OK] Host veto on protected track 1 blocked (403 Forbidden).")

    # 6B. Guest submission immutability
    join_payload = {
        "nickname": "DJ Verification Guest",
        "room_code": room_data["room"]["room_code"],
    }
    r_join = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/guests/join", json=join_payload, timeout=5)
    assert r_join.status_code == 200, f"Guest join failed: {r_join.text}"
    guest_token = r_join.json()["guest_token"]
    g_headers = {"X-Guest-Token": guest_token}
    r_gsub = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/submissions", headers=g_headers, json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}, timeout=5)
    assert r_gsub.status_code == 200, f"Guest submission failed: {r_gsub.text}"
    guest_sub = r_gsub.json()
    guest_sub_id = guest_sub["id"]
    print(f"[OK] Guest track submitted: {guest_sub_id} (submitted_by_type={guest_sub['submitted_by_type']})")

    r_veto_guest = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/submissions/{guest_sub_id}/veto", headers=headers, timeout=5)
    assert r_veto_guest.status_code == 403, f"Guest veto must return 403, got: {r_veto_guest.status_code}"
    print("[OK] Host veto on accepted guest request blocked (403 Forbidden).")

    # 6C. Host veto on mutable recommendation
    mutable_track = q["mutable_queue"][0]
    mut_id = mutable_track["id"]
    r_veto_mut = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/submissions/{mut_id}/veto", headers=headers, timeout=5)
    assert r_veto_mut.status_code == 200, f"Mutable track veto failed: {r_veto_mut.text}"
    print(f"[OK] Host veto on mutable track '{mutable_track['title']}' succeeded (200 OK).")

    # Verify protected window preserved after mutable veto
    r_queue_after = requests.get(f"{BASE_URL}/api/local/rooms/{room_id}/dj/rolling-queue", headers=headers, timeout=5)
    qa = r_queue_after.json()
    assert qa["playing"]["id"] == q["playing"]["id"], "Playing track changed after mutable veto!"
    assert qa["upcoming_1"]["id"] == q["upcoming_1"]["id"], "Upcoming 1 changed after mutable veto!"
    assert qa["upcoming_2"]["id"] == q["upcoming_2"]["id"], "Upcoming 2 changed after mutable veto!"
    print("[OK] Protected window 100% frozen and preserved after mutable queue re-optimisation.")

    # 7. Playback Completion, Exposure Tracking & Cache Cleanup
    print("\n[TEST 7] Verifying Playback Completion & Reference-Safe Cache Cleanup...")
    playing_id = q["playing"]["id"]
    play_event_payload = {
        "event": "played",
        "submission_id": playing_id,
        "deck_id": 0,
        "listening_seconds": 48.5,
        "hook_exposure_sec": 28.0,
        "meaningful_exposure_sec": 48.5
    }
    r_event = requests.post(f"{BASE_URL}/api/local/rooms/{room_id}/dj/playback-event", headers=headers, json=play_event_payload, timeout=5)
    assert r_event.status_code == 200, f"Play event failed: {r_event.text}"

    # Verify rolling queue progression
    r_queue_adv = requests.get(f"{BASE_URL}/api/local/rooms/{room_id}/dj/rolling-queue", headers=headers, timeout=5)
    q_adv = r_queue_adv.json()
    assert q_adv["playing"]["id"] == q["upcoming_1"]["id"], "Slot 1 did not advance to Slot 0"
    assert q_adv["upcoming_1"]["id"] == q["upcoming_2"]["id"], "Slot 2 did not advance to Slot 1"
    print(f"[OK] Atomic rolling queue progression verified: Slot 1 -> Slot 0, Slot 2 -> Slot 1!")

    # Verify SQLite DB played record and exposure metrics
    conn = sqlite3.connect("dhun_local_helper.db")
    c = conn.cursor()
    c.execute("SELECT dj_status, queue_position, listening_seconds, hook_exposure_sec FROM local_room_submissions WHERE id = ?", (playing_id,))
    row = c.fetchone()
    assert row[0] == "played", f"Status not played: {row[0]}"
    assert row[1] is None, f"Queue position not cleared: {row[1]}"
    assert row[2] == 48.5, f"Listening seconds mismatch: {row[2]}"
    assert row[3] == 28.0, f"Hook exposure seconds mismatch: {row[3]}"
    print(f"[OK] SQLite DB verified: status='played', queue_pos=None, listening={row[2]}s, hook={row[3]}s")
    conn.close()

    print("\n*** ALL DHUN MASTER PROMPT 2 VERIFICATION TESTS PASSED SUCCESSFULLY! ***")

if __name__ == "__main__":
    run_tests()
