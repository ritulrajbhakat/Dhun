# DHUN — Final Target Architecture Specification

**Document Version:** 2.0.0  
**Status:** Approved Architectural Blueprint (Input for Stage 3 Implementation)  
**Target Codebase:** `c:\Users\ritul\.gemini\antigravity-ide\scratch\dhun`  
**Prerequisite:** Based on verified findings in `docs/DHUN_COMPLETE_SYSTEM_AUDIT.md`

---

## 1. Product Objective & Architectural Mission

DHUN is an **autonomous local party DJ**. Unlike conventional media players or queue-management apps, DHUN does not require the host or guests to build playlists, search catalogues, or paste URLs before music can play.

```
+-----------------------------------------------------------------------------------------+
|                                    AUTONOMOUS DJ LOOP                                   |
|                                                                                         |
|  [Host Configures Party Once]                                                           |
|       |                                                                                 |
|       v                                                                                 |
|  [Auto-Select Opening Set] --> [Acquire & Verify] --> [Stage Deck A] --> [Start Music] |
|                                                                                |        |
|  [Live Playback Continuous] <--------------------------------------------------+        |
|       |                                                                                 |
|       +--> [Clock Monitor (T-60s)] --> [Stage Deck B] --> [Harmonic Overlap Transition]  |
|       |                                                                                 |
|       +--> [Reserve Monitor] --------> [Replenish Batch of 5 in Background]             |
+-----------------------------------------------------------------------------------------+
```

### Core Tenets:
1. **One-Click Party Launch:** Host configures party parameters once (Mood, Music Style, DJ Skill Level, Attendee Count) on **Screen A (Party Setup)**.
2. **Zero-Guesswork Cinematic Buffering:** While opening audio is acquired, verified, and decoded, the user experiences **Screen B (Cinematic Preparation)** with rotating vinyl disc visualizers, equaliser animations, dynamic calibration messages, and a smooth percentage counter.
3. **Seamless Transition to Live Playback:** As soon as Deck A is verified and decoded, DHUN automatically opens **Screen C (Live DJ Stage)** without requiring a secondary "Start" click.
4. **Continuous Invisible Replenishment:** As music plays, a background scheduler replenishes candidate audio in batches of 5, keeping the party reserve full and Deck B loaded 60 seconds before transitions.
5. **Optional Guest Requests:** Guests on the same Wi-Fi LAN can scan the QR code to submit requests; validated guest requests are scored and woven into the candidate pool without interrupting the automated flow.

---

## 2. Component Responsibility Map

| Subsystem | Exact Source Location | Responsibilities |
|---|---|---|
| **Frontend Shell & Router** | `src/App.tsx`<br>`src/store/useDhunStore.ts` | Dispatches view routing (`setup` $\to$ `prep` $\to$ `live`). Manages global state, health probes, and Auto DJ coordination. |
| **Screen A: Party Setup** | `src/components/setup/PartySetupScreen.tsx` | Collects party name, attendee count tier, music style, DJ level (1–4), and primary/secondary moods. Triggers launch. |
| **Screen B: Cinematic Prep** | `src/components/setup/CinematicPreparationScreen.tsx` | Renders rotating vinyl disc, animated equaliser bars, dynamic DJ status messages, and illustrative progress counter. |
| **Screen C: Live DJ Stage** | `src/components/stage/StageDisplayScreen.tsx` | Hosts animated DJ character, 15 Canvas visual FX, 4-deck status console, LAN Wi-Fi QR card, manual submission drawer, and host controls. |
| **Web Audio DJ Engine** | `src/audio/WebAudioEngine.ts` | 4 independent audio deck chains. Manages Web Audio `AudioContext`, sample-accurate playback, Biquad ladder filters, 3-band EQ, gain normalization, and overlap transitions. |
| **Local Helper API Client** | `src/api/client.ts` | Type-safe HTTP and WebSocket client communicating over loopback (`127.0.0.1:47821`) with host bearer token authentication. |
| **Rust Helper Daemon** | `src-tauri/src/bin/local_helper.rs`<br>`src-tauri/src/network/local_helper_routes.rs` | Axum HTTP/WS server. Handles room lifecycle, candidate scoring, token authentication, LAN security, and streaming routes. |
| **Process Supervisor** | `src-tauri/src/library/resolver_process.rs` | Auto-discovers Python virtualenv, launches Uvicorn/FastAPI microservice with loopback binding, monitors health, and terminates child cleanly. |
| **Persistent Scheduler** | `src-tauri/src/network/local_helper_routes.rs`<br>`src-tauri/src/library/scheduler.rs` | Background worker maintaining party-size reserve policy ($25, 35, 45$ tracks). Triggers bounded concurrent intake and replenishment. |
| **Ingest & DSP Pipeline** | `src-tauri/src/library/pipeline.rs`<br>`src-tauri/src/library/downloader.rs` | 5-stage ingestion: URL validation, catalogue lookup, resolver acquisition, disk caching, and Symphonia DSP audio analysis. |
| **Disk Cache Manager** | `src-tauri/src/library/cache.rs` | Dynamic LRU cache manager. Enforces party-size disk capacity ($25, 35, 45$), protects playback locks, and reconciles stale locks. |
| **SQLite Database** | `src-tauri/src/db/mod.rs`<br>`dhun_local_helper.db` | Manages 37 tables including `local_party_rooms`, `local_room_submissions`, `local_temp_cache`, and `global_song_catalogue` (615 pre-analyzed tracks). |
| **Python Media Resolver** | `resolver-service/app.py` | FastAPI/yt-dlp microservice. Fast-path local MP3 lookup (<1ms) and asynchronous YouTube audio extraction + FFmpeg transcoding. |

