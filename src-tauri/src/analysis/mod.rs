pub mod audience_heatmap;
pub mod beat_grid;
pub mod bpm_detector;
pub mod key_detector;
pub mod phrase_detector;
pub mod timeline_aligner;

use std::path::Path;
use anyhow::Result;

use crate::analysis::audience_heatmap::AudienceHeatmapAdapter;
use crate::analysis::beat_grid::{BeatGridGenerator, BeatGridValidator};
use crate::analysis::bpm_detector::BpmDetector;
use crate::analysis::key_detector::KeyDetector;
use crate::analysis::phrase_detector::PhraseDetector;
use crate::audio::decoder::decode_audio_file;
use crate::db::models::{TrackAnalysis, TrackTimingProfile};
use crate::dj::hook_usability::HookUsabilityEvaluator;

#[allow(dead_code)]
pub struct FullAnalysisResult {
    pub analysis: TrackAnalysis,
    pub beat_grid: Vec<crate::db::models::BeatGridPoint>,
    pub phrase_markers: Vec<crate::db::models::PhraseMarker>,
    pub timing_profile: TrackTimingProfile,
    pub duration_ms: u64,
    pub sample_rate: u32,
    pub channels: u32,
}

pub fn analyze_track_file<P: AsRef<Path>>(track_id: &str, file_path: P) -> Result<FullAnalysisResult> {
    let decoded = decode_audio_file(file_path)?;
    let (bpm, bpm_confidence, tempo_map, tempo_drift_bpm, is_variable_tempo) =
        BpmDetector::detect_tempo_map(&decoded.samples, decoded.sample_rate, decoded.duration_ms);
    let (key_name, camelot_key, key_confidence) = KeyDetector::detect_key(&decoded.samples, decoded.sample_rate);
    
    let (downbeat_offset_ms, downbeat_confidence) = BpmDetector::detect_downbeat(&decoded.samples, decoded.sample_rate, bpm);
    let meter = BpmDetector::detect_meter(&decoded.samples, decoded.sample_rate, bpm, downbeat_offset_ms);
    let phrase_res = PhraseDetector::analyze_phrasing_full(
        &decoded.samples,
        decoded.sample_rate,
        bpm,
        downbeat_offset_ms,
        meter.beats_per_bar,
        decoded.duration_ms,
    );
    let rhythm_res = BpmDetector::detect_rhythm_and_percussion(
        &decoded.samples,
        decoded.sample_rate,
        bpm,
        downbeat_offset_ms,
        &meter,
        decoded.duration_ms,
    );

    // 1. Predicted Beatgrid (arithmetic prediction from tempo map + downbeat offset)
    let predicted_grid = BeatGridGenerator::generate_variable_grid(
        &tempo_map,
        downbeat_offset_ms,
        meter.beats_per_bar,
        decoded.duration_ms,
        0.35,
    );

    // 2. Multi-Evidence Audio Validation -> produces validated_beatgrid & strict verification tier
    let bg_validation = BeatGridValidator::validate_beatgrid(
        &decoded.samples,
        decoded.sample_rate,
        decoded.duration_ms,
        &predicted_grid,
        &tempo_map,
        &meter,
        downbeat_confidence,
        tempo_drift_bpm,
    );
    let beatgrid_confidence = bg_validation.beatgrid_confidence;
    let beat_grid = bg_validation.validated_beat_grid;
    let beat_timestamps_ms = bg_validation.beat_timestamps_ms;
    let downbeat_timestamps_ms = bg_validation.downbeat_timestamps_ms;

    let (leading_silence_ms, trailing_silence_ms) =
        BpmDetector::detect_silence_bounds_ms(&decoded.samples, decoded.sample_rate);
    let mut timing_profile = TrackTimingProfile {
        average_bpm: bpm,
        beatgrid_confidence,
        bpm_confidence,
        downbeat_confidence,
        downbeat_offset_ms,
        is_variable_tempo,
        tempo_drift_bpm,
        meter: meter.clone(),
        tempo_map,
        beat_timestamps_ms,
        downbeat_timestamps_ms,
        alternative_bpms: rhythm_res.alternative_bpms,
        sub_bass_energy: phrase_res.sub_bass_energy,
        mid_energy: phrase_res.mid_energy,
        high_energy: phrase_res.high_energy,
        dynamic_range_db: phrase_res.dynamic_range_db,
        kick_presence: rhythm_res.kick_presence,
        snare_clap_presence: rhythm_res.snare_clap_presence,
        hihat_presence: rhythm_res.hihat_presence,
        syncopation_index: rhythm_res.syncopation_index,
        rhythmic_pattern_detected: rhythm_res.rhythmic_pattern_detected,
        rhythm_confidence: rhythm_res.rhythm_confidence,
        has_lead_vocal: phrase_res.has_lead_vocal,
        has_backing_vocal: phrase_res.has_backing_vocal,
        vocal_confidence: phrase_res.vocal_confidence,
        first_musical_ms: phrase_res.first_musical_ms,
        dialogue_end_ms: phrase_res.dialogue_end_ms,
        main_drop_ms: phrase_res.main_drop_ms,
        first_vocal_entry_ms: phrase_res.first_vocal_entry_ms,
        first_hook_ms: phrase_res.first_hook_ms,
        has_theatrical_alaap: phrase_res.has_theatrical_alaap,
        theatrical_alaap_start_ms: phrase_res.theatrical_alaap_start_ms,
        theatrical_alaap_end_ms: phrase_res.theatrical_alaap_end_ms,
        mix_in_point_ms: phrase_res.mix_in_ms,
        mix_out_point_ms: phrase_res.mix_out_ms,
        hook_candidates: Vec::new(),
        timeline_alignment: None,
        profile_version: 5,
        predicted_beatgrid_ms: bg_validation.predicted_beatgrid_ms,
        beatgrid_validation_tier: bg_validation.validation_tier,
        downbeat_phase_confirmed: bg_validation.downbeat_phase_confirmed,
        bar_structure_confirmed: bg_validation.bar_structure_confirmed,
        matched_beat_ratio: bg_validation.matched_beat_ratio,
        median_residual_ms: bg_validation.median_residual_ms,
        p90_residual_ms: bg_validation.p90_residual_ms,
        snapped_beats_count: bg_validation.snapped_beats_count,
        onset_agreement_score: bg_validation.onset_agreement_score,
        periodicity_consistency: bg_validation.periodicity_consistency,
        drift_stability_score: bg_validation.drift_stability_score,
        leading_silence_ms,
        trailing_silence_ms,
    };

    let phrase_markers = phrase_res.phrases;

    // Stage 1 initial musical candidate extraction & Stage 4 baseline usability:
    let mut initial_candidates = AudienceHeatmapAdapter::extract_musical_hook_candidates(
        track_id,
        &phrase_markers,
        &timing_profile,
        decoded.duration_ms,
    );
    HookUsabilityEvaluator::evaluate_candidates(
        &mut initial_candidates,
        &timing_profile,
        &phrase_markers,
        decoded.duration_ms,
    );
    timing_profile.hook_candidates = initial_candidates;
    let overall_energy = phrase_res.overall_energy;
    let dance_suitability = phrase_res.dance_suitability;
    let mix_in_ms = phrase_res.mix_in_ms;
    let mix_out_ms = phrase_res.mix_out_ms;

    let analysis = TrackAnalysis {
        track_id: track_id.to_string(),
        bpm,
        bpm_confidence,
        key_name,
        camelot_key,
        key_confidence,
        time_signature_num: meter.beats_per_bar as i32,
        time_signature_den: if meter.meter_label == "6/8" { 8 } else { 4 },
        downbeat_offset_ms,
        phrase_length_bars: 32,
        overall_energy,
        dance_suitability,
        recommended_mix_in_ms: mix_in_ms,
        recommended_mix_out_ms: mix_out_ms,
        analysis_version: 3,
        analyzed_at: chrono::Utc::now().timestamp_millis(),
        manual_override: false,
    };

    Ok(FullAnalysisResult {
        analysis,
        beat_grid,
        phrase_markers,
        timing_profile,
        duration_ms: decoded.duration_ms,
        sample_rate: decoded.sample_rate,
        channels: decoded.channels,
    })
}

