use std::path::{Path, PathBuf};
use anyhow::{anyhow, Result};
use serde::{Deserialize, Serialize};
use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::analysis::analyze_track_file;
use crate::db::models::{GlobalSongMetadata, LocalTempCacheEntry, TrackTimingProfile};
use crate::db::Database;
use crate::library::cache::{RollingCacheManager, CACHE_PRIORITY_UPCOMING, DEFAULT_MAX_TEMP_TRACKS};
use crate::library::downloader::AudioDownloader;
use crate::library::youtube::{fetch_youtube_metadata, parse_youtube_url, ParsedYouTubeUrl};
use crate::metadata_service::{
    compute_canonical_fingerprint, compute_recording_fingerprint, extract_version_tag,
    CatalogueLookupRequest, CatalogueUpsertRequest,
};
use crate::sync::MetadataSyncManager;

/// Explicit representation of Stage 3 (Authorised Audio Acquisition) compliance outcome.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub enum AcquisitionStatus {
    /// Standard YouTube / YouTube Music URL: oEmbed metadata is permitted,
    /// but platform ToS restricts automated audio downloading / extraction.
    RestrictedByProvider,
    /// Authorized media stream acquired or reused from local temporary cache.
    CachedAuthorized,
    /// Acquisition failed due to network, integrity, or security validation error.
    Failed,
}

impl AcquisitionStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::RestrictedByProvider => "restricted_by_provider",
            Self::CachedAuthorized => "cached_authorized",
            Self::Failed => "failed",
        }
    }
}

/// Optional explicit authorization envelope for content the host is legally authorized to process
/// (e.g. licensed/royalty-free direct HTTPS audio mirror associated with a YouTube release).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthorizedStreamProof {
    pub direct_https_audio_url: String,
    pub license_or_authorization_note: String,
    pub expected_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LocalAnalysisResult {
    pub duration_ms: i64,
    pub original_bpm: f64,
    pub half_time_bpm: f64,
    pub double_time_bpm: f64,
    pub bpm_confidence: f64,
    pub musical_key: String,
    pub camelot_key: String,
    pub key_confidence: f64,
    pub beat_grid_json: String,
    pub phrase_markers_json: String,
    pub overall_energy: f64,
    pub danceability: f64,
    #[serde(default)]
    pub beatgrid_confidence: f64,
    #[serde(default = "default_validation_tier_str")]
    pub beatgrid_validation_tier: String,
    #[serde(default = "default_analysis_status_str")]
    pub analysis_status: String,
}

fn default_validation_tier_str() -> String {
    "predicted".to_string()
}