---

## 3. Updated Architecture Diagram

```mermaid
flowchart TD
    subgraph Browser ["Host Browser Application (Vite :1420)"]
        ROUTER["App.tsx View Router\n[SetupView | PrepView | LiveView]"]
        STORE["useDhunStore (Zustand)\n• Preparation State Machine\n• Auto DJ Orchestrator\n• Audio Buffer Cache"]
        ENGINE["WebAudioEngine (4 Decks)\n• Deck A (Playing)\n• Deck B (Preloaded Staged)\n• Decks C/D (Groove/Layer)\n• AnalyserNode -> Canvas FX"]
        API["LocalHelperClient\n(src/api/client.ts)"]
    end

    subgraph RustBackend ["Local Helper Daemon (Rust Axum :47821)"]
        HTTP["Axum HTTP & WS Router"]
        AUTH["Security & Host Token Validator\n(RFC1918 LAN & Loopback Filter)"]
        SCHED["Persistent Party Scheduler\n• Party Size Target Monitor\n• Batch-of-5 Replenisher\n• Bounded Intake Queue (Concurrency=2)"]
        SCORER["Auto DJ Candidate Scorer\n• Camelot Key Compatibility\n• BPM Proximity Ratio\n• Energy Target Matching\n• Anti-Repeat & Guest Upvotes"]
        CACHE["RollingCacheManager\n• Party-Size Policy (25 / 35 / 45)\n• Playback Lock Protector\n• temp_cache/ Directory"]
        SUPER["ResolverSupervisor\n• Auto-discovery of resolver-service\n• Spawns Python uvicorn child\n• Healthcheck & Watchdog"]
        DB[(SQLite: dhun_local_helper.db\n• local_party_rooms\n• local_room_submissions\n• local_temp_cache\n• global_song_catalogue: 615 Tracks)]
    end

    subgraph ResolverService ["Local Resolver Microservice (Python :8000)"]
        FASTAPI["FastAPI / Uvicorn Server\n(resolver-service/app.py)"]
        YTDLP["yt-dlp Engine + Local FFmpeg"]
        M_CACHE["resolver-service/cache/ (*.mp3)"]
    end

    ROUTER --> STORE
    STORE --> ENGINE
    STORE --> API
    API -- "HTTP REST / WS (127.0.0.1:47821)" --> HTTP
    HTTP --> AUTH
    AUTH --> SCHED
    AUTH --> SCORER
    AUTH --> CACHE
    AUTH --> DB
    SUPER -- "Spawns & Monitors" --> FASTAPI
    SCHED -- "POST /resolve (Acquire Missing Audio)" --> FASTAPI
    FASTAPI --> YTDLP --> M_CACHE
    M_CACHE -- "Hardlink / Copy" --> CACHE
    CACHE -- "HTTP Byte-Range Stream" --> API
```

