# DHUN — Stage 3 Implementation Blueprint & Phased Roadmap

**Document Version:** 1.0.0  
**Target Codebase:** `c:\Users\ritul\.gemini\antigravity-ide\scratch\dhun`  
**Prerequisites:** Based on `docs/DHUN_COMPLETE_SYSTEM_AUDIT.md` and `docs/DHUN_FINAL_TARGET_ARCHITECTURE.md`

---

## 1. Implementation Strategy & Phasing

To eliminate regressions and guarantee that each layer is rock-solid before moving to the next, implementation in Prompt 3 will follow five strictly sequential phases:

```
[Phase 1: Backend Foundation & Process Orchestration]
  • Lift 15-track cache clamp
  • Auto-discover & supervise Python resolver
  • Database migrations (party size & 11-stage lifecycle)
       |
       v
[Phase 2: Persistent Autonomous Scheduler & Candidate Scorer]
  • Auto-seeding on room creation
  • Party size policy (25 / 35 / 45 tracks)
  • Bounded concurrent intake worker (concurrency = 2)
  • Continuous batch-of-5 replenishment loop
       |
       v
[Phase 3: Frontend 3-Stage Experience Architecture]
  • App.tsx view router decoupling
  • Screen A: PartySetupScreen.tsx (Party Name, Size, Mood, Style, Skill)
  • Screen B: CinematicPreparationScreen.tsx (Vinyl, EQ, Buffer Percentage)
  • Screen C: StageDisplayScreen.tsx integration
       |
       v
[Phase 4: Web Audio 4-Deck Readiness & Staging Engine]
  • T-60s Deck B pre-buffering
  • Lookahead decoding queue
  • Non-blocking background buffer decoding
       |
       v
[Phase 5: End-to-End Verification & Calibration]
  • Headless acceptance verification
  • Offline degradation validation
  • Zero-touch autonomous DJ party verification
```

---

## 2. Phase-by-Phase Task Breakdown

### Phase 1: Backend Foundation & Process Orchestration

#### Task 1.1: Database Migrations for Party Size & Granular Lifecycle
- **Files to Modify:**
  - `src-tauri/src/db/mod.rs`
  - `src-tauri/src/db/models.rs`
- **Changes:**
  - In `src-tauri/src/db/models.rs`:
    - Add `party_size: String`, `attendee_count: i32`, `music_style: String`, `target_cache_capacity: i32` to `LocalPartyRoom`.
    - Add `lifecycle_stage: String` to `LocalRoomSubmission`.
  - In `src-tauri/src/db/mod.rs`:
    - In `create_tables()`: Update `CREATE TABLE IF NOT EXISTS local_party_rooms` and `local_room_submissions`.
    - Add migration runner to apply `ALTER TABLE` if columns are absent.
    - Add helper `get_unplayed_cached_count(&self, room_id: &str) -> Result<usize>`.

#### Task 1.2: Dynamic Party-Size Cache Policy in `RollingCacheManager`
- **Files to Modify:**
  - `src-tauri/src/library/cache.rs`
- **Changes:**
  - Replace hardcoded `DEFAULT_MAX_TEMP_TRACKS = 15` with dynamic capacity.
  - In `enforce_track_cap(&self, max_tracks: usize, db: &Database)`:
    - Remove `let cap = max_tracks.clamp(1, DEFAULT_MAX_TEMP_TRACKS);`.
    - Allow `max_tracks` to scale up to `50` (`max_tracks.clamp(1, 50)`).
  - Add helper `resolve_target_cache_capacity(party_size: &str) -> usize`:
    - `"tier_1_small"` (1–5 guests) $\to$ **25 tracks**.
    - `"tier_2_medium"` (6–25 guests) $\to$ **35 tracks**.
    - `"tier_3_large"` (26–50 guests) $\to$ **45 tracks**.

#### Task 1.3: Robust Python Resolver Discovery & Supervisor Auto-Start
- **Files to Modify:**
  - `src-tauri/src/library/resolver_process.rs`
  - `src-tauri/src/bin/local_helper.rs`
- **Changes:**
  - In `discover_resolver_dir()`:
    - Add fallback search relative to workspace root (e.g. `c:\Users\ritul\.gemini\antigravity-ide\scratch\dhun\resolver-service`).
    - Add `db.get_app_setting("resolver_dir")` lookup.
  - In `discover_python_exe()`:
    - Check `.venv\Scripts\python.exe` inside the discovered workspace directory.
  - In `local_helper.rs`:
    - Ensure supervisor logs real PID and binds `127.0.0.1:8000`.
    - Automatically inject `effective_resolver_url` into `LocalHelperState`.

