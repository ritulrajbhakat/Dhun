use std::net::SocketAddr;
use std::path::{Path as FsPath, PathBuf};
use std::sync::{Arc, RwLock};
use axum::{
    body::Body,
    extract::{
        ConnectInfo, DefaultBodyLimit, Path, Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{
        header::{
            ACCEPT_RANGES, AUTHORIZATION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, HOST,
            RANGE, HeaderName, HeaderValue,
        },
        HeaderMap, Method, Request, Response, StatusCode,
    },
    middleware::{self, Next},
    response::{Html, IntoResponse, Json},
    routing::{get, post},
    Router,
};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::broadcast;
use tracing::{info, warn};
use uuid::Uuid;

use crate::db::models::{
    DjPartyAdaptationRecord, GlobalSongMetadata, GuestOwnSubmissionView, LocalPartyRoom, LocalRoomGuest, LocalRoomSubmission,
    LocalTempCacheStats, PairwiseTransitionPlanRecord, PhraseMarker, SubmissionIntakeJob, SyncStatusOverview,
    TrackTimingProfile, TransitionOutcomeRecord,
};
use crate::db::Database;
use crate::dj::decision_engine::{
    plan_dj_transition, PartyDecisionContext, TempoQualityPolicy,
    TransitionDecisionPlan,
};
use crate::dj::levels::{DjLevel, DjSkillProfile};
use crate::dj::moods::{get_mood_by_id as get_mood_preset, get_preset_moods as get_all_mood_presets};
use crate::dj::rolling_queue::{
    build_pairwise_plan_from_engine, build_track_transition_input,
    compute_track_audio_fingerprint, submission_has_verified_audio,
    DEFAULT_ROLLING_LOOKAHEAD_PAIRS, RollingQueueManager, RollingQueueSnapshot,
};
use crate::dj::selector::{
    build_dj_recommendations, choose_technique_for_pair, compute_mood_energy_target,
    select_next_submission_without_interrupting, DjRecommendation,
};
use crate::library::cache::{
    RollingCacheManager, CACHE_PRIORITY_EVICTABLE, CACHE_PRIORITY_NEXT_DECK,
    CACHE_PRIORITY_PLAYING, DEFAULT_MAX_TEMP_TRACKS,
};
use crate::library::downloader::AudioDownloader;
use crate::library::pipeline::{
    apply_local_analysis_to_metadata, metadata_has_validated_beatgrid,
    stage_1_validate_and_identify, stage_2_lookup_existing_metadata,
    stage_4_cache_temporary_audio, stage_4_cache_temporary_audio_with_priority,
    stage_5_local_audio_analysis, stage_6_sync_metadata_only, strip_to_song_list_only,
    AcquisitionStatus, AuthorizedStreamProof,
};
use crate::library::resolver::{
    acquire_via_authorized_resolver, download_authorized_proof, AuthorizedResolverConfig,
};
use crate::network::ip::{
    detect_reachable_lan_ip, is_allowed_local_host_header, is_lan_or_loopback_ip,
};
use crate::network::qr::generate_party_qr_svg;
use crate::network::rate_limit::RateLimiter;
use crate::sync::MetadataSyncManager;

pub const DEFAULT_LOCAL_HELPER_PORT: u16 = 47821;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRoomEvent {
    pub room_id: String,
    pub event_type: String,
    /// If Some(guest_id), this event may also be delivered to that specific guest socket;
    /// if None and host_only == true, ONLY host sockets receive it (strict guest privacy).
    pub target_guest_id: Option<String>,
    pub host_only: bool,
    pub payload: serde_json::Value,
    pub timestamp: i64,
}

#[derive(Clone)]
pub struct LocalHelperState {
    pub db: Database,
    pub port: u16,
    pub instance_id: String,
    detected_lan_ip: Arc<RwLock<(Option<String>, std::time::Instant)>>,
    lan_ip_pinned: bool,
    pub cache_manager: RollingCacheManager,
    pub downloader: AudioDownloader,
    pub sync_manager: MetadataSyncManager,
    pub http_client: reqwest::Client,
    pub rate_limiter: RateLimiter,
    pub ws_tx: broadcast::Sender<LocalRoomEvent>,
    pub allowed_frontend_origins: Vec<String>,
    pub audio_resolver: Option<AuthorizedResolverConfig>,
    pub intake_notify: Arc<tokio::sync::Notify>,
}

impl LocalHelperState {
    pub fn new(
        db: Database,
        port: u16,
        cache_dir: PathBuf,
        sync_manager: MetadataSyncManager,
        detected_lan_ip_override: Option<Option<String>>,
        allowed_frontend_origins: Vec<String>,
    ) -> Self {
        let (ws_tx, _) = broadcast::channel(1024);
        let cache_manager = RollingCacheManager::new(&cache_dir, crate::library::cache::DEFAULT_MAX_CACHE_BYTES);
        let downloader = AudioDownloader::new(&cache_dir);
        let (initial_lan_ip, lan_ip_pinned) = match detected_lan_ip_override {
            Some(explicit) => (explicit, true),
            None => (detect_reachable_lan_ip(), false),
        };

        Self {
            db,
            port,
            instance_id: uuid::Uuid::new_v4().to_string(),
            detected_lan_ip: Arc::new(RwLock::new((initial_lan_ip, std::time::Instant::now()))),
            lan_ip_pinned,
            cache_manager,
            downloader,
            sync_manager,
            http_client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(6))
                .build()
                .unwrap_or_default(),
            rate_limiter: RateLimiter::new(15, 60),
            ws_tx,
            allowed_frontend_origins,
            audio_resolver: None,
            intake_notify: Arc::new(tokio::sync::Notify::new()),
        }
    }

    pub fn with_audio_resolver(mut self, resolver: Option<AuthorizedResolverConfig>) -> Self {
        self.audio_resolver = resolver;
        self
    }

    /// Reads the current reachable RFC1918 LAN IP (cached for 30 seconds to prevent
    /// repetitive expensive Windows network adapter queries on every HTTP request).
    pub fn current_lan_ip(&self) -> Option<String> {
        if self.lan_ip_pinned {
            return self.detected_lan_ip.read().ok().and_then(|g| g.0.clone());
        }
        if let Ok(guard) = self.detected_lan_ip.read() {
            if guard.1.elapsed() < std::time::Duration::from_secs(30) {
                return guard.0.clone();
            }
        }
        let fresh = detect_reachable_lan_ip();
        if let Ok(mut guard) = self.detected_lan_ip.write() {
            *guard = (fresh.clone(), std::time::Instant::now());
        }
        fresh
    }

    pub fn broadcast_event(
        &self,
        room_id: &str,
        event_type: &str,
        host_only: bool,
        target_guest_id: Option<String>,
        payload: serde_json::Value,
    ) {
        let _ = self.ws_tx.send(LocalRoomEvent {
            room_id: room_id.to_string(),
            event_type: event_type.to_string(),
            target_guest_id,
            host_only,
            payload,
            timestamp: chrono::Utc::now().timestamp_millis(),
        });
    }

    /// Builds a real reachable LAN guest URL & QR SVG. Never fabricates a fake IP!
    pub fn build_lan_guest_qr(&self, room_id: &str, room_access_token: Option<&str>) -> (bool, Option<String>, Option<String>) {
        let Some(lan_ip) = self.current_lan_ip() else {
            return (false, None, None);
        };
        let url = match room_access_token {
            Some(tok) => format!("http://{}:{}/join/{}?access={}", lan_ip, self.port, room_id, tok),
            None => format!("http://{}:{}/join/{}", lan_ip, self.port, room_id),
        };
        let qr = generate_party_qr_svg(&url).ok();
        (true, Some(url), qr)
    }
}

// ============================================================================
// Security Guards: LAN-Only IP Enforcement, DNS Rebinding Mitigation, & PNA
// ============================================================================

pub fn hash_secret(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    format!("{:x}", hasher.finalize())
}

/// Rate-limit keys for join attempts: per-(ip, room) plus a room-independent per-ip bucket.
fn join_rate_keys(client_ip: &str, room_id: &str) -> [String; 2] {
    [format!("join:{client_ip}:{room_id}"), format!("join-ip:{client_ip}")]
}

#[cfg(test)]
mod join_rate_key_tests {
    use super::join_rate_keys;
    use crate::network::rate_limit::RateLimiter;

    #[test]
    fn ip_bucket_is_shared_across_room_ids() {
        let a = join_rate_keys("192.168.1.9", "rm_aaaaaaaaaaaa");
        let b = join_rate_keys("192.168.1.9", "rm_bbbbbbbbbbbb");
        assert_ne!(a[0], b[0], "room buckets differ");
        assert_eq!(a[1], b[1], "the per-ip bucket must not depend on the room id");
    }

    #[test]
    fn inventing_room_ids_cannot_bypass_the_limiter() {
        let rl = RateLimiter::new(15, 60);
        let mut allowed = 0;
        for i in 0..200 {
            let keys = join_rate_keys("10.0.0.5", &format!("rm_{i:012}"));
            if keys.iter().all(|k| rl.check_and_record(k)) {
                allowed += 1;
            }
        }
        assert_eq!(allowed, 15, "200 attempts across 200 fake rooms must still be capped at 15");
    }
}

/// Unambiguous alphabet (no 0/O/1/I): 32 symbols => 5 bits each, so 6 chars = 30 bits
/// (previously 4 hex chars = 16 bits, trivially guessable).
const ROOM_CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

fn generate_room_code() -> String {
    let bytes = *Uuid::new_v4().as_bytes();
    let code: String = bytes[..6]
        .iter()
        .map(|b| ROOM_CODE_ALPHABET[(*b & 0x1F) as usize] as char) // 256 % 32 == 0 => unbiased
        .collect();
    format!("DHUN-{code}")
}

#[cfg(test)]
mod room_code_tests {
    use super::generate_room_code;

    #[test]
    fn room_code_has_expected_shape_and_entropy() {
        let a = generate_room_code();
        assert_eq!(a.len(), "DHUN-".len() + 6);
        assert!(a["DHUN-".len()..].chars().all(|c| "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(c)));
        let uniq: std::collections::HashSet<_> = (0..500).map(|_| generate_room_code()).collect();
        assert!(uniq.len() > 495, "codes should be effectively unique, got {}", uniq.len());
    }
}

/// Only enqueue metadata-only global catalogue sync once authorized audio is cached and locally
/// analyzed/verified (with measured BPM), never for failed acquisitions or placeholder metadata.
pub(crate) fn should_sync_catalogue_metadata(
    acq_status: &AcquisitionStatus,
    metadata: &GlobalSongMetadata,
) -> bool {
    *acq_status == AcquisitionStatus::CachedAuthorized
        && matches!(metadata.processing_status.as_str(), "analyzed" | "verified")
        && metadata.original_bpm.is_some()
        && metadata.duration_ms > 0
}

#[cfg(test)]
mod stage6_metadata_sync_gate_tests {
    use super::*;

    #[test]
    fn skips_failed_acquisitions_and_placeholder_metadata() {
        let mut meta = GlobalSongMetadata {
            song_id: "gsng_test".to_string(),
            canonical_fingerprint: "fp_test".to_string(),
            title: "YouTube Track (bbbbbbbbER2)".to_string(),
            artist: "YouTube".to_string(),
            version_tag: "original".to_string(),
            duration_ms: 0,
            original_bpm: None,
            half_time_bpm: None,
            double_time_bpm: None,
            bpm_confidence: None,
            musical_key: None,
            camelot_key: None,
            key_confidence: None,
            beat_grid_json: None,
            phrase_markers_json: None,
            overall_energy: None,
            danceability: None,
            genre_tags: vec![],
            mood_tags: vec![],
            analysis_version: 1,
            analysis_confidence: 0.0,
            processing_status: "metadata_only".to_string(),
            source_urls: vec![],
            created_at: 0,
            updated_at: 0,
        };
        assert!(!should_sync_catalogue_metadata(&AcquisitionStatus::Failed, &meta));
        assert!(!should_sync_catalogue_metadata(&AcquisitionStatus::RestrictedByProvider, &meta));
        assert!(!should_sync_catalogue_metadata(&AcquisitionStatus::CachedAuthorized, &meta));

        meta.duration_ms = 16_000;
        meta.original_bpm = Some(120.0);
        meta.processing_status = "analyzed".to_string();
        assert!(!should_sync_catalogue_metadata(&AcquisitionStatus::Failed, &meta));
        assert!(should_sync_catalogue_metadata(&AcquisitionStatus::CachedAuthorized, &meta));

        meta.processing_status = "verified".to_string();
        assert!(should_sync_catalogue_metadata(&AcquisitionStatus::CachedAuthorized, &meta));
    }
}

fn extract_token(headers: &HeaderMap, header_name: &str) -> Option<String> {
    if let Some(auth) = headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        let trimmed = auth.trim();
        if trimmed.to_lowercase().starts_with("bearer ") && trimmed.len() > 7 {
            return Some(trimmed[7..].trim().to_string());
        }
    }
    if let Some(val) = headers.get(header_name).and_then(|v| v.to_str().ok()) {
        let trimmed = val.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

pub fn verify_lan_and_host_headers(
    peer_ip: std::net::IpAddr,
    headers: &HeaderMap,
    detected_lan_ip: Option<&str>,
) -> Result<(), (StatusCode, String)> {
    // 1. Strict LAN / Loopback IP isolation (external guests outside LAN are rejected)
    if !is_lan_or_loopback_ip(peer_ip) {
        warn!("Blocked non-LAN external IP {} attempting to access local DHUN helper", peer_ip);
        return Err((
            StatusCode::FORBIDDEN,
            "Access denied: DHUN local party rooms are restricted to devices on the host's Wi-Fi/LAN.".to_string(),
        ));
    }

    // 2. DNS Rebinding Mitigation via strict Host header verification
    if let Some(host_val) = headers.get(HOST).and_then(|v| v.to_str().ok()) {
        if !is_allowed_local_host_header(host_val, detected_lan_ip) {
            warn!("Blocked suspected DNS rebinding Host header: '{}'", host_val);
            return Err((
                StatusCode::FORBIDDEN,
                format!("Forbidden Host header '{}': DNS rebinding protection active.", host_val),
            ));
        }
    }

    Ok(())
}

fn verify_host_token(headers: &HeaderMap, room: &LocalPartyRoom) -> Result<(), (StatusCode, String)> {
    let raw = extract_token(headers, "x-host-token").ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Host authentication required (Bearer host token or X-Host-Token).".to_string(),
        )
    })?;
    if hash_secret(&raw) != room.host_token_hash {
        return Err((
            StatusCode::FORBIDDEN,
            "Host-only operation: invalid host credentials.".to_string(),
        ));
    }
    Ok(())
}

fn verify_guest_token(
    headers: &HeaderMap,
    room_id: &str,
    db: &Database,
) -> Result<LocalRoomGuest, (StatusCode, String)> {
    let raw = extract_token(headers, "x-guest-token").ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Guest session token required.".to_string(),
        )
    })?;
    let hash = hash_secret(&raw);
    db.lookup_local_room_guest(room_id, &hash)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                "Invalid guest token or cross-room access denied.".to_string(),
            )
        })
}

/// Middleware enforcing LAN IP isolation, DNS rebinding protection, and Private Network Access headers
/// so the HTTPS Vercel host frontend can communicate securely with `http://127.0.0.1:<port>`.
/// Exact production frontend origins that may talk to the helper. Preview
/// deployments or other hosts must be listed explicitly in `allowed_frontend_origins`.
const BUILTIN_ALLOWED_ORIGINS: &[&str] = &[
    "https://dhun-gamma.vercel.app",
    "https://ritulrajbhakat.github.io",
];

/// Splits a browser `Origin` value into `(scheme, host, port)`. Rejects anything
/// that is not a bare origin (paths, userinfo, queries, whitespace).
fn parse_origin(origin: &str) -> Option<(String, String, Option<u16>)> {
    let origin = origin.trim();
    let (scheme, rest) = origin.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    if rest.is_empty() || rest.contains(|c: char| matches!(c, '/' | '@' | '?' | '#' | '\\') || c.is_whitespace()) {
        return None;
    }
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) if !rest.ends_with(']') => (h, Some(p.parse::<u16>().ok()?)),
        _ => (rest, None),
    };
    if host.is_empty() {
        return None;
    }
    Some((scheme.to_ascii_lowercase(), host.to_ascii_lowercase(), port))
}

/// Exact-match origin policy. Unlike the previous prefix/suffix checks this cannot be
/// satisfied by `http://localhost.evil.com` or by an arbitrary `*.vercel.app` site.
pub(crate) fn is_origin_allowed(origin: &str, lan_ip: Option<&str>, extra_allowed: &[String]) -> bool {
    let Some((scheme, host, port)) = parse_origin(origin) else {
        return false;
    };
    // Local development / the desktop shell: any port on loopback over http.
    if scheme == "http" && (host == "localhost" || host == "127.0.0.1" || host == "[::1]") {
        return true;
    }
    // Guest portal served from the host's own LAN address.
    if scheme == "http" {
        if let Some(lan) = lan_ip {
            if host == lan.to_ascii_lowercase() {
                return true;
            }
        }
    }
    let normalized = match port {
        Some(p) => format!("{scheme}://{host}:{p}"),
        None => format!("{scheme}://{host}"),
    };
    BUILTIN_ALLOWED_ORIGINS.iter().any(|a| a.eq_ignore_ascii_case(&normalized))
        || extra_allowed.iter().any(|a| a.trim_end_matches('/').eq_ignore_ascii_case(&normalized))
}

#[cfg(test)]
mod origin_policy_tests {
    use super::is_origin_allowed;

    fn ok(o: &str) -> bool { is_origin_allowed(o, Some("192.168.1.20"), &[]) }

    #[test]
    fn allows_legitimate_origins() {
        assert!(ok("https://dhun-gamma.vercel.app"));
        assert!(ok("http://localhost:5173"));
        assert!(ok("http://127.0.0.1:47821"));
        assert!(ok("http://192.168.1.20:47821"));
        assert!(ok("https://ritulrajbhakat.github.io"));
    }

    #[test]
    fn rejects_prefix_and_suffix_bypasses() {
        assert!(!ok("http://localhost.evil.com"));
        assert!(!ok("http://127.0.0.1.evil.com"));
        assert!(!ok("https://ritulrajbhakat.github.io.evil.com"));
        assert!(!ok("https://evil.vercel.app"));
        assert!(!ok("https://dhun-gamma.vercel.app.evil.com"));
        assert!(!ok("http://192.168.1.200:47821"), "prefix of LAN ip must not match");
    }

    #[test]
    fn rejects_malformed_origins() {
        assert!(!ok("null"));
        assert!(!ok(""));
        assert!(!ok("https://user@dhun-gamma.vercel.app"));
        assert!(!ok("https://dhun-gamma.vercel.app/path"));
        assert!(!ok("ftp://localhost"));
        assert!(!ok("http://localhost:notaport"));
    }

    #[test]
    fn honours_explicit_extra_origins_exactly() {
        let extra = vec!["https://preview-1.vercel.app".to_string()];
        assert!(is_origin_allowed("https://preview-1.vercel.app", None, &extra));
        assert!(!is_origin_allowed("https://preview-2.vercel.app", None, &extra));
    }
}