---

## 4. End-to-End Sequence Diagrams

### 4.1 System Startup & Process Orchestration Sequence

```mermaid
sequenceDiagram
    autonumber
    actor User as Host User
    participant Shell as Windows Shell / Launcher
    participant Helper as Rust dhun-local-helper (:47821)
    participant Supervisor as ResolverSupervisor
    participant Python as Python uvicorn app:app (:8000)
    participant Vite as Vite Dev Server (:1420)
    participant UI as Browser (App.tsx)

    User->>Shell: Launches DHUN
    Shell->>Helper: Starts dhun-local-helper.exe
    Helper->>Helper: Initializes SQLite DB & cleans expired temp cache
    Helper->>Supervisor: ResolverSupervisor::start_default()
    Supervisor->>Supervisor: Discovers workspace resolver-service & .venv python.exe
    Supervisor->>Supervisor: Probes http://127.0.0.1:8000/api/local/health
    alt Resolver already running
        Supervisor-->>Helper: Reuses existing resolver instance
    else Resolver not running
        Supervisor->>Python: Spawns python -m uvicorn app:app (CREATE_NO_WINDOW)
        loop Poll Readiness (max 15s)
            Supervisor->>Python: GET /api/local/health
            Python-->>Supervisor: 200 OK {"status": "healthy"}
        end
        Supervisor-->>Helper: Audio Resolver active & linked at http://127.0.0.1:8000/resolve
    end
    Helper->>Helper: Starts Axum HTTP server on 127.0.0.1:47821 + LAN IP
    Shell->>Vite: Starts Vite dev server
    User->>UI: Opens http://localhost:1420
    UI->>Helper: GET /api/local/health
    Helper-->>UI: 200 OK { status: "ok", audio_resolver_configured: true }
    UI->>UI: Renders Screen A (Party Setup)
```

---

### 4.2 Party Creation & Opening-Set Preparation Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Host as Host User
    participant Setup as Screen A (Party Setup)
    participant Store as useDhunStore
    participant Client as LocalHelperClient
    participant Helper as Rust Helper (:47821)
    participant Sched as Persistent Scheduler
    participant Resolver as Python Resolver (:8000)
    participant Audio as WebAudioEngine
    participant Prep as Screen B (Cinematic Prep)

    Host->>Setup: Enters Party Name, Selects Mood, DJ Level, Party Size (e.g. 6-25 guests -> 35 tracks)
    Host->>Setup: Clicks "Start DJ"
    Setup->>Store: createAndLaunchParty(config)
    Store->>Client: createLocalRoom({ party_name, party_size, primary_mood_id, dj_level })
    Client->>Helper: POST /api/local/rooms
    Helper->>Helper: Inserts local_party_rooms (status: 'created', party_size: 'tier_2_medium')
    Helper->>Sched: auto_seed_initial_pool(room_id, target_count=35)
    Sched->>Sched: Queries global_song_catalogue for 35 top mood tracks
    Sched->>Sched: Links pre-cached MP3s into temp_cache & inserts local_room_submissions (cached_authorized)
    Sched->>Resolver: Enqueues missing audio intake jobs (bounded concurrency = 2)
    Helper-->>Client: Returns room, host_token, QR SVG, and initial submissions
    Store->>Store: Transitions currentView -> 'prep'
    Store->>Prep: Mounts Screen B (Vinyl animation starts rotating, progress starts 0% -> 90%)
    
    loop Check Opening Set Readiness
        Store->>Client: GET /api/local/rooms/:id/readiness
        Client->>Helper: Evaluates if at least 1 track is verified & cached on disk
        Helper-->>Client: { opening_set_ready: true, candidate: { title: "3 Peg", cache_id: "lcache_123" } }
    end

    Store->>Client: fetchAuthorizedCachedAudio(room_id, "lcache_123")
    Client->>Helper: GET /api/local/rooms/:id/cache/lcache_123/stream
    Helper-->>Client: 200 OK (Binary ArrayBuffer)
    Store->>Audio: prepareAuthorizedDeckBuffer(Deck A, ArrayBuffer)
    Audio->>Audio: Decodes PCM buffer, computes RMS gain & cue points
    Audio-->>Store: Deck A Prepared (Duration: 215s, BPM: 165, Key: 8B)
    
    Store->>Client: POST /api/local/rooms/:id/start
    Client->>Helper: Updates status -> 'live'
    Store->>Audio: startDeck(Deck A, volume: 1.0)
    Audio-->>Host: Real Audio Output via Speakers!
    Store->>Store: Transitions currentView -> 'live'
    Store->>Host: Automatically displays Screen C (Live DJ Stage)