---

### Phase 2: Persistent Autonomous Scheduler & Candidate Scorer

#### Task 2.1: Automatic Initial Pool Seeding on Room Creation
- **Files to Modify:**
  - `src-tauri/src/network/local_helper_routes.rs`
- **Changes:**
  - In `CreateLocalRoomRequest`:
    - Add `party_size: Option<String>`, `attendee_count: Option<i32>`, `music_style: Option<String>`, `auto_seed: Option<bool>`.
  - In `create_local_room`:
    - Compute `target_capacity` ($25, 35, 45$) using party size.
    - When `auto_seed != false`, immediately invoke internal seeding logic to pull the full target set from `global_song_catalogue`.
    - Pre-cached catalogue tracks are registered in `local_temp_cache` with `cached_authorized` and `lifecycle_stage: 'cached'`.
    - Uncached tracks are enqueued in `submission_intake_jobs`.

#### Task 2.2: Bounded Concurrent Intake Queue Worker
- **Files to Modify:**
  - `src-tauri/src/network/local_helper_routes.rs`
- **Changes:**
  - In `start_intake_queue_worker`:
    - Update worker loop from serial processing to bounded concurrency (`concurrency = 2` using Tokio `FuturesUnordered` or `Semaphore`).
    - Ensures 5-track replenishment finishes in parallel without stalling playback.

#### Task 2.3: Continuous Background Replenishment Scheduler
- **Files to Modify:**
  - `src-tauri/src/network/local_helper_routes.rs`
- **Changes:**
  - Add `start_replenishment_scheduler(state: Arc<LocalHelperState>) -> tokio::task::JoinHandle<()>`.
  - Runs every 10 seconds for active rooms with `status == "live"`:
    - Queries `unplayed_cached_count = db.get_unplayed_cached_count(room_id)`.
    - If `unplayed_cached_count < 10`:
      - Selects next 5 candidate tracks matching mood & style that have not yet been played in this room.
      - Enqueues them for acquisition and caching.
      - Broadcasts WebSocket event: `dj.queue_replenished`.

#### Task 2.4: New Readiness & Scheduler Query Endpoints
- **Files to Modify:**
  - `src-tauri/src/network/local_helper_routes.rs`
- **Changes:**
  - Implement `GET /api/local/rooms/:room_id/readiness`:
    - Checks if at least 1 track is verified, cached, and streamable.
    - Returns `opening_set_ready: bool`, opening candidate details, cached count, and active job count.
  - Implement `GET /api/local/rooms/:room_id/scheduler`:
    - Returns party tier, total audio target, unplayed cached count, and in-flight downloads.

---

### Phase 3: Frontend 3-Stage Experience Architecture

#### Task 3.1: App.tsx View Router Decoupling
- **Files to Modify:**
  - `src/App.tsx`
  - `src/store/useDhunStore.ts`
- **Changes:**
  - In `useDhunStore.ts`:
    - Add `currentScreen: 'setup' | 'prep' | 'live'`.
    - Add `partyConfig: { partyName, partySize, attendeeCount, musicStyle, djLevel, primaryMoodId, secondaryMoodId }`.
    - Add `preparationProgress: number` ($0$ to $100$).
    - Add `preparationStatusMessage: string`.
    - Add `openingSetReady: boolean`.
  - In `App.tsx`:
    - Conditionally render based on `currentScreen`:
      - `'setup'` $\to$ `<PartySetupScreen />`
      - `'prep'` $\to$ `<CinematicPreparationScreen />`
      - `'live'` $\to$ `<StageDisplayScreen />`

#### Task 3.2: Screen A Implementation (`PartySetupScreen.tsx`)
- **Files to Create:**
  - `src/components/setup/PartySetupScreen.tsx`
- **Features:**
  - Header with Devanagari branding `धुन डीजे` and subtitle.
  - Inputs:
    - Party Name (default: `"DHUN Celebration Night"`).
    - Attendee Count / Party Size Tier selector (1–5, 6–25, 26–50 with visual pill buttons).
    - Music Style selector (Bolly-Bass, Punjabi Bangers, Commercial EDM, Desi Hip-Hop, Sufi Lounge).
    - DJ Skill Level (L1 to L4).
    - Primary Mood selector (14 presets with active energy badges).
    - Optional Secondary Mood.
  - Prominent "Start DJ" action button with pulsing amber glow.
  - Zero manual song upload or submission fields.