#[cfg(test)]
mod stage2_real_audio_tests {
    use super::*;

    #[test]
    fn real_cached_mp3_validation_measures_audio_evidence() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("dhun_temp_cache");
        if !dir.is_dir() {
            return;
        }

        let mut files: Vec<_> = std::fs::read_dir(dir)
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("mp3"))
            .collect();
        files.sort();
        files.truncate(3);

        for mp3 in &files {
            let name = mp3.file_name().unwrap().to_string_lossy().to_string();
            let res = analyze_track_file(&name, mp3).expect("analyze real mp3");
            let tp = &res.timing_profile;
            println!(
                "REAL_AUDIO_AUDIT file={} bpm={:.1} tier={} conf={:.2} matched={:.3} med_res={:.1}ms p90_res={:.1}ms onset={:.3} period={:.3} drift_stab={:.3} snapped={} db_ok={} bar_ok={}",
                name,
                tp.average_bpm,
                tp.beatgrid_validation_tier,
                tp.beatgrid_confidence,
                tp.matched_beat_ratio,
                tp.median_residual_ms,
                tp.p90_residual_ms,
                tp.onset_agreement_score,
                tp.periodicity_consistency,
                tp.drift_stability_score,
                tp.snapped_beats_count,
                tp.downbeat_phase_confirmed,
                tp.bar_structure_confirmed
            );
            assert_eq!(tp.predicted_beatgrid_ms.len(), tp.beat_timestamps_ms.len());
            assert!(matches!(
                tp.beatgrid_validation_tier.as_str(),
                "predicted" | "audio_validated" | "verified_bar_structure"
            ));
            assert!(tp.beatgrid_confidence >= 0.15 && tp.beatgrid_confidence <= 0.98);
        }
    }
}