```

---

### 4.3 Continuous Replenishment & Transition Preload Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Audio as WebAudioEngine (Deck A Playing)
    participant Store as useDhunStore
    participant Client as LocalHelperClient
    participant Helper as Rust Helper (:47821)
    participant Sched as Persistent Scheduler
    participant Resolver as Python Resolver (:8000)

    Note over Audio: Deck A playing "3 Peg" (Elapsed: 120s / Remaining: 65s)
    
    Audio->>Store: onPreloadWindow(Deck A, remaining=60s)
    Store->>Client: evaluateDjPool(room_id)
    Client->>Helper: POST /api/local/rooms/:id/dj/evaluate
    Helper->>Helper: Scorer ranks cached candidate tracks against Deck A
    Helper-->>Client: { next_playable_candidate: "Bapu Zimidar", cache_id: "lcache_456" }
    
    Store->>Client: fetchAuthorizedCachedAudio(room_id, "lcache_456")
    Client->>Helper: GET /cache/lcache_456/stream
    Helper-->>Client: Binary Audio ArrayBuffer
    Store->>Audio: prepareAuthorizedDeckBuffer(Deck B, ArrayBuffer)
    Audio->>Audio: Decodes PCM buffer into Deck B
    Store->>Audio: schedulePlannedTransition(Deck A -> Deck B)
    Audio-->>Store: Transition Planned (Style: Timed Bass Swap, Overlap: 8 bars)
    
    Note over Audio: Deck A reaches Cue-Out (Remaining: 8s)
    Audio->>Audio: Executes Timed Bass Swap (Fades Deck A Bass, Swaps Deck B Bass)
    Audio->>Audio: Deck B volume reaches 1.0 (Now Playing Deck B)
    Audio->>Store: onTransitionStarted(Deck A -> Deck B)
    Audio->>Store: onTrackEnded(Deck A)
    Store->>Client: recordPlaybackEvent(Deck A, 'played')
    Client->>Helper: Unlocks Deck A cache file
    
    Note over Sched: Scheduler checks reserve capacity (Unplayed Cached Tracks < Target)
    Sched->>Sched: Selects next batch of 5 catalogue tracks
    Sched->>Resolver: Downloads and verifies missing audio files
    Sched->>Helper: Registers 5 new cached tracks in local_temp_cache
```

---

## 5. Comprehensive 15-State Preparation State Machine

The system moves through explicit, verifiable states. Visual animation percentages reflect these milestones without creating fake playback claims:

```mermaid
stateDiagram-v2
    [*] --> ApplicationStarting
    ApplicationStarting --> DependenciesStarting: Probe ports 47821 & 8000
    DependenciesStarting --> ReadyForPartySetup: Helper ok & Resolver healthy
    DependenciesStarting --> DegradedOfflineMode: Resolver unresolvable (Offline fallback)
    
    ReadyForPartySetup --> PartyCreation: Host clicks "Start DJ" on Screen A
    PartyCreation --> RecommendationSelection: Room created in SQLite
    
    RecommendationSelection --> AudioAcquisition: Top tracks queried from catalogue
    AudioAcquisition --> FileVerification: Audio downloaded or cache hit
    FileVerification --> PartyCacheRegistration: Symphonia header check ok
    PartyCacheRegistration --> AudioDecoding: Streamed to frontend ArrayBuffer
    AudioDecoding --> PlaybackPreparation: ctx.decodeAudioData() complete
    
    PlaybackPreparation --> ReadyToPlay: Deck A buffer staged with cue markers
    ReadyToPlay --> LivePlayback: Transition to Screen C & start audio
    
    LivePlayback --> BackgroundReplenishment: Deck A playing (Clock monitor active)
    BackgroundReplenishment --> LivePlayback: Deck B preloaded & 5-track batch refreshed
    
    LivePlayback --> DegradedOfflineMode: Network dropped (Play verified cache only)
    DegradedOfflineMode --> LivePlayback: Network restored
    
    AudioDecoding --> Recovery: Corrupt audio format error
    AudioAcquisition --> Recovery: Download timeout / network error
    Recovery --> RecommendationSelection: Skip track & select next candidate
    
    LivePlayback --> PartyShutdown: Host clicks "Close Party"
    PartyShutdown --> [*]: Fade out decks, purge temp cache, exit
```

### Detailed State Specifications

| State | Entry Condition | Activities & System Actions | Exit Condition | Visual Progress Range |
|---|---|---|---|---:|
| `ApplicationStarting` | User launches DHUN | Loads config, binds window, initializes React tree. | Frontend root mounted. | $0\%$ |
| `DependenciesStarting` | Root mounted | Probes `dhun-local-helper` on `47821` and checks if resolver supervisor is running. | Health status `ok`. | $5\%$ |
| `ReadyForPartySetup` | Helper ready | Mounts **Screen A (Party Setup)**. User enters party parameters. | Host clicks "Start DJ". | $10\%$ |
| `PartyCreation` | "Start DJ" clicked | Sends `POST /api/local/rooms`. SQLite inserts room record, generates LAN QR SVG. Mounts **Screen B (Cinematic Prep)**. | Room record stored. | $15\%$ |
| `RecommendationSelection` | Room record ready | Queries `global_song_catalogue` for target attendee count ($25, 35, 45$ tracks) matching mood & style. | Candidate list built. | $25\%$ |
| `AudioAcquisition` | Candidates listed | Scans `resolver-service/cache/` for fast-path hits (<1ms); enqueues missing tracks to Python resolver. | Audio file on disk. | $45\%$ |
| `FileVerification` | File on disk | Symphonia decodes container headers, checks duration and codec integrity. | Audio verified. | $60\%$ |
| `PartyCacheRegistration` | Verification ok | Copies/links file to `temp_cache/room_...mp3`. Inserts row in `local_temp_cache`. Sets `cached_authorized`. | Cache row inserted. | $75\%$ |
| `AudioDecoding` | Registered in cache | Helper streams audio bytes over loopback to browser. Web Audio executes `decodeAudioData`. | PCM buffer created. | $85\%$ |
| `PlaybackPreparation` | PCM buffer ready | `WebAudioEngine` calculates RMS gain normalization, cue-in, cue-out, and phrase markers. Stages Deck A. | Deck A loaded. | $95\%$ |
| `ReadyToPlay` | Deck A staged | Verifies opening set prerequisites: Deck A is populated, duration > 0, AudioContext running. | Readiness verified. | $100\%$ |
| `LivePlayback` | Opening set ready | **Screen C (Live DJ Stage)** automatically mounted. Deck A starts playback. Master gain ramps to 1.0. | Track playing live. | Live Stage Active |
| `BackgroundReplenishment` | Deck A playing | T-60s lookahead stages Deck B. Background scheduler replenishes catalogue batches of 5 when reserve drains. | Deck B preloaded. | Live Stage Active |
| `DegradedOfflineMode` | Internet unavailable | Defers new downloads. Plays existing pre-cached catalogue songs seamlessly. Shows amber banner. | Reconnected. | Live Stage Active |
| `Recovery` | Decode or download error | Cancels pending transition cleanly. Marks submission `failed`. Re-evaluates next candidate immediately. | Next candidate staged. | Handled in background |
| `PartyShutdown` | Host closes party | `emergencyFadeAndStop(250)` ramps volume down. Helper purges unlocked cache files. Room status $\to$ `'closed'`. | Cleanup complete. | Closed |

---