#### Task 3.3: Screen B Implementation (`CinematicPreparationScreen.tsx`)
- **Files to Create:**
  - `src/components/setup/CinematicPreparationScreen.tsx`
- **Features:**
  - **Rotating Vinyl Disc Visualizer:** Smooth CSS 3D keyframe rotation with custom vinyl grooves and party center label.
  - **Animated Equaliser:** 16-bar animated audio spectrum visualizer.
  - **Dynamic Status Messages:** Cycle through cinematic DJ calibrations:
    - *"Calibrating 165 BPM Basslines..."*
    - *"Harmonizing Camelot Key 8B..."*
    - *"Analyzing Phrase Markers & Drop Transitions..."*
    - *"Staging Opening Bangers on Deck A..."*
  - **Animated Percentage Counter:** Smooth progression counter ($0\% \to 92\%$) that holds smoothly until `openingSetReady == true`, then animates to $100\%$ before auto-transitioning to Screen C.

#### Task 3.4: Screen C Integration & Auto-Transition
- **Files to Modify:**
  - `src/components/stage/StageDisplayScreen.tsx`
- **Changes:**
  - Ensure Screen C mounts seamlessly when `currentScreen === 'live'`.
  - Remove redundant "Setup Local Party" or "Open Local Setup" prompts when party is already active.
  - Retain top-left live controls, visual effects canvas, animated DJ, and bottom-right Wi-Fi QR card.

---

### Phase 4: Web Audio 4-Deck Readiness & Staging Engine

#### Task 4.1: T-60s Deck B Pre-Buffering & Lookahead Queue
- **Files to Modify:**
  - `src/audio/WebAudioEngine.ts`
  - `src/store/useDhunStore.ts`
- **Changes:**
  - In `WebAudioEngine.ts`:
    - Ensure `ensureClockMonitor` fires `onPreloadWindow` when remaining duration $\le 60\text{s}$ (extended from 30s).
  - In `useDhunStore.ts`:
    - In `driveAutoDjLoop`:
      - If Deck A is playing and Deck B is empty, immediately pre-fetch, decode, and stage Deck B.
      - Call `webAudioEngine.schedulePlannedTransition(deckA, deckB)` ahead of time.
      - Ensure audio decoding runs asynchronously in a web worker or non-blocking promise so the active audio clock never jitters.

#### Task 4.2: Robust Failure Recovery on Decode Failure
- **Files to Modify:**
  - `src/store/useDhunStore.ts`
- **Changes:**
  - If `decodeAudioData` fails on a corrupt audio file:
    - Cleanly cancel transition plan without clicking or audio pops.
    - Mark candidate as `decode_failed`.
    - Pull the next available candidate from the reserve and decode into Deck B immediately.

---

### Phase 5: End-to-End Verification & Calibration

#### Task 5.1: Headless Verification & Integration Tests
- **Files to Create/Run:**
  - `tests/e2e_autonomous_party_test.mjs`
- **Test Scenarios:**
  1. **Cold Launch Test:** Start helper $\to$ verify Python resolver auto-spawn on `8000`.
  2. **Party Setup Test:** Create party with Tier 2 (35 tracks) $\to$ verify 35 tracks seeded in SQLite.
  3. **Readiness Probe Test:** Query `/readiness` $\to$ verify `opening_set_ready: true`.
  4. **Deck Staging Test:** Verify Deck A decodes and plays within 800ms for pre-cached track.
  5. **T-60s Lookahead Test:** Verify Deck B is decoded while Deck A has 60s remaining.
  6. **Replenishment Test:** Simulate 5 tracks played $\to$ verify scheduler queues 5 new tracks.
  7. **Offline Mode Test:** Simulate internet disconnect $\to$ verify playback continues seamlessly.

---

## 3. Dependency Map Between Implementation Tasks