fn default_analysis_status_str() -> String {
    "analyzed".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineOutcome {
    pub parsed: ParsedYouTubeUrl,
    pub metadata: GlobalSongMetadata,
    pub metadata_source: String, // 'local_cache' | 'global_catalogue' | 'oembed' | 'local_analysis'
    pub acquisition_status: AcquisitionStatus,
    pub acquisition_note: String,
    pub cached_entry: Option<LocalTempCacheEntry>,
    pub local_analysis: Option<LocalAnalysisResult>,
    pub sync_outbox_id: Option<String>,
}

/// Stage 1: Strict URL Validation & Source Identification (YouTube / YouTube Music ONLY).
pub fn stage_1_validate_and_identify(raw_url: &str) -> Result<ParsedYouTubeUrl> {
    parse_youtube_url(raw_url)
}

pub const CURRENT_LOCAL_ANALYSIS_VERSION: i32 = 5;

/// Strips pre-computed DSP / musical analysis fields from a `GlobalSongMetadata` entry
/// so DB or Firestore hits act strictly as a song list (identity, URLs, genres, moods)
/// and every song's musical metadata is computed fresh locally from real audio.
pub fn strip_to_song_list_only(metadata: &mut GlobalSongMetadata) {
    metadata.duration_ms = 0;
    metadata.original_bpm = None;
    metadata.half_time_bpm = None;
    metadata.double_time_bpm = None;
    metadata.bpm_confidence = None;
    metadata.musical_key = None;
    metadata.camelot_key = None;
    metadata.key_confidence = None;
    metadata.beat_grid_json = None;
    metadata.phrase_markers_json = None;
    metadata.overall_energy = None;
    metadata.danceability = None;
    metadata.analysis_version = 1;
    metadata.analysis_confidence = 0.0;
    metadata.processing_status = "metadata_only".to_string();
}

/// Stage 2: Existing Metadata Lookup (Local SQLite Catalogue -> Global Cloud Catalogue -> Official oEmbed).
pub async fn stage_2_lookup_existing_metadata(
    parsed: &ParsedYouTubeUrl,
    db: &Database,
    sync_mgr: &MetadataSyncManager,
    http_client: &reqwest::Client,
) -> (GlobalSongMetadata, String) {
    // 2a. Local SQLite lookup: reuse analysis ONLY if analyzed locally with CURRENT_LOCAL_ANALYSIS_VERSION;
    // otherwise treat as song-list identity only and re-analyze locally from real audio.
    if let Ok(Some(mut local_hit)) = db.lookup_global_song_by_video_id(&parsed.video_id) {
        if metadata_has_validated_beatgrid(&local_hit) {
            return (local_hit, "local_cache".to_string());
        }
        strip_to_song_list_only(&mut local_hit);
        return (local_hit, "song_list_local_pending_analysis".to_string());
    }

    // 2b. Remote Global Catalogue lookup: use strictly as song list (strip remote DSP metadata).
    let lookup_req = CatalogueLookupRequest {
        source_url: Some(parsed.canonical_url.clone()),
        provider_video_id: Some(parsed.video_id.clone()),
        title: None,
        artist: None,
        version_tag: None,
        duration_ms: None,
    };
    if let Ok(Some(mut cloud_hit)) = sync_mgr.lookup_global_song_metadata(&lookup_req).await {
        strip_to_song_list_only(&mut cloud_hit);
        let _ = db.upsert_global_song_metadata(
            &cloud_hit,
            Some((
                &parsed.canonical_url,
                parsed.provider.as_str(),
                &parsed.video_id,
            )),
        );
        return (cloud_hit, "global_song_list_only".to_string());
    }

    // 2c. Official public YouTube oEmbed metadata fallback (title, creator, thumbnail only)
    let oembed = fetch_youtube_metadata(parsed, http_client).await;
    let version_tag = extract_version_tag(&oembed.title);
    let fp = compute_recording_fingerprint(&oembed.title, &oembed.artist, &version_tag);

    // 2d. Secondary catalogue lookup by canonical recording fingerprint: song-list identity only.
    let fp_lookup_req = CatalogueLookupRequest {
        source_url: Some(parsed.canonical_url.clone()),
        provider_video_id: Some(parsed.video_id.clone()),
        title: Some(oembed.title.clone()),
        artist: Some(oembed.artist.clone()),
        version_tag: Some(version_tag.clone()),
        duration_ms: None,
    };
    match sync_mgr.lookup_global_song_metadata(&fp_lookup_req).await {
        Ok(Some(mut cloud_hit)) => {
            strip_to_song_list_only(&mut cloud_hit);
            info!(
                "Catalogue song-list hit for '{} - {}' — keeping DB as song list only; local DSP will run on audio.",
                cloud_hit.title, cloud_hit.artist
            );
            let _ = db.upsert_global_song_metadata(
                &cloud_hit,
                Some((
                    &parsed.canonical_url,
                    parsed.provider.as_str(),
                    &parsed.video_id,
                )),
            );
            return (cloud_hit, "global_song_list_only".to_string());
        }
        Ok(None) => {
            debug!("Catalogue MISS for '{}' by '{}' (song not in shared catalogue)", oembed.title, oembed.artist);
        }
        Err(e) => {
            warn!("Shared catalogue lookup error (auth/network/quota: {}); falling back to local analysis", e);
        }
    }

    let now = chrono::Utc::now().timestamp_millis();

    let fresh = GlobalSongMetadata {
        song_id: format!("gsng_{}", &Uuid::new_v4().to_string().replace('-', "")[..16]),
        canonical_fingerprint: fp,
        title: oembed.title,
        artist: oembed.artist,
        version_tag,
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
        genre_tags: Vec::new(),
        mood_tags: Vec::new(),
        analysis_version: 1,
        analysis_confidence: 0.0,
        processing_status: "metadata_only".to_string(),
        source_urls: vec![parsed.canonical_url.clone()],
        created_at: now,
        updated_at: now,
    };

    let stored = db
        .upsert_global_song_metadata(
            &fresh,
            Some((
                &parsed.canonical_url,
                parsed.provider.as_str(),
                &parsed.video_id,
            )),
        )
        .unwrap_or(fresh);

    (stored, "oembed".to_string())
}

/// Stage 3: Authorised Audio Acquisition (strictly compliant — zero YouTube ripping or circumvention).
pub async fn stage_3_authorized_acquisition(
    parsed: &ParsedYouTubeUrl,
    authorized_stream: Option<&AuthorizedStreamProof>,
    downloader: &AudioDownloader,
    db: &Database,
) -> (AcquisitionStatus, String, Option<PathBuf>) {
    let Some(proof) = authorized_stream else {
        return (
            AcquisitionStatus::RestrictedByProvider,
            "YouTube/YouTube Music URLs provide legal oEmbed metadata only; automated audio extraction/downloading is restricted by provider Terms of Service and is not performed. Supply an explicitly authorized stream mirror to cache and analyze audio locally.".to_string(),
            None,
        );
    };

    if proof.license_or_authorization_note.trim().is_empty() {
        return (
            AcquisitionStatus::Failed,
            "Explicit authorization/license declaration is required before acquiring audio.".to_string(),
            None,
        );
    }

    // SECURITY: see `download_authorized_proof`; submitted proofs must never target loopback.
    if crate::library::resolver::validate_loopback_resolver_url(&proof.direct_https_audio_url).is_ok() {
        return (
            AcquisitionStatus::Failed,
            "Submitted authorized streams may not point at loopback/local services.".to_string(),
            None,
        );
    }

    let safe_name = format!("auth_{}", parsed.video_id);
    match downloader
        .download_audio(
            &proof.direct_https_audio_url,
            proof.expected_sha256.as_deref(),
            Some(&safe_name),
            db,
        )
        .await
    {
        Ok(res) => {
            let resolved_path = db
                .get_asset_by_sha256(&res.sha256_hash)
                .ok()
                .flatten()
                .map(|a| PathBuf::from(a.file_path));
            (
                AcquisitionStatus::CachedAuthorized,
                format!("Authorized stream cached locally (sha256={})", &res.sha256_hash[..12.min(res.sha256_hash.len())]),
                resolved_path,
            )
        }
        Err(e) => (
            AcquisitionStatus::Failed,
            format!("Authorized stream acquisition rejected/failed: {}", e),
            None,
        ),
    }
}

/// Stage 4: Local Temporary Audio Caching (10-15 track rolling cap, priority locks, TTL fallback).
pub fn stage_4_cache_temporary_audio(
    cache_mgr: &RollingCacheManager,
    room_id: &str,
    submission_id: Option<&str>,
    song_id: &str,
    file_path: &Path,
    db: &Database,
) -> Result<LocalTempCacheEntry> {
    cache_mgr.register_temp_track(
        room_id,
        submission_id,
        song_id,
        file_path,
        CACHE_PRIORITY_UPCOMING,
        false,
        None,
        DEFAULT_MAX_TEMP_TRACKS,
        db,
    )
}

pub fn stage_4_cache_temporary_audio_with_priority(
    cache_mgr: &RollingCacheManager,
    room_id: &str,
    submission_id: Option<&str>,
    song_id: &str,
    file_path: &Path,
    priority_tier: i32,
    is_locked: bool,
    max_tracks: usize,
    db: &Database,
) -> Result<LocalTempCacheEntry> {
    cache_mgr.register_temp_track(
        room_id,
        submission_id,
        song_id,
        file_path,
        priority_tier,
        is_locked,
        None,
        max_tracks,
        db,
    )
}

/// Stage 5: Local Audio Analysis (Symphonia decode + deterministic BPM, half/double-time, Camelot key,
/// multi-evidence validated beatgrid, phrases, energy).
pub fn stage_5_local_audio_analysis(file_path: &Path, song_id: &str) -> Result<LocalAnalysisResult> {
    let full = analyze_track_file(song_id, file_path)?;
    let analysis = full.analysis;
    let tier = full.timing_profile.beatgrid_validation_tier.clone();
    let beatgrid_conf = full.timing_profile.beatgrid_confidence;
    let analysis_status = if matches!(tier.as_str(), "audio_validated" | "verified_bar_structure") {
        "verified".to_string()
    } else {
        "analyzed".to_string()
    };

    let orig_bpm = (analysis.bpm * 100.0).round() / 100.0;
    let half_bpm = ((orig_bpm / 2.0) * 100.0).round() / 100.0;
    let double_bpm = ((orig_bpm * 2.0) * 100.0).round() / 100.0;

    Ok(LocalAnalysisResult {
        duration_ms: full.duration_ms as i64,
        original_bpm: orig_bpm,
        half_time_bpm: half_bpm,
        double_time_bpm: double_bpm,
        bpm_confidence: analysis.bpm_confidence,
        musical_key: analysis.key_name,
        camelot_key: analysis.camelot_key,
        key_confidence: analysis.key_confidence,
        beat_grid_json: serde_json::to_string(&full.timing_profile).unwrap_or_else(|_| "{}".to_string()),
        phrase_markers_json: serde_json::to_string(&full.phrase_markers).unwrap_or_else(|_| "[]".to_string()),
        overall_energy: analysis.overall_energy,
        danceability: analysis.dance_suitability,
        beatgrid_confidence: beatgrid_conf,
        beatgrid_validation_tier: tier,
        analysis_status,
    })
}

/// Checks whether local SQLite catalogue metadata already holds current-version audio-validated DSP.
pub fn metadata_has_validated_beatgrid(metadata: &GlobalSongMetadata) -> bool {
    if metadata.analysis_version < CURRENT_LOCAL_ANALYSIS_VERSION
        || !matches!(metadata.processing_status.as_str(), "analyzed" | "verified")
        || metadata.original_bpm.is_none()
        || metadata.camelot_key.is_none()
    {
        return false;
    }
    let Some(ref raw) = metadata.beat_grid_json else {
        return false;
    };
    match serde_json::from_str::<TrackTimingProfile>(raw) {
        Ok(tp) => matches!(
            tp.beatgrid_validation_tier.as_str(),
            "audio_validated" | "verified_bar_structure"
        ),
        Err(_) => false,
    }
}

/// Applies Stage 5 analysis results onto `GlobalSongMetadata`, promoting `processing_status`
/// to `"verified"` only when the beatgrid achieved measured audio validation.
pub fn apply_local_analysis_to_metadata(
    metadata: &mut GlobalSongMetadata,
    analysis: &LocalAnalysisResult,
) {
    metadata.duration_ms = analysis.duration_ms;
    metadata.original_bpm = Some(analysis.original_bpm);
    metadata.half_time_bpm = Some(analysis.half_time_bpm);
    metadata.double_time_bpm = Some(analysis.double_time_bpm);
    metadata.bpm_confidence = Some(analysis.bpm_confidence);
    metadata.musical_key = Some(analysis.musical_key.clone());
    metadata.camelot_key = Some(analysis.camelot_key.clone());
    metadata.key_confidence = Some(analysis.key_confidence);
    metadata.beat_grid_json = Some(analysis.beat_grid_json.clone());
    metadata.phrase_markers_json = Some(analysis.phrase_markers_json.clone());
    metadata.overall_energy = Some(analysis.overall_energy);
    metadata.danceability = Some(analysis.danceability);
    metadata.analysis_version = CURRENT_LOCAL_ANALYSIS_VERSION;
    metadata.analysis_confidence =
        ((analysis.bpm_confidence + analysis.beatgrid_confidence + analysis.key_confidence) / 3.0)
            .clamp(0.0, 1.0);
    metadata.processing_status = if analysis.analysis_status == "verified" {
        "verified".to_string()
    } else {
        "analyzed".to_string()
    };
}

/// Stage 6: Metadata-Only Synchronization with Global Shared Song Metadata Catalogue.
/// Uploads ONLY reusable song metadata when online; queues into `sync_outbox` for retry when offline.
pub async fn stage_6_sync_metadata_only(
    parsed: &ParsedYouTubeUrl,
    metadata: &GlobalSongMetadata,
    sync_mgr: &MetadataSyncManager,
    db: &Database,
) -> Result<String> {
    let upsert_payload = CatalogueUpsertRequest {
        source_url: parsed.canonical_url.clone(),
        title: metadata.title.clone(),
        artist: metadata.artist.clone(),
        version_tag: Some(metadata.version_tag.clone()),
        duration_ms: if metadata.duration_ms > 0 {
            Some(metadata.duration_ms)
        } else {
            None
        },
        original_bpm: metadata.original_bpm,
        half_time_bpm: metadata.half_time_bpm,
        double_time_bpm: metadata.double_time_bpm,
        bpm_confidence: metadata.bpm_confidence,
        musical_key: metadata.musical_key.clone(),
        camelot_key: metadata.camelot_key.clone(),
        key_confidence: metadata.key_confidence,
        beat_grid_json: metadata.beat_grid_json.clone(),
        phrase_markers_json: metadata.phrase_markers_json.clone(),
        overall_energy: metadata.overall_energy,
        danceability: metadata.danceability,
        genre_tags: Some(metadata.genre_tags.clone()),
        mood_tags: Some(metadata.mood_tags.clone()),
        analysis_version: Some(metadata.analysis_version),
        analysis_confidence: Some(metadata.analysis_confidence),
        processing_status: Some(metadata.processing_status.clone()),
    };

    let outbox_id = sync_mgr.enqueue_global_song_metadata(&upsert_payload, &parsed.video_id, db)?;
    // Opportunistic immediate flush when online; silently stays queued if offline
    let _ = sync_mgr.process_pending_outbox(5, db).await;
    Ok(outbox_id)
}

/// Orchestrates all 6 stages cleanly for an incoming YouTube / YouTube Music song submission.
pub async fn run_local_song_pipeline(
    room_id: &str,
    submission_id: &str,
    raw_url: &str,
    authorized_stream: Option<&AuthorizedStreamProof>,
    preexisting_local_cached_audio: Option<&Path>,
    db: &Database,
    cache_mgr: &RollingCacheManager,
    downloader: &AudioDownloader,
    sync_mgr: &MetadataSyncManager,
    http_client: &reqwest::Client,
) -> Result<PipelineOutcome> {
    // Stage 1: Validate URL & identify provider/video ID
    let parsed = stage_1_validate_and_identify(raw_url)?;

    // Stage 2: Lookup existing reusable metadata (local cache -> global catalogue -> official oEmbed)
    let (mut metadata, mut metadata_source) =
        stage_2_lookup_existing_metadata(&parsed, db, sync_mgr, http_client).await;

    // Stage 3: Authorised Audio Acquisition (or reuse pre-verified authorized cache file)
    let (acq_status, acq_note, acquired_path) = if let Some(cached_path) = preexisting_local_cached_audio {
        if cached_path.exists() {
            (
                AcquisitionStatus::CachedAuthorized,
                "Reused locally cached authorized audio file (offline-ready)".to_string(),
                Some(cached_path.to_path_buf()),
            )
        } else {
            stage_3_authorized_acquisition(&parsed, authorized_stream, downloader, db).await
        }
    } else {
        stage_3_authorized_acquisition(&parsed, authorized_stream, downloader, db).await
    };

    // Stage 4 & 5: Temporary caching (10-15 track cap) + Local Audio Analysis
    let mut cached_entry = None;
    let mut local_analysis = None;

    if acq_status == AcquisitionStatus::CachedAuthorized {
        if let Some(ref audio_path) = acquired_path {
            if let Ok(entry) = stage_4_cache_temporary_audio(
                cache_mgr,
                room_id,
                Some(submission_id),
                &metadata.song_id,
                audio_path,
                db,
            ) {
                cached_entry = Some(entry);
            }

            let is_already_analyzed = metadata_has_validated_beatgrid(&metadata);

            if is_already_analyzed {
                info!(
                    "Catalogue hit for '{}' already has validated beatgrid profile (BPM: {:?}, Key: {:?}, status: {}). Reusing!",
                    metadata.title,
                    metadata.original_bpm,
                    metadata.camelot_key,
                    metadata.processing_status
                );
                if let (Some(orig_bpm), Some(half_bpm), Some(double_bpm), Some(ref key), Some(ref camelot)) = (
                    metadata.original_bpm,
                    metadata.half_time_bpm,
                    metadata.double_time_bpm,
                    metadata.musical_key.as_ref(),
                    metadata.camelot_key.as_ref(),
                ) {
                    let parsed_tp = metadata
                        .beat_grid_json
                        .as_deref()
                        .and_then(|j| serde_json::from_str::<TrackTimingProfile>(j).ok());
                    local_analysis = Some(LocalAnalysisResult {
                        duration_ms: metadata.duration_ms,
                        original_bpm: orig_bpm,
                        half_time_bpm: half_bpm,
                        double_time_bpm: double_bpm,
                        bpm_confidence: metadata.bpm_confidence.unwrap_or(0.5),
                        musical_key: key.to_string(),
                        camelot_key: camelot.to_string(),
                        key_confidence: metadata.key_confidence.unwrap_or(0.5),
                        beat_grid_json: metadata.beat_grid_json.clone().unwrap_or_else(|| "{}".to_string()),
                        phrase_markers_json: metadata.phrase_markers_json.clone().unwrap_or_else(|| "[]".to_string()),
                        overall_energy: metadata.overall_energy.unwrap_or(0.7),
                        danceability: metadata.danceability.unwrap_or(0.7),
                        beatgrid_confidence: parsed_tp.as_ref().map(|t| t.beatgrid_confidence).unwrap_or(0.35),
                        beatgrid_validation_tier: parsed_tp
                            .as_ref()
                            .map(|t| t.beatgrid_validation_tier.clone())
                            .unwrap_or_else(|| "predicted".to_string()),
                        analysis_status: metadata.processing_status.clone(),
                    });
                }
            } else if let Ok(analysis) = stage_5_local_audio_analysis(audio_path, &metadata.song_id) {
                apply_local_analysis_to_metadata(&mut metadata, &analysis);
                metadata_source = "local_analysis".to_string();

                let _ = db.upsert_global_song_metadata(
                    &metadata,
                    Some((
                        &parsed.canonical_url,
                        parsed.provider.as_str(),
                        &parsed.video_id,
                    )),
                );

                info!(
                    "Stage 5 local audio analysis complete for '{}': {:.1} BPM ({} / {}), key {}, tier {}",
                    metadata.title,
                    analysis.original_bpm,
                    analysis.half_time_bpm,
                    analysis.double_time_bpm,
                    analysis.camelot_key,
                    analysis.beatgrid_validation_tier
                );
                local_analysis = Some(analysis);
            }
        }
    }

    // Stage 6: Metadata-Only Synchronization (only publish if freshly analyzed or not yet in cloud)
    let sync_outbox_id = if matches!(metadata.processing_status.as_str(), "analyzed" | "verified")
        && metadata_source == "local_analysis"
    {
        stage_6_sync_metadata_only(&parsed, &metadata, sync_mgr, db).await.ok()
    } else {
        None
    };

    Ok(PipelineOutcome {
        parsed,
        metadata,
        metadata_source,
        acquisition_status: acq_status,
        acquisition_note: acq_note,
        cached_entry,
        local_analysis,
        sync_outbox_id,
    })
}

#[cfg(test)]
mod stage2_pipeline_tests {
    use super::*;

    fn sample_metadata(processing_status: &str, tier: &str) -> GlobalSongMetadata {
        let mut tp = TrackTimingProfile::default();
        tp.beatgrid_validation_tier = tier.to_string();
        if tier != "predicted" {
            tp.beatgrid_confidence = 0.78;
        }
        GlobalSongMetadata {
            song_id: "gsng_test_1".to_string(),
            canonical_fingerprint: "fp_test_1".to_string(),
            title: "Guest Track".to_string(),
            artist: "Artist".to_string(),
            version_tag: "original".to_string(),
            duration_ms: 180_000,
            original_bpm: Some(126.0),
            half_time_bpm: Some(63.0),
            double_time_bpm: Some(252.0),
            bpm_confidence: Some(0.88),
            musical_key: Some("C Major".to_string()),
            camelot_key: Some("8B".to_string()),
            key_confidence: Some(0.86),
            beat_grid_json: Some(serde_json::to_string(&tp).unwrap()),
            phrase_markers_json: Some("[]".to_string()),
            overall_energy: Some(0.75),
            danceability: Some(0.80),
            genre_tags: vec![],
            mood_tags: vec![],
            analysis_version: CURRENT_LOCAL_ANALYSIS_VERSION,
            analysis_confidence: 0.82,
            processing_status: processing_status.to_string(),
            source_urls: vec![],
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn validated_profile_gate_prevents_unvalidated_grid_reuse_and_governs_verified_status() {
        let legacy_predicted = sample_metadata("analyzed", "predicted");
        assert!(!metadata_has_validated_beatgrid(&legacy_predicted));

        let audio_ok = sample_metadata("verified", "audio_validated");
        assert!(metadata_has_validated_beatgrid(&audio_ok));

        let bar_ok = sample_metadata("verified", "verified_bar_structure");
        assert!(metadata_has_validated_beatgrid(&bar_ok));

        let mut target = sample_metadata("metadata_only", "predicted");
        let predicted_only = LocalAnalysisResult {
            duration_ms: 180_000,
            original_bpm: 120.0,
            half_time_bpm: 60.0,
            double_time_bpm: 240.0,
            bpm_confidence: 0.40,
            musical_key: "C Major".to_string(),
            camelot_key: "8B".to_string(),
            key_confidence: 0.70,
            beat_grid_json: "{}".to_string(),
            phrase_markers_json: "[]".to_string(),
            overall_energy: 0.6,
            danceability: 0.6,
            beatgrid_confidence: 0.25,
            beatgrid_validation_tier: "predicted".to_string(),
            analysis_status: "analyzed".to_string(),
        };
        apply_local_analysis_to_metadata(&mut target, &predicted_only);
        assert_eq!(target.processing_status, "analyzed");

        let verified_res = LocalAnalysisResult {
            beatgrid_confidence: 0.84,
            beatgrid_validation_tier: "verified_bar_structure".to_string(),
            analysis_status: "verified".to_string(),
            ..predicted_only
        };
        apply_local_analysis_to_metadata(&mut target, &verified_res);
        assert_eq!(target.processing_status, "verified");
        assert_eq!(target.analysis_version, CURRENT_LOCAL_ANALYSIS_VERSION);

        // Legacy v2/v4 metadata and stripped cloud metadata never reuse old DSP values
        let mut stale_v4 = sample_metadata("verified", "verified_bar_structure");
        stale_v4.analysis_version = 4;
        assert!(!metadata_has_validated_beatgrid(&stale_v4));

        stale_v4.genre_tags = vec!["punjabi".to_string()];
        stale_v4.source_urls = vec!["https://www.youtube.com/watch?v=demo1234567".to_string()];
        strip_to_song_list_only(&mut stale_v4);
        assert_eq!(stale_v4.title, "Guest Track");
        assert_eq!(stale_v4.genre_tags, vec!["punjabi".to_string()]);
        assert_eq!(stale_v4.source_urls.len(), 1);
        assert!(stale_v4.original_bpm.is_none());
        assert!(stale_v4.overall_energy.is_none());
        assert!(stale_v4.beat_grid_json.is_none());
        assert_eq!(stale_v4.processing_status, "metadata_only");
    }
}