pub async fn local_security_and_cors_middleware(
    State(state): State<Arc<LocalHelperState>>,
    req: Request<Body>,
    next: Next,
) -> Response<Body> {
    let lan_ip_now = state.current_lan_ip();
    if let Some(ConnectInfo(addr)) = req.extensions().get::<ConnectInfo<SocketAddr>>() {
        if let Err((code, msg)) = verify_lan_and_host_headers(
            addr.ip(),
            req.headers(),
            lan_ip_now.as_deref(),
        ) {
            return (code, msg).into_response();
        }
    }

    let origin_header = req
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let origin_allowed = origin_header
        .as_deref()
        .map(|orig| is_origin_allowed(orig, lan_ip_now.as_deref(), &state.allowed_frontend_origins))
        .unwrap_or(false);

    // Handle CORS & Chrome Private Network Access (PNA) preflight
    if req.method() == Method::OPTIONS {
        let mut res = StatusCode::NO_CONTENT.into_response();
        let headers = res.headers_mut();
        if let (true, Some(orig)) = (origin_allowed, origin_header.as_deref()) {
            if let Ok(hv) = HeaderValue::from_str(orig) {
                headers.insert("access-control-allow-origin", hv);
            }
        }
        headers.insert(
            "access-control-allow-methods",
            HeaderValue::from_static("GET, POST, OPTIONS"),
        );
        headers.insert(
            "access-control-allow-headers",
            HeaderValue::from_static("content-type, authorization, accept, range, x-host-token, x-guest-token"),
        );
        headers.insert(
            "access-control-expose-headers",
            HeaderValue::from_static("content-length, content-range, accept-ranges, content-type"),
        );
        headers.insert(
            HeaderName::from_static("access-control-allow-private-network"),
            HeaderValue::from_static("true"),
        );
        return res;
    }

    let mut res = next.run(req).await;
    let headers = res.headers_mut();
    if let (true, Some(orig)) = (origin_allowed, origin_header.as_deref()) {
        if let Ok(hv) = HeaderValue::from_str(orig) {
            headers.insert("access-control-allow-origin", hv);
        }
    }
    headers.insert(
        "access-control-expose-headers",
        HeaderValue::from_static("content-length, content-range, accept-ranges, content-type"),
    );
    headers.insert(
        HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
    res
}

// ============================================================================
// Request / Response DTOs
// ============================================================================

#[derive(Debug, Deserialize, Default)]
pub struct CreateLocalRoomRequest {
    pub party_name: String,
    pub dj_level: Option<i32>,
    pub primary_mood_id: Option<String>,
    pub secondary_mood_id: Option<String>,
    pub party_size: Option<String>,
    pub attendee_count: Option<i32>,
    pub music_style: Option<String>,
    pub auto_seed: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct PlayableCandidateSummary {
    pub submission_id: String,
    pub title: String,
    pub artist: String,
    pub cache_id: Option<String>,
    pub duration_ms: Option<i64>,
    pub bpm: Option<f64>,
    pub camelot_key: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RoomReadinessResponse {
    pub room_id: String,
    pub status: String,
    pub party_size: String,
    pub attendee_count: i32,
    pub recommendations_target: usize,
    pub reserve_target: usize,
    pub total_target: usize,
    pub cached_count: usize,
    pub unplayed_cached_count: usize,
    pub pending_acquisition_count: usize,
    pub opening_set_ready: bool,
    pub next_deck_ready: bool,
    pub opening_sequence_count: usize,
    pub opening_duration_sec: f64,
    pub audio_files_verified: bool,
    pub dsp_analysis_verified: bool,
    pub transition_plans_verified: bool,
    pub beatmix_ready: bool,
    pub fallback_ready: bool,
    pub transition_executable: bool,
    pub real_progress_pct: u32,
    pub real_stage_label: String,
    pub candidate_pool_size: usize,
    pub first_playable_candidate: Option<PlayableCandidateSummary>,
    pub second_playable_candidate: Option<PlayableCandidateSummary>,
}

#[derive(Debug, Serialize)]
pub struct SchedulerStatusResponse {
    pub room_id: String,
    pub active: bool,
    pub unplayed_cached_count: usize,
    pub target_capacity: usize,
    pub reserve_threshold: usize,
    pub needs_replenishment: bool,
    pub last_checked_at: i64,
}

#[derive(Debug, Serialize)]
pub struct CreateLocalRoomResponse {
    pub room: LocalPartyRoom,
    pub host_token: String,
    pub room_access_token: String,
    pub lan_reachable: bool,
    pub detected_lan_ip: Option<String>,
    pub guest_url: Option<String>,
    pub qr_svg: Option<String>,
    pub lan_notice: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PlayableCandidatePointer {
    pub submission_id: String,
    pub cache_id: String,
    pub stream_url: String,
    pub title: String,
    pub artist: String,
    pub bpm: Option<f64>,
    pub camelot_key: Option<String>,
    pub duration_ms: Option<i64>,
    pub overall_energy: Option<f64>,
    pub genre_tags: Vec<String>,
    pub sections: Vec<PhraseMarker>,
    pub timing_profile: Option<TrackTimingProfile>,
    #[serde(default)]
    pub audio_fingerprint: Option<String>,
    #[serde(default)]
    pub analysis_version: Option<i32>,
}

#[derive(Debug, Serialize)]
pub struct HostRoomDashboardResponse {
    pub room: LocalPartyRoom,
    pub dj_level_name: String,
    pub dj_skill_profile: DjSkillProfile,
    pub exposed_decks: usize,
    pub internal_deck_capacity: usize,
    pub auto_dj_enabled: bool,
    pub lan_reachable: bool,
    pub detected_lan_ip: Option<String>,
    pub submissions: Vec<LocalRoomSubmission>,
    pub recommendations: Vec<DjRecommendation>,
    pub pending_intake_jobs: usize,
    pub next_playable_candidate: Option<PlayableCandidatePointer>,
    pub transition_plan: Option<TransitionDecisionPlan>,
    pub authoritative_plan: Option<PairwiseTransitionPlanRecord>,
    pub active_adjacent_plans: Vec<PairwiseTransitionPlanRecord>,
    pub transition_style: String,
    pub cache_stats: LocalTempCacheStats,
    pub sync_overview: SyncStatusOverview,
    #[serde(default)]
    pub recent_transition_outcomes: Vec<TransitionOutcomeRecord>,
    #[serde(default)]
    pub track_analysis_diagnostics: Vec<TrackAnalysisDiagnostic>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct TrackAnalysisDiagnostic {
    pub submission_id: String,
    pub song_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub bpm: Option<f64>,
    pub bpm_confidence: f64,
    pub beatgrid_confidence: f64,
    pub beatgrid_validation_tier: String,
    pub median_residual_ms: f64,
    pub p90_residual_ms: f64,
    pub drift_stability_score: f64,
    pub onset_agreement_score: f64,
    pub hook_verified: bool,
    pub hook_count: usize,
    pub acquisition_status: String,
    pub dj_status: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateLocalRoomConfigRequest {
    pub dj_level: Option<i32>,
    pub primary_mood_id: Option<String>,
    pub secondary_mood_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SeedLocalRoomRequest {
    pub mood_id: Option<String>,
    pub count: Option<usize>,
}

#[derive(Debug, Serialize)]
pub struct SeedLocalRoomResponse {
    pub seeded_count: usize,
    pub submissions: Vec<LocalRoomSubmission>,
    pub recommendations: Vec<DjRecommendation>,
    pub next_playable_candidate: Option<PlayableCandidatePointer>,
    pub transition_style: String,
}

#[derive(Debug, Deserialize)]
pub struct CloseLocalRoomRequest {
    /// Set to true once the host audio engine has stopped playback and released all decks.
    pub force_release_audio: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct GuestJoinRoomRequest {
    pub nickname: String,
    pub room_access_token: Option<String>,
    pub room_code: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct GuestJoinRoomResponse {
    pub guest_id: String,
    pub guest_token: String,
    pub nickname: String,
    pub room_id: String,
    pub party_name: String,
    pub mood_name: String,
}

#[derive(Debug, Deserialize)]
pub struct UnifiedSongSubmissionRequest {
    pub url: String,
    pub authorized_stream: Option<AuthorizedStreamProof>,
}

#[derive(Debug, Serialize)]
pub struct UnifiedSongSubmissionResponse {
    pub id: String,
    pub submitted_by_type: String,
    pub title: String,
    pub artist: String,
    pub version_tag: String,
    pub provider: String,
    pub status: String,
    pub metadata_source: String,
    pub acquisition_status: String,
    pub acquisition_note: String,
    pub cache_id: Option<String>,
    pub dj_score: f64,
    pub interrupted_current_track: bool,
}

#[derive(Debug, Serialize)]
pub struct DjEvaluationResponse {
    pub evaluated_count: usize,
    pub prepared_next_submission_id: Option<String>,
    pub next_playable_candidate: Option<PlayableCandidatePointer>,
    pub recommendations: Vec<DjRecommendation>,
    pub interrupted_current_track: bool,
    pub transition_style: String,
}

#[derive(Debug, Deserialize, Default)]
pub struct PlaybackEventRequest {
    pub submission_id: String,
    pub event: String, // 'prepared' | 'playing' | 'played' | 'decode_failed'
    pub deck_id: Option<usize>,
    pub error_detail: Option<String>,
    #[serde(default)]
    pub listening_seconds: Option<f64>,
    #[serde(default)]
    pub hook_exposure_sec: Option<f64>,
    #[serde(default)]
    pub meaningful_exposure_sec: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct PlaybackEventResponse {
    pub submission_id: String,
    pub dj_status: String,
    pub cache_locked: bool,
    pub next_playable_candidate: Option<PlayableCandidatePointer>,
    pub recommendations: Vec<DjRecommendation>,
    pub transition_style: String,
}

// ============================================================================
// Helper: Build Playable Pointer & Score Room
// ============================================================================

fn build_playable_pointer(
    room_id: &str,
    sub: &LocalRoomSubmission,
    db: &Database,
) -> Option<PlayableCandidatePointer> {
    if sub.acquisition_status != "cached_authorized" {
        return None;
    }
    let cache_id = sub.cache_id.as_ref()?;
    let sections = sub
        .song_id
        .as_deref()
        .and_then(|sid| db.get_phrase_markers_for_song(sid).ok())
        .unwrap_or_default();
    let timing_profile = sub
        .song_id
        .as_deref()
        .and_then(|sid| db.get_timing_profile_for_song(sid).ok())
        .flatten();
    let audio_fingerprint = Some(compute_track_audio_fingerprint(sub, timing_profile.as_ref()));
    let analysis_version = sub
        .song_id
        .as_deref()
        .map(|sid| db.get_song_analysis_version(sid));
    let genre_tags: Vec<String> = serde_json::from_str(&sub.genre_tags_json).unwrap_or_default();
    Some(PlayableCandidatePointer {
        submission_id: sub.id.clone(),
        cache_id: cache_id.clone(),
        stream_url: format!("/api/local/rooms/{}/cache/{}/stream", room_id, cache_id),
        title: sub.title.clone(),
        artist: sub.artist.clone(),
        bpm: sub.bpm,
        camelot_key: sub.camelot_key.clone(),
        duration_ms: sub.duration_ms,
        overall_energy: sub.overall_energy,
        genre_tags,
        sections,
        timing_profile,
        audio_fingerprint,
        analysis_version,
    })
}

/// Synchronously prepares Priority 1 (A→B) & Priority 2 (B→C) while invalidating stale
/// or orphaned plans, and spawns background Priority 3 planning (C→D, D→E, ...).
fn trigger_rolling_pairwise_planner(db: &Database, room_id: &str) {
    let _ = RollingQueueManager::sync_rolling_pairwise_plans(room_id, db, 2);
    let db_bg = db.clone();
    let rid_bg = room_id.to_string();
    tokio::spawn(async move {
        let _ = RollingQueueManager::sync_rolling_pairwise_plans(
            &rid_bg,
            &db_bg,
            DEFAULT_ROLLING_LOOKAHEAD_PAIRS,
        );
    });
}

fn evaluate_and_find_next_playable(
    room: &LocalPartyRoom,
    db: &Database,
) -> (
    Vec<(String, f64)>,
    Option<PlayableCandidatePointer>,
    String,
    Vec<DjRecommendation>,
) {
    let primary_mood = get_mood_preset(&room.primary_mood_id)
        .unwrap_or_else(|| get_all_mood_presets().into_iter().next().unwrap());
    let secondary_mood = room
        .secondary_mood_id
        .as_deref()
        .and_then(get_mood_preset);
    let dj_level = DjLevel::from_i32(room.dj_level);

    let elapsed_mins = room
        .started_at
        .map(|s| ((chrono::Utc::now().timestamp_millis() - s).max(0) as f64) / 60_000.0)
        .unwrap_or(0.0);
    let energy_bias = db.get_room_adaptation_value(&room.room_id, "energy_bias").unwrap_or(None).unwrap_or(0.0);
    let target_energy = (compute_mood_energy_target(&primary_mood, elapsed_mins) + energy_bias).clamp(0.1, 1.0);

    let submissions = db.get_local_room_submissions(&room.room_id).unwrap_or_default();
    let (scored, fallback_best_id) = select_next_submission_without_interrupting(
        &submissions,
        &primary_mood,
        secondary_mood.as_ref(),
        target_energy,
    );

    let currently_playing = submissions.iter().find(|s| s.dj_status == "playing");
    let rolling_slot_id = {
        let target_pos = if currently_playing.is_some() { Some(1) } else { Some(0) };
        submissions
            .iter()
            .find(|s| {
                !s.is_vetoed
                    && s.dj_status != "played"
                    && s.dj_status != "skipped_unplayable"
                    && s.acquisition_status == "cached_authorized"
                    && s.cache_id.is_some()
                    && s.queue_position == target_pos
            })
            .map(|s| s.id.clone())
    };
    let best_playable_id = rolling_slot_id.or(fallback_best_id);

    for (sid, sc) in &scored {
        let cur_status = submissions
            .iter()
            .find(|s| &s.id == sid)
            .map(|s| s.dj_status.as_str())
            .unwrap_or("queued_for_dj");
        // Strictly preserve any playing / played / skipped_unplayable tracks
        if cur_status != "playing" && cur_status != "played" && cur_status != "skipped_unplayable" {
            let next_st = if best_playable_id.as_deref() == Some(sid.as_str()) {
                "prepared"
            } else {
                "queued_for_dj"
            };
            let _ = db.update_submission_dj_state(sid, next_st, *sc);
        }
    }

    let recommendations = build_dj_recommendations(
        &submissions,
        &primary_mood,
        secondary_mood.as_ref(),
        target_energy,
        dj_level,
    );

    let currently_playing = submissions.iter().find(|s| s.dj_status == "playing");
    let next_sub = best_playable_id
        .as_deref()
        .and_then(|id| submissions.iter().find(|s| s.id == id));

    let transition_style = if let Some(cand) = next_sub {
        let conf = recommendations
            .iter()
            .find(|r| r.submission_id == cand.id)
            .map(|r| r.confidence)
            .unwrap_or(0.5);
        choose_technique_for_pair(dj_level, currently_playing, cand, &primary_mood, conf).0
    } else if let Some(top_rec) = recommendations.first() {
        top_rec.suggested_technique.clone()
    } else {
        primary_mood.transition_style.clone()
    };

    let next_ptr = next_sub.and_then(|s| build_playable_pointer(&room.room_id, s, db));

    (scored, next_ptr, transition_style, recommendations)
}

/// Processes a single persistent intake job through truthful stages:
/// `metadata_processing` -> `awaiting_authorized_audio` -> `analysing` -> `cached_authorized` / `restricted_by_provider` / `failed`.
pub async fn process_single_intake_job(state: &LocalHelperState, job: &SubmissionIntakeJob) -> bool {
    let parsed = match stage_1_validate_and_identify(&job.raw_url) {
        Ok(p) => p,
        Err(e) => {
            let msg = format!("Invalid URL: {}", e);
            let _ = state.db.update_submission_processing_stage(&job.submission_id, "failed", Some(&msg));
            let _ = state.db.update_submission_intake_job_status(&job.id, "failed", Some(&msg));
            return false;
        }
    };

    // Stage 2: Metadata lookup (local cache -> global catalogue -> official oEmbed)
    let _ = state.db.update_submission_processing_stage(
        &job.submission_id,
        "metadata_processing",
        Some("Resolving song title, artist, and existing catalogue metadata..."),
    );
    state.broadcast_event(
        &job.room_id,
        "dj.submission_updated",
        true,
        None,
        serde_json::json!({
            "submission_id": job.submission_id,
            "stage": "metadata_processing"
        }),
    );

    let (mut metadata, mut metadata_source) = stage_2_lookup_existing_metadata(
        &parsed,
        &state.db,
        &state.sync_manager,
        &state.http_client,
    )
    .await;

    // Immediately persist resolved title/artist so the UI shows real track identity before audio finishes
    let mut current_sub = state
        .db
        .get_local_room_submissions(&job.room_id)
        .unwrap_or_default()
        .into_iter()
        .find(|s| s.id == job.submission_id)
        .unwrap_or_else(|| LocalRoomSubmission {
            id: job.submission_id.clone(),
            room_id: job.room_id.clone(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host".to_string(),
            submitted_by_name: "Host".to_string(),
            provider: parsed.provider.as_str().to_string(),
            source_url: parsed.canonical_url.clone(),
            provider_video_id: parsed.video_id.clone(),
            song_id: Some(metadata.song_id.clone()),
            title: metadata.title.clone(),
            artist: metadata.artist.clone(),
            version_tag: metadata.version_tag.clone(),
            thumbnail_url: Some(format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", parsed.video_id)),
            duration_ms: None,
            bpm: metadata.original_bpm,
            half_time_bpm: metadata.half_time_bpm,
            double_time_bpm: metadata.double_time_bpm,
            musical_key: metadata.musical_key.clone(),
            camelot_key: metadata.camelot_key.clone(),
            overall_energy: metadata.overall_energy,
            danceability: metadata.danceability,
            genre_tags_json: "[]".to_string(),
            mood_tags_json: "[]".to_string(),
            metadata_source: metadata_source.clone(),
            acquisition_status: "awaiting_authorized_audio".to_string(),
            acquisition_note: None,
            dj_status: "queued_for_dj".to_string(),
            dj_score: 0.0,
            local_cache_path: None,
            cache_id: None,
            lifecycle_stage: "acquisition_pending".to_string(),
            queue_position: None,
            is_opening_sequence: false,
            is_protected: false,
            is_vetoed: false,
            vetoed_at: None,
            meaningful_exposure_sec: 0.0,
            hook_exposure_sec: 0.0,
            listening_seconds: 0.0,
            active_deck_id: None,
            cache_lock_count: 0,
            created_at: job.created_at,
            updated_at: chrono::Utc::now().timestamp_millis(),
        });

    current_sub.song_id = Some(metadata.song_id.clone());
    current_sub.title = metadata.title.clone();
    current_sub.artist = metadata.artist.clone();
    current_sub.version_tag = metadata.version_tag.clone();
    current_sub.bpm = metadata.original_bpm;
    current_sub.half_time_bpm = metadata.half_time_bpm;
    current_sub.double_time_bpm = metadata.double_time_bpm;
    current_sub.musical_key = metadata.musical_key.clone();
    current_sub.camelot_key = metadata.camelot_key.clone();
    current_sub.overall_energy = metadata.overall_energy;
    current_sub.danceability = metadata.danceability;
    current_sub.genre_tags_json =
        serde_json::to_string(&metadata.genre_tags).unwrap_or_else(|_| "[]".to_string());
    current_sub.mood_tags_json =
        serde_json::to_string(&metadata.mood_tags).unwrap_or_else(|_| "[]".to_string());
    current_sub.metadata_source = metadata_source.clone();
    current_sub.acquisition_status = "awaiting_authorized_audio".to_string();
    current_sub.acquisition_note = Some("Metadata resolved; checking authorized audio source...".to_string());
    if let Err(e) = state.db.update_submission_pipeline_result(&current_sub) {
        warn!("Failed to persist async pipeline result for submission {}: {}", current_sub.id, e);
    }
    let _ = state
        .db
        .update_submission_intake_job_status(&job.id, "awaiting_authorized_audio", None);

    // Stage 3: Authorised audio acquisition (explicit proof or host-configured resolver)
    let auth_proof: Option<AuthorizedStreamProof> = job
        .authorized_stream_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok());

    let (acq_status, acq_note, acquired_path) = if let Some(ref proof) = auth_proof {
        download_authorized_proof(&parsed, proof, &state.downloader, &state.db).await
    } else if let Some(ref resolver) = state.audio_resolver {
        acquire_via_authorized_resolver(&parsed, &metadata, resolver, &state.downloader, &state.db)
            .await
    } else {
        (
            AcquisitionStatus::RestrictedByProvider,
            "YouTube/YouTube Music URLs provide legal oEmbed metadata only; no authorized audio source is configured. Track remains in recommendations as metadata-only.".to_string(),
            None,
        )
    };

    // Stage 4 & 5: Temporary caching + Local Symphonia DSP analysis (only when audio is cached)
    let mut cached_entry = None;
    if acq_status == AcquisitionStatus::CachedAuthorized {
        if let Some(ref audio_path) = acquired_path {
            let _ = state.db.update_submission_processing_stage(
                &job.submission_id,
                "analysing",
                Some("Audio cached; running local Symphonia BPM, key, beat-grid & energy analysis..."),
            );
            let _ = state
                .db
                .update_submission_intake_job_status(&job.id, "analysing", None);
            state.broadcast_event(
                &job.room_id,
                "dj.submission_updated",
                true,
                None,
                serde_json::json!({
                    "submission_id": job.submission_id,
                    "title": metadata.title,
                    "stage": "analysing"
                }),
            );

            let room_cap = state
                .db
                .get_local_party_room(&job.room_id)
                .ok()
                .flatten()
                .map(|r| r.target_cache_capacity as usize)
                .unwrap_or(DEFAULT_MAX_TEMP_TRACKS)
                .max(DEFAULT_MAX_TEMP_TRACKS);

            let (priority_tier, is_locked) = if current_sub.queue_position == Some(0) {
                (CACHE_PRIORITY_PLAYING, true)
            } else if current_sub.is_opening_sequence
                || current_sub.is_protected
                || current_sub.queue_position.map(|p| p < 3).unwrap_or(false)
            {
                (crate::library::cache::CACHE_PRIORITY_NEXT_DECK, true)
            } else {
                (crate::library::cache::CACHE_PRIORITY_UPCOMING, false)
            };

            if let Ok(entry) = stage_4_cache_temporary_audio_with_priority(
                &state.cache_manager,
                &job.room_id,
                Some(&job.submission_id),
                &metadata.song_id,
                audio_path,
                priority_tier,
                is_locked,
                room_cap,
                &state.db,
            ) {
                cached_entry = Some(entry);
            }

            let needs_analysis = !metadata_has_validated_beatgrid(&metadata);

            if needs_analysis {
                if let Ok(analysis) = stage_5_local_audio_analysis(audio_path, &metadata.song_id) {
                    apply_local_analysis_to_metadata(&mut metadata, &analysis);
                    metadata_source = "local_analysis".to_string();

                    let _ = state.db.upsert_global_song_metadata(
                        &metadata,
                        Some((
                            &parsed.canonical_url,
                            parsed.provider.as_str(),
                            &parsed.video_id,
                        )),
                    );
                }
            } else {
                info!("Track '{}' already has verified Stage 5 catalogue analysis; reusing pre-computed DSP.", metadata.title);
            }
        }
    }

    let is_transient_failure = acq_status == AcquisitionStatus::Failed
        && !acq_note.contains("Security violation")
        && !acq_note.contains("license declaration")
        && !acq_note.contains("SHA-256")
        && !acq_note.contains("Invalid URL");

    let will_retry = is_transient_failure && job.attempts < 3;

    // Finalize submission record (or mark awaiting retry if transient failure and retries remain)
    current_sub.duration_ms = if metadata.duration_ms > 0 {
        Some(metadata.duration_ms)
    } else {
        None
    };
    current_sub.bpm = metadata.original_bpm;
    current_sub.half_time_bpm = metadata.half_time_bpm;
    current_sub.double_time_bpm = metadata.double_time_bpm;
    current_sub.musical_key = metadata.musical_key.clone();
    current_sub.camelot_key = metadata.camelot_key.clone();
    current_sub.overall_energy = metadata.overall_energy;
    current_sub.danceability = metadata.danceability;
    current_sub.metadata_source = metadata_source;
    if will_retry {
        current_sub.acquisition_status = "awaiting_authorized_audio".to_string();
        current_sub.acquisition_note = Some(format!(
            "Transient network/resolver failure (attempt {}/3); queued for automatic retry: {}",
            job.attempts, acq_note
        ));
    } else {
        current_sub.acquisition_status = acq_status.as_str().to_string();
        current_sub.acquisition_note = Some(acq_note.clone());
    }
    current_sub.local_cache_path = cached_entry.as_ref().map(|c| c.file_path.clone());
    current_sub.cache_id = cached_entry.as_ref().map(|c| c.id.clone());

    if let Err(e) = state.db.update_submission_pipeline_result(&current_sub) {
        warn!("Failed to persist async pipeline result for submission {}: {}", current_sub.id, e);
    }

    // Stage 6: Keep computed DSP metadata local by default; upload to cloud catalogue only when explicitly enabled.
    if std::env::var("DHUN_ENABLE_CLOUD_METADATA_SYNC").as_deref() == Ok("1")
        && should_sync_catalogue_metadata(&acq_status, &metadata)
    {
        let _ = stage_6_sync_metadata_only(&parsed, &metadata, &state.sync_manager, &state.db).await;
    }

    let final_job_status = if will_retry {
        "received"
    } else {
        match acq_status {
            AcquisitionStatus::CachedAuthorized => "ready",
            AcquisitionStatus::RestrictedByProvider => "restricted_by_provider",
            AcquisitionStatus::Failed => "failed",
        }
    };
    let final_err = if acq_status == AcquisitionStatus::Failed {
        Some(acq_note.as_str())
    } else {
        None
    };
    let _ = state
        .db
        .update_submission_intake_job_status(&job.id, final_job_status, final_err);

    // Bump revision & reconcile rolling queue + pairwise planner when intake resolves
    if let Ok(Some(room)) = state.db.get_local_party_room(&job.room_id) {
        if room.status != "closed" {
            let _ = state.db.increment_room_queue_revision(&job.room_id);
            let updated_room = state.db.get_local_party_room(&job.room_id).ok().flatten().unwrap_or(room);
            let _ = RollingQueueManager::reconcile_rolling_queue(&job.room_id, &state.db, &updated_room);
            trigger_rolling_pairwise_planner(&state.db, &job.room_id);
            let _ = evaluate_and_find_next_playable(&updated_room, &state.db);
        }
    }

    let persisted_sub = state
        .db
        .get_local_room_submissions(&job.room_id)
        .ok()
        .and_then(|subs| subs.into_iter().find(|s| s.id == job.submission_id))
        .unwrap_or(current_sub);

    let ws_event_name = if will_retry {
        "dj.submission_updated"
    } else {
        "dj.submission_ready"
    };

    state.broadcast_event(
        &job.room_id,
        ws_event_name,
        true,
        None,
        serde_json::json!({
            "submission_id": persisted_sub.id,
            "title": persisted_sub.title,
            "artist": persisted_sub.artist,
            "acquisition_status": persisted_sub.acquisition_status,
            "cache_id": persisted_sub.cache_id,
            "dj_status": persisted_sub.dj_status,
            "dj_score": persisted_sub.dj_score,
            "bpm": persisted_sub.bpm,
            "camelot_key": persisted_sub.camelot_key,
            "attempts": job.attempts,
            "will_retry": will_retry
        }),
    );

    true
}

/// Spawns the persistent background intake queue worker that survives helper restarts
/// and drains queued song submissions without blocking HTTP request handlers.
pub fn start_intake_queue_worker(state: Arc<LocalHelperState>) -> tokio::task::JoinHandle<()> {
    let recovered = state.db.recover_interrupted_intake_jobs().unwrap_or(0);
    if recovered > 0 {
        info!("Recovered {} interrupted submission intake job(s) on startup.", recovered);
    }

    // Spawn 2 additional parallel download workers so opening tracks resolve 3x faster
    for worker_idx in 1..3 {
        let w_state = state.clone();
        tokio::spawn(async move {
            info!("Parallel submission intake worker #{} started.", worker_idx + 1);
            loop {
                let mut processed_any = false;
                while let Ok(Some(job)) = w_state.db.claim_next_submission_intake_job() {
                    processed_any = true;
                    process_single_intake_job(&w_state, &job).await;
                }
                if !processed_any {
                    tokio::select! {
                        _ = w_state.intake_notify.notified() => {},
                        _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {},
                    }
                }
            }
        });
    }

    tokio::spawn(async move {
        info!("Persistent async submission intake worker #1 started.");
        let mut tick_count: u64 = 0;
        loop {
            tick_count = tick_count.wrapping_add(1);
            if tick_count % 15 == 0 {
                let stale = state.db.recover_stale_intake_jobs(120_000).unwrap_or(0);
                if stale > 0 {
                    warn!("Recovered {} stale in-flight submission intake job(s).", stale);
                }
            }

            let mut processed_any = false;
            while let Ok(Some(job)) = state.db.claim_next_submission_intake_job() {
                processed_any = true;
                process_single_intake_job(&state, &job).await;
            }
            if !processed_any {
                tokio::select! {
                    _ = state.intake_notify.notified() => {},
                    _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {},
                }
            }
        }
    })
}

// ============================================================================
// Route Handlers
// ============================================================================

pub async fn local_diagnostic_landing(
    State(state): State<Arc<LocalHelperState>>,
) -> Html<String> {
    let lan = state.current_lan_ip().unwrap_or_else(|| "Not connected to Wi-Fi/LAN".to_string());
    let html = format!(
        r#"<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>DHUN Local Helper Status</title>
<style>
  body {{ background:#090a0f; color:#f8fafc; font-family:system-ui,sans-serif; max-width:560px; margin:48px auto; padding:20px; }}
  .card {{ background:#111827; border:1px solid #1f2937; border-radius:16px; padding:22px; }}
  h1 {{ color:#f59e0b; margin:0 0 8px; }}
  code {{ background:#030712; padding:3px 6px; border-radius:6px; color:#5eead4; }}
  p {{ color:#cbd5e1; line-height:1.5; font-size:14px; }}
</style></head>
<body>
  <div class="card">
    <h1>धुन DHUN Local Helper Running</h1>
    <p>Status: <strong>Online (v2.1.0)</strong></p>
    <p>Host Loopback API: <code>http://127.0.0.1:{port}</code></p>
    <p>Detected LAN Wi-Fi IP: <code>{lan}</code></p>
    <p>Open the DHUN public web app in your browser and press <code>M</code> to create and control your private local party room. Guests on the same Wi-Fi join by scanning the QR code generated inside your host console.</p>
  </div>
</body></html>"#,
        port = state.port,
        lan = escape_html(&lan)
    );
    Html(html)
}

pub async fn local_health(
    State(state): State<Arc<LocalHelperState>>,
) -> Json<serde_json::Value> {
    let lan_ip = state.current_lan_ip();
    let cache_stats = state
        .cache_manager
        .get_temp_cache_stats(DEFAULT_MAX_TEMP_TRACKS, &state.db)
        .unwrap_or(LocalTempCacheStats {
            track_count: 0,
            max_tracks: DEFAULT_MAX_TEMP_TRACKS,
            total_bytes: 0,
            locked_tracks: 0,
        });
    let sync_overview = state
        .sync_manager
        .get_sync_overview(&state.db)
        .unwrap_or(SyncStatusOverview {
            pending_count: 0,
            in_flight_count: 0,
            synced_count: 0,
            failed_count: 0,
        });

    Json(serde_json::json!({
        "status": "ok",
        "service": "dhun-local-helper",
        "version": "2.1.0",
        "instance_id": &state.instance_id,
        "pid": std::process::id(),
        "port": state.port,
        "lan_reachable": lan_ip.is_some(),
        "detected_lan_ip": lan_ip,
        "audio_resolver_configured": state.audio_resolver.is_some(),
        "cache_stats": cache_stats,
        "sync_overview": sync_overview,
        "timestamp": chrono::Utc::now().timestamp_millis()
    }))
}

pub async fn create_local_room(
    State(state): State<Arc<LocalHelperState>>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<CreateLocalRoomRequest>,
) -> Result<Json<CreateLocalRoomResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let party_name = req.party_name.trim();
    if party_name.is_empty() || party_name.len() > 100 {
        return Err((
            StatusCode::BAD_REQUEST,
            "Party name must be between 1 and 100 characters.".to_string(),
        ));
    }

    let dj_level = req.dj_level.unwrap_or(2).clamp(1, 4);
    let primary_mood_id = req
        .primary_mood_id
        .unwrap_or_else(|| "house_party".to_string());
    if get_mood_preset(&primary_mood_id).is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Unsupported mood preset '{}'.", primary_mood_id),
        ));
    }

    let attendee_count = req.attendee_count.unwrap_or(1).clamp(1, 100);
    let party_size = req.party_size.unwrap_or_else(|| {
        if attendee_count <= 5 {
            "1-5".to_string()
        } else if attendee_count <= 25 {
            "6-25".to_string()
        } else {
            "26-50".to_string()
        }
    });

    let target_cache_capacity = match party_size.as_str() {
        "6-25" => 35,
        "26-50" => 45,
        _ => 25,
    };

    let room_id = format!("rm_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]);
    let room_code = generate_room_code();
    let host_token = format!("dhun_host_{}", Uuid::new_v4().to_string().replace('-', ""));
    let room_access_token = format!("dhun_rm_{}", Uuid::new_v4().to_string().replace('-', ""));
    let now = chrono::Utc::now().timestamp_millis();

    let room = LocalPartyRoom {
        room_id: room_id.clone(),
        room_code,
        party_name: party_name.to_string(),
        status: "created".to_string(),
        dj_level,
        primary_mood_id,
        secondary_mood_id: req.secondary_mood_id,
        host_token_hash: hash_secret(&host_token),
        room_access_token_hash: hash_secret(&room_access_token),
        created_at: now,
        started_at: None,
        closed_at: None,
        updated_at: now,
        party_size,
        attendee_count,
        target_cache_capacity,
        music_style: req.music_style,
        queue_revision: 1,
    };

    state.db.create_local_party_room(&room).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create local party room: {}", e),
        )
    })?;

    // Release stale locks/jobs from closed or >10-minute-old abandoned sessions before seeding
    if let Ok((unlocked, cancelled)) = state.db.cleanup_stale_room_locks_and_jobs(&room_id, 10 * 60 * 1000) {
        if unlocked > 0 || cancelled > 0 {
            info!(
                "Cleaned stale sessions before starting '{}': unlocked {} stale cache entries, cancelled {} stale intake jobs",
                room_id, unlocked, cancelled
            );
        }
    }

    // Auto-seed candidates matching mood and style unless auto_seed is explicitly false
    let auto_seed = req.auto_seed.unwrap_or(true);
    if auto_seed {
        let (seeded, cached, needs_worker) = seed_room_tracks_internal(
            &state,
            &room,
            &room.primary_mood_id,
            target_cache_capacity as usize,
        );
        if needs_worker {
            state.intake_notify.notify_waiters();
        }
        info!(
            "Auto-seeded room '{}' for party size {}: {} tracks queued ({} immediately cached from disk)",
            room.room_id, room.party_size, seeded, cached
        );
    }

    let (lan_reachable, guest_url, qr_svg) =
        state.build_lan_guest_qr(&room_id, Some(&room_access_token));
    let lan_notice = if !lan_reachable {
        Some("No reachable private LAN Wi-Fi interface detected. Connect this laptop to a Wi-Fi/LAN network to generate a guest-scannable QR code.".to_string())
    } else {
        None
    };

    info!(
        "Created private local party room '{}' (room_id={}, code={}, lan_reachable={})",
        room.party_name, room.room_id, room.room_code, lan_reachable
    );

    Ok(Json(CreateLocalRoomResponse {
        room,
        host_token,
        room_access_token,
        lan_reachable,
        detected_lan_ip: state.current_lan_ip(),
        guest_url,
        qr_svg,
        lan_notice,
    }))
}

pub async fn get_host_room_dashboard(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<HostRoomDashboardResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let lvl = DjLevel::from_i32(room.dj_level);
    let (_, next_playable_candidate, transition_style, recommendations) =
        evaluate_and_find_next_playable(&room, &state.db);
    let submissions = state
        .db
        .get_local_room_submissions(&room_id)
        .unwrap_or_default();
    let transition_plan = {
        let cur = submissions.iter().find(|s| s.dj_status == "playing");
        let nxt = next_playable_candidate
            .as_ref()
            .and_then(|p| submissions.iter().find(|s| s.id == p.submission_id));
        match (cur, nxt) {
            (Some(c), Some(n)) => {
                let primary_mood = get_mood_preset(&room.primary_mood_id)
                    .unwrap_or_else(|| get_all_mood_presets().into_iter().next().unwrap());
                let elapsed_mins = room
                    .started_at
                    .map(|s| ((chrono::Utc::now().timestamp_millis() - s).max(0) as f64) / 60_000.0)
                    .unwrap_or(0.0);
                let target_energy = compute_mood_energy_target(&primary_mood, elapsed_mins);
                let out_in = build_track_transition_input(c, 0, &state.db);
                let mut inc_in = build_track_transition_input(n, 1, &state.db);
                if let Some(r) = recommendations.iter().find(|r| r.submission_id == n.id) {
                    inc_in.predicted_energy_direction = Some(r.predicted_energy_direction.clone());
                }
                let recent_techniques: Vec<String> = state
                    .db
                    .get_session_playback_history(&room_id)
                    .map(|h| h.into_iter().rev().take(6).map(|item| item.transition_type).collect())
                    .unwrap_or_default();
                let party_ctx = PartyDecisionContext {
                    dj_level: lvl,
                    mood_id: room.primary_mood_id.clone(),
                    target_energy,
                    recent_techniques,
                    tempo_policy: TempoQualityPolicy::for_dj_level(lvl),
                };
                Some(plan_dj_transition(&out_in, &inc_in, &party_ctx))
            }
            _ => None,
        }
    };
    let pending_intake_jobs = state
        .db
        .get_pending_intake_job_count(&room_id)
        .unwrap_or(0);
    let cache_stats = state
        .cache_manager
        .get_temp_cache_stats(DEFAULT_MAX_TEMP_TRACKS, &state.db)
        .unwrap_or(LocalTempCacheStats {
            track_count: 0,
            max_tracks: DEFAULT_MAX_TEMP_TRACKS,
            total_bytes: 0,
            locked_tracks: 0,
        });
    let sync_overview = state
        .sync_manager
        .get_sync_overview(&state.db)
        .unwrap_or(SyncStatusOverview {
            pending_count: 0,
            in_flight_count: 0,
            synced_count: 0,
            failed_count: 0,
        });

    let active_adjacent_plans = RollingQueueManager::sync_rolling_pairwise_plans(&room_id, &state.db, 2)
        .unwrap_or_default();
    let authoritative_plan = {
        let cur = submissions.iter().find(|s| s.dj_status == "playing" || s.queue_position == Some(0));
        let nxt = next_playable_candidate
            .as_ref()
            .filter(|p| cur.map_or(true, |c| p.submission_id != c.id))
            .and_then(|p| submissions.iter().find(|s| s.id == p.submission_id))
            .or_else(|| {
                submissions
                    .iter()
                    .find(|s| s.queue_position == Some(1) && !s.is_vetoed && cur.map_or(true, |c| s.id != c.id))
            });
        match (cur, nxt) {
            (Some(c), Some(n)) => active_adjacent_plans
                .iter()
                .find(|p| p.from_submission_id == c.id && p.to_submission_id == n.id)
                .cloned()
                .or_else(|| {
                    state
                        .db
                        .get_pairwise_transition_plan(&room_id, &c.id, &n.id)
                        .unwrap_or(None)
                })
                .or_else(|| {
                    active_adjacent_plans
                        .iter()
                        .find(|p| p.from_submission_id == c.id)
                        .cloned()
                })
                .or_else(|| active_adjacent_plans.first().cloned()),
            _ => active_adjacent_plans.first().cloned(),
        }
    };

    let recent_transition_outcomes = state
        .db
        .get_recent_transition_outcomes(&room_id, 12)
        .unwrap_or_default();

    let track_analysis_diagnostics: Vec<TrackAnalysisDiagnostic> = submissions
        .iter()
        .filter(|s| !s.is_vetoed)
        .map(|s| {
            let profile_opt = s
                .song_id
                .as_deref()
                .and_then(|sid| state.db.get_timing_profile_for_song(sid).ok().flatten());
            match profile_opt {
                Some(tp) => {
                    let verified_hooks = tp
                        .hook_candidates
                        .iter()
                        .filter(|c| {
                            (c.is_aligned_hook
                                || matches!(
                                    c.alignment_status,
                                    crate::db::models::TimelineAlignmentStatus::Verified
                                ))
                                && (c.is_musical_hook || c.is_audience_popular)
                                && c.combined_hook_score >= 0.55
                        })
                        .count();
                    TrackAnalysisDiagnostic {
                        submission_id: s.id.clone(),
                        song_id: s.song_id.clone(),
                        title: s.title.clone(),
                        artist: s.artist.clone(),
                        bpm: s.bpm.or(Some(tp.average_bpm)),
                        bpm_confidence: tp.bpm_confidence,
                        beatgrid_confidence: tp.beatgrid_confidence,
                        beatgrid_validation_tier: tp.beatgrid_validation_tier,
                        median_residual_ms: tp.median_residual_ms,
                        p90_residual_ms: tp.p90_residual_ms,
                        drift_stability_score: tp.drift_stability_score,
                        onset_agreement_score: tp.onset_agreement_score,
                        hook_verified: verified_hooks > 0,
                        hook_count: tp.hook_candidates.len(),
                        acquisition_status: s.acquisition_status.clone(),
                        dj_status: s.dj_status.clone(),
                    }
                }
                None => TrackAnalysisDiagnostic {
                    submission_id: s.id.clone(),
                    song_id: s.song_id.clone(),
                    title: s.title.clone(),
                    artist: s.artist.clone(),
                    bpm: s.bpm,
                    bpm_confidence: if s.bpm.is_some() { 0.4 } else { 0.0 },
                    beatgrid_confidence: 0.0,
                    beatgrid_validation_tier: "predicted".to_string(),
                    median_residual_ms: 0.0,
                    p90_residual_ms: 0.0,
                    drift_stability_score: 0.0,
                    onset_agreement_score: 0.0,
                    hook_verified: false,
                    hook_count: 0,
                    acquisition_status: s.acquisition_status.clone(),
                    dj_status: s.dj_status.clone(),
                },
            }
        })
        .collect();

    Ok(Json(HostRoomDashboardResponse {
        room,
        dj_level_name: lvl.display_name().to_string(),
        dj_skill_profile: lvl.skill_profile(),
        exposed_decks: lvl.max_decks(),
        internal_deck_capacity: lvl.internal_deck_capacity(),
        auto_dj_enabled: lvl.supports_auto_dj(),
        lan_reachable: lan_ip.is_some(),
        detected_lan_ip: lan_ip,
        submissions,
        recommendations,
        pending_intake_jobs,
        next_playable_candidate,
        transition_plan,
        authoritative_plan,
        active_adjacent_plans,
        transition_style,
        cache_stats,
        sync_overview,
        recent_transition_outcomes,
        track_analysis_diagnostics,
    }))
}

pub async fn start_local_room(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<LocalPartyRoom>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    if room.status == "closed" {
        return Err((
            StatusCode::BAD_REQUEST,
            "This party room has already been closed. Create a new local party room.".to_string(),
        ));
    }

    let now = chrono::Utc::now().timestamp_millis();
    state
        .db
        .update_local_room_status(&room_id, "live", now)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let updated = state.db.get_local_party_room(&room_id).unwrap().unwrap();
    let _ = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &updated);
    trigger_rolling_pairwise_planner(&state.db, &room_id);
    state.broadcast_event(
        &room_id,
        "room.status_changed",
        false,
        None,
        serde_json::json!({ "status": "live", "started_at": updated.started_at }),
    );
    info!("Local party room '{}' ({}) is now LIVE", updated.party_name, room_id);

    Ok(Json(updated))
}

/// Explicit host closure ONLY. Never auto-expired on inactivity.
/// Invalidates all guest tokens immediately, deletes unlocked temp cache files immediately,
/// and preserves currently locked audio files with a 60-minute expiry fallback until released
/// (or purges all immediately if `force_release_audio` is true after decks stop).
pub async fn close_local_room(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    payload: Option<Json<CloseLocalRoomRequest>>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let force_release = payload
        .and_then(|Json(p)| p.force_release_audio)
        .unwrap_or(false);

    let now = chrono::Utc::now().timestamp_millis();
    state
        .db
        .update_local_room_status(&room_id, "closed", now)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let invalidated_guests = state.db.delete_local_room_guests(&room_id).unwrap_or(0);
    let (purged_cache_files, deferred_locked_files) = if force_release {
        (state.cache_manager.purge_room_cache(&room_id, &state.db).unwrap_or(0), 0)
    } else {
        state
            .cache_manager
            .purge_room_cache_safely(&room_id, &state.db)
            .unwrap_or((0, 0))
    };

    state.broadcast_event(
        &room_id,
        "room.closed",
        false,
        None,
        serde_json::json!({ "status": "closed", "closed_at": now }),
    );

    info!(
        "Explicitly closed local room {}: invalidated {} guests, purged {} cache files, deferred {} in-use locked files",
        room_id, invalidated_guests, purged_cache_files, deferred_locked_files
    );

    Ok(Json(serde_json::json!({
        "room_id": room_id,
        "status": "closed",
        "closed_at": now,
        "invalidated_guests": invalidated_guests,
        "purged_cache_files": purged_cache_files,
        "deferred_locked_files": deferred_locked_files
    })))
}

pub fn seed_room_tracks_internal(
    state: &Arc<LocalHelperState>,
    room: &LocalPartyRoom,
    target_mood_id: &str,
    seed_count: usize,
) -> (usize, usize, bool) {
    let mut candidate_songs = state
        .db
        .get_seed_catalogue_tracks_for_mood(target_mood_id, seed_count.max(600))
        .unwrap_or_default();

    let candidate_dirs = {
        let mut dirs = Vec::new();
        if let Ok(d) = crate::library::resolver_process::discover_resolver_dir() {
            dirs.push(d.join("cache"));
        }
        dirs.push(state.cache_manager.cache_dir().to_path_buf());
        dirs
    };

    let find_cached_audio = |song: &GlobalSongMetadata| -> Option<std::path::PathBuf> {
        for dir in &candidate_dirs {
            if !dir.is_dir() {
                continue;
            }
            let p1 = dir.join(format!("{}.mp3", song.song_id));
            if p1.is_file() && std::fs::metadata(&p1).map(|m| m.len() > 1000).unwrap_or(false) {
                return Some(p1);
            }
            for u in &song.source_urls {
                if let Ok(parsed) = stage_1_validate_and_identify(u) {
                    let p2 = dir.join(format!("{}.mp3", parsed.video_id));
                    if p2.is_file() && std::fs::metadata(&p2).map(|m| m.len() > 1000).unwrap_or(false) {
                        return Some(p2);
                    }
                }
            }
        }
        None
    };

    candidate_songs.sort_by(|a, b| {
        let has_a = find_cached_audio(a).is_some();
        let has_b = find_cached_audio(b).is_some();
        has_b.cmp(&has_a).then_with(|| {
            b.overall_energy
                .partial_cmp(&a.overall_energy)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });

    let existing_subs = state
        .db
        .get_local_room_submissions(&room.room_id)
        .unwrap_or_default();
    let mut existing_vids: std::collections::HashSet<String> = existing_subs
        .iter()
        .map(|s| s.provider_video_id.clone())
        .collect();
    let mut existing_song_ids: std::collections::HashSet<String> = existing_subs
        .iter()
        .filter_map(|s| s.song_id.clone())
        .collect();

    let now = chrono::Utc::now().timestamp_millis();
    let mut newly_seeded = 0;
    let mut cached_count = 0;
    let mut needs_intake_worker = false;

    for (idx, mut song) in candidate_songs.into_iter().enumerate() {
        if newly_seeded >= seed_count {
            break;
        }
        if existing_song_ids.contains(&song.song_id) || existing_vids.contains(&song.song_id) {
            continue;
        }

        let sub_id = format!(
            "sub_seed_{}_{}",
            &room.room_id[..10.min(room.room_id.len())],
            &song.song_id
        );
        existing_song_ids.insert(song.song_id.clone());
        let source_url = song.source_urls.first().cloned().unwrap_or_else(|| {
            format!("https://www.youtube.com/watch?v={}", song.song_id)
        });
        let parsed_url_opt = stage_1_validate_and_identify(&source_url).ok();
        if let Some(ref parsed) = parsed_url_opt {
            if !existing_vids.insert(parsed.video_id.clone()) {
                continue;
            }
        }

        let existing_audio_opt = find_cached_audio(&song);
        // Use DB as song-list only for pending tracks, and compute current-version metadata locally for cached audio.
        if let Some(ref src_audio) = existing_audio_opt {
            if !metadata_has_validated_beatgrid(&song) {
                if let Ok(analysis) = stage_5_local_audio_analysis(src_audio, &song.song_id) {
                    apply_local_analysis_to_metadata(&mut song, &analysis);
                    let source_pair = parsed_url_opt.as_ref().map(|p| {
                        (
                            p.canonical_url.as_str(),
                            p.provider.as_str(),
                            p.video_id.as_str(),
                        )
                    });
                    let _ = state.db.upsert_global_song_metadata(&song, source_pair);
                } else {
                    strip_to_song_list_only(&mut song);
                }
            }
        } else {
            strip_to_song_list_only(&mut song);
        }
        let (priority_tier, is_locked) = match idx {
            0 => (crate::library::cache::CACHE_PRIORITY_PLAYING, true),
            1 | 2 => (crate::library::cache::CACHE_PRIORITY_NEXT_DECK, true),
            _ => (crate::library::cache::CACHE_PRIORITY_UPCOMING, false),
        };
        let (acq_status, acq_note, local_cache_path, cache_id, lifecycle_stage) = if let Some(ref src_audio) = existing_audio_opt {
            let target_name = format!(
                "room_{}_{}.mp3",
                &room.room_id[..10.min(room.room_id.len())],
                &song.song_id
            );
            let dest_path = state.cache_manager.cache_dir().join(&target_name);
            let _ = std::fs::copy(src_audio, &dest_path);
            let cap = (room.target_cache_capacity as usize).max(crate::library::cache::DEFAULT_MAX_TEMP_TRACKS);
            if let Ok(entry) = stage_4_cache_temporary_audio_with_priority(
                &state.cache_manager,
                &room.room_id,
                Some(&sub_id),
                &song.song_id,
                &dest_path,
                priority_tier,
                is_locked,
                cap,
                &state.db,
            ) {
                cached_count += 1;
                (
                    "cached_authorized".to_string(),
                    Some("Pre-analyzed & cached starter track ready to play immediately".to_string()),
                    Some(entry.file_path),
                    Some(entry.id),
                    "cached".to_string(),
                )
            } else {
                (
                    "awaiting_authorized_audio".to_string(),
                    Some("Catalogue metadata ready; queued for audio acquisition".to_string()),
                    None,
                    None,
                    "acquisition_pending".to_string(),
                )
            }
        } else {
            (
                "awaiting_authorized_audio".to_string(),
                Some("Catalogue metadata ready; queued for audio acquisition".to_string()),
                None,
                None,
                "acquisition_pending".to_string(),
            )
        };

        let real_vid = crate::library::youtube::parse_youtube_url(&source_url)
            .ok()
            .map(|p| p.video_id)
            .or_else(|| {
                song.source_urls.iter().find_map(|u| {
                    crate::library::youtube::parse_youtube_url(u).ok().map(|p| p.video_id)
                })
            });

        let thumbnail_url = real_vid.as_ref().map(|vid| {
            format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", vid)
        });

        let sub = LocalRoomSubmission {
            id: sub_id.clone(),
            room_id: room.room_id.clone(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host_auto_seed".to_string(),
            submitted_by_name: "Host (Catalogue Starter)".to_string(),
            provider: "youtube".to_string(),
            source_url: source_url.clone(),
            provider_video_id: real_vid.clone().unwrap_or_else(|| song.song_id.clone()),
            song_id: Some(song.song_id.clone()),
            title: song.title.clone(),
            artist: song.artist.clone(),
            version_tag: song.version_tag.clone(),
            thumbnail_url,
            duration_ms: if song.duration_ms > 0 { Some(song.duration_ms) } else { None },
            bpm: song.original_bpm,
            half_time_bpm: song.half_time_bpm,
            double_time_bpm: song.double_time_bpm,
            musical_key: song.musical_key.clone(),
            camelot_key: song.camelot_key.clone(),
            overall_energy: song.overall_energy,
            danceability: song.danceability,
            genre_tags_json: serde_json::to_string(&song.genre_tags).unwrap_or_else(|_| "[]".to_string()),
            mood_tags_json: serde_json::to_string(&song.mood_tags).unwrap_or_else(|_| "[]".to_string()),
            metadata_source: "catalogue_starter_seed".to_string(),
            acquisition_status: acq_status,
            acquisition_note: acq_note,
            dj_status: "queued_for_dj".to_string(),
            dj_score: 0.0,
            local_cache_path,
            cache_id,
            lifecycle_stage,
            queue_position: Some(idx as i32),
            is_opening_sequence: idx < 3,
            is_protected: idx < 3,
            is_vetoed: false,
            vetoed_at: None,
            meaningful_exposure_sec: 0.0,
            hook_exposure_sec: 0.0,
            listening_seconds: 0.0,
            active_deck_id: None,
            cache_lock_count: if idx < 3 { 1 } else { 0 },
            created_at: now,
            updated_at: now,
        };

        let is_cached = sub.acquisition_status == "cached_authorized";
        if state.db.insert_local_room_submission(&sub).is_ok() {
            newly_seeded += 1;
            if !is_cached {
                let job = SubmissionIntakeJob {
                    id: format!("job_seed_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]),
                    room_id: room.room_id.clone(),
                    submission_id: sub.id.clone(),
                    raw_url: sub.source_url.clone(),
                    authorized_stream_json: None,
                    status: "received".to_string(),
                    attempts: 0,
                    last_error: None,
                    created_at: now,
                    updated_at: now,
                };
                let _ = state.db.enqueue_submission_intake_job(&job);
                needs_intake_worker = true;
            }
        }
    }

    // Reconcile rolling queue and run Priority 1->2 pairwise planning + async Priority 3 lookahead
    let refreshed_room = state
        .db
        .get_local_party_room(&room.room_id)
        .ok()
        .flatten()
        .unwrap_or_else(|| room.clone());
    let _ = RollingQueueManager::reconcile_rolling_queue(&room.room_id, &state.db, &refreshed_room);
    let _ = RollingQueueManager::sync_rolling_pairwise_plans(
        &room.room_id,
        &state.db,
        DEFAULT_ROLLING_LOOKAHEAD_PAIRS,
    );

    (newly_seeded, cached_count, needs_intake_worker)
}

/// Auto-seeds pre-analyzed tracks from `global_song_catalogue` matching the room's mood
/// so the host console and DJ recommendations are instantly populated without starting blank.
pub async fn seed_local_room(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<SeedLocalRoomRequest>,
) -> Result<Json<SeedLocalRoomResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let target_mood_id = req.mood_id.unwrap_or_else(|| room.primary_mood_id.clone());
    let seed_count = req.count.unwrap_or(5).clamp(1, 45);

    let (newly_seeded, _cached, needs_intake_worker) =
        seed_room_tracks_internal(&state, &room, &target_mood_id, seed_count);

    if needs_intake_worker {
        state.intake_notify.notify_one();
    }

    let (_, next_playable_candidate, transition_style, recommendations) =
        evaluate_and_find_next_playable(&room, &state.db);
    let all_submissions = state
        .db
        .get_local_room_submissions(&room_id)
        .unwrap_or_default();

    state.broadcast_event(
        &room_id,
        "dj.pool_seeded",
        true,
        None,
        serde_json::json!({
            "seeded_count": newly_seeded,
            "total_submissions": all_submissions.len(),
            "recommendations_count": recommendations.len(),
        }),
    );

    Ok(Json(SeedLocalRoomResponse {
        seeded_count: newly_seeded,
        submissions: all_submissions,
        recommendations,
        next_playable_candidate,
        transition_style,
    }))
}

/// Dynamic playback readiness query: returns real verified physical audio file readiness,
/// candidate targets, and staged tracks for Deck A and Deck B.
pub async fn get_room_readiness(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<RoomReadinessResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    let (rec_target, reserve_target, total_target) = match room.party_size.as_str() {
        "6-25" => (20, 15, 35),
        "26-50" => (30, 15, 45),
        _ => (10, 15, 25),
    };

    let submissions = state
        .db
        .get_local_room_submissions(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let cached_submissions: Vec<&LocalRoomSubmission> = submissions
        .iter()
        .filter(|s| s.acquisition_status == "cached_authorized" && (s.cache_id.is_some() || s.local_cache_path.is_some()))
        .collect();

    let unplayed_cached: Vec<&LocalRoomSubmission> = cached_submissions
        .iter()
        .filter(|s| matches!(s.dj_status.as_str(), "queued_for_dj" | "prepared"))
        .cloned()
        .collect();

    let pending_acquisition_count = submissions
        .iter()
        .filter(|s| s.acquisition_status == "awaiting_authorized_audio" || s.acquisition_status == "pending" || s.acquisition_status == "received")
        .count();

    // Identify opening sequence candidates (slots 0, 1, 2)
    let opening_subs: Vec<&LocalRoomSubmission> = {
        let mut list: Vec<&LocalRoomSubmission> = submissions
            .iter()
            .filter(|s| s.is_opening_sequence && !s.is_vetoed)
            .collect();
        if list.is_empty() {
            list = unplayed_cached.iter().take(3).copied().collect();
        }
        list
    };

    // Stage 1 & 2: Verify physical audio file existence and non-empty byte count on disk
    let mut verified_files_count = 0;
    let mut verified_dsp_count = 0;
    let mut total_opening_sec = 0.0;

    for sub in &opening_subs {
        if submission_has_verified_audio(sub, &state.db) {
            verified_files_count += 1;
        }
        if sub.bpm.is_some() && sub.duration_ms.unwrap_or(0) > 0 {
            verified_dsp_count += 1;
            total_opening_sec += (sub.duration_ms.unwrap_or(0) as f64) / 1000.0;
        }
    }

    // Stage 3 & 4: Check actual executable pairwise transition plans between opening tracks
    // Separating verified beatmix pairs from safe fallback handover pairs.
    let mut opening_top3: Vec<&LocalRoomSubmission> = opening_subs.iter().copied().collect();
    opening_top3.sort_by_key(|s| s.queue_position.unwrap_or(i32::MAX));
    opening_top3.truncate(3);
    let required_pairs = opening_top3.len().saturating_sub(1);
    let mut executable_pairs_count = 0usize;
    let mut beatmix_verified_pairs_count = 0usize;

    for w in opening_top3.windows(2) {
        if let Ok(Some(plan)) = state.db.get_pairwise_transition_plan(&room_id, &w[0].id, &w[1].id) {
            let pair_exec = plan.transition_executable
                && matches!(plan.status.as_str(), "verified" | "fallback_required");
            let pair_beatmix =
                pair_exec && plan.beatmix_ready && plan.status == "verified" && plan.is_safe_beatmix;
            if pair_exec {
                executable_pairs_count += 1;
            }
            if pair_beatmix {
                beatmix_verified_pairs_count += 1;
            }
        }
    }

    // Real mathematical progress calculation across genuine preparation stages (zero inflation):
    // - Candidate selection (target 3): 20%
    // - Physical file presence & integrity (target 3): 25%
    // - DSP analysis (BPM, key, beatgrid) (target 3): 25%
    // - Executable pairwise transition plans (target 2 adjacent pairs): 15%
    // - Planned playable content check (approx 5-6 min content or verified buffer): 15%
    let selection_pct = ((opening_subs.len().min(3) as f64) / 3.0) * 20.0;
    let files_pct = ((verified_files_count.min(3) as f64) / 3.0) * 25.0;
    let dsp_pct = ((verified_dsp_count.min(3) as f64) / 3.0) * 25.0;
    let transition_pct = if required_pairs == 0 {
        0.0
    } else {
        ((executable_pairs_count.min(2) as f64) / 2.0) * 15.0
    };
    let duration_pct = if total_opening_sec >= 300.0 || (opening_subs.len() >= 3 && verified_files_count >= 3) {
        15.0
    } else if total_opening_sec > 0.0 {
        ((total_opening_sec / 300.0).min(1.0)) * 15.0
    } else {
        0.0
    };

    let real_progress_pct = (selection_pct + files_pct + dsp_pct + transition_pct + duration_pct).round().min(100.0) as u32;

    let audio_files_verified = verified_files_count >= opening_subs.len().max(1);
    let dsp_analysis_verified = verified_dsp_count >= opening_subs.len().max(1);
    let beatmix_ready = required_pairs > 0 && beatmix_verified_pairs_count >= required_pairs;
    let fallback_ready = required_pairs > 0 && executable_pairs_count >= required_pairs;
    let transition_executable = beatmix_ready || fallback_ready;
    let transition_plans_verified = transition_executable;

    let real_stage_label = if opening_subs.len() < 3 && real_progress_pct < 20 {
        "Selecting Opening Sequence Candidates...".to_string()
    } else if !audio_files_verified {
        format!("Acquiring & Verifying Physical Audio Buffers ({} of 3 verified)...", verified_files_count)
    } else if !dsp_analysis_verified {
        "Verifying DSP Analysis, BPM, Musical Key & Downbeats...".to_string()
    } else if !transition_executable {
        "Computing Pairwise Transition Plans & Safe Fallbacks...".to_string()
    } else if real_progress_pct < 100 {
        format!("Preparing Opening Set Buffers ({:.0}s planned playable content)...", total_opening_sec)
    } else if beatmix_ready {
        "Opening Set Verified (Beatmix Ready) & Playback Engine Ready!".to_string()
    } else {
        "Opening Set Ready (Safe Fallback Handover Plans Active)".to_string()
    };

    let opening_set_ready =
        verified_files_count >= 1 && verified_dsp_count >= 1 && transition_executable && real_progress_pct >= 75;
    let next_deck_ready = verified_files_count >= 2 && verified_dsp_count >= 2;

    let first_playable = unplayed_cached.first().map(|s| PlayableCandidateSummary {
        submission_id: s.id.clone(),
        title: s.title.clone(),
        artist: s.artist.clone(),
        cache_id: s.cache_id.clone(),
        duration_ms: s.duration_ms,
        bpm: s.bpm,
        camelot_key: s.camelot_key.clone(),
    });

    let second_playable = unplayed_cached.get(1).map(|s| PlayableCandidateSummary {
        submission_id: s.id.clone(),
        title: s.title.clone(),
        artist: s.artist.clone(),
        cache_id: s.cache_id.clone(),
        duration_ms: s.duration_ms,
        bpm: s.bpm,
        camelot_key: s.camelot_key.clone(),
    });

    Ok(Json(RoomReadinessResponse {
        room_id: room.room_id,
        status: room.status,
        party_size: room.party_size,
        attendee_count: room.attendee_count,
        recommendations_target: rec_target,
        reserve_target,
        total_target,
        cached_count: cached_submissions.len(),
        unplayed_cached_count: unplayed_cached.len(),
        pending_acquisition_count,
        opening_set_ready,
        next_deck_ready,
        opening_sequence_count: opening_subs.len(),
        opening_duration_sec: total_opening_sec,
        audio_files_verified,
        dsp_analysis_verified,
        transition_plans_verified,
        beatmix_ready,
        fallback_ready,
        transition_executable,
        real_progress_pct,
        real_stage_label,
        candidate_pool_size: submissions.len(),
        first_playable_candidate: first_playable,
        second_playable_candidate: second_playable,
    }))
}

/// Background scheduler inspection endpoint: returns current capacity, reserve thresholds, and replenishment state.
pub async fn get_room_scheduler_status(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<SchedulerStatusResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    let unplayed = state.db.get_unplayed_cached_count(&room_id).unwrap_or(0);
    let target_cap = room.target_cache_capacity as usize;
    let reserve_threshold = 10;
    let needs_replenishment = unplayed < reserve_threshold;

    Ok(Json(SchedulerStatusResponse {
        room_id: room.room_id,
        active: room.status != "closed",
        unplayed_cached_count: unplayed,
        target_capacity: target_cap,
        reserve_threshold,
        needs_replenishment,
        last_checked_at: chrono::Utc::now().timestamp_millis(),
    }))
}

/// Autonomous background scheduler that continuously ensures the reserve audio pool has at least 10 unplayed cached tracks.
pub fn start_replenishment_scheduler(state: Arc<LocalHelperState>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        info!("Autonomous continuous replenishment scheduler started (interval: 10s).");
        loop {
            tokio::time::sleep(tokio::time::Duration::from_secs(10)).await;
            if let Ok(rooms) = state.db.get_active_local_rooms() {
                // Only replenish the single most recent LIVE room so abandoned setup/older rooms never thrash cache caps.
                if let Some(room) = rooms
                    .into_iter()
                    .filter(|r| r.status == "live")
                    .max_by_key(|r| r.created_at)
                {
                    let unplayed = state.db.get_unplayed_cached_count(&room.room_id).unwrap_or(0);
                    let reserve_threshold = 10;
                    if unplayed < reserve_threshold {
                        let (seeded, cached, needs_worker) = seed_room_tracks_internal(
                            &state,
                            &room,
                            &room.primary_mood_id,
                            5,
                        );
                        if needs_worker {
                            state.intake_notify.notify_one();
                        }
                        if seeded > 0 {
                            info!(
                                "Room {} reserve replenished (unplayed={}, seeded={}, cached={})",
                                room.room_id, unplayed, seeded, cached
                            );
                            state.broadcast_event(
                                &room.room_id,
                                "dj.pool_replenished",
                                true,
                                None,
                                serde_json::json!({
                                    "room_id": room.room_id,
                                    "seeded_count": seeded,
                                    "cached_count": cached,
                                    "unplayed_cached_count": unplayed + cached,
                                }),
                            );
                        }
                    }
                }
            }
        }
    })
}

/// Host-only post-playback release endpoint: unlocks and purges any deferred temp cache files
/// once the Web Audio engine has cleanly faded out and stopped all decks.
pub async fn release_room_cache(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let purged = state
        .cache_manager
        .purge_room_cache(&room_id, &state.db)
        .unwrap_or(0);

    Ok(Json(serde_json::json!({
        "room_id": room_id,
        "purged_cache_files": purged
    })))
}

pub async fn update_local_room_config(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<UpdateLocalRoomConfigRequest>,
) -> Result<Json<LocalPartyRoom>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let new_level = req.dj_level.unwrap_or(room.dj_level).clamp(1, 4);
    let new_mood = req.primary_mood_id.unwrap_or(room.primary_mood_id);
    if get_mood_preset(&new_mood).is_none() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Unsupported mood preset '{}'.", new_mood),
        ));
    }
    let new_secondary = req.secondary_mood_id.or(room.secondary_mood_id);

    state
        .db
        .update_local_room_config(&room_id, new_level, &new_mood, new_secondary.as_deref())
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let _ = state.db.increment_room_queue_revision(&room_id);
    let updated = state.db.get_local_party_room(&room_id).unwrap().unwrap();
    let _ = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &updated);
    trigger_rolling_pairwise_planner(&state.db, &room_id);

    state.broadcast_event(
        &room_id,
        "room.config_updated",
        true,
        None,
        serde_json::json!({
            "dj_level": updated.dj_level,
            "primary_mood_id": updated.primary_mood_id,
            "secondary_mood_id": updated.secondary_mood_id
        }),
    );

    Ok(Json(updated))
}

/// Host-Authenticated Local Temporary Cache Audio Streaming Route:
/// `GET /api/local/rooms/:room_id/cache/:cache_id/stream`
///
/// Security guarantees:
/// - Strictly host-only (guests get 403, unauthenticated get 401).
/// - Validates room ownership (`entry.room_id == room_id`).
/// - Canonicalizes path and strictly rejects any path traversal outside `cache_dir`.
/// - Safely handles missing, expired (410 Gone), or deleted entries.
/// - Supports HTTP Byte-Range requests (`206 Partial Content` + `Accept-Ranges: bytes`).
pub async fn stream_local_cached_audio(
    State(state): State<Arc<LocalHelperState>>,
    Path((room_id, cache_id)): Path<(String, String)>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Response<Body>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let entry = state
        .db
        .get_local_temp_cache_entry(&cache_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Cached audio entry not found.".to_string()))?;

    // Strict room ownership check (prevents cross-room cache leaks)
    if entry.room_id != room_id {
        return Err((
            StatusCode::NOT_FOUND,
            "Cached audio entry does not belong to this room.".to_string(),
        ));
    }

    // Expiry check
    let now = chrono::Utc::now().timestamp_millis();
    if entry.expires_at <= now {
        return Err((
            StatusCode::GONE,
            "Cached audio entry has expired and is no longer available.".to_string(),
        ));
    }

    // Strict canonical path traversal check (never serve arbitrary filesystem paths)
    let canonical_cache_dir = std::fs::canonicalize(state.cache_manager.cache_dir()).map_err(|_| {
        (StatusCode::INTERNAL_SERVER_ERROR, "Cache storage directory unavailable.".to_string())
    })?;
    let target_path = FsPath::new(&entry.file_path);
    if !target_path.exists() {
        return Err((
            StatusCode::NOT_FOUND,
            "Cached audio file is missing from temporary storage.".to_string(),
        ));
    }
    let canonical_file = std::fs::canonicalize(target_path).map_err(|_| {
        (StatusCode::NOT_FOUND, "Cached audio file is inaccessible.".to_string())
    })?;
    if !canonical_file.starts_with(&canonical_cache_dir) {
        warn!("Blocked cache path traversal attempt for cache_id '{}'", cache_id);
        return Err((
            StatusCode::FORBIDDEN,
            "Access denied: cache path escapes managed temporary storage.".to_string(),
        ));
    }

    // Read file bytes (bounded by decoded/downloaded authorized audio limit)
    let file_bytes = tokio::fs::read(&canonical_file).await.map_err(|_| {
        (StatusCode::NOT_FOUND, "Could not read cached audio file.".to_string())
    })?;
    let total_len = file_bytes.len();
    if total_len == 0 {
        return Err((
            StatusCode::NOT_FOUND,
            "Cached audio file is empty.".to_string(),
        ));
    }

    let content_type = detect_audio_mime_type(&canonical_file, &file_bytes);

    // Optional HTTP Byte-Range support (`Range: bytes=start-end`)
    if let Some(range_val) = headers.get(RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_single_byte_range(range_val, total_len) {
            let slice = file_bytes[start..=end].to_vec();
            let resp = Response::builder()
                .status(StatusCode::PARTIAL_CONTENT)
                .header(CONTENT_TYPE, content_type)
                .header(ACCEPT_RANGES, "bytes")
                .header(CONTENT_LENGTH, slice.len().to_string())
                .header(
                    CONTENT_RANGE,
                    format!("bytes {}-{}/{}", start, end, total_len),
                )
                .body(Body::from(slice))
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            return Ok(resp);
        } else {
            let resp = Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(CONTENT_RANGE, format!("bytes */{}", total_len))
                .body(Body::empty())
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            return Ok(resp);
        }
    }

    let resp = Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, content_type)
        .header(ACCEPT_RANGES, "bytes")
        .header(CONTENT_LENGTH, total_len.to_string())
        .body(Body::from(file_bytes))
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(resp)
}

fn detect_audio_mime_type(path: &FsPath, bytes: &[u8]) -> &'static str {
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        return "audio/wav";
    }
    if bytes.len() >= 4 && &bytes[0..4] == b"fLaC" {
        return "audio/flac";
    }
    if bytes.len() >= 4 && &bytes[0..4] == b"OggS" {
        return "audio/ogg";
    }
    if (bytes.len() >= 3 && &bytes[0..3] == b"ID3")
        || (bytes.len() >= 2 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0)
    {
        return "audio/mpeg";
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("wav") => "audio/wav",
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("ogg") => "audio/ogg",
        Some("m4a") | Some("aac") => "audio/mp4",
        _ => "application/octet-stream",
    }
}

fn parse_single_byte_range(header: &str, total_len: usize) -> Option<(usize, usize)> {
    let spec = header.trim().strip_prefix("bytes=")?;
    let first = spec.split(',').next()?.trim();
    let (start_s, end_s) = first.split_once('-')?;

    if start_s.is_empty() {
        // Suffix range: bytes=-N
        let suffix: usize = end_s.parse().ok()?;
        if suffix == 0 || total_len == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }

    let start: usize = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        let parsed_end: usize = end_s.parse().ok()?;
        parsed_end.min(total_len - 1)
    };

    if start > end {
        return None;
    }
    Some((start, end))
}

/// Host-Only Playback Lifecycle Sync Route:
/// Synchronizes actual Web Audio deck events (`prepared`, `playing`, `played`, `decode_failed`)
/// with cache lock priorities (protecting active audio from eviction/deletion) and advances the DJ selector.
pub async fn record_dj_playback_event(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<PlaybackEventRequest>,
) -> Result<Json<PlaybackEventResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let (next_dj_status, cache_tier, cache_locked) = match req.event.as_str() {
        "prepared" => ("prepared", CACHE_PRIORITY_NEXT_DECK, true),
        "playing" => ("playing", CACHE_PRIORITY_PLAYING, true),
        "played" => ("played", CACHE_PRIORITY_EVICTABLE, false),
        "decode_failed" => ("skipped_unplayable", CACHE_PRIORITY_EVICTABLE, false),
        other => {
            return Err((
                StatusCode::BAD_REQUEST,
                format!("Unknown playback event '{}'", other),
            ));
        }
    };

    let subs = state.db.get_local_room_submissions(&room_id).unwrap_or_default();
    let target_sub = subs
        .iter()
        .find(|s| s.id == req.submission_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Submission not found in room.".to_string()))?;

    state
        .db
        .update_submission_dj_state(&req.submission_id, next_dj_status, target_sub.dj_score)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if let (Some(l_sec), Some(h_sec)) = (req.listening_seconds, req.hook_exposure_sec) {
        let meaningful = req.meaningful_exposure_sec.unwrap_or(l_sec);
        let _ = state.db.update_submission_exposure(
            &req.submission_id,
            l_sec,
            meaningful,
            h_sec,
            req.deck_id.map(|d| d as i32),
        );
    }

    if req.event == "played" {
        if let Some(l_sec) = req.listening_seconds {
            if l_sec < 12.0 {
                let _ = state.db.apply_bounded_adaptation(
                    &room_id,
                    "energy_bias",
                    "energy_bias",
                    0.0,
                    -0.05,
                    -0.15,
                    0.15,
                    "early_skip",
                    &format!("Early skip at {:.1}s (< 12s) on track '{}'", l_sec, target_sub.title),
                );
                let _ = state.db.apply_bounded_adaptation(
                    &room_id,
                    "tempo_bias",
                    "tempo_bias",
                    0.0,
                    -2.0,
                    -10.0,
                    10.0,
                    "early_skip",
                    &format!("Early skip at {:.1}s (< 12s): decreased tempo bias", l_sec),
                );
            } else if l_sec >= 60.0 {
                let _ = state.db.apply_bounded_adaptation(
                    &room_id,
                    "energy_bias",
                    "energy_bias",
                    0.0,
                    0.02,
                    -0.15,
                    0.15,
                    "completion",
                    &format!("High exposure ({:.1}s) completed on track '{}'", l_sec, target_sub.title),
                );
            }
        }
    }

    if let Ok(Some(cache_entry)) = state
        .db
        .get_temp_cache_entry_by_submission(&room_id, &req.submission_id)
    {
        let _ = state.cache_manager.set_temp_track_priority(
            &cache_entry.id,
            cache_tier,
            cache_locked,
            &state.db,
        );
    }

    // Rolling Queue reconciliation & automatic queue progression BEFORE selecting next_playable_candidate
    // so protected Slot 1 matches the authoritative A->B pairwise transition plan:
    let rolling_snapshot = if req.event == "played" {
        RollingQueueManager::advance_on_playback_end(&room_id, &req.submission_id, &state.db).ok()
    } else {
        if req.event == "decode_failed" {
            let _ = state.db.increment_room_queue_revision(&room_id);
        }
        let latest_room = state
            .db
            .get_local_party_room(&room_id)
            .ok()
            .flatten()
            .unwrap_or_else(|| room.clone());
        let snap = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &latest_room).ok();
        trigger_rolling_pairwise_planner(&state.db, &room_id);
        snap
    };

    let eval_room = state
        .db
        .get_local_party_room(&room_id)
        .ok()
        .flatten()
        .unwrap_or(room);

    // Re-evaluate remaining playable candidates (excluding restricted & already-played tracks)
    let (_, next_playable_candidate, transition_style, recommendations) =
        evaluate_and_find_next_playable(&eval_room, &state.db);

    // Notify host WebSocket (and if this submission belonged to a guest, notify ONLY that guest!)
    let guest_target = if target_sub.submitted_by_type == "guest" {
        Some(target_sub.submitted_by_id.clone())
    } else {
        None
    };
    state.broadcast_event(
        &room_id,
        "dj.playback_updated",
        guest_target.is_none(),
        guest_target,
        serde_json::json!({
            "submission_id": req.submission_id,
            "dj_status": next_dj_status,
            "deck_id": req.deck_id,
            "error_detail": req.error_detail
        }),
    );

    if let Some(ref snapshot) = rolling_snapshot {
        state.broadcast_event(
            &room_id,
            "dj.rolling_queue_updated",
            true,
            None,
            serde_json::to_value(snapshot).unwrap_or_default(),
        );
    }

    Ok(Json(PlaybackEventResponse {
        submission_id: req.submission_id,
        dj_status: next_dj_status.to_string(),
        cache_locked,
        next_playable_candidate,
        recommendations,
        transition_style,
    }))
}

#[derive(Debug, Serialize, Deserialize)]
pub struct VetoSubmissionResponse {
    pub success: bool,
    pub message: String,
    pub rolling_queue: Option<RollingQueueSnapshot>,
}

pub async fn veto_room_submission(
    State(state): State<Arc<LocalHelperState>>,
    Path((room_id, sub_id)): Path<(String, String)>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<VetoSubmissionResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    match state.db.veto_submission(&room_id, &sub_id) {
        Ok(Ok(())) => {
            let _ = state.db.apply_bounded_adaptation(
                &room_id,
                "energy_bias",
                "energy_bias",
                0.0,
                -0.02,
                -0.15,
                0.15,
                "host_veto",
                &format!("Host vetoed mutable track '{}'", sub_id),
            );

            let _ = state.db.increment_room_queue_revision(&room_id);
            let latest_room = state
                .db
                .get_local_party_room(&room_id)
                .ok()
                .flatten()
                .unwrap_or(room);
            let snapshot = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &latest_room)
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            trigger_rolling_pairwise_planner(&state.db, &room_id);

            state.broadcast_event(
                &room_id,
                "dj.rolling_queue_updated",
                true,
                None,
                serde_json::to_value(&snapshot).unwrap_or_default(),
            );

            Ok(Json(VetoSubmissionResponse {
                success: true,
                message: "Recommendation vetoed for current party. Mutable queue re-optimised.".to_string(),
                rolling_queue: Some(snapshot),
            }))
        }
        Ok(Err(reason)) => Err((StatusCode::FORBIDDEN, reason)),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e.to_string())),
    }
}

pub async fn get_rolling_queue_handler(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<RollingQueueSnapshot>, (StatusCode, String)> {
    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Party room not found.".to_string()))?;
    // NOTE: this GET is STATE-CHANGING (it reconciles the queue and persists Rust plans), so it needs the same
    // protection as any host write.
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;
    verify_host_token(&headers, &room)?;

    let snapshot = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &room)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(snapshot))
}

/// Browser-originated plans are ADVISORY ONLY. Rust is the single approver of pairwise transition plans (see
/// `RollingQueueManager::sync_rolling_pairwise_plans`); this endpoint validates the claim against Rust's own state and
/// then returns the approved plan. It NEVER persists the caller's plan: a persisted record would be indistinguishable
/// from an engine plan (no provenance column) and Rust's reuse logic would adopt it for execution.
pub async fn save_or_get_transition_plan(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(plan): Json<PairwiseTransitionPlanRecord>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;
    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;
    verify_host_token(&headers, &room)?;

    let subs = state
        .db
        .get_local_room_submissions(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let from_sub = subs
        .iter()
        .find(|s| s.id == plan.from_submission_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Unknown from_submission_id for this room.".to_string()))?;
    let to_sub = subs
        .iter()
        .find(|s| s.id == plan.to_submission_id)
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Unknown to_submission_id for this room.".to_string()))?;

    let current_revision = room.queue_revision.max(1);
    if plan.queue_revision != 0 && plan.queue_revision != current_revision {
        return Err((
            StatusCode::CONFLICT,
            format!("Stale or future queue_revision {} (current {}).", plan.queue_revision, current_revision),
        ));
    }

    let identity = |s: &LocalRoomSubmission| {
        let tp = s.song_id.as_deref().and_then(|sid| state.db.get_timing_profile_for_song(sid).ok()).flatten();
        let ver = s.song_id.as_deref().map(|sid| state.db.get_song_analysis_version(sid)).unwrap_or(0);
        (compute_track_audio_fingerprint(s, tp.as_ref()), ver)
    };
    let (from_fp, from_ver) = identity(from_sub);
    let (to_fp, to_ver) = identity(to_sub);
    if (!plan.from_audio_fingerprint.is_empty() && plan.from_audio_fingerprint != from_fp)
        || (!plan.to_audio_fingerprint.is_empty() && plan.to_audio_fingerprint != to_fp)
    {
        return Err((StatusCode::UNPROCESSABLE_ENTITY, "Audio fingerprint does not match the current track analysis.".to_string()));
    }
    if (plan.from_analysis_version != 0 && plan.from_analysis_version != from_ver)
        || (plan.to_analysis_version != 0 && plan.to_analysis_version != to_ver)
    {
        return Err((StatusCode::UNPROCESSABLE_ENTITY, "Analysis version does not match the current track analysis.".to_string()));
    }

    // Validated, but still advisory: report Rust's approved plan (if any) and persist nothing.
    match state.db.get_pairwise_transition_plan(&room_id, &from_sub.id, &to_sub.id) {
        Ok(Some(approved)) => Ok(Json(serde_json::json!({
            "success": true, "persisted": false, "authoritative": true, "plan_id": approved.id, "status": approved.status,
            "beatmix_ready": approved.beatmix_ready, "fallback_ready": approved.fallback_ready,
            "transition_executable": approved.transition_executable, "queue_revision": approved.queue_revision
        }))),
        _ => Ok(Json(serde_json::json!({
            "success": true, "persisted": false, "authoritative": false, "plan_id": plan.id, "status": "advisory_not_persisted",
            "beatmix_ready": false, "fallback_ready": false, "transition_executable": false, "queue_revision": current_revision
        }))),
    }
}

/// Range/charset checks for client-reported execution outcomes (what ACTUALLY happened). Techniques become adaptation
/// keys, so they are restricted to a short snake_case id; numeric fields must be finite and plausible.
fn validate_outcome_values(o: &TransitionOutcomeRecord) -> Result<(), String> {
    let technique_ok = |t: &str| !t.is_empty() && t.len() <= 64 && t.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if !technique_ok(&o.planned_technique) || !technique_ok(&o.actual_technique) {
        return Err("Technique ids must be 1-64 chars of [a-z0-9_].".to_string());
    }
    let in_range = |v: f64, lo: f64, hi: f64| v.is_finite() && v >= lo && v <= hi;
    let opt_in_range = |v: Option<f64>, lo: f64, hi: f64| v.map_or(true, |x| in_range(x, lo, hi));
    if !in_range(o.planned_duration_sec, 0.0, 3600.0)
        || !in_range(o.actual_duration_sec, 0.0, 3600.0)
        || !opt_in_range(o.planned_execution_sec, 0.0, 100_000.0)
        || !opt_in_range(o.actual_execution_sec, 0.0, 100_000.0)
        || !opt_in_range(o.timing_deviation_ms, -600_000.0, 600_000.0)
    {
        return Err("Outcome duration/timing values are out of range.".to_string());
    }
    Ok(())
}

pub async fn record_transition_outcome_handler(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(mut outcome): Json<TransitionOutcomeRecord>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;
    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;
    verify_host_token(&headers, &room)?; // plans/outcomes are host-owned state; never accept anonymous writes
    // An outcome may only describe THIS room (previously a body room_id was trusted, allowing cross-room attribution).
    if !outcome.room_id.is_empty() && outcome.room_id != room_id {
        return Err((StatusCode::UNPROCESSABLE_ENTITY, "Outcome room_id does not match the room in the URL.".to_string()));
    }
    outcome.room_id = room_id.clone();
    validate_outcome_values(&outcome).map_err(|m| (StatusCode::UNPROCESSABLE_ENTITY, m))?;
    let subs = state
        .db
        .get_local_room_submissions(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    for sid in [&outcome.from_submission_id, &outcome.to_submission_id] {
        if !subs.iter().any(|s| &s.id == sid) {
            return Err((StatusCode::NOT_FOUND, "Outcome references a submission that is not in this room.".to_string()));
        }
    }
    // Idempotent: first write wins. A repeated id must not re-record or re-apply the adaptation.
    if state.db.transition_outcome_exists(&outcome.id).unwrap_or(false) {
        return Ok(Json(serde_json::json!({ "success": true, "outcome_id": outcome.id, "duplicate": true })));
    }
    if outcome.interrupted && outcome.status == "executed" {
        outcome.status = "interrupted".to_string();
    }
    state
        .db
        .record_transition_outcome(&outcome)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    // Bounded continuous-improvement feedback loop
    if outcome.vocal_phrase_cut
        || outcome.interrupted
        || matches!(outcome.status.as_str(), "interrupted" | "failed")
    {
        let _ = state.db.apply_bounded_adaptation(
            &room_id,
            "technique_preference",
            &format!("technique_{}", outcome.actual_technique),
            1.0,
            -0.10,
            0.70,
            1.30,
            "transition_clash",
            &format!("Transition clash or interruption on technique '{}'", outcome.actual_technique),
        );
    } else if outcome.beat_alignment_maintained && outcome.feedback_score >= 0.8 {
        let _ = state.db.apply_bounded_adaptation(
            &room_id,
            "technique_preference",
            &format!("technique_{}", outcome.actual_technique),
            1.0,
            0.05,
            0.70,
            1.30,
            "transition_success",
            &format!("Smooth transition maintained on technique '{}' (score: {:.2})", outcome.actual_technique, outcome.feedback_score),
        );
    }

    Ok(Json(serde_json::json!({
        "success": true,
        "outcome_id": outcome.id
    })))
}

pub async fn get_room_adaptations_handler(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<Vec<DjPartyAdaptationRecord>>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;
    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;
    verify_host_token(&headers, &room)?; // learned preferences are host-private
    let list = state
        .db
        .get_room_adaptations(&room_id, 50)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(list))
}

/// LAN Guest Authentication.
/// Strictly rejects a bare room_id without a valid room_access_token (QR) or room_code.
pub async fn guest_join_local_room(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<GuestJoinRoomRequest>,
) -> Result<Json<GuestJoinRoomResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    if room.status == "closed" {
        return Err((
            StatusCode::GONE,
            "This party has ended and the room is closed.".to_string(),
        ));
    }

    // Count EVERY attempt (valid or not) before checking credentials, otherwise failed
    // guesses of the room code would never be rate limited.
    let client_ip = addr.ip().to_string();
    // Two buckets: one per (ip, room) and one per ip across ALL rooms, so inventing room ids
    // cannot be used to obtain unlimited fresh buckets.
    let rate_keys = join_rate_keys(&client_ip, &room_id);
    let limited = !rate_keys.iter().all(|k| state.rate_limiter.check_and_record(k));
    if limited {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            "Too many join attempts. Please wait a moment.".to_string(),
        ));
    }

    // Room ID alone is NEVER trusted as authentication!
    let token_valid = req
        .room_access_token
        .as_deref()
        .map(|t| !t.trim().is_empty() && hash_secret(t.trim()) == room.room_access_token_hash)
        .unwrap_or(false);
    let code_valid = req
        .room_code
        .as_deref()
        .map(|c| !c.trim().is_empty() && c.trim().eq_ignore_ascii_case(&room.room_code))
        .unwrap_or(false);

    if !token_valid && !code_valid {
        return Err((
            StatusCode::UNAUTHORIZED,
            "Room access token (QR code) or valid room code is required to join this party.".to_string(),
        ));
    }

    let clean_nick = req.nickname.trim();
    if clean_nick.is_empty() || clean_nick.len() > 40 {
        return Err((
            StatusCode::BAD_REQUEST,
            "Nickname must be between 1 and 40 characters.".to_string(),
        ));
    }

    let guest_id = format!("lgst_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]);
    let guest_token = format!("dhun_guest_{}", Uuid::new_v4().to_string().replace('-', ""));
    let now = chrono::Utc::now().timestamp_millis();

    let guest = LocalRoomGuest {
        id: guest_id.clone(),
        room_id: room_id.clone(),
        nickname: clean_nick.to_string(),
        token_hash: hash_secret(&guest_token),
        client_ip,
        submission_count: 0,
        created_at: now,
        last_seen_at: now,
    };

    state
        .db
        .register_local_room_guest(&guest)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let mood_name = get_mood_preset(&room.primary_mood_id)
        .map(|m| m.display_name)
        .unwrap_or_else(|| room.primary_mood_id.clone());

    Ok(Json(GuestJoinRoomResponse {
        guest_id,
        guest_token,
        nickname: clean_nick.to_string(),
        room_id: room.room_id,
        party_name: room.party_name,
        mood_name,
    }))
}

/// Unified Song Submission endpoint for BOTH authenticated guests AND the host.
/// ZERO host approval/rejection queue! Enters directly into the private DJ candidate pool
/// and triggers non-interrupting DJ evaluation.
pub async fn submit_song_to_local_room(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<UnifiedSongSubmissionRequest>,
) -> Result<Json<UnifiedSongSubmissionResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    if room.status == "closed" {
        return Err((
            StatusCode::GONE,
            "Party room is closed and no longer accepts song submissions.".to_string(),
        ));
    }

    let (submitted_by_type, submitted_by_id, submitted_by_name) =
        if verify_host_token(&headers, &room).is_ok() {
            ("host".to_string(), "host".to_string(), "Host".to_string())
        } else {
            let guest = verify_guest_token(&headers, &room_id, &state.db)?;
            let rate_key = format!("sub:{}:{}", guest.id, room_id);
            if !state.rate_limiter.check_and_record(&rate_key) {
                return Err((
                    StatusCode::TOO_MANY_REQUESTS,
                    "Please wait a moment before submitting another song.".to_string(),
                ));
            }
            ("guest".to_string(), guest.id, guest.nickname)
        };

    // Fast synchronous Stage 1 URL validation only (<1ms); heavy metadata/acquisition/analysis
    // runs asynchronously in the persistent SQLite-backed intake worker so users never wait!
    let parsed = stage_1_validate_and_identify(&req.url)
        .map_err(|e| (StatusCode::BAD_REQUEST, format!("Invalid song submission: {}", e)))?;

    let auth_json = req
        .authorized_stream
        .as_ref()
        .and_then(|p| serde_json::to_string(p).ok());

    // Duplicate URL deduplication & idempotent retry of previously failed submissions (never creates duplicate rows!)
    if let Ok(Some(existing_sub)) = state
        .db
        .find_active_submission_by_video_id(&room_id, &parsed.video_id)
    {
        if existing_sub.acquisition_status == "failed" {
            let retry_note = "Retrying previously failed submission on the same persistent submission ID.".to_string();
            let _ = state.db.update_submission_processing_stage(
                &existing_sub.id,
                "received",
                Some(&retry_note),
            );
            let requeued = state
                .db
                .requeue_failed_submission_intake_job(
                    &existing_sub.id,
                    &parsed.canonical_url,
                    auth_json.as_deref(),
                )
                .unwrap_or(false);
            if !requeued {
                let retry_job = SubmissionIntakeJob {
                    id: format!("job_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]),
                    room_id: room_id.clone(),
                    submission_id: existing_sub.id.clone(),
                    raw_url: parsed.canonical_url.clone(),
                    authorized_stream_json: auth_json,
                    status: "received".to_string(),
                    attempts: 0,
                    last_error: None,
                    created_at: chrono::Utc::now().timestamp_millis(),
                    updated_at: chrono::Utc::now().timestamp_millis(),
                };
                let _ = state.db.enqueue_submission_intake_job(&retry_job);
            }
            state.intake_notify.notify_one();
            return Ok(Json(UnifiedSongSubmissionResponse {
                id: existing_sub.id,
                submitted_by_type: existing_sub.submitted_by_type,
                title: existing_sub.title,
                artist: existing_sub.artist,
                version_tag: existing_sub.version_tag,
                provider: existing_sub.provider,
                status: "retry_queued".to_string(),
                metadata_source: existing_sub.metadata_source,
                acquisition_status: "received".to_string(),
                acquisition_note: retry_note,
                cache_id: existing_sub.cache_id,
                dj_score: existing_sub.dj_score,
                interrupted_current_track: false,
            }));
        }

        // Already active (queued, processing, prepared, or playing) — return idempotently without duplicating!
        return Ok(Json(UnifiedSongSubmissionResponse {
            id: existing_sub.id,
            submitted_by_type: existing_sub.submitted_by_type,
            title: existing_sub.title,
            artist: existing_sub.artist,
            version_tag: existing_sub.version_tag,
            provider: existing_sub.provider,
            status: "already_queued".to_string(),
            metadata_source: existing_sub.metadata_source,
            acquisition_status: existing_sub.acquisition_status,
            acquisition_note: existing_sub.acquisition_note.unwrap_or_else(|| {
                "Track is already in this party's DJ candidate pool (deduplicated).".to_string()
            }),
            cache_id: existing_sub.cache_id,
            dj_score: existing_sub.dj_score,
            interrupted_current_track: false,
        }));
    }

    let submission_id = format!("sub_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]);
    let job_id = format!("job_{}", &Uuid::new_v4().to_string().replace('-', "")[..12]);
    let now = chrono::Utc::now().timestamp_millis();

    // Instant local metadata hit if already known in SQLite (still enqueues intake job for audio/refresh)
    let existing_meta = state
        .db
        .lookup_global_song_by_video_id(&parsed.video_id)
        .ok()
        .flatten();

    let initial_title = existing_meta
        .as_ref()
        .map(|m| m.title.clone())
        .unwrap_or_else(|| format!("Resolving YouTube track ({})", parsed.video_id));
    let initial_artist = existing_meta
        .as_ref()
        .map(|m| m.artist.clone())
        .unwrap_or_else(|| "Queued in background intake...".to_string());
    let initial_version = existing_meta
        .as_ref()
        .map(|m| m.version_tag.clone())
        .unwrap_or_else(|| "original".to_string());
    let initial_meta_source = if existing_meta.is_some() {
        "local_cache"
    } else {
        "pending"
    };
    let intake_note = "Accepted into persistent intake queue — resolving metadata & authorized audio in background. You can submit more links immediately.".to_string();

    let submission = LocalRoomSubmission {
        id: submission_id.clone(),
        room_id: room_id.clone(),
        submitted_by_type: submitted_by_type.clone(),
        submitted_by_id: submitted_by_id.clone(),
        submitted_by_name: submitted_by_name.clone(),
        provider: parsed.provider.as_str().to_string(),
        source_url: parsed.canonical_url.clone(),
        provider_video_id: parsed.video_id.clone(),
        song_id: existing_meta.as_ref().map(|m| m.song_id.clone()),
        title: initial_title.clone(),
        artist: initial_artist.clone(),
        version_tag: initial_version.clone(),
        thumbnail_url: Some(format!(
            "https://i.ytimg.com/vi/{}/hqdefault.jpg",
            parsed.video_id
        )),
        duration_ms: existing_meta
            .as_ref()
            .and_then(|m| if m.duration_ms > 0 { Some(m.duration_ms) } else { None }),
        bpm: existing_meta.as_ref().and_then(|m| m.original_bpm),
        half_time_bpm: existing_meta.as_ref().and_then(|m| m.half_time_bpm),
        double_time_bpm: existing_meta.as_ref().and_then(|m| m.double_time_bpm),
        musical_key: existing_meta.as_ref().and_then(|m| m.musical_key.clone()),
        camelot_key: existing_meta.as_ref().and_then(|m| m.camelot_key.clone()),
        overall_energy: existing_meta.as_ref().and_then(|m| m.overall_energy),
        danceability: existing_meta.as_ref().and_then(|m| m.danceability),
        genre_tags_json: existing_meta
            .as_ref()
            .map(|m| serde_json::to_string(&m.genre_tags).unwrap_or_else(|_| "[]".to_string()))
            .unwrap_or_else(|| "[]".to_string()),
        mood_tags_json: existing_meta
            .as_ref()
            .map(|m| serde_json::to_string(&m.mood_tags).unwrap_or_else(|_| "[]".to_string()))
            .unwrap_or_else(|| "[]".to_string()),
        metadata_source: initial_meta_source.to_string(),
        acquisition_status: "received".to_string(),
        acquisition_note: Some(intake_note.clone()),
        dj_status: "queued_for_dj".to_string(),
        dj_score: 0.0,
        local_cache_path: None,
        cache_id: None,
        lifecycle_stage: "acquisition_pending".to_string(),
        queue_position: None,
        is_opening_sequence: false,
        is_protected: false,
        is_vetoed: false,
        vetoed_at: None,
        meaningful_exposure_sec: 0.0,
        hook_exposure_sec: 0.0,
        listening_seconds: 0.0,
        active_deck_id: None,
        cache_lock_count: 0,
        created_at: now,
        updated_at: now,
    };

    state
        .db
        .insert_local_room_submission(&submission)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let intake_job = SubmissionIntakeJob {
        id: job_id,
        room_id: room_id.clone(),
        submission_id: submission_id.clone(),
        raw_url: parsed.canonical_url.clone(),
        authorized_stream_json: auth_json,
        status: "received".to_string(),
        attempts: 0,
        last_error: None,
        created_at: now,
        updated_at: now,
    };
    state
        .db
        .enqueue_submission_intake_job(&intake_job)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if submitted_by_type == "guest" {
        let _ = state.db.increment_local_guest_submission_count(&submitted_by_id);
        let _ = state.db.apply_bounded_adaptation(
            &room_id,
            "guest_diversity_boost",
            "guest_diversity_boost",
            0.35,
            0.03,
            0.20,
            0.50,
            "guest_submission",
            &format!("Guest '{}' submitted track '{}'", submitted_by_name, initial_title),
        );
    }

    let (scored, _, _, _) = evaluate_and_find_next_playable(&room, &state.db);
    let _ = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &room);
    trigger_rolling_pairwise_planner(&state.db, &room_id);
    let this_score = scored
        .iter()
        .find(|(sid, _)| sid == &submission_id)
        .map(|(_, sc)| *sc)
        .unwrap_or(0.0);

    // Wake background intake worker immediately (zero polling delay)
    state.intake_notify.notify_one();

    // Host-only WebSocket broadcast (other guests NEVER see this submission!)
    state.broadcast_event(
        &room_id,
        "dj.submission_received",
        true,
        None,
        serde_json::json!({
            "submission_id": submission_id,
            "submitted_by_type": submitted_by_type,
            "title": initial_title,
            "acquisition_status": "received",
            "dj_score": this_score
        }),
    );

    Ok(Json(UnifiedSongSubmissionResponse {
        id: submission_id,
        submitted_by_type,
        title: initial_title,
        artist: initial_artist,
        version_tag: initial_version,
        provider: parsed.provider.as_str().to_string(),
        status: "received_by_dj".to_string(),
        metadata_source: initial_meta_source.to_string(),
        acquisition_status: "received".to_string(),
        acquisition_note: intake_note,
        cache_id: None,
        dj_score: this_score,
        interrupted_current_track: false,
    }))
}

/// Privacy-Isolated Guest Endpoint: returns ONLY this guest's own submissions.
pub async fn get_guest_own_submissions(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<Vec<GuestOwnSubmissionView>>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let guest = verify_guest_token(&headers, &room_id, &state.db)?;
    let mine = state
        .db
        .get_guest_own_submissions(&room_id, &guest.id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(mine))
}

/// Host-only Automated DJ evaluation trigger.
pub async fn evaluate_dj_candidate_pool(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<DjEvaluationResponse>, (StatusCode, String)> {
    let lan_ip = state.current_lan_ip();
    verify_lan_and_host_headers(addr.ip(), &headers, lan_ip.as_deref())?;

    let room = state
        .db
        .get_local_party_room(&room_id)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Local party room not found.".to_string()))?;

    verify_host_token(&headers, &room)?;

    let (scored, next_playable_candidate, transition_style, recommendations) =
        evaluate_and_find_next_playable(&room, &state.db);
    let _ = RollingQueueManager::reconcile_rolling_queue(&room_id, &state.db, &room);
    trigger_rolling_pairwise_planner(&state.db, &room_id);
    let prepared_next_submission_id = next_playable_candidate
        .as_ref()
        .map(|p| p.submission_id.clone());

    state.broadcast_event(
        &room_id,
        "dj.evaluated",
        true,
        None,
        serde_json::json!({
            "evaluated_count": scored.len(),
            "prepared_next_submission_id": prepared_next_submission_id,
            "transition_style": transition_style
        }),
    );

    Ok(Json(DjEvaluationResponse {
        evaluated_count: scored.len(),
        prepared_next_submission_id,
        next_playable_candidate,
        recommendations,
        interrupted_current_track: false,
        transition_style,
    }))
}

// ============================================================================
// Local WebSocket (Host vs Privacy-Isolated Guest Filtering)
// ============================================================================

#[derive(Debug, Deserialize)]
pub struct LocalWsQuery {
    pub role: Option<String>, // 'host' | 'guest'
    pub token: Option<String>,
}

pub async fn ws_local_room_handler(
    ws: WebSocketUpgrade,
    Path(room_id): Path<String>,
    Query(q): Query<LocalWsQuery>,
    State(state): State<Arc<LocalHelperState>>,
) -> impl IntoResponse {
    let room = match state.db.get_local_party_room(&room_id) {
        Ok(Some(r)) => r,
        _ => return (StatusCode::NOT_FOUND, "Local party room not found").into_response(),
    };

    if room.status == "closed" {
        return (StatusCode::GONE, "Party room is closed").into_response();
    }

    let raw_token = match q.token.as_deref() {
        Some(t) if !t.trim().is_empty() => t.trim().to_string(),
        _ => return (StatusCode::UNAUTHORIZED, "WebSocket token required").into_response(),
    };

    let hash = hash_secret(&raw_token);
    let is_host = hash == room.host_token_hash;
    let guest_id = if !is_host {
        match state.db.lookup_local_room_guest(&room_id, &hash) {
            Ok(Some(g)) => Some(g.id),
            _ => return (StatusCode::UNAUTHORIZED, "Invalid room WebSocket token").into_response(),
        }
    } else {
        None
    };

    ws.on_upgrade(move |socket| handle_local_room_socket(socket, room_id, is_host, guest_id, state))
}

async fn handle_local_room_socket(
    socket: WebSocket,
    room_id: String,
    is_host: bool,
    guest_id: Option<String>,
    state: Arc<LocalHelperState>,
) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = state.ws_tx.subscribe();

    let mut send_task = tokio::spawn(async move {
        while let Ok(evt) = rx.recv().await {
            if evt.room_id != room_id {
                continue;
            }
            if !is_host {
                if evt.host_only {
                    continue;
                }
                if let Some(ref target) = evt.target_guest_id {
                    if guest_id.as_deref() != Some(target.as_str()) {
                        continue;
                    }
                }
            }
            let should_close = evt.event_type == "room.closed";
            if let Ok(text) = serde_json::to_string(&evt) {
                if sender.send(Message::Text(text)).await.is_err() {
                    break;
                }
            }
            if should_close {
                let _ = sender.send(Message::Close(None)).await;
                break;
            }
        }
    });

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if let Message::Close(_) = msg {
                break;
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    };
}

// ============================================================================
// Self-Contained LAN Guest Portal HTML (Same-Origin HTTP on Host Wi-Fi/LAN)
// ============================================================================

fn escape_html(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#x27;")
}

pub async fn serve_lan_guest_portal(
    State(state): State<Arc<LocalHelperState>>,
    Path(room_id): Path<String>,
) -> Html<String> {
    let (party_name, is_closed) = match state.db.get_local_party_room(&room_id) {
        Ok(Some(r)) => (r.party_name, r.status == "closed"),
        _ => ("DHUN Local Party".to_string(), false),
    };
    let clean_party = escape_html(&party_name);
    let clean_room_id = escape_html(&room_id);

    let html = format!(
        r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>DHUN धुन — {clean_party}</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background: #090a0f; color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh; display: flex; flex-direction: column; padding: 18px;
      max-width: 480px; margin: 0 auto;
    }}
    header {{ text-align: center; padding: 14px 0 18px; border-bottom: 1px solid #1e293b; }}
    .logo {{ font-size: 28px; font-weight: 900; color: #f59e0b; letter-spacing: 2px; }}
    .subtitle {{ font-size: 13px; color: #94a3b8; margin-top: 4px; }}
    .badge {{
      display: inline-block; margin-top: 8px; font-size: 11px; font-weight: 700;
      color: #fde68a; background: rgba(245, 158, 11, 0.14); border: 1px solid rgba(245, 158, 11, 0.35);
      border-radius: 9999px; padding: 4px 12px;
    }}
    .conn-pill {{ font-size: 10px; color: #5eead4; margin-top: 6px; }}
    .card {{ background: #111827; border: 1px solid #1f2937; border-radius: 14px; padding: 14px; margin-top: 16px; }}
    label {{ display: block; font-size: 11px; font-weight: 700; text-transform: uppercase; color: #94a3b8; margin-bottom: 6px; }}
    input {{
      width: 100%; background: #030712; border: 1px solid #374151; border-radius: 10px;
      padding: 11px 14px; color: #fff; font-size: 14px; outline: none; margin-bottom: 10px;
    }}
    input:focus {{ border-color: #f59e0b; }}
    button {{
      width: 100%; background: linear-gradient(90deg, #f59e0b, #e11d48); color: #fff;
      font-size: 13px; font-weight: 800; border: none; border-radius: 10px; padding: 12px; cursor: pointer;
    }}
    button:disabled {{ opacity: 0.45; cursor: not-allowed; }}
    .msg {{ font-size: 12px; margin-top: 10px; padding: 8px 10px; border-radius: 8px; display: none; }}
    .msg.ok {{ display: block; background: rgba(16, 185, 129, 0.15); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.35); }}
    .msg.err {{ display: block; background: rgba(244, 63, 94, 0.15); color: #fda4af; border: 1px solid rgba(244, 63, 94, 0.35); }}
    .section-title {{ font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #94a3b8; margin: 18px 0 8px; }}
    .sub-item {{
      background: #0f172a; border: 1px solid #1e293b; border-radius: 10px; padding: 10px 12px;
      display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; gap: 10px;
    }}
    .sub-title {{ font-size: 13px; font-weight: 700; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
    .sub-artist {{ font-size: 11px; color: #94a3b8; }}
    .pill {{ font-size: 10px; font-weight: 700; padding: 3px 8px; border-radius: 999px; background: rgba(45, 212, 191, 0.15); color: #5eead4; text-transform: uppercase; flex-shrink: 0; }}
    footer {{ text-align: center; font-size: 11px; color: #64748b; margin-top: auto; padding-top: 20px; }}
  </style>
</head>
<body>
  <header>
    <div class="logo">धुन DHUN</div>
    <div class="subtitle">Local Party Guest Request &bull; गाना मांगें</div>
    <div class="badge">{clean_party}</div>
    <div id="connPill" class="conn-pill"></div>
  </header>

  <div class="card" id="closedCard" style="display:{closed_display}; text-align:center;">
    <p style="font-weight:700;color:#fda4af;">This party room has been closed by the host.</p>
    <p style="font-size:12px;color:#94a3b8;margin-top:6px;">Ask the host for a new QR code if a new party begins.</p>
  </div>

  <div class="card" id="joinCard" style="display:{open_display};">
    <label>Your Name / आपका नाम</label>
    <input id="nickInput" type="text" placeholder="Enter your name (e.g. Riya)" maxlength="40" />
    <label id="codeLabel" style="display:none;">Room Code</label>
    <input id="codeInput" type="text" placeholder="e.g. DHUN-4K9P2A" maxlength="12" autocapitalize="characters" style="display:none;" />
    <button id="joinBtn">Join Local Party Room</button>
    <div id="joinMsg" class="msg"></div>
  </div>

  <div class="card" id="submitCard" style="display:none;">
    <label>Paste YouTube or YouTube Music Song Link</label>
    <input id="urlInput" type="url" placeholder="https://www.youtube.com/watch?v=..." />
    <button id="submitBtn">Send Song to Automated DJ</button>
    <div id="submitMsg" class="msg"></div>
    <p style="font-size:11px;color:#94a3b8;margin-top:8px;">
      DHUN&rsquo;s automated DJ evaluates mood, BPM, and harmony to mix your request smoothly without interrupting the current song.
    </p>
  </div>

  <div id="mySection" style="display:none;">
    <div class="section-title">My Submitted Songs</div>
    <div id="myList"></div>
  </div>

  <footer>Private Local Wi-Fi Room &bull; Host Audio Controlled on Laptop</footer>

  <script>
    const roomId = '{clean_room_id}';
    const storageKey = 'dhun_local_guest_token_' + roomId;
    const params = new URLSearchParams(window.location.search);
    const qrAccessToken = params.get('access') || '';
    let guestToken = localStorage.getItem(storageKey) || '';
    let ws = null;
    let wsAttempts = 0;

    const closedCard = document.getElementById('closedCard');
    const joinCard = document.getElementById('joinCard');
    const submitCard = document.getElementById('submitCard');
    const mySection = document.getElementById('mySection');
    const codeLabel = document.getElementById('codeLabel');
    const codeInput = document.getElementById('codeInput');
    const connPill = document.getElementById('connPill');

    if (!qrAccessToken) {{
      codeLabel.style.display = 'block';
      codeInput.style.display = 'block';
    }}

    function showMsg(elId, ok, text) {{
      const el = document.getElementById(elId);
      el.className = 'msg ' + (ok ? 'ok' : 'err');
      el.textContent = text;
    }}

    function handleRoomClosed() {{
      localStorage.removeItem(storageKey);
      guestToken = '';
      if (ws) {{ try {{ ws.close(); }} catch (e) {{}} ws = null; }}
      joinCard.style.display = 'none';
      submitCard.style.display = 'none';
      mySection.style.display = 'none';
      closedCard.style.display = 'block';
      connPill.textContent = 'Room Closed';
    }}

    function connectGuestWs() {{
      if (!guestToken) return;
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = wsProto + '//' + window.location.host + '/ws/local/rooms/' + roomId + '?role=guest&token=' + encodeURIComponent(guestToken);
      try {{
        ws = new WebSocket(url);
        ws.onopen = () => {{ wsAttempts = 0; connPill.textContent = 'Connected on Local Wi-Fi'; }};
        ws.onmessage = (ev) => {{
          try {{
            const data = JSON.parse(ev.data);
            if (data.event_type === 'room.closed') return handleRoomClosed();
            loadMySubmissions();
          }} catch (e) {{}}
        }};
        ws.onclose = () => {{
          if (!guestToken) return;
          connPill.textContent = 'Reconnecting to host Wi-Fi...';
          const delay = Math.min(1500 * Math.pow(2, wsAttempts++), 12000);
          setTimeout(connectGuestWs, delay);
        }};
      }} catch (e) {{}}
    }}

    function enterPartyUi() {{
      joinCard.style.display = 'none';
      submitCard.style.display = 'block';
      mySection.style.display = 'block';
      loadMySubmissions();
      connectGuestWs();
    }}

    if (guestToken && closedCard.style.display === 'none') {{
      enterPartyUi();
    }}

    document.getElementById('joinBtn').addEventListener('click', async () => {{
      const nick = document.getElementById('nickInput').value.trim();
      if (!nick) return showMsg('joinMsg', false, 'Please enter your name.');
      try {{
        const res = await fetch('/api/local/rooms/' + roomId + '/guests/join', {{
          method: 'POST',
          headers: {{ 'Content-Type': 'application/json' }},
          body: JSON.stringify({{
            nickname: nick,
            room_access_token: qrAccessToken || undefined,
            room_code: codeInput.value.trim() || undefined
          }})
        }});
        if (res.status === 410) return handleRoomClosed();
        if (!res.ok) return showMsg('joinMsg', false, await res.text());
        const data = await res.json();
        guestToken = data.guest_token;
        localStorage.setItem(storageKey, guestToken);
        enterPartyUi();
      }} catch (e) {{
        showMsg('joinMsg', false, 'Could not reach host laptop on local Wi-Fi.');
      }}
    }});

    document.getElementById('submitBtn').addEventListener('click', async () => {{
      const url = document.getElementById('urlInput').value.trim();
      if (!url) return showMsg('submitMsg', false, 'Paste a YouTube or YouTube Music URL.');
      const btn = document.getElementById('submitBtn');
      btn.disabled = true;
      try {{
        const res = await fetch('/api/local/rooms/' + roomId + '/submissions', {{
          method: 'POST',
          headers: {{ 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + guestToken }},
          body: JSON.stringify({{ url }})
        }});
        if (res.status === 410) return handleRoomClosed();
        if (res.status === 401) {{
          localStorage.removeItem(storageKey);
          guestToken = '';
          submitCard.style.display = 'none';
          joinCard.style.display = 'block';
          return showMsg('joinMsg', false, 'Session expired. Please re-join with your room code or QR.');
        }}
        if (!res.ok) {{
          showMsg('submitMsg', false, await res.text());
        }} else {{
          const data = await res.json();
          document.getElementById('urlInput').value = '';
          showMsg('submitMsg', true, 'Sent "' + data.title + '" to the automated DJ!');
          loadMySubmissions();
        }}
      }} catch (e) {{
        showMsg('submitMsg', false, 'Connection error with host laptop.');
      }} finally {{
        btn.disabled = false;
      }}
    }});

    async function loadMySubmissions() {{
      if (!guestToken) return;
      try {{
        const res = await fetch('/api/local/rooms/' + roomId + '/my-submissions', {{
          headers: {{ 'Authorization': 'Bearer ' + guestToken }}
        }});
        if (res.status === 401 || res.status === 410) return handleRoomClosed();
        if (!res.ok) return;
        const list = await res.json();
        const container = document.getElementById('myList');
        container.innerHTML = '';
        if (!list.length) {{
          const empty = document.createElement('div');
          empty.style.cssText = 'color:#64748b;font-size:12px;';
          empty.textContent = 'No songs submitted yet.';
          container.appendChild(empty);
          return;
        }}
        list.forEach(item => {{
          const row = document.createElement('div');
          row.className = 'sub-item';
          const left = document.createElement('div');
          left.style.minWidth = '0';
          const t = document.createElement('div');
          t.className = 'sub-title';
          t.textContent = item.title;
          const a = document.createElement('div');
          a.className = 'sub-artist';
          a.textContent = item.artist;
          left.appendChild(t);
          left.appendChild(a);
          const pill = document.createElement('span');
          pill.className = 'pill';
          pill.textContent = item.status.replace(/_/g, ' ');
          row.appendChild(left);
          row.appendChild(pill);
          container.appendChild(row);
        }});
      }} catch (e) {{}}
    }}

    setInterval(loadMySubmissions, 8000);
  </script>
</body>
</html>"#,
        clean_party = clean_party,
        clean_room_id = clean_room_id,
        closed_display = if is_closed { "block" } else { "none" },
        open_display = if is_closed { "none" } else { "block" },
    );

    Html(html)
}

// ============================================================================
// Router Builder (Notice: ZERO Approval/Rejection Routes & ZERO Global Catalogue Browse)
// ============================================================================

pub fn create_local_helper_router(state: Arc<LocalHelperState>) -> Router {
    Router::new()
        .route("/", get(local_diagnostic_landing))
        .route("/api/local/health", get(local_health))
        .route("/api/local/rooms", post(create_local_room))
        .route("/api/local/rooms/:room_id", get(get_host_room_dashboard))
        .route("/api/local/rooms/:room_id/start", post(start_local_room))
        .route("/api/local/rooms/:room_id/close", post(close_local_room))
        .route("/api/local/rooms/:room_id/seed", post(seed_local_room))
        .route("/api/local/rooms/:room_id/readiness", get(get_room_readiness))
        .route("/api/local/rooms/:room_id/scheduler", get(get_room_scheduler_status))
        .route("/api/local/rooms/:room_id/cache/release", post(release_room_cache))
        .route("/api/local/rooms/:room_id/cache/:cache_id/stream", get(stream_local_cached_audio))
        .route("/api/local/rooms/:room_id/config", post(update_local_room_config))
        .route("/api/local/rooms/:room_id/dj/evaluate", post(evaluate_dj_candidate_pool))
        .route("/api/local/rooms/:room_id/dj/rolling-queue", get(get_rolling_queue_handler))
        .route("/api/local/rooms/:room_id/dj/playback-event", post(record_dj_playback_event))
        .route("/api/local/rooms/:room_id/dj/transition-plan", post(save_or_get_transition_plan))
        .route("/api/local/rooms/:room_id/dj/transition-outcome", post(record_transition_outcome_handler))
        .route("/api/local/rooms/:room_id/dj/adaptations", get(get_room_adaptations_handler))
        .route("/api/local/rooms/:room_id/submissions/:sub_id/veto", post(veto_room_submission))
        .route("/api/local/rooms/:room_id/guests/join", post(guest_join_local_room))
        .route("/api/local/rooms/:room_id/submissions", post(submit_song_to_local_room))
        .route("/api/local/rooms/:room_id/my-submissions", get(get_guest_own_submissions))
        .route("/ws/local/rooms/:room_id", get(ws_local_room_handler))
        .route("/join/:room_id", get(serve_lan_guest_portal))
        .layer(DefaultBodyLimit::max(256 * 1024))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            local_security_and_cors_middleware,
        ))
        .with_state(state)
}

#[cfg(test)]
mod stage1_readiness_tests {
    use super::*;
    use crate::db::models::{GlobalSongMetadata, MeterAnalysis, TrackTimingProfile};

    fn make_test_state() -> (Arc<LocalHelperState>, std::path::PathBuf) {
        let temp_dir = std::env::temp_dir().join(format!("dhun_stage1_test_{}", Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&temp_dir);
        let db = Database::new_in_memory().expect("in-memory sqlite db");
        let sync_mgr = MetadataSyncManager::new(None, None).expect("sync manager");
        let state = Arc::new(LocalHelperState::new(
            db,
            47821,
            temp_dir.clone(),
            sync_mgr,
            Some(Some("127.0.0.1".to_string())),
            vec!["http://localhost:1420".to_string()],
        ));
        (state, temp_dir)
    }

    fn write_dummy_audio_file(dir: &std::path::Path, name: &str) -> String {
        let path = dir.join(name);
        let bytes = vec![0x42u8; 4096];
        std::fs::write(&path, bytes).expect("write dummy audio bytes");
        path.to_string_lossy().to_string()
    }

    fn seed_test_room(db: &Database, room_id: &str) -> LocalPartyRoom {
        let now = chrono::Utc::now().timestamp_millis();
        let room = LocalPartyRoom {
            room_id: room_id.to_string(),
            room_code: "STAGE1".to_string(),
            party_name: "Stage 1 Truth Test".to_string(),
            status: "created".to_string(),
            dj_level: 2,
            primary_mood_id: "desi_club".to_string(),
            secondary_mood_id: None,
            host_token_hash: hash_secret("testhosthash"),
            room_access_token_hash: "testaccesshash".to_string(),
            created_at: now,
            started_at: None,
            closed_at: None,
            updated_at: now,
            party_size: "1-5".to_string(),
            attendee_count: 4,
            target_cache_capacity: 25,
            music_style: None,
            queue_revision: 1,
        };
        db.create_local_party_room(&room).expect("insert room");
        room
    }

    fn insert_catalogue_profile(db: &Database, song_id: &str, bpm: f64, beatgrid_conf: f64) {
        let now = chrono::Utc::now().timestamp_millis();
        let beat_interval_ms = (60_000.0 / bpm).round() as i64;
        let beat_timestamps_ms: Vec<i64> = (0..16).map(|i| i * beat_interval_ms).collect();
        let downbeat_timestamps_ms: Vec<i64> = beat_timestamps_ms.iter().step_by(4).copied().collect();
        let mut tp = TrackTimingProfile::default();
        tp.average_bpm = bpm;
        tp.beatgrid_confidence = beatgrid_conf;
        tp.bpm_confidence = beatgrid_conf;
        tp.downbeat_confidence = beatgrid_conf;
        tp.downbeat_offset_ms = 0;
        tp.meter = MeterAnalysis {
            beats_per_bar: 4,
            meter_label: "4/4".to_string(),
            confidence: beatgrid_conf,
        };
        tp.beat_timestamps_ms = beat_timestamps_ms;
        tp.downbeat_timestamps_ms = downbeat_timestamps_ms;

        let sections = vec![
            PhraseMarker {
                start_ms: 0,
                end_ms: 20_000,
                section_type: "intro".to_string(),
                energy_level: 0.55,
                vocal_activity: 0.10,
                confidence: 0.90,
                ..PhraseMarker::default()
            },
            PhraseMarker {
                start_ms: 150_000,
                end_ms: 180_000,
                section_type: "outro".to_string(),
                energy_level: 0.50,
                vocal_activity: 0.10,
                confidence: 0.90,
                ..PhraseMarker::default()
            },
        ];

        let meta = GlobalSongMetadata {
            song_id: song_id.to_string(),
            canonical_fingerprint: format!("fp_{}", song_id),
            title: format!("Song {}", song_id),
            artist: "Test Artist".to_string(),
            version_tag: "original".to_string(),
            duration_ms: 180_000,
            original_bpm: Some(bpm),
            half_time_bpm: Some(bpm / 2.0),
            double_time_bpm: Some(bpm * 2.0),
            bpm_confidence: Some(beatgrid_conf),
            musical_key: Some("C Major".to_string()),
            camelot_key: Some("8B".to_string()),
            key_confidence: Some(0.90),
            beat_grid_json: Some(serde_json::to_string(&tp).unwrap()),
            phrase_markers_json: Some(serde_json::to_string(&sections).unwrap()),
            overall_energy: Some(0.80),
            danceability: Some(0.85),
            genre_tags: vec!["Desi Remix".to_string()],
            mood_tags: vec!["desi_club".to_string()],
            analysis_version: 4,
            analysis_confidence: beatgrid_conf,
            processing_status: "analyzed".to_string(),
            source_urls: vec![],
            created_at: now,
            updated_at: now,
        };
        db.upsert_global_song_metadata(&meta, None)
            .expect("insert global catalogue profile");
    }

    fn make_cached_submission(
        room_id: &str,
        sub_id: &str,
        song_id: Option<&str>,
        bpm: Option<f64>,
        pos: i32,
        audio_path: Option<String>,
    ) -> LocalRoomSubmission {
        let now = chrono::Utc::now().timestamp_millis();
        LocalRoomSubmission {
            id: sub_id.to_string(),
            room_id: room_id.to_string(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host_1".to_string(),
            submitted_by_name: "Host".to_string(),
            provider: "youtube".to_string(),
            source_url: format!("https://youtube.com/watch?v={}", sub_id),
            provider_video_id: sub_id.to_string(),
            song_id: song_id.map(|s| s.to_string()),
            title: format!("Track {}", sub_id),
            artist: "Artist".to_string(),
            version_tag: "original".to_string(),
            thumbnail_url: None,
            duration_ms: Some(180_000),
            bpm,
            half_time_bpm: None,
            double_time_bpm: None,
            musical_key: Some("C Major".to_string()),
            camelot_key: Some("8B".to_string()),
            overall_energy: Some(0.80),
            danceability: Some(0.85),
            genre_tags_json: "[\"Desi Remix\"]".to_string(),
            mood_tags_json: "[\"desi_club\"]".to_string(),
            metadata_source: "test".to_string(),
            acquisition_status: if audio_path.is_some() {
                "cached_authorized".to_string()
            } else {
                "awaiting_authorized_audio".to_string()
            },
            acquisition_note: None,
            dj_status: "queued_for_dj".to_string(),
            dj_score: 0.9,
            local_cache_path: audio_path,
            cache_id: None,
            lifecycle_stage: "cached".to_string(),
            queue_position: Some(pos),
            is_opening_sequence: pos < 3,
            is_protected: pos < 3,
            is_vetoed: false,
            vetoed_at: None,
            meaningful_exposure_sec: 0.0,
            hook_exposure_sec: 0.0,
            listening_seconds: 0.0,
            active_deck_id: None,
            cache_lock_count: if pos < 3 { 1 } else { 0 },
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn pairwise_plan_refuses_fabricated_readiness_and_separates_beatmix_vs_fallback() {
        let (state, temp_dir) = make_test_state();
        let room = seed_test_room(&state.db, "room_stage1_plans");
        let now = chrono::Utc::now().timestamp_millis();

        // 1. Missing physical audio -> status = 'not_started', non-executable, zero alignment
        let sub_no_audio = make_cached_submission(&room.room_id, "s_no_audio", None, Some(128.0), 0, None);
        let p_a = write_dummy_audio_file(&temp_dir, "a.mp3");
        let sub_scalar_a = make_cached_submission(&room.room_id, "s_scalar_a", None, Some(128.0), 0, Some(p_a.clone()));
        let plan_missing = build_pairwise_plan_from_engine(&room, &sub_no_audio, &sub_scalar_a, &state.db, now);
        assert_eq!(plan_missing.status, "not_started");
        assert!(!plan_missing.beatmix_ready);
        assert!(!plan_missing.fallback_ready);
        assert!(!plan_missing.transition_executable);
        assert!(!plan_missing.is_safe_beatmix);
        assert_eq!(plan_missing.beatgrid_confidence, 0.0);

        // 2. Scalar BPM only (no TrackTimingProfile) NEVER promotes to verified beatmix
        let p_b = write_dummy_audio_file(&temp_dir, "b.mp3");
        let sub_scalar_b = make_cached_submission(&room.room_id, "s_scalar_b", None, Some(128.0), 1, Some(p_b.clone()));
        let plan_scalar = build_pairwise_plan_from_engine(&room, &sub_scalar_a, &sub_scalar_b, &state.db, now);
        assert_eq!(plan_scalar.status, "fallback_required");
        assert!(!plan_scalar.beatmix_ready);
        assert!(plan_scalar.fallback_ready);
        assert!(plan_scalar.transition_executable);
        assert!(!plan_scalar.is_safe_beatmix);
        assert!(!plan_scalar.downbeat_aligned);
        assert!(plan_scalar.beatgrid_confidence <= 0.45);

        // 3. Real TrackTimingProfiles with compatible BPM (126 -> 128) => verified beatmix
        insert_catalogue_profile(&state.db, "song_bm_1", 126.0, 0.92);
        insert_catalogue_profile(&state.db, "song_bm_2", 128.0, 0.91);
        let sub_bm_1 = make_cached_submission(&room.room_id, "s_bm_1", Some("song_bm_1"), Some(126.0), 0, Some(p_a.clone()));
        let sub_bm_2 = make_cached_submission(&room.room_id, "s_bm_2", Some("song_bm_2"), Some(128.0), 1, Some(p_b.clone()));
        let plan_verified = build_pairwise_plan_from_engine(&room, &sub_bm_1, &sub_bm_2, &state.db, now);
        assert_eq!(plan_verified.status, "verified");
        assert!(plan_verified.beatmix_ready);
        assert!(plan_verified.fallback_ready);
        assert!(plan_verified.transition_executable);
        assert!(plan_verified.is_safe_beatmix);

        // 4. Disparate BPM (92 -> 136) even with profiles => fallback_required (beatmix_ready = false)
        insert_catalogue_profile(&state.db, "song_disparate", 92.0, 0.92);
        let sub_disp = make_cached_submission(&room.room_id, "s_disp", Some("song_disparate"), Some(92.0), 2, Some(p_a));
        let plan_fallback = build_pairwise_plan_from_engine(&room, &sub_disp, &sub_bm_2, &state.db, now);
        assert_eq!(plan_fallback.status, "fallback_required");
        assert!(!plan_fallback.beatmix_ready);
        assert!(plan_fallback.fallback_ready);
        assert!(plan_fallback.transition_executable);
        assert!(!plan_fallback.is_safe_beatmix);

        // 5. DB persistence roundtrip for PairwiseTransitionPlanRecord & TransitionOutcomeRecord
        state.db.save_pairwise_transition_plan(&plan_verified).expect("save plan");
        let loaded = state
            .db
            .get_pairwise_transition_plan(&room.room_id, &sub_bm_1.id, &sub_bm_2.id)
            .expect("query plan")
            .expect("plan present");
        assert_eq!(loaded.status, "verified");
        assert!(loaded.beatmix_ready);
        assert!(loaded.fallback_ready);
        assert!(loaded.transition_executable);

        let outcome = TransitionOutcomeRecord {
            id: "tx_stage1_1".to_string(),
            room_id: room.room_id.clone(),
            from_submission_id: sub_bm_1.id.clone(),
            to_submission_id: sub_bm_2.id.clone(),
            planned_technique: plan_verified.primary_technique.clone(),
            actual_technique: plan_verified.primary_technique.clone(),
            planned_duration_sec: 16.0,
            actual_duration_sec: 16.0,
            beat_alignment_maintained: true,
            vocal_phrase_cut: false,
            interrupted: false,
            interruption_reason: None,
            host_skipped: false,
            error_detail: None,
            confidence: 0.9,
            feedback_score: 1.0,
            status: "executed".to_string(),
            planned_execution_sec: Some(150.0),
            actual_execution_sec: Some(150.02),
            timing_deviation_ms: Some(20.0),
            actual_listening_sec: Some(152.0),
            actual_hook_exposure_sec: Some(18.0),
            min_listening_sec: 12.0,
            min_hook_exposure_sec: 12.0,
            target_window_sec: 135.0,
            max_exposure_sec: 180.0,
            selected_exit_reason: "outro_after_hook_and_target".to_string(),
            max_exposure_enforced: false,
            hook_verified: true,
            beatmix_or_fallback: "beatmix".to_string(),
            created_at: now,
        };
        state.db.record_transition_outcome(&outcome).expect("save outcome");
        let outcomes = state.db.get_recent_transition_outcomes(&room.room_id, 5).expect("load outcomes");
        assert_eq!(outcomes.len(), 1);
        assert_eq!(outcomes[0].status, "executed");
        assert_eq!(outcomes[0].timing_deviation_ms, Some(20.0));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn readiness_removes_inflation_and_distinguishes_beatmix_vs_fallback() {
        let (state, temp_dir) = make_test_state();
        let room = seed_test_room(&state.db, "room_stage1_readiness");
        let now = chrono::Utc::now().timestamp_millis();

        insert_catalogue_profile(&state.db, "r_song_0", 128.0, 0.93);
        insert_catalogue_profile(&state.db, "r_song_1", 128.0, 0.93);
        insert_catalogue_profile(&state.db, "r_song_2", 129.0, 0.92);

        let f0 = write_dummy_audio_file(&temp_dir, "r0.mp3");
        let f1 = write_dummy_audio_file(&temp_dir, "r1.mp3");
        let f2 = write_dummy_audio_file(&temp_dir, "r2.mp3");

        let s0 = make_cached_submission(&room.room_id, "r_sub_0", Some("r_song_0"), Some(128.0), 0, Some(f0));
        let s1 = make_cached_submission(&room.room_id, "r_sub_1", Some("r_song_1"), Some(128.0), 1, Some(f1));
        let s2 = make_cached_submission(&room.room_id, "r_sub_2", Some("r_song_2"), Some(129.0), 2, Some(f2));
        state.db.insert_local_room_submission(&s0).unwrap();
        state.db.insert_local_room_submission(&s1).unwrap();
        state.db.insert_local_room_submission(&s2).unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let addr = SocketAddr::from(([127, 0, 0, 1], 40000));

        // Before ANY pairwise plans exist: MUST be 85% (not 92% or 100%) and NOT ready
        let resp0 = rt
            .block_on(get_room_readiness(
                State(state.clone()),
                Path(room.room_id.clone()),
                ConnectInfo(addr),
                HeaderMap::new(),
            ))
            .expect("readiness 0")
            .0;
        assert_eq!(resp0.real_progress_pct, 85);
        assert!(!resp0.transition_plans_verified);
        assert!(!resp0.beatmix_ready);
        assert!(!resp0.fallback_ready);
        assert!(!resp0.transition_executable);
        assert!(!resp0.opening_set_ready);

        // Save one fallback_required plan and one verified plan -> fallback_ready = true, beatmix_ready = false
        let p01 = build_pairwise_plan_from_engine(&room, &s0, &s1, &state.db, now);
        assert_eq!(p01.status, "verified");
        let mut p12_fb = build_pairwise_plan_from_engine(&room, &s1, &s2, &state.db, now);
        p12_fb.status = "fallback_required".to_string();
        p12_fb.beatmix_ready = false;
        p12_fb.fallback_ready = true;
        p12_fb.transition_executable = true;
        p12_fb.is_safe_beatmix = false;
        state.db.save_pairwise_transition_plan(&p01).unwrap();
        state.db.save_pairwise_transition_plan(&p12_fb).unwrap();

        let resp1 = rt
            .block_on(get_room_readiness(
                State(state.clone()),
                Path(room.room_id.clone()),
                ConnectInfo(addr),
                HeaderMap::new(),
            ))
            .expect("readiness 1")
            .0;
        assert_eq!(resp1.real_progress_pct, 100);
        assert!(resp1.transition_plans_verified);
        assert!(!resp1.beatmix_ready);
        assert!(resp1.fallback_ready);
        assert!(resp1.transition_executable);
        assert!(resp1.opening_set_ready);

        // Replace p12 with verified engine plan -> beatmix_ready becomes true
        let p12_ok = build_pairwise_plan_from_engine(&room, &s1, &s2, &state.db, now + 1);
        assert_eq!(p12_ok.status, "verified");
        state.db.save_pairwise_transition_plan(&p12_ok).unwrap();

        let resp2 = rt
            .block_on(get_room_readiness(
                State(state.clone()),
                Path(room.room_id.clone()),
                ConnectInfo(addr),
                HeaderMap::new(),
            ))
            .expect("readiness 2")
            .0;
        assert!(resp2.beatmix_ready);
        assert!(resp2.fallback_ready);
        assert!(resp2.transition_executable);

        // Stage 6 telemetry check: HostRoomDashboardResponse must expose separated
        // track_analysis_diagnostics and recent_transition_outcomes truthfully.
        let _ = state.db.record_transition_outcome(&TransitionOutcomeRecord {
            id: "out_stage6_dash_test".to_string(),
            room_id: room.room_id.clone(),
            from_submission_id: s1.id.clone(),
            to_submission_id: s2.id.clone(),
            planned_technique: p12_ok.primary_technique.clone(),
            actual_technique: p12_ok.primary_technique.clone(),
            planned_duration_sec: p12_ok.primary_duration_sec,
            actual_duration_sec: p12_ok.primary_duration_sec,
            beat_alignment_maintained: true,
            vocal_phrase_cut: false,
            interrupted: false,
            interruption_reason: None,
            host_skipped: false,
            error_detail: None,
            confidence: p12_ok.confidence,
            feedback_score: 0.9,
            status: "executed".to_string(),
            planned_execution_sec: Some(p12_ok.scheduled_execution_sec),
            actual_execution_sec: Some(p12_ok.scheduled_execution_sec + 0.015),
            timing_deviation_ms: Some(15.0),
            actual_listening_sec: Some(128.0),
            actual_hook_exposure_sec: Some(14.5),
            min_listening_sec: p12_ok.min_listening_sec,
            min_hook_exposure_sec: p12_ok.min_hook_exposure_sec,
            target_window_sec: p12_ok.target_window_sec,
            max_exposure_sec: p12_ok.max_exposure_sec,
            selected_exit_reason: p12_ok.selected_exit_reason.clone(),
            max_exposure_enforced: false,
            hook_verified: p12_ok.hook_verified,
            beatmix_or_fallback: "beatmix".to_string(),
            created_at: now + 100,
        });

        let mut dash_headers = HeaderMap::new();
        dash_headers.insert(
            "X-Host-Token",
            "testhosthash".parse().expect("valid header token"),
        );
        let dash = rt
            .block_on(get_host_room_dashboard(
                State(state.clone()),
                Path(room.room_id.clone()),
                ConnectInfo(addr),
                dash_headers,
            ))
            .expect("dashboard")
            .0;
        assert_eq!(dash.recent_transition_outcomes.len(), 1);
        assert_eq!(dash.recent_transition_outcomes[0].status, "executed");
        assert_eq!(dash.recent_transition_outcomes[0].timing_deviation_ms, Some(15.0));
        assert_eq!(dash.recent_transition_outcomes[0].beatmix_or_fallback, "beatmix");
        assert!(dash.track_analysis_diagnostics.len() >= 2);
        let diag1 = dash
            .track_analysis_diagnostics
            .iter()
            .find(|d| d.submission_id == s1.id)
            .expect("diag s1");
        assert_eq!(diag1.beatgrid_validation_tier, "predicted");
        assert!(diag1.beatgrid_confidence >= 0.8);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