```mermaid
graph TD
    T1_1["Task 1.1: Database Migrations (Party Size & Lifecycle)"] --> T1_2["Task 1.2: Dynamic Cache Policy (25-45 Tracks)"]
    T1_3["Task 1.3: Resolver Auto-Discovery & Supervision"] --> T2_1["Task 2.1: Automatic Pool Seeding on Room Create"]
    T1_1 --> T2_1
    T1_2 --> T2_1
    T2_1 --> T2_2["Task 2.2: Bounded Concurrent Intake Worker"]
    T2_1 --> T2_3["Task 2.3: Continuous Background Replenisher"]
    T2_1 --> T2_4["Task 2.4: Readiness & Scheduler Endpoints"]
    T2_4 --> T3_1["Task 3.1: App.tsx View Router Decoupling"]
    T3_1 --> T3_2["Task 3.2: Screen A (PartySetupScreen)"]
    T3_1 --> T3_3["Task 3.3: Screen B (CinematicPreparationScreen)"]
    T3_1 --> T3_4["Task 3.4: Screen C (LiveStageView Integration)"]
    T3_3 --> T4_1["Task 4.1: T-60s Deck B Pre-Buffering"]
    T4_1 --> T4_2["Task 4.2: Robust Failure Recovery"]
    T4_2 --> T5_1["Task 5.1: End-to-End Verification Suite"]
```

---

## 4. Exact File Modification Checklist

| # | File Path | Phase | Summary of Exact Changes |
|---|---|:---:|---|
| 1 | `src-tauri/src/db/models.rs` | Phase 1 | Add `party_size`, `attendee_count`, `target_cache_capacity` to `LocalPartyRoom`. Add `lifecycle_stage` to `LocalRoomSubmission`. |
| 2 | `src-tauri/src/db/mod.rs` | Phase 1 | Apply schema migrations for new columns. Add unplayed cached reserve queries. |
| 3 | `src-tauri/src/library/cache.rs` | Phase 1 | Remove 15-track hard clamp. Allow dynamic capacity scaling up to 50 tracks. |
| 4 | `src-tauri/src/library/resolver_process.rs` | Phase 1 | Fix workspace directory traversal in `discover_resolver_dir()`. |
| 5 | `src-tauri/src/bin/local_helper.rs` | Phase 1 | Wire auto-supervised resolver URL into state on launch. |
| 6 | `src-tauri/src/network/local_helper_routes.rs` | Phase 2 | Auto-seed on room create. Implement concurrent intake worker. Add `/readiness` & `/scheduler` routes. |
| 7 | `src/types/index.ts` | Phase 2/3 | Add TypeScript types for `party_size`, `RoomReadinessResponse`, and `SchedulerStatusResponse`. |
| 8 | `src/api/client.ts` | Phase 2/3 | Add `getRoomReadiness` and `getSchedulerStatus` methods. |
| 9 | `src/store/useDhunStore.ts` | Phase 3 | Implement `currentScreen`, preparation state machine, and auto-transition logic. |
| 10 | `src/App.tsx` | Phase 3 | Implement view router (`setup` $\to$ `prep` $\to$ `live`). |
| 11 | `src/components/setup/PartySetupScreen.tsx` | Phase 3 | **NEW COMPONENT**: Screen A (Party Setup). |
| 12 | `src/components/setup/CinematicPreparationScreen.tsx` | Phase 3 | **NEW COMPONENT**: Screen B (Cinematic Vinyl & Buffer Progress). |
| 13 | `src/components/stage/StageDisplayScreen.tsx` | Phase 3 | Screen C integration: clean transition handling and state preservation. |
| 14 | `src/audio/WebAudioEngine.ts` | Phase 4 | Extend lookahead preload window to 60s. Non-blocking buffer decode queue. |
| 15 | `tests/e2e_autonomous_party_test.mjs` | Phase 5 | **NEW TEST SUITE**: Complete end-to-end autonomous DJ verification. |

---

## 5. Risk Mitigation & Rollback Plan

1. **Resolver Subprocess Failure:** If Python fails to spawn on port 8000, `local_helper.rs` falls back gracefully to catalogue offline mode using pre-cached tracks.
2. **Audio Decoding Hiccups:** If a specific MP3 fails to decode in the browser, `useDhunStore` immediately cancels the pending transition, marks the song `decode_failed`, and pulls the next reserve candidate without audible clicks.
3. **Cache Overfill:** If disk space becomes low, `RollingCacheManager` automatically evicts played tracks (`priority_tier = 0`) while strictly protecting currently playing and preloaded tracks.

*Ready for Prompt 3 Implementation Execution.*