## 6. Resource Layers, Ownership & Cache Eviction Model

```
+---------------------------------------------------------------------------------------------------+
|                                      RESOURCE LAYER TAXONOMY                                      |
+---------------------------------------------------------------------------------------------------+
| 1. RECOMMENDATION POOL                                                                            |
|    • Location: SQLite table `local_room_submissions`                                              |
|    • Ownership: Active party room                                                                 |
|    • Lifecycle: Created on party seed; updated as played or failed                                |
|    • Storage: Pure metadata & scoring metrics in SQLite (BPM, Key, Energy, DJ Status)            |
+---------------------------------------------------------------------------------------------------+
| 2. RESOLVER CACHE                                                                                 |
|    • Location: On-disk `resolver-service/cache/{video_id}.mp3`                                    |
|    • Ownership: Global host machine repository (reusable across all future parties)               |
|    • Lifecycle: Permanent until manual purge                                                      |
|    • Storage: High-quality 192kbps MP3 files                                                      |
+---------------------------------------------------------------------------------------------------+
| 3. PARTY CACHE                                                                                    |
|    • Location: On-disk `%LOCALAPPDATA%\DHUN\helper\temp_cache\room_{id}_{sub_id}.mp3`             |
|    • Ownership: Managed by `RollingCacheManager` (Dynamic capacity: 25, 35, or 45 tracks)          |
|    • Lifecycle: Tied to active party room. Purged on explicit party closure                       |
|    • Protection: `is_locked = 1` for currently playing, prepared, and next 3 upcoming tracks      |
+---------------------------------------------------------------------------------------------------+
| 4. PLAYBACK BUFFER POOL                                                                           |
|    • Location: Browser RAM (JavaScript heap inside `WebAudioEngine`)                              |
|    • Ownership: Web Audio API context                                                             |
|    • Capacity: Strictly bounded to max 2 active decks (Deck A + Deck B) + 1 groove layer          |
|    • Storage: Uncompressed 32-bit floating-point stereo PCM buffers (~45 MB per 4-min song)       |
+---------------------------------------------------------------------------------------------------+
```

### Cache Protection & Eviction Rules
1. **Never Evict Active Audio:** Any cache entry associated with a deck where `isPlaying == true` or `isPrepared == true` has `is_locked = true` in SQLite. Eviction queries filter with `WHERE is_locked = 0`.
2. **Upcoming Track Buffer Protection:** The next 3 ranked candidate tracks are marked with `priority_tier = 2` (`CACHE_PRIORITY_UPCOMING`) and protected from eviction.
3. **Dynamic Capacity by Party Size:**
   - Tier 1 (1–5 attendees): `max_tracks = 25`.
   - Tier 2 (6–25 attendees): `max_tracks = 35`.
   - Tier 3 (26–50 attendees): `max_tracks = 45`.
   - Eviction removes tracks where `priority_tier == 0` (`CACHE_PRIORITY_EVICTABLE`, i.e., tracks already played) ordered by `last_accessed_at ASC`.
4. **Zero Duplicate Storage:** When promoting a track from Resolver Cache to Party Cache, Windows NTFS hardlinks or file copies ensure zero network re-download.

---

## 7. Service Orchestration & Resolver Lifecycle Design

### 7.1 Path Resolution Heuristics in `resolver_process.rs`
The supervisor will resolve the Python resolver working directory and virtual environment through the following prioritized order:

1. **Explicit Environment Variable:** `DHUN_RESOLVER_DIR`.
2. **SQLite Configuration Store:** `db.get_app_setting("resolver_service_dir")`.
3. **Workspace Traversal (Development Mode):**
   - Check `std::env::current_dir()` for `resolver-service/app.py`.
   - Walk up parent directories up to 4 levels for `dhun/resolver-service/app.py`.
4. **Application Installation Root (Production Mode):**
   - `std::env::current_exe()` parent directory: `..\resolver-service\app.py` or `..\resources\resolver-service\app.py`.
   - `%LOCALAPPDATA%\DHUN\resolver-service\app.py`.
   - `%ProgramFiles%\DHUN\resolver-service\app.py`.

