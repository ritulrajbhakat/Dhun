use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: i64,
    pub year: Option<i32>,
    pub genre: String,
    pub subgenre: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioAsset {
    pub id: String,
    pub track_id: String,
    pub file_path: String,
    pub file_format: String,
    pub file_size_bytes: i64,
    pub sample_rate: i32,
    pub bit_depth: Option<i32>,
    pub channels: i32,
    pub sha256_hash: String,
    pub verification_status: String,   // 'unverified', 'verified', 'corrupt', 'missing'
    pub availability_status: String,   // 'offline', 'available', 'locked_playback'
    pub last_verified_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackAnalysis {
    pub track_id: String,
    pub bpm: f64,
    pub bpm_confidence: f64,
    pub key_name: String,
    pub camelot_key: String,
    pub key_confidence: f64,
    pub time_signature_num: i32,
    pub time_signature_den: i32,
    pub downbeat_offset_ms: i64,
    pub phrase_length_bars: i32,
    pub overall_energy: f64,
    pub dance_suitability: f64,
    pub recommended_mix_in_ms: i64,
    pub recommended_mix_out_ms: i64,
    pub analysis_version: i32,
    pub analyzed_at: i64,
    pub manual_override: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BeatGridPoint {
    pub beat_number: i32,
    pub time_offset_ms: i64,
    pub is_downbeat: bool,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhraseMarker {
    pub section_type: String, // 'intro', 'verse', 'pre_chorus', 'chorus', 'instrumental', 'groove', 'breakdown', 'build', 'drop', 'bridge', 'peak', 'outro', 'phrase'
    pub start_ms: i64,
    pub end_ms: i64,
    pub energy_level: f64,
    #[serde(default)]
    pub bass_energy: f64,
    #[serde(default)]
    pub vocal_activity: f64,
    #[serde(default)]
    pub confidence: f64,
    #[serde(default)]
    pub bar_index: i32,
    #[serde(default)]
    pub sub_bass_energy: f64,
    #[serde(default)]
    pub mid_energy: f64,
    #[serde(default)]
    pub high_energy: f64,
    #[serde(default)]
    pub loudness_lufs_est: f64,
}

impl Default for PhraseMarker {
    fn default() -> Self {
        Self {
            section_type: "phrase".to_string(),
            start_ms: 0,
            end_ms: 0,
            energy_level: 0.5,
            bass_energy: 0.4,
            vocal_activity: 0.3,
            confidence: 0.6,
            bar_index: 0,
            sub_bass_energy: 0.35,
            mid_energy: 0.45,
            high_energy: 0.40,
            loudness_lufs_est: -14.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TempoSegment {
    pub start_ms: i64,
    pub end_ms: i64,
    pub bpm: f64,
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MeterAnalysis {
    pub beats_per_bar: u8,     // 4, 3, or 6
    pub meter_label: String,   // "4/4" | "3/4" | "6/8" | "uncertain"
    pub confidence: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackTimingProfile {
    pub average_bpm: f64,
    pub beatgrid_confidence: f64,
    #[serde(default = "default_bpm_conf")]
    pub bpm_confidence: f64,
    #[serde(default = "default_downbeat_conf")]
    pub downbeat_confidence: f64,
    pub downbeat_offset_ms: i64,
    pub is_variable_tempo: bool,
    pub tempo_drift_bpm: f64,
    pub meter: MeterAnalysis,
    pub tempo_map: Vec<TempoSegment>,
    pub beat_timestamps_ms: Vec<i64>,
    pub downbeat_timestamps_ms: Vec<i64>,
    // Version 3 enriched musical analysis:
    #[serde(default)]
    pub alternative_bpms: Vec<f64>,
    #[serde(default)]
    pub sub_bass_energy: f64,
    #[serde(default)]
    pub mid_energy: f64,
    #[serde(default)]
    pub high_energy: f64,
    #[serde(default)]
    pub dynamic_range_db: f64,
    #[serde(default)]
    pub kick_presence: f64,
    #[serde(default)]
    pub snare_clap_presence: f64,
    #[serde(default)]
    pub hihat_presence: f64,
    #[serde(default)]
    pub syncopation_index: f64,
    #[serde(default = "default_rhythm_pattern")]
    pub rhythmic_pattern_detected: String,
    #[serde(default = "default_rhythm_conf")]
    pub rhythm_confidence: f64,
    #[serde(default)]
    pub has_lead_vocal: bool,
    #[serde(default)]
    pub has_backing_vocal: bool,
    #[serde(default = "default_vocal_conf")]
    pub vocal_confidence: f64,
    // Version 4 multi-cue & non-musical structural classification:
    #[serde(default)]
    pub first_musical_ms: i64,
    #[serde(default)]
    pub dialogue_end_ms: i64,
    #[serde(default)]
    pub main_drop_ms: i64,
    #[serde(default)]
    pub first_vocal_entry_ms: i64,
    #[serde(default)]
    pub first_hook_ms: i64,
    #[serde(default)]
    pub has_theatrical_alaap: bool,
    #[serde(default)]
    pub theatrical_alaap_start_ms: i64,
    #[serde(default)]
    pub theatrical_alaap_end_ms: i64,
    #[serde(default)]
    pub mix_in_point_ms: i64,
    #[serde(default)]
    pub mix_out_point_ms: i64,
    // Version 5 Hook Intelligence & Audience Heatmap Fusion:
    #[serde(default)]
    pub hook_candidates: Vec<HookCandidate>,
    #[serde(default)]
    pub timeline_alignment: Option<TimelineAlignment>,
    #[serde(default = "default_profile_version_4")]
    pub profile_version: i32,
    // Stage 2 Multi-Evidence Beatgrid Validation (predicted -> audio_validated -> verified_bar_structure):
    #[serde(default)]
    pub predicted_beatgrid_ms: Vec<i64>,
    #[serde(default = "default_validation_tier_predicted")]
    pub beatgrid_validation_tier: String,
    #[serde(default)]
    pub downbeat_phase_confirmed: bool,
    #[serde(default)]
    pub bar_structure_confirmed: bool,
    #[serde(default)]
    pub matched_beat_ratio: f64,
    #[serde(default)]
    pub median_residual_ms: f64,
    #[serde(default)]
    pub p90_residual_ms: f64,
    #[serde(default)]
    pub snapped_beats_count: usize,
    #[serde(default)]
    pub onset_agreement_score: f64,
    #[serde(default)]
    pub periodicity_consistency: f64,
    #[serde(default)]
    pub drift_stability_score: f64,
    // Stage F Active-Audio Silence Bounds (milliseconds):
    #[serde(default)]
    pub leading_silence_ms: i64,
    #[serde(default)]
    pub trailing_silence_ms: i64,
}

fn default_validation_tier_predicted() -> String {
    "predicted".to_string()
}

fn default_profile_version_4() -> i32 {
    4
}

impl Default for TrackTimingProfile {
    fn default() -> Self {
        Self {
            average_bpm: 120.0,
            beatgrid_confidence: 0.35,
            bpm_confidence: 0.85,
            downbeat_confidence: 0.80,
            downbeat_offset_ms: 0,
            is_variable_tempo: false,
            tempo_drift_bpm: 0.0,
            meter: MeterAnalysis {
                beats_per_bar: 4,
                meter_label: "4/4".to_string(),
                confidence: 0.80,
            },
            tempo_map: Vec::new(),
            beat_timestamps_ms: Vec::new(),
            downbeat_timestamps_ms: Vec::new(),
            alternative_bpms: vec![60.0, 240.0, 90.0],
            sub_bass_energy: 0.35,
            mid_energy: 0.45,
            high_energy: 0.40,
            dynamic_range_db: 12.0,
            kick_presence: 0.70,
            snare_clap_presence: 0.65,
            hihat_presence: 0.60,
            syncopation_index: 0.20,
            rhythmic_pattern_detected: "standard_pop_groove".to_string(),
            rhythm_confidence: 0.70,
            has_lead_vocal: true,
            has_backing_vocal: false,
            vocal_confidence: 0.75,
            first_musical_ms: 0,
            dialogue_end_ms: 0,
            main_drop_ms: 0,
            first_vocal_entry_ms: 0,
            first_hook_ms: 0,
            has_theatrical_alaap: false,
            theatrical_alaap_start_ms: 0,
            theatrical_alaap_end_ms: 0,
            mix_in_point_ms: 0,
            mix_out_point_ms: 0,
            hook_candidates: Vec::new(),
            timeline_alignment: None,
            profile_version: 5,
            predicted_beatgrid_ms: Vec::new(),
            beatgrid_validation_tier: "predicted".to_string(),
            downbeat_phase_confirmed: false,
            bar_structure_confirmed: false,
            matched_beat_ratio: 0.0,
            median_residual_ms: 0.0,
            p90_residual_ms: 0.0,
            snapped_beats_count: 0,
            onset_agreement_score: 0.0,
            periodicity_consistency: 0.0,
            drift_stability_score: 0.0,
            leading_silence_ms: 0,
            trailing_silence_ms: 0,
        }
    }
}

fn default_bpm_conf() -> f64 {
    0.85
}

fn default_downbeat_conf() -> f64 {
    0.80
}

fn default_rhythm_pattern() -> String {
    "unclassified".to_string()
}

fn default_rhythm_conf() -> f64 {
    0.50
}

fn default_vocal_conf() -> f64 {
    0.60
}

fn default_profile_version_3() -> i32 {
    3
}

/// Single audience engagement marker from YouTube Player response
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HeatmapMarker {
    pub start_ms: i64,
    pub duration_ms: i64,
    pub intensity: f64, // Normalized 0.0 - 1.0
}

/// Extracted continuous audience replay-interest region
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReplayRegion {
    pub id: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub peak_ms: i64,
    pub peak_intensity: f64,
    pub avg_intensity: f64,
    pub is_youtube_labelled: bool,
    #[serde(default)]
    pub label: Option<String>,
}

/// Verification status of timeline relationship between video and authorized audio
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TimelineAlignmentStatus {
    Verified,
    PartiallyVerified,
    Unverified,
    Incompatible,
    Unavailable,
}

impl TimelineAlignmentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Verified => "verified",
            Self::PartiallyVerified => "partially_verified",
            Self::Unverified => "unverified",
            Self::Incompatible => "incompatible",
            Self::Unavailable => "unavailable",
        }
    }
}

/// Vertical timeline alignment between YouTube video and DHUN authorized audio
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TimelineAlignment {
    pub video_to_audio_offset_ms: i64, // audio_ms = video_ms - offset_ms
    pub alignment_confidence: f64,     // 0.0 to 1.0
    pub matched_event_count: usize,
    pub duration_discrepancy_ms: i64,  // abs(video_duration - audio_duration)
    pub alignment_method: String,      // "acoustic_landmark", "duration_and_skit_offset", "section_boundary_match", "fallback_unavailable"
    pub status: TimelineAlignmentStatus,
}

/// Evaluated Hook Candidate containing independent Stage 1, Stage 2, Stage 3, and Stage 4 values
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct HookCandidate {
    pub id: String,
    pub track_id: String,
    #[serde(default)]
    pub video_id: Option<String>,
    // Video timeline coordinates (ms)
    #[serde(default)]
    pub video_start_ms: Option<i64>,
    #[serde(default)]
    pub video_end_ms: Option<i64>,
    // Audio timeline coordinates (ms) — only populated/mapped if alignment is verified or partially_verified
    pub audio_start_ms: i64,
    pub audio_end_ms: i64,
    // Independent stage scores:
    pub dhun_musical_score: f64,              // Stage 1: 0.0 - 1.0
    #[serde(default)]
    pub audience_replay_score: Option<f64>,   // Stage 2: 0.0 - 1.0 (None if unavailable)
    pub combined_hook_score: f64,             // Stage 2: 65% audience + 35% musical, or 100% musical fallback
    pub alignment_status: TimelineAlignmentStatus, // Stage 3
    #[serde(default)]
    pub alignment_offset_ms: i64,             // Stage 3
    #[serde(default)]
    pub dj_usability_score: f64,              // Stage 4: 0.0 - 1.0
    // Stage 4 distinction flags:
    #[serde(default)]
    pub is_audience_popular: bool,            // 1. Audience-popular moment
    #[serde(default)]
    pub is_musical_hook: bool,                // 2. Musically strong hook
    #[serde(default)]
    pub is_aligned_hook: bool,                // 3. Verified audio-aligned hook
    #[serde(default)]
    pub is_usable_entry: bool,                // 4. DJ-usable entry point
    #[serde(default)]
    pub is_usable_exit: bool,                 // 5. DJ-usable exit point
    pub candidate_type: String,               // "chorus", "main_drop", "popular_hook", "vocal_hook", "peak"
    pub entry_cue_ms: i64,                    // Snapped to downbeat / phrase boundary
    pub exit_cue_ms: i64,                     // Safe exit timestamp
    #[serde(default)]
    pub usability_reasons: Vec<String>,
    #[serde(default)]
    pub rejection_reasons: Vec<String>,
}

/// Complete stored audience heatmap entity
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackAudienceHeatmap {
    pub id: String,
    pub track_id: String,
    pub provider_video_id: String,
    pub retrieval_status: String,             // "available", "unavailable", "failed", "blocked"
    pub raw_markers: Vec<HeatmapMarker>,
    pub labelled_regions: Vec<ReplayRegion>,
    pub extracted_regions: Vec<ReplayRegion>,
    pub parser_version: i32,
    pub retrieved_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoodProfile {
    pub id: String,
    pub display_name: String,
    pub description: Option<String>,
    pub min_bpm: f64,
    pub max_bpm: f64,
    pub target_energy: f64,
    pub transition_style: String,
    pub repetition_cooldown_mins: i32,
    pub artist_cooldown_mins: i32,
    pub explicit_content_allowed: bool,
    pub is_custom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PartySession {
    pub id: String,
    pub party_name: String,
    pub start_time: i64,
    pub end_time: Option<i64>,
    pub dj_level: i32, // 1 to 4
    pub primary_mood_id: String,
    pub secondary_mood_id: Option<String>,
    pub output_device_name: String,
    pub status: String, // 'active', 'paused', 'completed', 'recovered'
    pub total_tracks_played: i32,
    pub config_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Guest {
    pub id: String,
    pub session_id: String,
    pub client_ip: String,
    pub display_name: String,
    pub token_hash: String,
    pub first_seen_at: i64,
    pub last_request_at: Option<i64>,
    pub request_count: i32,
    pub is_blocked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuestRequest {
    pub id: String,
    pub session_id: String,
    pub guest_id: String,
    pub guest_name: Option<String>,
    pub track_id: String,
    pub track_title: Option<String>,
    pub track_artist: Option<String>,
    pub submitted_at: i64,
    pub status: String, // 'pending', 'approved', 'rejected', 'scheduled', 'playing', 'played', 'deferred'
    pub priority_order: i32,
    pub host_note: Option<String>,
    pub reviewed_at: Option<i64>,
    pub scheduled_slot: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueItem {
    pub position: i64,
    pub session_id: String,
    pub track_id: String,
    pub track: Option<Track>,
    pub analysis: Option<TrackAnalysis>,
    pub source: String, // 'auto_dj', 'guest_request', 'host_override'
    pub assigned_deck: Option<i32>,
    pub status: String, // 'staged', 'preloaded', 'playing', 'finished'
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackHistoryItem {
    pub id: i64,
    pub session_id: String,
    pub track_id: String,
    pub track_title: String,
    pub track_artist: String,
    pub deck_id: i32,
    pub played_at: i64,
    pub duration_played_ms: i64,
    pub was_skipped: bool,
    pub transition_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiagnosticEvent {
    pub id: Option<i64>,
    pub session_id: Option<String>,
    pub event_timestamp: i64,
    pub subsystem: String,
    pub severity: String,
    pub message: String,
    pub context_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayableTrackCandidate {
    pub track: Track,
    pub asset: AudioAsset,
    pub analysis: TrackAnalysis,
    pub compatibility_score: f64,
    pub transition_style: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadTask {
    pub id: String,
    pub url: String,
    pub destination_path: String,
    pub expected_sha256: Option<String>,
    pub status: String, // 'pending', 'downloading', 'verifying', 'ingesting', 'completed', 'failed', 'cancelled'
    pub bytes_downloaded: i64,
    pub total_bytes: Option<i64>,
    pub error_message: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheEntry {
    pub asset_id: String,
    pub cached_file_path: String,
    pub size_bytes: i64,
    pub is_locked: bool,
    pub lock_reason: Option<String>,
    pub last_accessed_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheStats {
    pub total_files: usize,
    pub total_bytes: i64,
    pub locked_files: usize,
    pub locked_bytes: i64,
    pub max_cache_bytes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncOutboxItem {
    pub id: String,
    pub entity_type: String, // 'track_metadata', 'playback_event', 'guest_rating'
    pub entity_id: String,
    pub payload_json: String,
    pub retry_count: i32,
    pub status: String, // 'pending', 'in_flight', 'synced', 'failed'
    pub last_attempt_at: Option<i64>,
    pub error_message: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncStatusOverview {
    pub pending_count: usize,
    pub in_flight_count: usize,
    pub synced_count: usize,
    pub failed_count: usize,
}

// ========================================================================
// Local Party Helper & Global Shared Song Metadata Catalogue Models
// ========================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LocalPartyRoom {
    pub room_id: String,
    pub room_code: String,
    pub party_name: String,
    pub status: String, // 'created' | 'live' | 'closed' (explicit closure only)
    pub dj_level: i32,  // 1..=4
    pub primary_mood_id: String,
    pub secondary_mood_id: Option<String>,
    #[serde(skip_serializing)]
    pub host_token_hash: String,
    #[serde(skip_serializing)]
    pub room_access_token_hash: String,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub closed_at: Option<i64>,
    pub updated_at: i64,
    #[serde(default = "default_party_size")]
    pub party_size: String, // "1-5" | "6-25" | "26-50"
    #[serde(default = "default_attendee_count")]
    pub attendee_count: i32,
    #[serde(default = "default_target_cache_capacity")]
    pub target_cache_capacity: i32,
    #[serde(default)]
    pub music_style: Option<String>,
    #[serde(default = "default_queue_revision")]
    pub queue_revision: i64,
}

fn default_queue_revision() -> i64 {
    1
}

fn default_plan_dj_level() -> i32 {
    2
}

fn default_playback_rate_one() -> f64 {
    1.0
}

fn default_bpm_rel_none() -> String {
    "no_beatmatch".to_string()
}

fn default_section_phrase() -> String {
    "phrase".to_string()
}

fn default_section_intro() -> String {
    "intro".to_string()
}

fn default_vocal_policy_avoid() -> String {
    "avoid_vocal_clash".to_string()
}

fn default_vocal_handover_clean() -> String {
    "clean_instrumental".to_string()
}

fn default_duration_beats_16() -> u32 {
    16
}

fn default_empty_json_obj() -> String {
    "{}".to_string()
}

fn default_min_listening_sec() -> f64 {
    12.0
}

fn default_min_hook_exposure_sec() -> f64 {
    12.0
}

fn default_target_window_sec() -> f64 {
    135.0
}

fn default_max_exposure_sec() -> f64 {
    180.0
}

fn default_beatmix_or_fallback() -> String {
    "fallback".to_string()
}

fn default_party_size() -> String {
    "1-5".to_string()
}

fn default_attendee_count() -> i32 {
    1
}

fn default_target_cache_capacity() -> i32 {
    25
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRoomGuest {
    pub id: String,
    pub room_id: String,
    pub nickname: String,
    #[serde(skip_serializing)]
    pub token_hash: String,
    pub client_ip: String,
    pub submission_count: i32,
    pub created_at: i64,
    pub last_seen_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalRoomSubmission {
    pub id: String,
    pub room_id: String,
    pub submitted_by_type: String, // 'guest' | 'host'
    pub submitted_by_id: String,
    pub submitted_by_name: String,
    pub provider: String, // 'youtube' | 'youtube_music'
    pub source_url: String,
    pub provider_video_id: String,
    pub song_id: Option<String>,
    pub title: String,
    pub artist: String,
    pub version_tag: String,
    pub thumbnail_url: Option<String>,
    pub duration_ms: Option<i64>,
    pub bpm: Option<f64>,
    pub half_time_bpm: Option<f64>,
    pub double_time_bpm: Option<f64>,
    pub musical_key: Option<String>,
    pub camelot_key: Option<String>,
    pub overall_energy: Option<f64>,
    pub danceability: Option<f64>,
    pub genre_tags_json: String,
    pub mood_tags_json: String,
    pub metadata_source: String,
    pub acquisition_status: String, // 'restricted_by_provider' | 'cached_authorized' | 'pending' | 'failed'
    pub acquisition_note: Option<String>,
    pub dj_status: String, // 'queued_for_dj' | 'prepared' | 'playing' | 'played' | 'skipped_unplayable'
    pub dj_score: f64,
    #[serde(skip_serializing)]
    pub local_cache_path: Option<String>,
    /// Opaque local temporary cache identifier (never exposes raw host filesystem paths)
    #[serde(default)]
    pub cache_id: Option<String>,
    #[serde(default = "default_lifecycle_stage")]
    pub lifecycle_stage: String, // 'recommended' | 'acquisition_pending' | 'downloading' | 'downloaded' | 'verified' | 'cached' | 'decoding' | 'playback_prepared' | 'playing' | 'played' | 'failed'
    #[serde(default)]
    pub queue_position: Option<i32>,
    #[serde(default)]
    pub is_opening_sequence: bool,
    #[serde(default)]
    pub is_protected: bool,
    #[serde(default)]
    pub is_vetoed: bool,
    #[serde(default)]
    pub vetoed_at: Option<i64>,
    #[serde(default)]
    pub meaningful_exposure_sec: f64,
    #[serde(default)]
    pub hook_exposure_sec: f64,
    #[serde(default)]
    pub listening_seconds: f64,
    #[serde(default)]
    pub active_deck_id: Option<i32>,
    #[serde(default)]
    pub cache_lock_count: i32,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Default for LocalRoomSubmission {
    fn default() -> Self {
        let now = chrono::Utc::now().timestamp_millis();
        Self {
            id: String::new(),
            room_id: String::new(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host".to_string(),
            submitted_by_name: "Host".to_string(),
            provider: "youtube".to_string(),
            source_url: String::new(),
            provider_video_id: String::new(),
            song_id: None,
            title: String::new(),
            artist: String::new(),
            version_tag: "original".to_string(),
            thumbnail_url: None,
            duration_ms: None,
            bpm: None,
            half_time_bpm: None,
            double_time_bpm: None,
            musical_key: None,
            camelot_key: None,
            overall_energy: None,
            danceability: None,
            genre_tags_json: "[]".to_string(),
            mood_tags_json: "[]".to_string(),
            metadata_source: "manual".to_string(),
            acquisition_status: "pending".to_string(),
            acquisition_note: None,
            dj_status: "queued_for_dj".to_string(),
            dj_score: 0.0,
            local_cache_path: None,
            cache_id: None,
            lifecycle_stage: "recommended".to_string(),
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
        }
    }
}

fn default_pairwise_plan_status() -> String {
    "planned".to_string()
}

fn default_transition_outcome_status() -> String {
    "executed".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairwiseTransitionPlanRecord {
    pub id: String,
    pub room_id: String,
    pub from_submission_id: String,
    pub to_submission_id: String,
    pub from_cue_out_sec: f64,
    pub to_cue_in_sec: f64,
    pub primary_technique: String,
    pub primary_duration_sec: f64,
    pub alternative_techniques_json: String,
    pub tempo_compatibility: f64,
    pub beatgrid_confidence: f64,
    pub downbeat_aligned: bool,
    pub beat_phase_aligned: bool,
    pub transient_aligned: bool,
    pub phrase_compatible: bool,
    pub vocal_overlap_safe: bool,
    pub energy_progression: String,
    pub confidence: f64,
    pub is_safe_beatmix: bool,
    pub fallback_technique: Option<String>,
    /// Pre-execution lifecycle state:
    /// `'not_started' | 'analysing' | 'planned' | 'verified' | 'fallback_required' | 'failed'`
    #[serde(default = "default_pairwise_plan_status")]
    pub status: String,
    /// True ONLY when musical beatmatch/alignment/cue validation passed.
    #[serde(default)]
    pub beatmix_ready: bool,
    /// True when safe non-beatmatch or verified handover cue plan is executable.
    #[serde(default)]
    pub fallback_ready: bool,
    /// True when either beatmix_ready or fallback_ready permits safe playback execution.
    #[serde(default)]
    pub transition_executable: bool,
    // Stage 3 Plan Identity & Revision Binding:
    #[serde(default)]
    pub from_audio_fingerprint: String,
    #[serde(default)]
    pub to_audio_fingerprint: String,
    #[serde(default)]
    pub from_analysis_version: i32,
    #[serde(default)]
    pub to_analysis_version: i32,
    #[serde(default = "default_plan_dj_level")]
    pub dj_level: i32,
    #[serde(default)]
    pub mood_id: String,
    #[serde(default = "default_queue_revision")]
    pub queue_revision: i64,
    #[serde(default)]
    pub superseded: bool,
    // Stage 4 Authoritative Audio Execution Contract:
    #[serde(default = "default_playback_rate_one")]
    pub incoming_playback_rate: f64,
    #[serde(default = "default_playback_rate_one")]
    pub outgoing_target_rate: f64,
    #[serde(default)]
    pub beat_alignment_offset_sec: f64,
    #[serde(default)]
    pub scheduled_execution_sec: f64,
    #[serde(default = "default_bpm_rel_none")]
    pub bpm_relationship: String,
    #[serde(default)]
    pub current_bpm: Option<f64>,
    #[serde(default)]
    pub incoming_bpm: Option<f64>,
    #[serde(default = "default_section_phrase")]
    pub outgoing_section_type: String,
    #[serde(default = "default_section_intro")]
    pub incoming_section_type: String,
    #[serde(default = "default_vocal_policy_avoid")]
    pub vocal_overlap_policy: String,
    #[serde(default = "default_vocal_handover_clean")]
    pub vocal_handover_type: String,
    #[serde(default = "default_duration_beats_16")]
    pub duration_beats: u32,
    #[serde(default = "default_empty_json_obj")]
    pub eq_bass_handover_schedule_json: String,
    // Stage 5 Independent Exposure Window Controls:
    #[serde(default)]
    pub from_cue_in_sec: f64,
    #[serde(default = "default_min_listening_sec")]
    pub min_listening_sec: f64,
    #[serde(default = "default_min_hook_exposure_sec")]
    pub min_hook_exposure_sec: f64,
    #[serde(default = "default_target_window_sec")]
    pub target_window_sec: f64,
    #[serde(default = "default_max_exposure_sec")]
    pub max_exposure_sec: f64,
    #[serde(default)]
    pub hook_verified: bool,
    #[serde(default)]
    pub selected_exit_reason: String,
    #[serde(default)]
    pub max_exposure_enforced: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitionOutcomeRecord {
    pub id: String,
    pub room_id: String,
    pub from_submission_id: String,
    pub to_submission_id: String,
    pub planned_technique: String,
    pub actual_technique: String,
    pub planned_duration_sec: f64,
    pub actual_duration_sec: f64,
    pub beat_alignment_maintained: bool,
    pub vocal_phrase_cut: bool,
    pub interrupted: bool,
    pub interruption_reason: Option<String>,
    pub host_skipped: bool,
    pub error_detail: Option<String>,
    pub confidence: f64,
    pub feedback_score: f64,
    /// Execution lifecycle outcome:
    /// `'scheduled' | 'executed' | 'interrupted' | 'degraded' | 'failed'`
    #[serde(default = "default_transition_outcome_status")]
    pub status: String,
    #[serde(default)]
    pub planned_execution_sec: Option<f64>,
    #[serde(default)]
    pub actual_execution_sec: Option<f64>,
    #[serde(default)]
    pub timing_deviation_ms: Option<f64>,
    #[serde(default)]
    pub actual_listening_sec: Option<f64>,
    #[serde(default)]
    pub actual_hook_exposure_sec: Option<f64>,
    // Stage 5 Exposure Enforcement & Exit Reason Outcomes:
    #[serde(default = "default_min_listening_sec")]
    pub min_listening_sec: f64,
    #[serde(default = "default_min_hook_exposure_sec")]
    pub min_hook_exposure_sec: f64,
    #[serde(default = "default_target_window_sec")]
    pub target_window_sec: f64,
    #[serde(default = "default_max_exposure_sec")]
    pub max_exposure_sec: f64,
    #[serde(default)]
    pub selected_exit_reason: String,
    #[serde(default)]
    pub max_exposure_enforced: bool,
    #[serde(default)]
    pub hook_verified: bool,
    #[serde(default = "default_beatmix_or_fallback")]
    pub beatmix_or_fallback: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DjPartyAdaptationRecord {
    pub id: String,
    pub room_id: String,
    pub adaptation_type: String, // 'energy_bias', 'tempo_bias', 'technique_preference', 'guest_diversity_boost', 'genre_affinity'
    pub parameter_name: String,
    pub previous_value: f64,
    pub new_value: f64,
    pub delta: f64,
    pub bounded_min: f64,
    pub bounded_max: f64,
    pub trigger_event: String, // 'early_skip', 'completion', 'transition_clash', 'transition_success', 'host_veto', 'guest_submission'
    pub evidence_detail: String,
    pub created_at: i64,
}

fn default_lifecycle_stage() -> String {
    "recommended".to_string()
}

/// Strictly privacy-isolated view returned to an authenticated guest for their OWN submissions only.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuestOwnSubmissionView {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub provider: String,
    pub status: String, // 'received_by_dj' | 'queued_next' | 'playing' | 'played'
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalTempCacheEntry {
    pub id: String,
    pub room_id: String,
    pub submission_id: Option<String>,
    pub song_id: String,
    pub file_path: String,
    pub size_bytes: i64,
    pub priority_tier: i32, // 3=playing, 2=next_deck, 1=upcoming, 0=evictable
    pub is_locked: bool,
    pub created_at: i64,
    pub last_accessed_at: i64,
    pub expires_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalTempCacheStats {
    pub track_count: usize,
    pub max_tracks: usize,
    pub total_bytes: i64,
    pub locked_tracks: usize,
}

/// Persistent background intake job stored in SQLite (`submission_intake_jobs`)
/// so async song submissions survive local helper restarts without data loss.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmissionIntakeJob {
    pub id: String,
    pub room_id: String,
    pub submission_id: String,
    pub raw_url: String,
    pub authorized_stream_json: Option<String>,
    pub status: String, // 'received' | 'metadata_processing' | 'awaiting_authorized_audio' | 'analysing' | 'ready' | 'restricted_by_provider' | 'failed'
    pub attempts: i32,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Global Shared Song Metadata Catalogue Record (Reusable Musical Intelligence ONLY).
/// Never contains party IDs, playlists, guest requests, or raw audio files.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlobalSongMetadata {
    pub song_id: String,
    pub canonical_fingerprint: String,
    pub title: String,
    pub artist: String,
    pub version_tag: String, // 'original', 'remix', 'live', 'edit', 'acoustic', 'extended', etc.
    pub duration_ms: i64,
    pub original_bpm: Option<f64>,
    pub half_time_bpm: Option<f64>,
    pub double_time_bpm: Option<f64>,
    pub bpm_confidence: Option<f64>,
    pub musical_key: Option<String>,
    pub camelot_key: Option<String>,
    pub key_confidence: Option<f64>,
    pub beat_grid_json: Option<String>,
    pub phrase_markers_json: Option<String>,
    pub overall_energy: Option<f64>,
    pub danceability: Option<f64>,
    pub genre_tags: Vec<String>,
    pub mood_tags: Vec<String>,
    pub analysis_version: i32,
    pub analysis_confidence: f64,
    pub processing_status: String, // 'metadata_only' | 'analyzed' | 'verified'
    pub source_urls: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}