### 7.2 Process Supervision Contract
- **Spawning:**
  - Command: `python.exe -u -m uvicorn app:app --host 127.0.0.1 --port 8000`
  - Flags on Windows: `CREATE_NO_WINDOW = 0x08000000` (zero command prompt windows popup).
  - Environment Injection: `DHUN_PARENT_PID = std::process::id()`.
  - Output Redirection: Standard output and error redirect to `%LOCALAPPDATA%\DHUN\helper\logs\resolver.log`.
- **Health Verification:**
  - Polls `GET http://127.0.0.1:8000/api/local/health` every 250ms with a 15-second total timeout.
  - Confirms JSON response: `{"status": "healthy"}`.
- **Port Conflict Handling:**
  - If port 8000 is occupied by an alien service (healthcheck returns non-DHUN payload or 404), increments port to `8001`, `8002`... up to `8010` and binds the first free loopback port.
- **Termination & Cleanup:**
  - Dual Watchdog: Python side checks parent process handle via Win32 `OpenProcess` every 1,000ms. If the Rust helper terminates (even forcefully), Python calls `os._exit(0)` immediately.
  - Rust side implements `Drop` for `ResolverSupervisor`: sends `SIGTERM` / calls `child.kill()`.

---

## 8. API, WebSocket & Data Contracts

### 8.1 REST API Contracts

#### A. Updated `POST /api/local/rooms`
```typescript
// Request Payload
interface CreateLocalRoomRequest {
  party_name: string;             // 1..100 characters
  party_size: 'tier_1_small' | 'tier_2_medium' | 'tier_3_large'; // 1-5, 6-25, 26-50
  attendee_count: number;         // Default: 1
  primary_mood_id: string;        // e.g. "house_party", "baraat", "club_edm"
  secondary_mood_id?: string;     // Optional
  dj_level: number;               // 1..4 (default: 2)
  music_style: string;            // e.g. "Bolly-Bass", "Punjabi Bangers", "Desi Hip-Hop"
  auto_seed: boolean;             // Default: true (Immediate autonomous launch)
}

// Response Payload
interface CreateLocalRoomResponse {
  room: LocalPartyRoom;
  host_token: string;
  room_access_token: string;
  lan_reachable: boolean;
  detected_lan_ip: string | null;
  guest_url: string | null;
  qr_svg: string | null;
  initial_submissions_seeded: number;
  target_cache_capacity: number;
}
```

#### B. New `GET /api/local/rooms/:room_id/readiness`
```typescript
interface RoomReadinessResponse {
  room_id: string;
  status: 'created' | 'live' | 'closed';
  opening_set_ready: boolean;      // True if >= 1 track is verified, cached, and streamable
  opening_candidate: {
    submission_id: string;
    cache_id: string;
    title: string;
    artist: string;
    bpm: number;
    camelot_key: string;
    overall_energy: number;
  } | null;
  cached_playable_count: number;
  target_audio_reserve: number;
  active_intake_jobs: number;
  preparation_stage: string;       // e.g. "analyzing", "caching", "ready"
}
```

#### C. New `GET /api/local/rooms/:room_id/scheduler`
```typescript
interface SchedulerStatusResponse {
  room_id: string;
  party_size_tier: string;
  target_total_audio: number;     // 25, 35, or 45
  total_recommendations: number;
  cached_playable_count: number;
  unplayed_cached_count: number;
  in_flight_acquisitions: number;
  needs_replenishment: boolean;
}
```

### 8.2 Real-Time WebSocket Events (`/ws/local/rooms/:room_id`)

| Event Type | Payload Fields | Purpose |
|---|---|---|
| `dj.readiness_updated` | `{ opening_set_ready: boolean, cached_count: number, stage: string }` | Drives Screen B visual percentage and transitions to Screen C when ready. |
| `dj.track_preloaded` | `{ deck_id: number, submission_id: string, title: string }` | Signals that Deck B has been preloaded for the next transition. |
| `dj.transition_planned` | `{ from_deck: number, to_deck: number, style: string, overlap_sec: number }` | Logs transition plan in Host Console. |
| `dj.queue_replenished` | `{ batch_size: number, new_total: number }` | Informs store that 5 new tracks entered the cache reserve. |
| `dj.offline_degraded` | `{ is_offline: boolean, message: string }` | Toggles offline warning banner on UI. |

---

## 9. Database Migration Plan (SQLite)

### Schema Migration: `V2__party_size_and_readiness.sql`
Executed automatically on startup by `Database::new`:

```sql
-- 1. Add party size, attendee count, and music style to local_party_rooms
ALTER TABLE local_party_rooms ADD COLUMN party_size TEXT NOT NULL DEFAULT 'tier_1_small';
ALTER TABLE local_party_rooms ADD COLUMN attendee_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE local_party_rooms ADD COLUMN music_style TEXT NOT NULL DEFAULT 'Bolly-Bass';
ALTER TABLE local_party_rooms ADD COLUMN target_cache_capacity INTEGER NOT NULL DEFAULT 25;

-- 2. Add granular 11-stage lifecycle status to local_room_submissions
ALTER TABLE local_room_submissions ADD COLUMN lifecycle_stage TEXT NOT NULL DEFAULT 'recommended';

-- 3. Create index for fast unplayed cached reserve queries
CREATE INDEX IF NOT EXISTS idx_room_subs_reserve 
ON local_room_submissions (room_id, acquisition_status, dj_status);

-- 4. Ensure local_temp_cache can query by room and priority
CREATE INDEX IF NOT EXISTS idx_temp_cache_priority 
ON local_temp_cache (room_id, is_locked, priority_tier, last_accessed_at);
```

---

## 10. Performance Measurement & Profiling Plan

| Metric | Measurement Method | Baseline (Audit) | Target (v2.0) |
|---|---|---|---|
| **Cold Setup to Screen A** | Time from Vite/app mount to interactive Screen A | 2.5s | **< 1.0s** |
| **"Start DJ" to Screen B** | Time to dispatch `POST /api/local/rooms` and render vinyl | 450ms | **< 100ms** |
| **Opening Set Buffer Ready** | Time to acquire, verify, and decode first track into Deck A | 15s–35s (uncached)<br>1.2s (cached) | **< 800ms** (cached catalogue)<br>**< 20s** (uncached) |
| **Screen B to Screen C Transition** | Automatic switch once Deck A buffer is confirmed | Manual user click (broke flow) | **Instant (< 50ms)** |
| **Loopback Audio Stream Latency** | Time to fetch 5 MB MP3 into `ArrayBuffer` | 25–40ms | **< 20ms** |
| **Web Audio PCM Decode Time** | `ctx.decodeAudioData` for 4-minute stereo track | 150–350ms | **< 250ms** |
| **Deck B Lookahead Readiness** | Lead time Deck B is staged before Deck A reaches cue-out | Often 0s (gap/silence) | **$\ge$ 60 seconds** |
| **Intake Concurrency Throughput** | Parallel processing of 5-track replenishment batch | 100s (concurrency=1) | **< 35s** (concurrency=2) |

---

## 11. Acceptance Criteria for Stage 3 Implementation

1. **Single Action Launch:** User opens app $\to$ sees Screen A $\to$ clicks "Start DJ" $\to$ sees Screen B with rotating vinyl $\to$ music automatically starts and Screen C appears. Zero manual track submissions.
2. **Zero Terminal Requirement:** Python resolver starts automatically in background without terminal commands.
3. **Party Size Policy Enforced:**
   - 1–5 attendees: Exactly 25 total target audio tracks maintained in cache.
   - 6–25 attendees: Exactly 35 total target audio tracks maintained in cache.
   - 26–50 attendees: Exactly 45 total target audio tracks maintained in cache.
4. **Zero Audio Stalls During Transitions:** Deck B is confirmed decoded and staged in WebAudioEngine at least 60 seconds before Deck A finishes. Transitions are smooth and sample-accurate.
5. **Continuous Replenishment:** After every 5 tracks played, the background scheduler automatically downloads, verifies, and stages the next batch of 5 tracks.
6. **Graceful Degradation:** If internet is disconnected, the system continues uninterrupted using verified local cache and catalogue audio.

*End of Target Architecture Specification.*
