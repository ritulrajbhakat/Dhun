use serde::{Deserialize, Serialize};
use crate::db::models::{PhraseMarker, TrackTimingProfile};
use crate::dj::levels::DjLevel;
use crate::dj::selector::calculate_camelot_compatibility;

/// Configurable tempo-matching & audio-quality policy (never a single hard-coded BPM delta).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TempoQualityPolicy {
    pub max_direct_stretch_pct: f64,
    pub max_half_double_stretch_pct: f64,
    pub max_gradual_ramp_pct: f64,
    pub min_beatgrid_confidence: f64,
    pub max_variable_drift_bpm: f64,
    pub allow_three_quarter_bridge: bool,
}

impl TempoQualityPolicy {
    pub fn for_dj_level(level: DjLevel) -> Self {
        match level {
            DjLevel::Level1TwoDeckMixer => Self {
                max_direct_stretch_pct: 4.0,
                max_half_double_stretch_pct: 0.0,
                max_gradual_ramp_pct: 0.0,
                min_beatgrid_confidence: 0.55,
                max_variable_drift_bpm: 3.0,
                allow_three_quarter_bridge: false,
            },
            DjLevel::Level2SmartMixing => Self {
                max_direct_stretch_pct: 8.0,
                max_half_double_stretch_pct: 6.0,
                max_gradual_ramp_pct: 0.0,
                min_beatgrid_confidence: 0.50,
                max_variable_drift_bpm: 3.5,
                allow_three_quarter_bridge: false,
            },
            DjLevel::Level3AdvancedPerformance => Self {
                max_direct_stretch_pct: 10.0,
                max_half_double_stretch_pct: 8.0,
                max_gradual_ramp_pct: 11.0,
                min_beatgrid_confidence: 0.48,
                max_variable_drift_bpm: 4.0,
                allow_three_quarter_bridge: true,
            },
            DjLevel::Level4CreativeTools => Self {
                max_direct_stretch_pct: 12.0,
                max_half_double_stretch_pct: 10.0,
                max_gradual_ramp_pct: 16.0,
                min_beatgrid_confidence: 0.45,
                max_variable_drift_bpm: 4.5,
                allow_three_quarter_bridge: true,
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BpmRelationship {
    Direct,
    HalfTime,
    DoubleTime,
    ThreeQuarterBridge,
    GradualTempoRamp,
    NoBeatmatch,
}

impl BpmRelationship {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::HalfTime => "half_time",
            Self::DoubleTime => "double_time",
            Self::ThreeQuarterBridge => "three_quarter_bridge",
            Self::GradualTempoRamp => "gradual_tempo_ramp",
            Self::NoBeatmatch => "no_beatmatch",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EqBassHandoverSchedule {
    pub incoming_low_cut_until_frac: f64,
    pub bass_swap_at_frac: f64,
    pub outgoing_low_cut_at_frac: f64,
    pub mid_carve_db: f64,
    pub high_handover_frac: f64,
    #[serde(default)]
    pub lookahead_vocal_ducking_sec: Option<f64>,
    #[serde(default)]
    pub lookahead_vocal_ducking_db: Option<f64>,
    #[serde(default)]
    pub filter_resonance_q: Option<f64>,
    #[serde(default)]
    pub tension_fill_type: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RejectedTechniqueAlternative {
    pub technique: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExposureWindowPolicy {
    pub min_listening_sec: f64,
    pub min_hook_exposure_sec: f64,
    pub target_window_sec: f64,
    pub hard_max_exposure_sec: f64,
}

impl ExposureWindowPolicy {
    pub fn for_track(duration_sec: f64, target_energy: f64) -> Self {
        let safe_dur = duration_sec.max(4.0);
        let e = target_energy.clamp(0.0, 1.0);
        let min_listening_sec = if safe_dur < 24.0 {
            (safe_dur * 0.45).clamp(4.0, 10.0)
        } else if e >= 0.78 {
            10.0
        } else {
            12.0
        };
        let min_hook_exposure_sec = if e >= 0.80 {
            10.0
        } else if e < 0.65 {
            15.0
        } else {
            12.0
        };
        let target_window_sec = (150.0 - e * 30.0).clamp(120.0, 150.0);
        Self {
            min_listening_sec,
            min_hook_exposure_sec,
            target_window_sec,
            hard_max_exposure_sec: 180.0,
        }
    }
}

pub fn extract_verified_hook_windows(
    sections: &[PhraseMarker],
    timing_profile: Option<&TrackTimingProfile>,
    duration_sec: f64,
) -> Vec<(f64, f64)> {
    let safe_dur = duration_sec.max(0.0);
    let mut raw: Vec<(f64, f64)> = Vec::new();
    if let Some(tp) = timing_profile {
        for cand in &tp.hook_candidates {
            let aligned_ok = cand.is_aligned_hook
                || matches!(cand.alignment_status, crate::db::models::TimelineAlignmentStatus::Verified);
            if !aligned_ok
                || !(cand.is_musical_hook || cand.is_audience_popular)
                || cand.combined_hook_score < 0.55
            {
                continue;
            }
            let st_ms = if cand.audio_start_ms > 0 { cand.audio_start_ms } else { cand.entry_cue_ms };
            let en_ms = if cand.audio_end_ms > 0 { cand.audio_end_ms } else { cand.exit_cue_ms };
            let st = (st_ms as f64 / 1000.0).max(0.0);
            let en = (en_ms as f64 / 1000.0).min(safe_dur);
            if en > st + 2.5 {
                raw.push((st, en));
            }
        }
    }
    for sec in sections {
        if sec.confidence < 0.55 {
            continue;
        }
        if matches!(sec.section_type.as_str(), "chorus" | "hook" | "drop" | "peak") {
            let st = (sec.start_ms as f64 / 1000.0).max(0.0);
            let en = (sec.end_ms as f64 / 1000.0).min(safe_dur);
            if en > st + 2.5 {
                raw.push((st, en));
            }
        }
    }
    if raw.is_empty() {
        return raw;
    }
    raw.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut merged: Vec<(f64, f64)> = Vec::with_capacity(raw.len());
    for (st, en) in raw {
        if let Some(last) = merged.last_mut() {
            if st <= last.1 + 0.1 {
                if en > last.1 {
                    last.1 = en;
                }
                continue;
            }
        }
        merged.push((st, en));
    }
    merged
}

pub fn cumulative_hook_exposure_sec(
    verified_hooks: &[(f64, f64)],
    from_sec: f64,
    to_sec: f64,
) -> f64 {
    if to_sec <= from_sec {
        return 0.0;
    }
    let mut total = 0.0;
    for &(hs, he) in verified_hooks {
        let lo = hs.max(from_sec);
        let hi = he.min(to_sec);
        if hi > lo {
            total += hi - lo;
        }
    }
    total
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackTransitionInput {
    pub track_id: String,
    pub deck_id: usize,
    pub title: String,
    pub artist: String,
    pub duration_sec: f64,
    pub current_pos_sec: f64,
    pub bpm: Option<f64>,
    pub camelot_key: Option<String>,
    pub overall_energy: Option<f64>,
    pub genre_tags: Vec<String>,
    pub sections: Vec<PhraseMarker>,
    pub timing_profile: Option<TrackTimingProfile>,
    #[serde(default)]
    pub vocal_density: Option<f64>,
    #[serde(default)]
    pub is_electronic_dance: bool,
    #[serde(default)]
    pub is_acoustic_ballad: bool,
    #[serde(default)]
    pub is_percussion_heavy: bool,
    #[serde(default)]
    pub predicted_energy_direction: Option<String>,
    #[serde(default)]
    pub vocal_style: Option<String>,
    #[serde(default)]
    pub cue_in_sec: Option<f64>,
    #[serde(default)]
    pub max_exposure_sec: Option<f64>,
    #[serde(default)]
    pub exposure_policy: Option<ExposureWindowPolicy>,
}

impl Default for TrackTransitionInput {
    fn default() -> Self {
        Self {
            track_id: String::new(),
            deck_id: 0,
            title: String::new(),
            artist: String::new(),
            duration_sec: 180.0,
            current_pos_sec: 0.0,
            bpm: None,
            camelot_key: None,
            overall_energy: None,
            genre_tags: Vec::new(),
            sections: Vec::new(),
            timing_profile: None,
            vocal_density: None,
            is_electronic_dance: false,
            is_acoustic_ballad: false,
            is_percussion_heavy: false,
            predicted_energy_direction: None,
            vocal_style: None,
            cue_in_sec: None,
            max_exposure_sec: None,
            exposure_policy: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PartyDecisionContext {
    pub dj_level: DjLevel,
    pub mood_id: String,
    pub target_energy: f64,
    pub recent_techniques: Vec<String>,
    pub tempo_policy: TempoQualityPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransitionDecisionPlan {
    /// `"planned"` | `"rejected"` | `"deferred"`
    pub status: String,
    pub outgoing_track_id: String,
    pub outgoing_deck_id: usize,
    pub incoming_track_id: String,
    pub incoming_deck_id: usize,
    pub outgoing_mix_out_sec: f64,
    pub outgoing_phrase_boundary_sec: f64,
    pub incoming_mix_in_sec: f64,
    pub incoming_phrase_boundary_sec: f64,
    pub outgoing_section_type: String,
    pub incoming_section_type: String,
    pub current_bpm: Option<f64>,
    pub incoming_bpm: Option<f64>,
    pub target_bpm: Option<f64>,
    pub bpm_relationship: BpmRelationship,
    pub tempo_adjustment_pct: f64,
    pub tempo_direction: String, // "up" | "down" | "none"
    pub incoming_playback_rate: f64,
    pub outgoing_target_rate: f64,
    pub beat_alignment_offset_sec: f64,
    pub meter_compatible: bool,
    pub meter_summary: String,
    pub beatgrid_confidence: f64,
    #[serde(default = "default_metric_conf")]
    pub bpm_confidence: f64,
    #[serde(default = "default_metric_conf")]
    pub downbeat_confidence: f64,
    #[serde(default = "default_metric_conf")]
    pub meter_confidence: f64,
    pub duration_beats: u32,
    pub duration_bars: u32,
    pub duration_sec: f64,
    #[serde(default = "default_crossfade_sec")]
    pub audio_crossfade_sec: f64,
    #[serde(default = "default_crossfade_sec")]
    pub musical_duration_sec: f64,
    pub vocal_overlap_policy: String,
    pub energy_progression: String,
    #[serde(default = "default_musical_purpose")]
    pub musical_purpose: String,
    #[serde(default = "default_vocal_handover_type")]
    pub vocal_handover_type: String,
    pub eq_bass_handover_schedule: EqBassHandoverSchedule,
    pub selected_technique: String,
    pub scheduled_execution_sec: f64,
    pub confidence: f64,
    #[serde(default)]
    pub layered_deck_id: Option<usize>,
    #[serde(default)]
    pub layered_role: Option<String>,
    pub reasons: Vec<String>,
    pub rejected_alternatives: Vec<RejectedTechniqueAlternative>,
    pub rejection_reason: Option<String>,
    #[serde(default)]
    pub outgoing_cue_in_sec: f64,
    #[serde(default = "default_min_listening_val")]
    pub min_listening_sec: f64,
    #[serde(default = "default_min_hook_val")]
    pub min_hook_exposure_sec: f64,
    #[serde(default = "default_target_window_val")]
    pub target_window_sec: f64,
    #[serde(default = "default_max_exposure_val")]
    pub max_exposure_sec: f64,
    #[serde(default)]
    pub hook_verified: bool,
    #[serde(default)]
    pub selected_exit_reason: String,
    #[serde(default)]
    pub max_exposure_enforced: bool,
}

fn default_min_listening_val() -> f64 {
    12.0
}

fn default_min_hook_val() -> f64 {
    12.0
}

fn default_target_window_val() -> f64 {
    135.0
}

fn default_max_exposure_val() -> f64 {
    180.0
}

fn default_musical_purpose() -> String {
    "preserve_dance_momentum".to_string()
}

fn default_vocal_handover_type() -> String {
    "clean_instrumental".to_string()
}

fn default_crossfade_sec() -> f64 {
    2.0
}

fn default_metric_conf() -> f64 {
    0.85
}

#[derive(Debug, Clone)]
struct MoodRhythmProfile {
    is_indian_vocal_centric: bool,
    is_percussion_heavy_dhol: bool,
    is_cyclic_folk_garba: bool,
    is_electronic_club: bool,
    prefer_short_clean_mix: bool,

    // Specific 14-Mood Personality Flags
    is_shaadi_regal: bool,
    is_baraat_dhol_procession: bool,
    is_mehendi_warmth: bool,
    is_haldi_folk: bool,
    is_sangeet_choreography: bool,
    is_desi_club: bool,
    is_punjabi_tashan: bool,
    is_garba_cyclic: bool,
    is_dandiya_sticks: bool,
    is_retro_bollywood: bool,
    is_house_party: bool,
    is_cocktail_lounge: bool,
    is_festival_mainstage: bool,
    is_international_global: bool,
}

fn classify_mood_rhythm(mood_id: &str, out_genres: &[String], in_genres: &[String]) -> MoodRhythmProfile {
    let m = mood_id.to_lowercase();
    let all_genres = out_genres
        .iter()
        .chain(in_genres.iter())
        .map(|g| g.to_lowercase())
        .collect::<Vec<_>>()
        .join(" ");

    let is_shaadi_regal = m.contains("shaadi");
    let is_baraat_dhol_procession = m.contains("baraat");
    let is_mehendi_warmth = m.contains("mehendi");
    let is_haldi_folk = m.contains("haldi");
    let is_sangeet_choreography = m.contains("sangeet");
    let is_desi_club = m.contains("desi_club");
    let is_punjabi_tashan = m.contains("punjabi_tashan");
    let is_garba_cyclic = m.contains("garba") && !m.contains("dandiya");
    let is_dandiya_sticks = m.contains("dandiya");
    let is_retro_bollywood = m.contains("retro");
    let is_house_party = m.contains("house_party");
    let is_cocktail_lounge = m.contains("cocktail");
    let is_festival_mainstage = m.contains("festival");
    let is_international_global = m.contains("international");

    let is_cyclic_folk_garba = is_garba_cyclic
        || is_dandiya_sticks
        || all_genres.contains("garba")
        || all_genres.contains("dandiya");
    let is_percussion_heavy_dhol = is_baraat_dhol_procession
        || is_punjabi_tashan
        || all_genres.contains("dhol")
        || all_genres.contains("bhangra");
    let is_indian_vocal_centric = is_shaadi_regal
        || is_mehendi_warmth
        || is_haldi_folk
        || is_sangeet_choreography
        || is_retro_bollywood
        || all_genres.contains("bollywood")
        || all_genres.contains("punjabi")
        || all_genres.contains("sufi");
    let is_electronic_club = is_desi_club
        || is_festival_mainstage
        || is_cocktail_lounge
        || m.contains("house")
        || m.contains("club")
        || all_genres.contains("edm")
        || all_genres.contains("house")
        || all_genres.contains("techno")
        || all_genres.contains("remix");

    MoodRhythmProfile {
        is_indian_vocal_centric,
        is_percussion_heavy_dhol,
        is_cyclic_folk_garba,
        is_electronic_club,
        prefer_short_clean_mix: is_baraat_dhol_procession || (is_percussion_heavy_dhol && !is_shaadi_regal && !is_mehendi_warmth),
        is_shaadi_regal,
        is_baraat_dhol_procession,
        is_mehendi_warmth,
        is_haldi_folk,
        is_sangeet_choreography,
        is_desi_club,
        is_punjabi_tashan,
        is_garba_cyclic,
        is_dandiya_sticks,
        is_retro_bollywood,
        is_house_party,
        is_cocktail_lounge,
        is_festival_mainstage,
        is_international_global,
    }
}

/// Evaluates local BPM at `position_sec` using the track's variable tempo map when available.
pub fn local_bpm_at_sec(track: &TrackTransitionInput, position_sec: f64) -> Option<f64> {
    if let Some(ref tp) = track.timing_profile {
        let pos_ms = (position_sec * 1000.0).round() as i64;
        if let Some(seg) = tp
            .tempo_map
            .iter()
            .find(|s| pos_ms >= s.start_ms && pos_ms <= s.end_ms)
            .or_else(|| tp.tempo_map.last())
        {
            if seg.bpm > 40.0 {
                return Some(seg.bpm);
            }
        }
        if tp.average_bpm > 40.0 {
            return Some(tp.average_bpm);
        }
    }
    track.bpm.filter(|b| *b > 40.0)
}

#[derive(Debug, Clone)]
pub struct BpmDecisionResult {
    pub relationship: BpmRelationship,
    pub target_bpm: Option<f64>,
    pub incoming_playback_rate: f64,
    pub outgoing_target_rate: f64,
    pub adjustment_pct: f64,
    pub direction: String,
    pub reason: String,
}

/// Evaluates all 6 BPM relationships deterministically under `TempoQualityPolicy`,
/// respecting beatgrid confidence, variable-tempo stability, and meter compatibility.
pub fn evaluate_bpm_relationship(
    out_bpm: Option<f64>,
    in_bpm: Option<f64>,
    beatgrid_conf: f64,
    meter_compatible: bool,
    out_variable: bool,
    in_variable: bool,
    policy: &TempoQualityPolicy,
) -> BpmDecisionResult {
    let (Some(a), Some(b)) = (out_bpm, in_bpm) else {
        return BpmDecisionResult {
            relationship: BpmRelationship::NoBeatmatch,
            target_bpm: None,
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            adjustment_pct: 0.0,
            direction: "none".to_string(),
            reason: "BPM unavailable on one or both tracks — refusing forced beatmatch.".to_string(),
        };
    };

    if beatgrid_conf < policy.min_beatgrid_confidence {
        return BpmDecisionResult {
            relationship: BpmRelationship::NoBeatmatch,
            target_bpm: Some(b),
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            adjustment_pct: 0.0,
            direction: "none".to_string(),
            reason: format!(
                "Beatgrid confidence ({:.0}%) below quality threshold ({:.0}%) — no beatmatch.",
                beatgrid_conf * 100.0,
                policy.min_beatgrid_confidence * 100.0
            ),
        };
    }

    if !meter_compatible {
        return BpmDecisionResult {
            relationship: BpmRelationship::NoBeatmatch,
            target_bpm: Some(b),
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            adjustment_pct: 0.0,
            direction: "none".to_string(),
            reason: "Incompatible rhythmic meters (e.g., 3/4 or 6/8 vs 4/4) — preserving natural rhythm without beatmatch.".to_string(),
        };
    }

    if out_variable || in_variable {
        let direct_pct = ((a - b).abs() / a) * 100.0;
        if direct_pct <= 3.0 {
            let rate = (a / b).clamp(0.97, 1.03);
            return BpmDecisionResult {
                relationship: BpmRelationship::Direct,
                target_bpm: Some(a),
                incoming_playback_rate: rate,
                outgoing_target_rate: 1.0,
                adjustment_pct: ((rate - 1.0).abs() * 1000.0).round() / 10.0,
                direction: if rate > 1.001 { "up" } else if rate < 0.999 { "down" } else { "none" }.to_string(),
                reason: "Variable-tempo tracks within 3% local BPM — light direct beat-assist.".to_string(),
            };
        }
        return BpmDecisionResult {
            relationship: BpmRelationship::NoBeatmatch,
            target_bpm: Some(b),
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            adjustment_pct: 0.0,
            direction: "none".to_string(),
            reason: "Variable live percussion tempo drift detected — avoiding pitch stretch to preserve rhythmic character.".to_string(),
        };
    }

    let make_dir = |rate: f64| -> String {
        if rate > 1.001 {
            "up".to_string()
        } else if rate < 0.999 {
            "down".to_string()
        } else {
            "none".to_string()
        }
    };

    // 1. Direct match
    let direct_rate = a / b;
    let direct_pct = (direct_rate - 1.0).abs() * 100.0;
    if direct_pct <= policy.max_direct_stretch_pct {
        return BpmDecisionResult {
            relationship: BpmRelationship::Direct,
            target_bpm: Some(a),
            incoming_playback_rate: (direct_rate * 1000.0).round() / 1000.0,
            outgoing_target_rate: 1.0,
            adjustment_pct: (direct_pct * 10.0).round() / 10.0,
            direction: make_dir(direct_rate),
            reason: format!(
                "Direct BPM match ({:.1} → {:.1} BPM, {:.1}% pitch shift within {:.0}% quality policy).",
                b, a, direct_pct, policy.max_direct_stretch_pct
            ),
        };
    }

    // 2. Half-time relationship (incoming is ~half of outgoing, e.g. 64 BPM into 128 BPM)
    if policy.max_half_double_stretch_pct > 0.0 {
        let half_rate = a / (b * 2.0);
        let half_pct = (half_rate - 1.0).abs() * 100.0;
        if half_pct <= policy.max_half_double_stretch_pct {
            return BpmDecisionResult {
                relationship: BpmRelationship::HalfTime,
                target_bpm: Some(a * 0.5),
                incoming_playback_rate: (half_rate * 1000.0).round() / 1000.0,
                outgoing_target_rate: 1.0,
                adjustment_pct: (half_pct * 10.0).round() / 10.0,
                direction: make_dir(half_rate),
                reason: format!(
                    "Half-time rhythmic lock ({:.1} BPM groove aligned 1:2 with {:.1} BPM, {:.1}% trim).",
                    b, a, half_pct
                ),
            };
        }

        // 3. Double-time relationship (incoming is ~double of outgoing, e.g. 140 BPM into 70 BPM)
        let double_rate = a / (b * 0.5);
        let double_pct = (double_rate - 1.0).abs() * 100.0;
        if double_pct <= policy.max_half_double_stretch_pct {
            return BpmDecisionResult {
                relationship: BpmRelationship::DoubleTime,
                target_bpm: Some(a * 2.0),
                incoming_playback_rate: (double_rate * 1000.0).round() / 1000.0,
                outgoing_target_rate: 1.0,
                adjustment_pct: (double_pct * 10.0).round() / 10.0,
                direction: make_dir(double_rate),
                reason: format!(
                    "Double-time rhythmic lock ({:.1} BPM aligned 2:1 with {:.1} BPM, {:.1}% trim).",
                    b, a, double_pct
                ),
            };
        }
    }

    // 4. Gradual tempo ramp (Level 3–4 when delta exceeds direct pitch-lock but stays musical)
    if policy.max_gradual_ramp_pct > 0.0 && direct_pct <= policy.max_gradual_ramp_pct {
        let out_target_rate = (b / a).clamp(0.84, 1.16);
        let in_start_rate = (a / b).clamp(0.84, 1.16);
        return BpmDecisionResult {
            relationship: BpmRelationship::GradualTempoRamp,
            target_bpm: Some(b),
            incoming_playback_rate: (in_start_rate * 1000.0).round() / 1000.0,
            outgoing_target_rate: (out_target_rate * 1000.0).round() / 1000.0,
            adjustment_pct: (direct_pct * 10.0).round() / 10.0,
            direction: if b > a { "up".to_string() } else { "down".to_string() },
            reason: format!(
                "Gradual tempo ramp bridging {:.1} → {:.1} BPM ({:.1}% shift) smoothly over transition.",
                a, b, direct_pct
            ),
        };
    }

    // 5. 3:4 / 4:3 rhythmic bridge (e.g., 96 BPM <-> 128 BPM) on Level 3–4
    if policy.allow_three_quarter_bridge {
        let ratio_3_4 = (a * 0.75) / b;
        let ratio_4_3 = (a * (4.0 / 3.0)) / b;
        let pct_3_4 = (ratio_3_4 - 1.0).abs() * 100.0;
        let pct_4_3 = (ratio_4_3 - 1.0).abs() * 100.0;
        if pct_3_4 <= 4.0 || pct_4_3 <= 4.0 {
            let best_rate = if pct_3_4 <= pct_4_3 { ratio_3_4 } else { ratio_4_3 };
            let best_pct = pct_3_4.min(pct_4_3);
            return BpmDecisionResult {
                relationship: BpmRelationship::ThreeQuarterBridge,
                target_bpm: Some(b),
                incoming_playback_rate: (best_rate * 1000.0).round() / 1000.0,
                outgoing_target_rate: 1.0,
                adjustment_pct: (best_pct * 10.0).round() / 10.0,
                direction: make_dir(best_rate),
                reason: format!(
                    "3:4 rhythmic tempo bridge ({:.1} → {:.1} BPM) using echo/cut phrasing.",
                    a, b
                ),
            };
        }
    }

    // 6. Excessive tempo change -> refuse destructive pitch stretch!
    BpmDecisionResult {
        relationship: BpmRelationship::NoBeatmatch,
        target_bpm: Some(b),
        incoming_playback_rate: 1.0,
        outgoing_target_rate: 1.0,
        adjustment_pct: (direct_pct * 10.0).round() / 10.0,
        direction: "none".to_string(),
        reason: format!(
            "BPM gap ({:.1} → {:.1} BPM, {:.1}%) exceeds musical quality limit — refusing beatmatch in favor of clean cut/echo.",
            a, b, direct_pct
        ),
    }
}

/// Core deterministic DJ Transition Decision Engine.
/// Separates musical planning (WHEN, WHERE, HOW, HOW LONG, WHICH BPM relationship) from DSP execution.
pub fn plan_dj_transition(
    outgoing: &TrackTransitionInput,
    incoming: &TrackTransitionInput,
    party: &PartyDecisionContext,
) -> TransitionDecisionPlan {
    // Stage F Fix #1: Clamp planning & emergency runway to active audio bounds (not silent tails!)
    let out_trailing_silence_sec = outgoing
        .timing_profile
        .as_ref()
        .map(|t| (t.trailing_silence_ms.max(0) as f64) / 1000.0)
        .unwrap_or(0.0)
        .min((outgoing.duration_sec * 0.45).max(0.0));
    let effective_out_duration_sec = (outgoing.duration_sec - out_trailing_silence_sec).max(1.0);
    let in_leading_silence_sec = incoming
        .timing_profile
        .as_ref()
        .map(|t| (t.leading_silence_ms.max(0) as f64) / 1000.0)
        .unwrap_or(0.0)
        .min((incoming.duration_sec * 0.30).max(0.0));

    let remaining_sec = (effective_out_duration_sec - outgoing.current_pos_sec).max(0.0);
    let mut reasons: Vec<String> = Vec::new();
    let mut rejected_alternatives = Vec::new();
    if out_trailing_silence_sec >= 0.5 {
        reasons.push(format!(
            "Trimmed {:.1}s trailing silence from outgoing track (active end {:.1}s).",
            out_trailing_silence_sec, effective_out_duration_sec
        ));
    }

    // 1. Meter & separate, honest confidence evaluations
    // Never fabricate high audio-validated confidence when timing_profile is absent or empty.
    let missing_out_profile = outgoing.timing_profile.is_none();
    let missing_in_profile = incoming.timing_profile.is_none();
    if missing_out_profile || missing_in_profile {
        reasons.push(
            "Missing timing profile on one or both tracks — capping beatgrid/BPM/downbeat confidence to unverified baseline; refusing forced beatmatch.".to_string(),
        );
    }

    let profile_beatgrid_conf = |t: &TrackTransitionInput| -> f64 {
        match t.timing_profile.as_ref() {
            Some(tp) => {
                if tp.beat_timestamps_ms.is_empty() && tp.beatgrid_validation_tier == "predicted" {
                    tp.beatgrid_confidence.min(0.35)
                } else if tp.beatgrid_validation_tier == "predicted"
                    && (!tp.predicted_beatgrid_ms.is_empty() || tp.onset_agreement_score > 0.0)
                {
                    // Never promote an unvalidated Stage 2+ "predicted" audio profile into beatmix certainty
                    tp.beatgrid_confidence.min(0.44)
                } else {
                    tp.beatgrid_confidence
                }
            }
            None => {
                if t.bpm.is_some() {
                    0.35
                } else {
                    0.15
                }
            }
        }
    };

    let out_conf = profile_beatgrid_conf(outgoing);
    let in_conf = profile_beatgrid_conf(incoming);
    let beatgrid_confidence = ((out_conf.min(in_conf)) * 100.0).round() / 100.0;

    let out_bpm_conf = outgoing
        .timing_profile
        .as_ref()
        .map(|t| t.bpm_confidence)
        .unwrap_or(if outgoing.bpm.is_some() { 0.40 } else { 0.20 });
    let in_bpm_conf = incoming
        .timing_profile
        .as_ref()
        .map(|t| t.bpm_confidence)
        .unwrap_or(if incoming.bpm.is_some() { 0.40 } else { 0.20 });
    let bpm_confidence = ((out_bpm_conf.min(in_bpm_conf)) * 100.0).round() / 100.0;

    let downbeat_confidence = outgoing
        .timing_profile
        .as_ref()
        .map(|t| t.downbeat_confidence)
        .unwrap_or(0.25);

    let out_meter = outgoing
        .timing_profile
        .as_ref()
        .map(|t| (t.meter.beats_per_bar, t.meter.meter_label.as_str(), t.meter.confidence))
        .unwrap_or((4, "4/4", 0.30));
    let in_meter = incoming
        .timing_profile
        .as_ref()
        .map(|t| (t.meter.beats_per_bar, t.meter.meter_label.as_str(), t.meter.confidence))
        .unwrap_or((4, "4/4", 0.30));

    let meter_confidence = ((out_meter.2.min(in_meter.2)) * 100.0).round() / 100.0;
    let meter_uncertain = out_meter.1 == "uncertain" || in_meter.1 == "uncertain";
    // Uncertain meter is never treated as confirmed incompatibility! Assume standard 4/4 phrasing:
    let meter_compatible = if meter_uncertain {
        true
    } else {
        out_meter.0 == in_meter.0
    };
    let meter_summary = format!("{} → {}", out_meter.1, in_meter.1);
    let beats_per_bar = if meter_compatible && out_meter.1 != "uncertain" { out_meter.0.max(3) } else { 4 };

    let out_variable = outgoing
        .timing_profile
        .as_ref()
        .map(|t| t.is_variable_tempo || t.tempo_drift_bpm >= party.tempo_policy.max_variable_drift_bpm)
        .unwrap_or(false);
    let in_variable = incoming
        .timing_profile
        .as_ref()
        .map(|t| t.is_variable_tempo || t.tempo_drift_bpm >= party.tempo_policy.max_variable_drift_bpm)
        .unwrap_or(false);

    // Guard: reject if outgoing track has almost no remaining playable time (< 1.2s)
    if remaining_sec < 1.2 {
        return TransitionDecisionPlan {
            status: "rejected".to_string(),
            outgoing_track_id: outgoing.track_id.clone(),
            outgoing_deck_id: outgoing.deck_id,
            incoming_track_id: incoming.track_id.clone(),
            incoming_deck_id: incoming.deck_id,
            outgoing_mix_out_sec: effective_out_duration_sec,
            outgoing_phrase_boundary_sec: effective_out_duration_sec,
            incoming_mix_in_sec: in_leading_silence_sec,
            incoming_phrase_boundary_sec: in_leading_silence_sec,
            outgoing_section_type: "end".to_string(),
            incoming_section_type: "intro".to_string(),
            current_bpm: local_bpm_at_sec(outgoing, outgoing.current_pos_sec),
            incoming_bpm: local_bpm_at_sec(incoming, 0.0),
            target_bpm: local_bpm_at_sec(incoming, 0.0),
            bpm_relationship: BpmRelationship::NoBeatmatch,
            tempo_adjustment_pct: 0.0,
            tempo_direction: "none".to_string(),
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            beat_alignment_offset_sec: 0.0,
            meter_compatible,
            meter_summary,
            beatgrid_confidence,
            bpm_confidence,
            downbeat_confidence,
            meter_confidence,
            duration_beats: 1,
            duration_bars: 0,
            duration_sec: 0.25,
            audio_crossfade_sec: 0.25,
            musical_duration_sec: 0.50,
            vocal_overlap_policy: "clean_cut_handover".to_string(),
            energy_progression: "reset".to_string(),
            musical_purpose: "create_breathing_room".to_string(),
            vocal_handover_type: "clean_instrumental".to_string(),
            eq_bass_handover_schedule: EqBassHandoverSchedule {
                incoming_low_cut_until_frac: 0.0,
                bass_swap_at_frac: 0.5,
                outgoing_low_cut_at_frac: 0.5,
                mid_carve_db: 0.0,
                high_handover_frac: 0.5,
                lookahead_vocal_ducking_sec: None,
                lookahead_vocal_ducking_db: None,
                filter_resonance_q: None,
                tension_fill_type: None,
            },
            selected_technique: "safe_quick_cut".to_string(),
            scheduled_execution_sec: outgoing.current_pos_sec,
            confidence: 0.2,
            layered_deck_id: None,
            layered_role: None,
            reasons: vec!["Insufficient remaining playback time (< 1.2s) for a musical transition.".to_string()],
            rejected_alternatives: vec![],
            rejection_reason: Some("Insufficient remaining playback time (< 1.2s).".to_string()),
            outgoing_cue_in_sec: outgoing.cue_in_sec.unwrap_or(0.0),
            min_listening_sec: 12.0,
            min_hook_exposure_sec: 12.0,
            target_window_sec: 135.0,
            max_exposure_sec: outgoing.max_exposure_sec.unwrap_or(180.0).min(180.0),
            hook_verified: false,
            selected_exit_reason: "insufficient_runway_fallback".to_string(),
            max_exposure_enforced: false,
        };
    }

    let mut policy = outgoing
        .exposure_policy
        .clone()
        .unwrap_or_else(|| ExposureWindowPolicy::for_track(outgoing.duration_sec, party.target_energy));
    if let Some(explicit_max) = outgoing.max_exposure_sec {
        policy.hard_max_exposure_sec = explicit_max.clamp(16.0, 180.0);
    } else {
        policy.hard_max_exposure_sec = policy.hard_max_exposure_sec.clamp(16.0, 180.0);
    }

    let out_cue_in_sec = outgoing
        .cue_in_sec
        .unwrap_or(0.0)
        .max(0.0)
        .min((effective_out_duration_sec - 4.0).max(0.0));
    let min_earliest_exit = ((outgoing.current_pos_sec.max(out_cue_in_sec)) + policy.min_listening_sec)
        .min((effective_out_duration_sec - 2.0).max(outgoing.current_pos_sec));
    let hard_max_exit = effective_out_duration_sec
        .min(out_cue_in_sec + policy.hard_max_exposure_sec)
        .max(min_earliest_exit);
    let soft_target_exit = hard_max_exit.min(out_cue_in_sec + policy.target_window_sec);

    let verified_hooks = extract_verified_hook_windows(
        &outgoing.sections,
        outgoing.timing_profile.as_ref(),
        effective_out_duration_sec,
    );
    let hook_verified = verified_hooks
        .iter()
        .any(|&(s, e)| e > out_cue_in_sec + 1.0 && s < hard_max_exit - 1.0);
    if !hook_verified {
        reasons.push("No high-confidence verified hook markers; using safe musical phrase structure without stalling.".to_string());
    }

    let mood_rhythm = classify_mood_rhythm(&party.mood_id, &outgoing.genre_tags, &incoming.genre_tags);
    let genres_conflict = !outgoing.genre_tags.is_empty()
        && !incoming.genre_tags.is_empty()
        && !outgoing.genre_tags.iter().any(|og| {
            incoming
                .genre_tags
                .iter()
                .any(|ig| og.eq_ignore_ascii_case(ig))
        });

    // 2. Intelligent Mix-Out & Mix-In Section Pairing with Independent Exposure Enforcement
    let upcoming_out_sections: Vec<&PhraseMarker> = outgoing
        .sections
        .iter()
        .filter(|s| {
            let st_sec = s.start_ms as f64 / 1000.0;
            let en_sec = s.end_ms as f64 / 1000.0;
            en_sec > min_earliest_exit + 0.5 && st_sec < hard_max_exit
        })
        .collect();

    // Check if outgoing track is currently inside a build-up right before a drop/peak payoff!
    let active_out_section = outgoing.sections.iter().find(|s| {
        let st = s.start_ms as f64 / 1000.0;
        let en = s.end_ms as f64 / 1000.0;
        outgoing.current_pos_sec >= st && outgoing.current_pos_sec < en
    });
    let protecting_buildup_payoff = active_out_section
        .map(|s| s.section_type == "build" && s.confidence >= 0.55)
        .unwrap_or(false);

    // Choose best outgoing exit phrase boundary inside [min_earliest_exit, hard_max_exit]
    let mut found_phrase_exit = false;
    let (out_mix_out_sec, out_section_type, out_vocal_act, out_energy) = if !upcoming_out_sections.is_empty() {
        let mut best_sec: Option<(&PhraseMarker, f64, f64)> = None;
        for (idx, sec) in upcoming_out_sections.iter().enumerate() {
            let st_sec = (sec.start_ms as f64 / 1000.0).max(min_earliest_exit);
            let en_sec = (sec.end_ms as f64 / 1000.0).min(hard_max_exit);
            if st_sec > hard_max_exit {
                continue;
            }
            let sec_type = sec.section_type.as_str();

            // Do not cut a build-up right before its drop unless forced by hard maximum cap!
            if sec_type == "build" {
                let has_following_drop = upcoming_out_sections
                    .get(idx + 1)
                    .map(|n| n.section_type == "drop" || n.section_type == "peak" || n.section_type == "chorus")
                    .unwrap_or(false);
                if has_following_drop && en_sec < hard_max_exit - 4.0 {
                    continue;
                }
            }

            let mut sc = 0.0f64;
            let raw_exit_point = match sec_type {
                "outro" => {
                    sc += 5.0;
                    st_sec
                }
                "breakdown" => {
                    sc += 4.2;
                    st_sec
                }
                "instrumental" | "groove" => {
                    sc += 3.8;
                    st_sec
                }
                "chorus" | "peak" => {
                    // Wait until END of chorus/hook so memorable hook plays cleanly!
                    sc += 3.4;
                    (en_sec - 8.0).max(st_sec)
                }
                "drop" => {
                    sc += 2.6;
                    (en_sec - 4.0).max(st_sec)
                }
                "verse" => {
                    sc += 2.2;
                    en_sec.min(hard_max_exit - 2.0).max(st_sec)
                }
                _ => {
                    sc += 1.5;
                    st_sec
                }
            };
            let exit_point = raw_exit_point.clamp(min_earliest_exit, hard_max_exit);

            // Policy 2: Reward exit boundaries AFTER meaningful verified hook exposure (>= 10-15s)
            if hook_verified {
                let hook_sec_reached = cumulative_hook_exposure_sec(&verified_hooks, out_cue_in_sec, exit_point);
                if hook_sec_reached >= policy.min_hook_exposure_sec {
                    sc += 4.5;
                } else {
                    sc -= 6.0;
                }
            }

            // Policy 3: Soft performance target (120-150s) guides selection without forcing cuts
            let span_from_cue = exit_point - out_cue_in_sec;
            if span_from_cue >= policy.target_window_sec * 0.85 {
                sc += 2.2;
            } else if outgoing.duration_sec > policy.target_window_sec + 15.0
                && exit_point < soft_target_exit - 30.0
            {
                sc -= 1.8;
            }

            // Avoid picking an exit point that leaves too little runway
            if (outgoing.duration_sec - exit_point) < 2.0 && outgoing.duration_sec <= hard_max_exit + 0.5 {
                sc -= 2.5;
            }
            if sec.vocal_activity < 0.40 {
                sc += 0.8;
            }
            if best_sec.map(|b| sc > b.2).unwrap_or(true) {
                best_sec = Some((sec, exit_point, sc));
            }
        }

        if let Some((sec, exit_pt, _)) = best_sec {
            found_phrase_exit = true;
            if protecting_buildup_payoff {
                reasons.push("Protected active build-up so its drop/payoff completes before mix-out.".to_string());
            }
            (exit_pt, sec.section_type.clone(), sec.vocal_activity, sec.energy_level)
        } else {
            let safe_out = (hard_max_exit - 4.0).max(min_earliest_exit).min(hard_max_exit);
            (safe_out, "phrase".to_string(), 0.45, outgoing.overall_energy.unwrap_or(0.7))
        }
    } else {
        let safe_out = (hard_max_exit - 4.0).max(min_earliest_exit).min(hard_max_exit);
        (safe_out, "phrase".to_string(), 0.45, outgoing.overall_energy.unwrap_or(0.7))
    };

    // Choose best incoming entry point given outgoing exit context (avoiding vocal clash & competing drops!)
    let in_dialogue_end_sec = incoming
        .timing_profile
        .as_ref()
        .map(|tp| tp.dialogue_end_ms as f64 / 1000.0)
        .unwrap_or(0.0);
    let in_main_drop_sec = incoming
        .timing_profile
        .as_ref()
        .map(|tp| tp.main_drop_ms as f64 / 1000.0)
        .unwrap_or(0.0);
    let in_has_theatrical_alaap = incoming
        .timing_profile
        .as_ref()
        .map(|tp| tp.has_theatrical_alaap)
        .unwrap_or(false);
    let in_first_hook_sec = incoming
        .timing_profile
        .as_ref()
        .map(|tp| tp.first_hook_ms as f64 / 1000.0)
        .unwrap_or(0.0);
    let in_trailing_silence_sec = incoming
        .timing_profile
        .as_ref()
        .map(|t| (t.trailing_silence_ms.max(0) as f64) / 1000.0)
        .unwrap_or(0.0)
        .min((incoming.duration_sec * 0.40).max(0.0));
    let effective_in_duration_sec = (incoming.duration_sec - in_trailing_silence_sec).max(12.0);

    let (mut in_mix_in_sec, mut in_section_type, in_vocal_act, in_energy) = if !incoming.sections.is_empty() {
        let mut best_in: Option<(&PhraseMarker, f64)> = None;
        for sec in &incoming.sections {
            let st_sec = (sec.start_ms as f64 / 1000.0).max(0.0);
            if effective_in_duration_sec - st_sec < 12.0 {
                continue;
            }
            let stype = sec.section_type.as_str();
            if stype == "outro" {
                continue;
            }
            // CRITICAL: Never cue inside spoken dialogue / comedy skits!
            if in_dialogue_end_sec > 0.0 && st_sec < in_dialogue_end_sec {
                continue;
            }

            let mut sc = 0.0f64;

            // Preferred musical pairings (Section 4)
            if stype == "intro" && matches!(out_section_type.as_str(), "chorus" | "peak" | "outro" | "verse") {
                sc += 4.5;
            } else if matches!(stype, "instrumental" | "groove") && out_vocal_act >= 0.50 {
                sc += 4.8; // Incoming instrumental over outgoing vocal section
            } else if stype == "breakdown" && matches!(out_section_type.as_str(), "outro" | "peak" | "chorus") {
                sc += 4.0;
            } else if stype == "build" && matches!(out_section_type.as_str(), "breakdown" | "groove" | "outro") {
                sc += 4.3;
            } else if matches!(stype, "drop" | "chorus" | "peak") && out_section_type == "breakdown" {
                sc += 4.6; // Breakdown-to-drop high-impact entry!
            } else if stype == "intro" {
                sc += 3.2;
            } else if matches!(stype, "groove" | "instrumental") {
                sc += 3.5;
            } else if stype == "chorus" {
                sc += 2.4;
            }

            // High energy preference: favor main drops and hooks over beatless intros
            if party.target_energy >= 0.65 || out_energy >= 0.70 {
                if (st_sec - in_main_drop_sec).abs() < 1.5 || (st_sec - in_first_hook_sec).abs() < 1.5 || stype == "drop" {
                    sc += 4.0;
                } else if stype == "intro" && sec.energy_level < 0.50 {
                    sc -= 3.5;
                }
            }

            // Stage 4 Hook Candidate Intelligence Fusion:
            // Check if this incoming section matches an evaluated hook candidate
            if let Some(tp) = &incoming.timing_profile {
                if let Some(cand) = tp.hook_candidates.iter().find(|c| {
                    let cand_st = c.entry_cue_ms as f64 / 1000.0;
                    (cand_st - st_sec).abs() < 1.5
                }) {
                    if cand.is_usable_entry {
                        let pop_bonus = if cand.is_audience_popular { 2.5 } else { 0.0 };
                        let mus_bonus = if cand.is_musical_hook { 1.5 } else { 0.0 };
                        let combined_boost = cand.combined_hook_score * 3.0;
                        sc += pop_bonus + mus_bonus + combined_boost;
                    } else {
                        // Mid-word or unverified cue: heavily penalize unusable entry
                        sc -= 5.0;
                    }
                }
            }

            // Penalize vocal-vs-vocal clashes heavily (Stage F Fix #3)
            if out_vocal_act >= 0.45 && sec.vocal_activity >= 0.55 {
                sc -= 7.0;
            }
            // Avoid cueing into the tail end (>72% of ACTIVE duration) or <36s before active end
            if effective_in_duration_sec >= 60.0
                && (st_sec > effective_in_duration_sec * 0.72
                    || (effective_in_duration_sec - st_sec) < 36.0)
            {
                sc -= 9.5;
            }
            // Avoid cueing inside silent intro
            if in_leading_silence_sec > 0.0 && st_sec < in_leading_silence_sec {
                sc -= 10.0;
            }
            // Avoid cueing back into quiet ambient opening seconds on high-energy party incoming tracks
            if (party.target_energy >= 0.65 || out_energy >= 0.70)
                && !incoming.is_acoustic_ballad
                && st_sec < 3.0
                && sec.energy_level < 0.48
                && (sec.section_type == "intro" || sec.sub_bass_energy < 0.28)
                && incoming.overall_energy.unwrap_or(0.7) >= 0.65
            {
                sc -= 4.5;
            }
            // Penalize competing drops
            if out_section_type == "drop" && stype == "drop" {
                sc -= 5.0;
            }
            // Match party energy target
            sc -= (sec.energy_level - party.target_energy).abs() * 1.2;

            if best_in.map(|b| sc > b.1).unwrap_or(true) {
                best_in = Some((sec, sc));
            }
        }
        if let Some((sec, _)) = best_in {
            (
                (sec.start_ms as f64 / 1000.0).max(in_leading_silence_sec),
                sec.section_type.clone(),
                sec.vocal_activity,
                sec.energy_level,
            )
        } else {
            let fallback_in = in_main_drop_sec.max(in_dialogue_end_sec).max(in_leading_silence_sec);
            (fallback_in, "intro".to_string(), 0.25, incoming.overall_energy.unwrap_or(0.7))
        }
    } else {
        let fallback_in = in_main_drop_sec.max(in_dialogue_end_sec).max(in_leading_silence_sec);
        (fallback_in, "intro".to_string(), 0.25, incoming.overall_energy.unwrap_or(0.7))
    };

    // 3. Evaluate BPM Relationship at the ACTUAL local mix-out & mix-in positions (Tempo Map aware!)
    let out_local_bpm = local_bpm_at_sec(outgoing, out_mix_out_sec);
    let in_local_bpm = local_bpm_at_sec(incoming, in_mix_in_sec);
    let bpm_decision = evaluate_bpm_relationship(
        out_local_bpm,
        in_local_bpm,
        beatgrid_confidence,
        meter_compatible,
        out_variable,
        in_variable,
        &party.tempo_policy,
    );
    reasons.push(bpm_decision.reason.clone());

    // 4. Musical Vocal Interaction, Vocal Overlap Policy & Harmonic Key Evaluation
    let out_has_vocal = if out_section_type == "outro" {
        out_vocal_act >= 0.45
    } else {
        out_vocal_act >= 0.40 || outgoing.is_acoustic_ballad || (outgoing.vocal_density.map(|v| v >= 0.65).unwrap_or(false) && out_section_type != "instrumental" && out_section_type != "groove" && out_section_type != "breakdown")
    };
    let in_has_vocal = if in_section_type == "intro" {
        in_vocal_act >= 0.45
    } else {
        in_vocal_act >= 0.40 || (incoming.vocal_density.map(|v| v >= 0.65).unwrap_or(false) && in_section_type != "instrumental" && in_section_type != "groove")
    };
    let out_is_chorus = out_section_type == "chorus" || out_section_type == "peak";
    let in_is_chorus = in_section_type == "chorus" || in_section_type == "peak";
    let out_is_rap = outgoing.genre_tags.iter().any(|g| {
        let gl = g.to_lowercase();
        gl.contains("rap") || gl.contains("hip") || gl.contains("trap")
    });
    let in_is_rap = incoming.genre_tags.iter().any(|g| {
        let gl = g.to_lowercase();
        gl.contains("rap") || gl.contains("hip") || gl.contains("trap")
    });

    let is_rap_melodic = (out_is_rap && !in_is_rap && (out_has_vocal || in_has_vocal)) ||
                         (!out_is_rap && in_is_rap && (out_has_vocal || outgoing.is_acoustic_ballad)) ||
                         (outgoing.is_acoustic_ballad && in_is_rap);

    let vocal_clash = out_vocal_act >= 0.55 && in_vocal_act >= 0.55;
    let vocal_handover_type = if is_rap_melodic {
        reasons.push("Rap-to-melodic transition: carving low-mids on melodic/vocal range while cleanly catching rhyme scheme/groove entrance.".to_string());
        "rap_to_melodic".to_string()
    } else if out_has_vocal && in_has_vocal {
        if out_is_chorus && in_is_chorus {
            reasons.push("Chorus-to-chorus handover: delaying mix-out until outgoing hook phrase completes, then launching incoming hook on downbeat.".to_string());
            "chorus_to_chorus".to_string()
        } else if mood_rhythm.is_indian_vocal_centric && (out_section_type == "verse" || in_section_type == "verse") {
            reasons.push("Call-and-response vocal handover: slotting incoming verse response into the outgoing vocal phrase gap.".to_string());
            "call_and_response".to_string()
        } else {
            reasons.push("Detected competing lead vocals — enforcing strict vocal avoidance (deep mid carve & prompt handover).".to_string());
            "competing_lead_vocals".to_string()
        }
    } else if out_has_vocal && !in_has_vocal {
        reasons.push("Vocal over instrumental: incoming instrumental groove cleanly beds beneath outgoing vocal phrase.".to_string());
        "vocal_over_instrumental".to_string()
    } else if !out_has_vocal && in_has_vocal {
        reasons.push("Instrumental to vocal entrance: outgoing instrumental builds tension into incoming vocal drop.".to_string());
        "instrumental_to_vocal".to_string()
    } else {
        "clean_instrumental".to_string()
    };

    let vocal_overlap_policy = if vocal_clash {
        reasons.push("Detected high vocal activity on both decks — enforcing vocal-clash avoidance (clean handover / mid carve).".to_string());
        "avoid_vocal_clash".to_string()
    } else if vocal_handover_type == "vocal_over_instrumental" {
        "instrumental_under_vocal".to_string()
    } else if vocal_handover_type == "instrumental_to_vocal" {
        "instrumental_lift_into_vocal".to_string()
    } else if vocal_handover_type == "rap_to_melodic" {
        "rap_melodic_carve".to_string()
    } else if vocal_handover_type == "call_and_response" {
        "call_and_response_handover".to_string()
    } else if bpm_decision.relationship == BpmRelationship::NoBeatmatch {
        "clean_cut_handover".to_string()
    } else {
        "vocal_clear_blend".to_string()
    };

    let key_compat = match (outgoing.camelot_key.as_deref(), incoming.camelot_key.as_deref()) {
        (Some(ka), Some(kb)) => calculate_camelot_compatibility(ka, kb),
        _ => 0.65,
    };

    let energy_delta = in_energy - out_energy;
    let energy_progression = if energy_delta >= 0.12 {
        "build"
    } else if energy_delta <= -0.14 {
        "drop_relief"
    } else if out_energy >= 0.80 && in_energy >= 0.80 {
        "peak_hold"
    } else {
        "sustain"
    }
    .to_string();

    let musical_purpose = if protecting_buildup_payoff || (active_out_section.map(|s| s.section_type == "chorus").unwrap_or(false) && out_section_type == "chorus") {
        "protect_hook"
    } else if energy_delta >= 0.10 || incoming.predicted_energy_direction.as_deref() == Some("boost") || mood_rhythm.is_baraat_dhol_procession || mood_rhythm.is_festival_mainstage {
        "build_excitement"
    } else if energy_delta <= -0.12 || incoming.predicted_energy_direction.as_deref() == Some("relief") || mood_rhythm.is_mehendi_warmth {
        "create_breathing_room"
    } else if out_section_type == "breakdown" && (in_section_type == "drop" || in_section_type == "peak") {
        "dramatic_drop"
    } else if bpm_decision.relationship == BpmRelationship::HalfTime || bpm_decision.relationship == BpmRelationship::DoubleTime {
        "intentional_surprise"
    } else if genres_conflict && party.dj_level >= DjLevel::Level3AdvancedPerformance {
        "smooth_genre_shift"
    } else if out_section_type != in_section_type && !outgoing.is_electronic_dance && (incoming.is_percussion_heavy || incoming.is_electronic_dance) {
        "introduce_new_groove"
    } else {
        "preserve_dance_momentum"
    }
    .to_string();

    // 5. Deterministic Transition Strategy Selection across DJ Levels 1–4 with controlled anti-repetition
    let recent_used = |name: &str| party.recent_techniques.iter().take(2).any(|t| t == name);
    let has_section_evidence = !outgoing.sections.is_empty() && !incoming.sections.is_empty();
    let bpm_delta_ratio = match (outgoing.bpm, incoming.bpm) {
        (Some(a), Some(b)) if a > 0.0 && b > 0.0 => (a - b).abs() / a.max(b),
        _ => 1.0,
    };
    let is_disparate_tempo = bpm_delta_ratio > 0.08;

    let selected_technique = if !has_section_evidence {
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "phrase_long_blend".to_string(),
            reason: "Rejected: missing structural section/phrase evidence — refusing sustained blend blind to track phrasing.".to_string(),
        });
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "timed_bass_swap".to_string(),
            reason: "Rejected: missing structural section/phrase evidence — refusing multi-bar bass-swap blend without phrase boundaries.".to_string(),
        });
        if party.dj_level >= DjLevel::Level4CreativeTools
            && (genres_conflict || is_disparate_tempo || key_compat < 0.40)
            && !recent_used("backspin_cut")
        {
            reasons.push("Missing section/phrase structure — Level 4 crisp vinyl backspin cut.".to_string());
            "backspin_cut".to_string()
        } else if party.dj_level >= DjLevel::Level3AdvancedPerformance
            && !mood_rhythm.is_percussion_heavy_dhol
            && outgoing.bpm.is_some()
            && incoming.bpm.is_some()
        {
            reasons.push("Missing section/phrase structure — Level 3+ beat-free echo-out tail avoiding blind multi-bar blend.".to_string());
            "echo_out_blend".to_string()
        } else {
            reasons.push("Missing section/phrase structure — enforcing safe quick cut instead of blind multi-bar blend.".to_string());
            "safe_quick_cut".to_string()
        }
    } else if bpm_decision.relationship == BpmRelationship::NoBeatmatch {
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "phrase_long_blend".to_string(),
            reason: "Rejected: no reliable beatmatch/meter alignment for multi-bar blend.".to_string(),
        });
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "timed_bass_swap".to_string(),
            reason: "Rejected: requires beat-locked tempo match.".to_string(),
        });

        if is_disparate_tempo {
            rejected_alternatives.push(RejectedTechniqueAlternative {
                technique: "eq3_handover".to_string(),
                reason: "Rejected: multi-bar EQ blend on disparate tempos (>8% delta) produces rhythmic clash / trainwreck.".to_string(),
            });
        }

        if party.dj_level >= DjLevel::Level4CreativeTools && (genres_conflict || is_disparate_tempo) && !recent_used("backspin_cut") {
            reasons.push("Level 4 dramatic genre/tempo shift without forced pitch stretch: vinyl backspin cut.".to_string());
            "backspin_cut".to_string()
        } else if party.dj_level >= DjLevel::Level3AdvancedPerformance
            && !mood_rhythm.is_percussion_heavy_dhol
            && outgoing.bpm.is_some()
            && incoming.bpm.is_some()
        {
            reasons.push("Beatmatch unavailable/unsuitable — Level 3+ beat-free echo-out tail into clean incoming drop.".to_string());
            "echo_out_blend".to_string()
        } else if party.dj_level == DjLevel::Level2SmartMixing
            && !is_disparate_tempo
            && beatgrid_confidence >= 0.50
            && remaining_sec >= 5.0
            && !recent_used("filter_sweep_drop")
        {
            reasons.push("Level 2 filter sweep drop resolves cleanly into incoming track without disparate-tempo clash.".to_string());
            "filter_sweep_drop".to_string()
        } else if (party.dj_level == DjLevel::Level1TwoDeckMixer || party.dj_level == DjLevel::Level2SmartMixing)
            && !is_disparate_tempo
            && beatgrid_confidence >= 0.50
            && (remaining_sec >= 6.0 || out_section_type == "outro" || in_section_type == "intro")
        {
            reasons.push("Phrase-aligned 2-deck EQ handover selected to transition cleanly between unbeatmatched / differing meter tracks.".to_string());
            "eq3_handover".to_string()
        } else {
            reasons.push("Safe clean quick cut preserves rhythmic integrity when remaining time is short, tempos are disparate (>8%), or beatgrid is unreliable.".to_string());
            "safe_quick_cut".to_string()
        }
    } else if bpm_decision.relationship == BpmRelationship::GradualTempoRamp {
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "timed_bass_swap".to_string(),
            reason: "Rejected: BPM difference exceeds static pitch-lock limit; gradual ramp required.".to_string(),
        });
        if party.dj_level >= DjLevel::Level4CreativeTools {
            reasons.push("Level 4 continuous tempo-ramp bridge smoothly aligns tempo delta.".to_string());
            "tempo_ramp_bridge".to_string()
        } else {
            reasons.push("Level 3 resonant filter sweep / echo-out bridges tempo shift cleanly.".to_string());
            "echo_out_blend".to_string()
        }
    } else if bpm_decision.relationship == BpmRelationship::ThreeQuarterBridge {
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "phrase_long_blend".to_string(),
            reason: "Rejected: 3:4 polyrhythmic bridge works best via echo-out/filter rather than sustained overlap.".to_string(),
        });
        if party.dj_level >= DjLevel::Level3AdvancedPerformance {
            "echo_out_blend".to_string()
        } else if party.dj_level == DjLevel::Level2SmartMixing {
            "filter_sweep_drop".to_string()
        } else {
            "eq3_handover".to_string()
        }
    } else if vocal_clash || mood_rhythm.prefer_short_clean_mix {
        rejected_alternatives.push(RejectedTechniqueAlternative {
            technique: "phrase_long_blend".to_string(),
            reason: if vocal_clash {
                "Rejected: long overlap would cause vocal-vs-vocal clash.".to_string()
            } else {
                "Rejected: Indian dhol/garba percussion clarity degrades under long overlapping blends.".to_string()
            },
        });
        match party.dj_level {
            DjLevel::Level1TwoDeckMixer => "eq3_handover".to_string(),
            DjLevel::Level2SmartMixing => {
                if mood_rhythm.is_percussion_heavy_dhol && genres_conflict {
                    "safe_quick_cut".to_string()
                } else if !recent_used("timed_bass_swap") {
                    "timed_bass_swap".to_string()
                } else {
                    "filter_sweep_drop".to_string()
                }
            }
            DjLevel::Level3AdvancedPerformance => {
                if (mood_rhythm.is_baraat_dhol_procession || mood_rhythm.is_festival_mainstage || mood_rhythm.is_desi_club)
                    && !recent_used("filtered_buildup_drop")
                    && (mood_rhythm.is_percussion_heavy_dhol || key_compat >= 0.55)
                {
                    "filtered_buildup_drop".to_string()
                } else {
                    "echo_out_blend".to_string()
                }
            }
            DjLevel::Level4CreativeTools => {
                if out_section_type == "breakdown" || energy_delta >= 0.10 {
                    "echo_freeze_drop".to_string()
                } else {
                    "echo_out_blend".to_string()
                }
            }
        }
    } else {
        // Beat-locked & vocal-clear musical pairing — choose idiomatic level technique!
        match party.dj_level {
            DjLevel::Level1TwoDeckMixer => {
                rejected_alternatives.push(RejectedTechniqueAlternative {
                    technique: "timed_bass_swap".to_string(),
                    reason: "Rejected: Level 1 preserves classic 2-deck EQ/phrase mixing.".to_string(),
                });
                if bpm_decision.adjustment_pct <= 3.0 && key_compat >= 0.75 {
                    "phrase_long_blend".to_string()
                } else {
                    "eq3_handover".to_string()
                }
            }
            DjLevel::Level2SmartMixing => {
                rejected_alternatives.push(RejectedTechniqueAlternative {
                    technique: "beat_roll_buildup".to_string(),
                    reason: "Rejected: performance FX unlocked at Level 3+.".to_string(),
                });
                if key_compat >= 0.80 && !recent_used("timed_bass_swap") {
                    "timed_bass_swap".to_string()
                } else if !recent_used("filter_sweep_drop") {
                    "filter_sweep_drop".to_string()
                } else {
                    "eq3_handover".to_string()
                }
            }
            DjLevel::Level3AdvancedPerformance => {
                let high_energy_party_mood = mood_rhythm.is_baraat_dhol_procession
                    || mood_rhythm.is_festival_mainstage
                    || mood_rhythm.is_punjabi_tashan
                    || mood_rhythm.is_desi_club;
                if (out_section_type == "breakdown" || energy_delta >= 0.08) && !recent_used("beat_roll_buildup") {
                    "beat_roll_buildup".to_string()
                } else if mood_rhythm.is_electronic_club && key_compat >= 0.85 && !recent_used("four_deck_layer") {
                    "four_deck_layer".to_string()
                } else if energy_delta <= -0.10 && (!high_energy_party_mood || energy_delta <= -0.18) {
                    "echo_out_blend".to_string()
                } else if high_energy_party_mood && !recent_used("beat_roll_buildup") {
                    "beat_roll_buildup".to_string()
                } else if !recent_used("filtered_buildup_drop") {
                    "filtered_buildup_drop".to_string()
                } else {
                    "beat_roll_buildup".to_string()
                }
            }
            DjLevel::Level4CreativeTools => {
                if key_compat < 0.40 {
                    rejected_alternatives.push(RejectedTechniqueAlternative {
                        technique: "echo_freeze_drop".to_string(),
                        reason: "Rejected: sustained echo wash across severe harmonic clash creates tonal dissonance.".to_string(),
                    });
                    if !recent_used("backspin_cut") {
                        "backspin_cut".to_string()
                    } else {
                        "stutter_gate_drop".to_string()
                    }
                } else if key_compat >= 0.88 && in_vocal_act <= 0.45 && !recent_used("creative_mashup_layer") {
                    "creative_mashup_layer".to_string()
                } else if (out_section_type == "breakdown" || energy_delta >= 0.08) && !recent_used("stutter_gate_drop") {
                    "stutter_gate_drop".to_string()
                } else if !recent_used("echo_freeze_drop") {
                    "echo_freeze_drop".to_string()
                } else {
                    "four_deck_layer".to_string()
                }
            }
        }
    };

    // Technique-specific cue point refinement:
    // High-impact drops/cuts/backspins MUST hit the main drop or hook directly, never a beatless intro or dialogue!
    if matches!(selected_technique.as_str(), "safe_quick_cut" | "backspin_cut" | "filter_sweep_drop" | "stutter_gate_drop") {
        if in_main_drop_sec > 0.0 {
            in_mix_in_sec = in_main_drop_sec.max(in_leading_silence_sec);
            in_section_type = "drop".to_string();
        } else if in_dialogue_end_sec > 0.0 {
            in_mix_in_sec = in_mix_in_sec.max(in_dialogue_end_sec).max(in_leading_silence_sec);
        }
    } else if selected_technique == "echo_out_blend" {
        if in_has_theatrical_alaap {
            // Echo-out blend beautifully accommodates theatrical alaap openings!
            in_mix_in_sec = in_dialogue_end_sec.max(in_leading_silence_sec);
            in_section_type = "alaap".to_string();
        } else if in_dialogue_end_sec > 0.0 {
            in_mix_in_sec = in_mix_in_sec.max(in_dialogue_end_sec).max(in_leading_silence_sec);
        }
    }
    in_mix_in_sec = in_mix_in_sec.max(in_leading_silence_sec);

    // Stage F Fix #5 + V3 Mood/Ballad Guard: Avoid brutal <0.5s hard cuts across extreme energy drops
    // OR peak-party -> romantic/chill ballad switches (even when legacy ballad energy is saturated!).
    let incoming_is_romantic_or_chill = incoming.is_acoustic_ballad
        || incoming.genre_tags.iter().any(|g| {
            matches!(
                g.to_ascii_lowercase().as_str(),
                "romantic" | "ballad" | "acoustic" | "sufi" | "chill" | "ghazal" | "lofi"
            )
        });
    let outgoing_is_party_or_peak = !outgoing.is_acoustic_ballad
        && (outgoing.is_electronic_dance
            || outgoing.is_percussion_heavy
            || out_energy >= 0.65
            || matches!(out_section_type.as_str(), "chorus" | "peak" | "drop"));
    let ballad_transition_needed =
        incoming_is_romantic_or_chill && outgoing_is_party_or_peak && remaining_sec >= 4.0;
    let selected_technique = if (selected_technique == "safe_quick_cut"
        && out_energy >= 0.75
        && energy_delta <= -0.22
        && remaining_sec >= 4.0)
        || (selected_technique == "safe_quick_cut" && ballad_transition_needed)
    {
        // Strictly respect DJ Level capability boundaries even on ballad/energy-drop soft upgrades!
        if party.dj_level >= DjLevel::Level3AdvancedPerformance {
            reasons.push(
                "Extreme energy/mood drop (party anthem → romantic/low-energy track) — upgrading hard cut to echo-out wash into incoming intro.".to_string(),
            );
            "echo_out_blend".to_string()
        } else if party.dj_level == DjLevel::Level2SmartMixing {
            reasons.push(
                "Energy/mood drop into romantic/low-energy track at Level 2 — using controlled warm filter handover into incoming intro.".to_string(),
            );
            "filter_sweep_drop".to_string()
        } else {
            reasons.push(
                "Energy/mood drop into romantic/low-energy track at Level 1 — using classic 2-deck EQ handover without FX.".to_string(),
            );
            "eq3_handover".to_string()
        }
    } else {
        selected_technique
    };
    if ballad_transition_needed && in_mix_in_sec > 8.0 {
        in_mix_in_sec = in_leading_silence_sec;
        in_section_type = "intro".to_string();
    }

    // 6. Adaptive Transition Length in Beats, Bars & Seconds (Section 5)
    let ref_bpm = out_local_bpm.or(in_local_bpm).unwrap_or(124.0).clamp(60.0, 200.0);
    let beat_sec = 60.0 / ref_bpm;
    let raw_beats: u32 = match selected_technique.as_str() {
        "safe_quick_cut" => 4,
        "backspin_cut" => 4,
        "stutter_gate_drop" | "beat_roll_buildup" | "echo_freeze_drop" => 8,
        "echo_out_blend" => {
            if vocal_clash || mood_rhythm.prefer_short_clean_mix || key_compat < 0.65 || !meter_compatible { 8 } else { 16 }
        }
        "eq3_handover" | "timed_bass_swap" | "filter_sweep_drop" | "filtered_buildup_drop" | "tempo_ramp_bridge" => {
            if mood_rhythm.is_cocktail_lounge {
                32
            } else if mood_rhythm.is_baraat_dhol_procession {
                8
            } else if vocal_clash || (mood_rhythm.is_indian_vocal_centric && !mood_rhythm.is_shaadi_regal) || genres_conflict || musical_purpose == "build_excitement" {
                8
            } else if mood_rhythm.is_electronic_club && in_vocal_act < 0.35 && musical_purpose == "preserve_dance_momentum" {
                32
            } else {
                16
            }
        }
        "phrase_long_blend" => {
            if mood_rhythm.is_cocktail_lounge {
                64
            } else if mood_rhythm.is_electronic_club && out_vocal_act < 0.30 && in_vocal_act < 0.30 && key_compat >= 0.85 {
                64
            } else if vocal_clash || (mood_rhythm.is_indian_vocal_centric && !mood_rhythm.is_shaadi_regal) {
                16
            } else {
                32
            }
        }
        "four_deck_layer" | "creative_mashup_layer" => {
            if mood_rhythm.is_electronic_club && out_vocal_act < 0.35 && in_vocal_act < 0.35 {
                64
            } else {
                32
            }
        }
        _ => 16,
    };

    // Enforce declared MoodDefinition min_transition_beats & max_transition_beats for overlapping blends
    // while allowing cuts and safety guards (key clash / NoBeatmatch / vocal clash / no-sections) to stay short.
    let mood_def = crate::dj::moods::get_mood_by_id(&party.mood_id);
    let is_cut_technique = matches!(
        selected_technique.as_str(),
        "safe_quick_cut" | "backspin_cut" | "filter_sweep_drop"
    );
    let raw_beats = if let Some(ref mood) = mood_def {
        if !is_cut_technique {
            let allow_mood_floor = has_section_evidence
                && bpm_decision.relationship != BpmRelationship::NoBeatmatch
                && !vocal_clash
                && key_compat >= 0.40;
            let floored = if allow_mood_floor {
                raw_beats.max(mood.min_transition_beats)
            } else {
                raw_beats
            };
            let clamped = floored.min(mood.max_transition_beats);
            if clamped != raw_beats {
                reasons.push(format!(
                    "Aligned transition overlap to '{}' mood range ({}–{} beats: {} → {} beats).",
                    mood.id, mood.min_transition_beats, mood.max_transition_beats, raw_beats, clamped
                ));
            }
            clamped
        } else {
            raw_beats
        }
    } else {
        raw_beats
    };

    // Guard against sustained harmonic dissonance: cap overlapping blends on severe key clashes (e.g. tritone)
    let raw_beats = if key_compat < 0.40 && raw_beats > 8 {
        reasons.push(format!(
            "Severe harmonic clash (key compatibility {:.2}) — capping transition overlap to 8 beats.",
            key_compat
        ));
        8
    } else {
        raw_beats
    };

    // Respect remaining ACTIVE outgoing runway & incoming duration
    let max_fit_sec = (effective_out_duration_sec - out_mix_out_sec)
        .max(remaining_sec * 0.5)
        .min(remaining_sec - 0.3)
        .min((incoming.duration_sec - in_mix_in_sec) * 0.45)
        .max(0.5);

    let allowed_lengths: [u32; 5] = [64, 32, 16, 8, 4];
    let duration_beats = allowed_lengths
        .iter()
        .copied()
        .find(|&b| b <= raw_beats && (b as f64) * beat_sec <= max_fit_sec)
        .unwrap_or(4);

    let duration_bars = (duration_beats / (beats_per_bar as u32).max(3)).max(1);
    let musical_duration_sec = (((duration_beats as f64) * beat_sec) * 100.0).round() / 100.0;

    let raw_crossfade_sec = if selected_technique == "safe_quick_cut" {
        (beat_sec * 0.48).clamp(0.20, 0.28)
    } else if selected_technique == "backspin_cut" {
        (beat_sec * 2.0).clamp(0.65, 1.35)
    } else {
        musical_duration_sec.min(max_fit_sec).max(0.5)
    };

    // Stage F Fix #4: Wall-clock cap on un-beatmatched blends & vocal clashes so false
    // half-time BPMs (e.g. 68.2 BPM) can NEVER inflate an echo blend into a 14s vocal trainwreck.
    let audio_crossfade_sec = if bpm_decision.relationship == BpmRelationship::NoBeatmatch {
        let cap_sec = if vocal_clash || (out_has_vocal && in_has_vocal) {
            2.2
        } else {
            4.0
        };
        if raw_crossfade_sec > cap_sec {
            reasons.push(format!(
                "NoBeatmatch wall-clock cap applied ({:.2}s → {:.2}s) to prevent tempo/vocal clash.",
                raw_crossfade_sec, cap_sec
            ));
            cap_sec
        } else {
            raw_crossfade_sec
        }
    } else if vocal_clash && selected_technique == "echo_out_blend" && raw_crossfade_sec > 2.5 {
        reasons.push(format!(
            "Vocal clash cap applied on echo_out_blend ({:.2}s → 2.50s).",
            raw_crossfade_sec
        ));
        2.5
    } else {
        raw_crossfade_sec
    };
    let duration_sec = audio_crossfade_sec; // For backwards-compatible audio execution

    // Snap scheduled execution time to nearest outgoing beatgrid downbeat strictly <= hard_max_exit
    let max_allowed_exec = hard_max_exit
        .min((effective_out_duration_sec - duration_sec).max(outgoing.current_pos_sec))
        .max(min_earliest_exit);
    let mut scheduled_execution_sec = out_mix_out_sec
        .max(min_earliest_exit)
        .min(max_allowed_exec);
    let mut beat_alignment_offset_sec = 0.0;
    let mut snapped_downbeat_before_cap = false;

    if downbeat_confidence >= 0.50 && beatgrid_confidence >= 0.50 {
        if let Some(ref tp) = outgoing.timing_profile {
            if !tp.downbeat_timestamps_ms.is_empty() {
                let target_ms = (scheduled_execution_sec * 1000.0).round() as i64;
                if let Some(&nearest_ms) = tp
                    .downbeat_timestamps_ms
                    .iter()
                    .filter(|&&ms| {
                        let s = ms as f64 / 1000.0;
                        s >= min_earliest_exit - 0.5 && s <= max_allowed_exec
                    })
                    .min_by_key(|&&ms| (ms - target_ms).abs())
                {
                    let snapped = nearest_ms as f64 / 1000.0;
                    if (snapped - scheduled_execution_sec).abs() <= beat_sec * 4.0
                        && snapped + duration_sec <= effective_out_duration_sec
                    {
                        beat_alignment_offset_sec = ((snapped - scheduled_execution_sec) * 1000.0).round() / 1000.0;
                        scheduled_execution_sec = snapped;
                        snapped_downbeat_before_cap = true;
                    }
                }
            }
        }
    }

    let cap_truncated = outgoing.duration_sec > hard_max_exit + 4.0 && scheduled_execution_sec >= hard_max_exit - 8.0;
    let mut selected_technique = selected_technique;
    let mut duration_sec = duration_sec;
    let mut audio_crossfade_sec = audio_crossfade_sec;
    let mut duration_beats = duration_beats;
    let mut duration_bars = duration_bars;
    let mut bpm_relationship = bpm_decision.relationship;
    let mut incoming_playback_rate = bpm_decision.incoming_playback_rate;
    let mut outgoing_target_rate = bpm_decision.outgoing_target_rate;

    // Requirement 5: If hard max approaches without a safe beatmix boundary inside cap, use safe fallback
    let has_safe_beatmix_at_exit = bpm_relationship != BpmRelationship::NoBeatmatch
        && meter_compatible
        && beatgrid_confidence >= 0.65
        && (snapped_downbeat_before_cap || found_phrase_exit);

    let max_exposure_enforced = cap_truncated || scheduled_execution_sec >= hard_max_exit - 1.5;
    let bpm_close_for_soft_exit = match (out_local_bpm, in_local_bpm) {
        (Some(a), Some(b)) if a > 0.0 && b > 0.0 => ((a - b).abs() / a.min(b)) <= 0.08,
        _ => false,
    };
    let selected_exit_reason = if max_exposure_enforced && !has_safe_beatmix_at_exit {
        // V3: When tempos are close and >=3.5s active runway remains, prefer a musical 2.5s
        // wash/handover over a harsh 0.25s mid-word cut!
        if (bpm_close_for_soft_exit || ballad_transition_needed)
            && beatgrid_confidence >= 0.45
            && outgoing.current_pos_sec + 4.0 < out_cue_in_sec + policy.hard_max_exposure_sec
            && remaining_sec >= 3.5
            && scheduled_execution_sec + 2.5 <= effective_out_duration_sec
        {
            selected_technique = if ballad_transition_needed || party.dj_level >= DjLevel::Level3AdvancedPerformance {
                "echo_out_blend".to_string()
            } else if party.dj_level == DjLevel::Level2SmartMixing {
                "filter_sweep_drop".to_string()
            } else {
                "eq3_handover".to_string()
            };
            audio_crossfade_sec = 2.5;
            duration_sec = 2.5;
            duration_beats = 4;
            duration_bars = 1;
            bpm_relationship = BpmRelationship::NoBeatmatch;
            incoming_playback_rate = 1.0;
            outgoing_target_rate = 1.0;
            reasons.push(format!(
                "Hard maximum exposure ({:.0}s) reached on close-BPM pair — executing controlled 2.5s {} instead of abrupt 0.25s cut.",
                policy.hard_max_exposure_sec, selected_technique
            ));
            "hard_max_exposure_soft_exit".to_string()
        } else {
            selected_technique = "safe_quick_cut".to_string();
            beat_alignment_offset_sec = 0.0;
            audio_crossfade_sec = (beat_sec * 0.48).clamp(0.20, 0.28);
            duration_sec = audio_crossfade_sec;
            duration_beats = 4;
            duration_bars = 1;
            bpm_relationship = BpmRelationship::NoBeatmatch;
            incoming_playback_rate = 1.0;
            outgoing_target_rate = 1.0;
            reasons.push(format!(
                "Hard maximum exposure ({:.0}s) reached without safe beatmix boundary before cap — enforcing safe fallback cut.",
                policy.hard_max_exposure_sec
            ));
            "hard_max_exposure_fallback".to_string()
        }
    } else if max_exposure_enforced {
        reasons.push(format!(
            "Enforced {:.0}s hard maximum exposure at aligned musical boundary ({:.2}s).",
            policy.hard_max_exposure_sec, scheduled_execution_sec
        ));
        "hard_max_exposure_beatmix".to_string()
    } else if hook_verified {
        let hook_heard = cumulative_hook_exposure_sec(&verified_hooks, out_cue_in_sec, scheduled_execution_sec);
        if (scheduled_execution_sec - out_cue_in_sec) >= policy.target_window_sec * 0.85
            && hook_heard >= policy.min_hook_exposure_sec
        {
            "phrase_after_hook_and_target".to_string()
        } else {
            "phrase_after_verified_hook".to_string()
        }
    } else {
        "phrase_window_no_verified_hook".to_string()
    };

    // 7. EQ & Bass Handover Schedule tailored to vocal policy, timbre, harmonic compatibility, and technique
    let mut mid_carve: f64 = if vocal_clash || vocal_handover_type == "competing_lead_vocals" || vocal_handover_type == "rap_to_melodic" || outgoing.is_acoustic_ballad {
        -12.0
    } else if vocal_handover_type == "clean_instrumental" {
        -3.0
    } else if out_vocal_act >= 0.50 || outgoing.vocal_density.unwrap_or(0.0) >= 0.60 {
        -8.0
    } else {
        -4.0
    };

    // Domain-Agnostic Harmonic Intelligence: Deepen carve when key compatibility is low (e.g. tritone clash)
    if key_compat < 0.40 {
        mid_carve = mid_carve.min(-16.0);
    } else if key_compat < 0.60 {
        mid_carve = mid_carve.min(-12.0);
    }

    let bass_swap_frac: f64 = match selected_technique.as_str() {
        "filter_sweep_drop" | "filtered_buildup_drop" | "beat_roll_buildup" | "stutter_gate_drop" => 0.86,
        "echo_freeze_drop" => 0.56,
        _ => if incoming.is_percussion_heavy { 0.48 } else { 0.50 },
    };

    // Phase-Cancellation & Bass Mud Guardrail for Extended Blends (>= 32 beats) and Dissonant Keys
    let (inc_low_cut_frac, out_low_cut_frac, final_mid_carve) = if duration_beats >= 32 {
        // Enforce strict non-overlapping sub-bass: outgoing cuts strictly BEFORE incoming enters
        (
            bass_swap_frac.max(0.48),
            (bass_swap_frac - 0.06).min(if key_compat < 0.50 { 0.36 } else { 0.44 }),
            mid_carve.min(-6.0),
        )
    } else if selected_technique == "safe_quick_cut" {
        (0.45, 0.45, mid_carve)
    } else {
        // Stage F Fix #5: Tight non-overlapping bass handover prevents +4.9 dB dual-kick buildup
        let strict_out_cut = (bass_swap_frac - 0.06).max(0.30);
        let strict_inc_cut = (bass_swap_frac - 0.02).max(strict_out_cut + 0.02).min(0.92);
        (
            strict_inc_cut,
            if key_compat < 0.50 { strict_out_cut.min(0.35) } else if vocal_clash { strict_out_cut.min(0.40) } else { strict_out_cut },
            mid_carve,
        )
    };

    // Domain-Agnostic Vocal Safety: Lead-in / Anacrusis Pickup Protection
    let (lookahead_vocal_ducking_sec, lookahead_vocal_ducking_db) = if in_has_vocal || in_section_type == "intro" || in_first_hook_sec > 0.0 {
        let duck_sec = if vocal_clash || is_rap_melodic {
            (beat_sec * 1.5).clamp(0.60, 1.20)
        } else {
            (beat_sec * 1.0).clamp(0.45, 0.90)
        };
        let duck_db = if vocal_clash || is_rap_melodic {
            -6.0
        } else {
            -4.5
        };
        (Some(duck_sec), Some(duck_db))
    } else {
        (None, None)
    };

    let filter_resonance_q = if selected_technique == "filter_sweep_drop" || selected_technique == "filtered_buildup_drop" {
        Some(1.414)
    } else {
        Some(0.707)
    };

    let tension_fill_type = if selected_technique == "safe_quick_cut" || selected_technique == "backspin_cut" || musical_purpose == "build_excitement" {
        if outgoing.is_acoustic_ballad && (incoming.is_electronic_dance || energy_delta >= 0.25) {
            Some("filtered_riser_and_sub_impact".to_string())
        } else if mood_rhythm.is_punjabi_tashan || mood_rhythm.is_baraat_dhol_procession || mood_rhythm.is_shaadi_regal {
            Some("dhol_roll".to_string())
        } else if mood_rhythm.is_sangeet_choreography || mood_rhythm.is_haldi_folk {
            Some("dholak_taan".to_string())
        } else if mood_rhythm.is_house_party || mood_rhythm.is_cocktail_lounge {
            Some("shaker_sweep".to_string())
        } else {
            Some("white_noise_riser".to_string())
        }
    } else {
        None
    };

    let eq_bass_handover_schedule = EqBassHandoverSchedule {
        incoming_low_cut_until_frac: inc_low_cut_frac,
        bass_swap_at_frac: bass_swap_frac,
        outgoing_low_cut_at_frac: out_low_cut_frac,
        mid_carve_db: final_mid_carve,
        high_handover_frac: if incoming.is_percussion_heavy { 0.28 } else { 0.35 },
        lookahead_vocal_ducking_sec,
        lookahead_vocal_ducking_db,
        filter_resonance_q,
        tension_fill_type,
    };

    reasons.push(format!(
        "Purpose: {} | Vocal: {} | Exit {} at {:.1}s ({}) → Enter {} at {:.1}s ({}) over {} beats ({} bars, {:.1}s) [crossfade: {:.2}s] via {}.",
        musical_purpose,
        vocal_handover_type,
        outgoing.title,
        scheduled_execution_sec,
        out_section_type,
        incoming.title,
        in_mix_in_sec,
        in_section_type,
        duration_beats,
        duration_bars,
        musical_duration_sec,
        audio_crossfade_sec,
        selected_technique
    ));

    let raw_plan_confidence = (beatgrid_confidence * 0.45
        + (if meter_compatible { 0.25 } else { 0.05 })
        + (if !vocal_clash { 0.15 } else { 0.05 })
        + (key_compat * 0.15))
        .clamp(0.20, 0.98);
    // Do not report inflated plan confidence when beatgrid evidence is missing/unverified
    let plan_confidence = if bpm_relationship == BpmRelationship::NoBeatmatch && beatgrid_confidence < 0.45 {
        raw_plan_confidence.min(0.48)
    } else {
        raw_plan_confidence
    };

    let (layered_deck_id, layered_role) = if party.dj_level >= DjLevel::Level3AdvancedPerformance && selected_technique == "four_deck_layer" {
        (Some(2), Some("percussion_groove_layer".to_string()))
    } else if party.dj_level >= DjLevel::Level4CreativeTools && selected_technique == "creative_mashup_layer" {
        (Some(2), Some("vocal_mashup_over_groove".to_string()))
    } else {
        (None, None)
    };

    let is_no_beatmatch_final = bpm_relationship == BpmRelationship::NoBeatmatch;
    TransitionDecisionPlan {
        status: "planned".to_string(),
        outgoing_track_id: outgoing.track_id.clone(),
        outgoing_deck_id: outgoing.deck_id,
        incoming_track_id: incoming.track_id.clone(),
        incoming_deck_id: incoming.deck_id,
        outgoing_mix_out_sec: (scheduled_execution_sec * 100.0).round() / 100.0,
        outgoing_phrase_boundary_sec: (out_mix_out_sec * 100.0).round() / 100.0,
        incoming_mix_in_sec: (in_mix_in_sec * 100.0).round() / 100.0,
        incoming_phrase_boundary_sec: (in_mix_in_sec * 100.0).round() / 100.0,
        outgoing_section_type: out_section_type,
        incoming_section_type: in_section_type,
        current_bpm: out_local_bpm,
        incoming_bpm: in_local_bpm,
        target_bpm: bpm_decision.target_bpm,
        bpm_relationship,
        tempo_adjustment_pct: if is_no_beatmatch_final { 0.0 } else { bpm_decision.adjustment_pct },
        tempo_direction: if is_no_beatmatch_final { "none".to_string() } else { bpm_decision.direction },
        incoming_playback_rate,
        outgoing_target_rate,
        beat_alignment_offset_sec,
        meter_compatible,
        meter_summary,
        beatgrid_confidence,
        bpm_confidence,
        downbeat_confidence,
        meter_confidence,
        duration_beats,
        duration_bars,
        duration_sec: (duration_sec * 100.0).round() / 100.0,
        audio_crossfade_sec: (audio_crossfade_sec * 100.0).round() / 100.0,
        musical_duration_sec: (musical_duration_sec * 100.0).round() / 100.0,
        vocal_overlap_policy,
        energy_progression,
        musical_purpose,
        vocal_handover_type,
        eq_bass_handover_schedule,
        selected_technique,
        scheduled_execution_sec: (scheduled_execution_sec * 100.0).round() / 100.0,
        confidence: (plan_confidence * 100.0).round() / 100.0,
        layered_deck_id,
        layered_role,
        reasons,
        rejected_alternatives,
        rejection_reason: None,
        outgoing_cue_in_sec: (out_cue_in_sec * 100.0).round() / 100.0,
        min_listening_sec: policy.min_listening_sec,
        min_hook_exposure_sec: policy.min_hook_exposure_sec,
        target_window_sec: policy.target_window_sec,
        max_exposure_sec: policy.hard_max_exposure_sec,
        hook_verified,
        selected_exit_reason,
        max_exposure_enforced,
    }
}

#[cfg(test)]
mod stage5_exposure_enforcement_tests {
    use super::*;
    use crate::db::models::{MeterAnalysis, PhraseMarker, TrackTimingProfile};

    fn make_timing(bpm: f64, dur_sec: f64, beatgrid_conf: f64, downbeat_conf: f64) -> TrackTimingProfile {
        let step_ms = (60_000.0 / bpm).round() as i64;
        let max_ms = (dur_sec * 1000.0) as i64;
        let mut beats = Vec::new();
        let mut downbeats = Vec::new();
        let mut ms = 0i64;
        let mut idx = 0usize;
        while ms <= max_ms {
            beats.push(ms);
            if idx % 4 == 0 {
                downbeats.push(ms);
            }
            ms += step_ms;
            idx += 1;
        }
        TrackTimingProfile {
            average_bpm: bpm,
            beatgrid_confidence: beatgrid_conf,
            bpm_confidence: beatgrid_conf,
            downbeat_confidence: downbeat_conf,
            downbeat_offset_ms: 0,
            is_variable_tempo: false,
            tempo_drift_bpm: 0.1,
            meter: MeterAnalysis {
                beats_per_bar: 4,
                confidence: 0.9,
                meter_label: "4/4".to_string(),
            },
            tempo_map: Vec::new(),
            beat_timestamps_ms: beats,
            downbeat_timestamps_ms: downbeats,
            ..Default::default()
        }
    }

    fn marker(sec_type: &str, start_s: f64, end_s: f64, conf: f64) -> PhraseMarker {
        PhraseMarker {
            section_type: sec_type.to_string(),
            start_ms: (start_s * 1000.0) as i64,
            end_ms: (end_s * 1000.0) as i64,
            energy_level: 0.85,
            bass_energy: 0.80,
            vocal_activity: 0.40,
            confidence: conf,
            bar_index: 0,
            sub_bass_energy: 0.70,
            mid_energy: 0.70,
            high_energy: 0.65,
            loudness_lufs_est: -10.0,
        }
    }

    #[test]
    fn stage5_enforces_independent_policies_caps_180s_and_handles_missing_hooks() {
        let ctx = PartyDecisionContext {
            dj_level: DjLevel::Level2SmartMixing,
            mood_id: "house_party".to_string(),
            target_energy: 0.78,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level2SmartMixing),
        };
        let inc = TrackTransitionInput {
            track_id: "inc".to_string(),
            deck_id: 1,
            title: "Incoming".to_string(),
            duration_sec: 200.0,
            bpm: Some(124.0),
            sections: vec![marker("groove", 0.0, 90.0, 0.88)],
            timing_profile: Some(make_timing(124.0, 200.0, 0.90, 0.88)),
            ..Default::default()
        };

        // 1. Uncertain hook markers (confidence = 0.35) MUST yield hook_verified = false and never stall
        let uncertain_out = TrackTransitionInput {
            track_id: "uncertain".to_string(),
            duration_sec: 160.0,
            bpm: Some(124.0),
            sections: vec![
                marker("chorus", 20.0, 60.0, 0.35),
                marker("outro", 130.0, 160.0, 0.85),
            ],
            timing_profile: Some(make_timing(124.0, 160.0, 0.90, 0.88)),
            ..Default::default()
        };
        let p_uncertain = plan_dj_transition(&uncertain_out, &inc, &ctx);
        assert!(!p_uncertain.hook_verified);
        assert_eq!(p_uncertain.selected_exit_reason, "phrase_window_no_verified_hook");
        assert!(p_uncertain.scheduled_execution_sec >= 12.0 && p_uncertain.scheduled_execution_sec <= 160.0);

        // 2. Hard max 180s without safe beatmix boundary enforces safe fallback cut (no unsafe beatmix)
        let overlong_unaligned = TrackTransitionInput {
            track_id: "long_unaligned".to_string(),
            duration_sec: 320.0,
            bpm: Some(124.0),
            sections: Vec::new(),
            timing_profile: None,
            ..Default::default()
        };
        let inc_diff_bpm = TrackTransitionInput {
            bpm: Some(98.0),
            timing_profile: Some(make_timing(98.0, 200.0, 0.85, 0.85)),
            ..inc.clone()
        };
        let p_cap_fallback = plan_dj_transition(&overlong_unaligned, &inc_diff_bpm, &ctx);
        assert!(p_cap_fallback.scheduled_execution_sec <= 180.0);
        assert!(p_cap_fallback.max_exposure_enforced);
        assert_eq!(p_cap_fallback.selected_exit_reason, "hard_max_exposure_fallback");
        assert_eq!(p_cap_fallback.selected_technique, "safe_quick_cut");
        assert_eq!(p_cap_fallback.bpm_relationship, BpmRelationship::NoBeatmatch);

        // 3. Verified hook + soft target guides exit after hook without forcing cut at target
        let verified_hook_track = TrackTransitionInput {
            track_id: "verified_hook".to_string(),
            duration_sec: 240.0,
            cue_in_sec: Some(10.0),
            bpm: Some(124.0),
            sections: vec![
                marker("verse", 10.0, 50.0, 0.85),
                marker("chorus", 50.0, 95.0, 0.92),
                marker("outro", 145.0, 185.0, 0.88),
            ],
            timing_profile: Some(make_timing(124.0, 240.0, 0.90, 0.88)),
            ..Default::default()
        };
        let p_hook = plan_dj_transition(&verified_hook_track, &inc, &ctx);
        assert!(p_hook.hook_verified);
        assert!(p_hook.scheduled_execution_sec >= 65.0);
        assert!(p_hook.scheduled_execution_sec <= 190.0);
    }

    #[test]
    fn missing_and_empty_timing_profiles_never_fabricate_beatmatch_confidence() {
        let inc_verified = TrackTransitionInput {
            track_id: "inc_ok".to_string(),
            deck_id: 1,
            title: "Verified Incoming".to_string(),
            duration_sec: 200.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 0.0, 90.0, 0.88)],
            timing_profile: Some(make_timing(124.0, 200.0, 0.90, 0.88)),
            ..Default::default()
        };

        let out_missing_tp = TrackTransitionInput {
            track_id: "no_tp".to_string(),
            duration_sec: 200.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            timing_profile: None,
            ..Default::default()
        };

        // Even at Level 2 with matching scalar BPM, missing timing_profile must NOT beatmatch
        let ctx_l2 = PartyDecisionContext {
            dj_level: DjLevel::Level2SmartMixing,
            mood_id: "house_party".to_string(),
            target_energy: 0.78,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level2SmartMixing),
        };
        let p_missing = plan_dj_transition(&out_missing_tp, &inc_verified, &ctx_l2);
        assert!(p_missing.beatgrid_confidence <= 0.35);
        assert!(p_missing.bpm_confidence <= 0.40);
        assert!(p_missing.downbeat_confidence <= 0.25);
        assert!(p_missing.confidence <= 0.48);
        assert_eq!(p_missing.bpm_relationship, BpmRelationship::NoBeatmatch);
        assert_eq!(p_missing.selected_technique, "safe_quick_cut");

        // Missing BPM on Level 3 must fall back to safe_quick_cut (not tempo-synced echo_out_blend)
        let ctx_l3 = PartyDecisionContext {
            dj_level: DjLevel::Level3AdvancedPerformance,
            mood_id: "house_party".to_string(),
            target_energy: 0.78,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level3AdvancedPerformance),
        };
        let out_no_bpm = TrackTransitionInput {
            bpm: None,
            timing_profile: None,
            ..out_missing_tp.clone()
        };
        let p_no_bpm = plan_dj_transition(&out_no_bpm, &inc_verified, &ctx_l3);
        assert!(p_no_bpm.beatgrid_confidence <= 0.15);
        assert_eq!(p_no_bpm.bpm_relationship, BpmRelationship::NoBeatmatch);
        assert_eq!(p_no_bpm.selected_technique, "safe_quick_cut");

        // Empty beat_timestamps_ms with default "predicted" tier caps confidence to <= 0.35
        let out_empty_pred = TrackTransitionInput {
            timing_profile: Some(TrackTimingProfile {
                average_bpm: 124.0,
                beatgrid_confidence: 0.92,
                bpm_confidence: 0.90,
                downbeat_confidence: 0.85,
                beatgrid_validation_tier: "predicted".to_string(),
                beat_timestamps_ms: Vec::new(),
                ..Default::default()
            }),
            ..out_missing_tp
        };
        let p_empty = plan_dj_transition(&out_empty_pred, &inc_verified, &ctx_l2);
        assert!(p_empty.beatgrid_confidence <= 0.35);
        assert_eq!(p_empty.bpm_relationship, BpmRelationship::NoBeatmatch);
    }

    #[test]
    fn severe_harmonic_clash_caps_overlap_and_avoids_dissonant_echo_freeze() {
        let out = TrackTransitionInput {
            track_id: "out_8a".to_string(),
            deck_id: 0,
            title: "Out 8A".to_string(),
            duration_sec: 220.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 0.0, 220.0, 0.90)],
            timing_profile: Some(make_timing(124.0, 220.0, 0.92, 0.90)),
            ..Default::default()
        };
        let inc_clash = TrackTransitionInput {
            track_id: "in_2a".to_string(),
            deck_id: 1,
            title: "In 2A".to_string(),
            duration_sec: 220.0,
            bpm: Some(124.0),
            camelot_key: Some("2A".to_string()), // tritone clash: compat = 0.35
            sections: vec![marker("groove", 0.0, 220.0, 0.90)],
            timing_profile: Some(make_timing(124.0, 220.0, 0.92, 0.90)),
            ..Default::default()
        };
        let ctx_l4 = PartyDecisionContext {
            dj_level: DjLevel::Level4CreativeTools,
            mood_id: "cocktail_night".to_string(),
            target_energy: 0.65,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level4CreativeTools),
        };
        let plan = plan_dj_transition(&out, &inc_clash, &ctx_l4);
        assert_ne!(plan.selected_technique, "echo_freeze_drop");
        assert!(plan.duration_beats <= 8);
        assert!(plan.eq_bass_handover_schedule.mid_carve_db <= -16.0);
    }

    #[test]
    fn downbeat_snap_requires_both_downbeat_and_beatgrid_confidence() {
        let inc = TrackTransitionInput {
            track_id: "inc".to_string(),
            deck_id: 1,
            title: "Incoming".to_string(),
            duration_sec: 200.0,
            bpm: Some(120.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 0.0, 200.0, 0.90)],
            timing_profile: Some(make_timing(120.0, 200.0, 0.90, 0.90)),
            ..Default::default()
        };
        let ctx = PartyDecisionContext {
            dj_level: DjLevel::Level2SmartMixing,
            mood_id: "house_party".to_string(),
            target_energy: 0.78,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level2SmartMixing),
        };

        // Case 1: Saturated downbeat_confidence (0.96) paired with unreliable beatgrid (0.25)
        let mut tp_low_bg = make_timing(120.0, 200.0, 0.25, 0.90);
        tp_low_bg.downbeat_confidence = 0.96;
        // Shift downbeats off the phrase boundary by +0.6s so a snap would produce a non-zero offset
        tp_low_bg.downbeat_timestamps_ms = (0..100).map(|i| i * 2000 + 600).collect();
        let out_low_bg = TrackTransitionInput {
            track_id: "out_low_bg".to_string(),
            deck_id: 0,
            title: "Low BG Sat DB".to_string(),
            duration_sec: 200.0,
            bpm: Some(120.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 0.0, 200.0, 0.90)],
            timing_profile: Some(tp_low_bg),
            ..Default::default()
        };
        let p_low_bg = plan_dj_transition(&out_low_bg, &inc, &ctx);
        assert_eq!(p_low_bg.beat_alignment_offset_sec, 0.0, "must not snap when beatgrid_confidence < 0.50");

        // Case 2: Strong beatgrid (0.83) paired with weak downbeat_confidence (0.45)
        let mut tp_low_db = make_timing(120.0, 200.0, 0.83, 0.90);
        tp_low_db.downbeat_confidence = 0.45;
        tp_low_db.downbeat_timestamps_ms = (0..100).map(|i| i * 2000 + 600).collect();
        let out_low_db = TrackTransitionInput {
            track_id: "out_low_db".to_string(),
            deck_id: 0,
            title: "High BG Low DB".to_string(),
            duration_sec: 200.0,
            bpm: Some(120.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 0.0, 200.0, 0.90)],
            timing_profile: Some(tp_low_db),
            ..Default::default()
        };
        let p_low_db = plan_dj_transition(&out_low_db, &inc, &ctx);
        assert_eq!(p_low_db.beat_alignment_offset_sec, 0.0, "must not snap when downbeat_confidence < 0.50");
    }

    #[test]
    fn stage_f_silence_trimming_nobeatmatch_cap_energy_drop_and_bass_swap() {
        // 1. Trailing silence clamps mix-out strictly inside active audio bounds
        let mut tp_tail = make_timing(134.8, 176.0, 0.70, 0.80);
        tp_tail.trailing_silence_ms = 8_000;
        let out_tail = TrackTransitionInput {
            track_id: "mercy".to_string(),
            deck_id: 0,
            title: "Mercy".to_string(),
            duration_sec: 176.0,
            current_pos_sec: 0.0,
            bpm: Some(134.8),
            camelot_key: Some("10A".to_string()),
            sections: vec![marker("outro", 150.0, 176.0, 0.80)],
            timing_profile: Some(tp_tail),
            ..Default::default()
        };
        let mut tp_lead = make_timing(138.0, 200.0, 0.70, 0.80);
        tp_lead.leading_silence_ms = 3_000;
        let inc_lead = TrackTransitionInput {
            track_id: "koh".to_string(),
            deck_id: 1,
            title: "Kohinoor".to_string(),
            duration_sec: 200.0,
            bpm: Some(138.0),
            camelot_key: Some("8B".to_string()),
            sections: vec![marker("intro", 0.0, 20.0, 0.80)],
            timing_profile: Some(tp_lead),
            ..Default::default()
        };
        let ctx_l1 = PartyDecisionContext {
            dj_level: DjLevel::Level1TwoDeckMixer,
            mood_id: "desi_club".to_string(),
            target_energy: 0.85,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level1TwoDeckMixer),
        };
        let p_sil = plan_dj_transition(&out_tail, &inc_lead, &ctx_l1);
        assert!(p_sil.outgoing_mix_out_sec <= 168.0 - p_sil.duration_sec + 0.05, "must exit before 8s trailing silence, got {}", p_sil.outgoing_mix_out_sec);
        assert!(p_sil.incoming_mix_in_sec >= 3.0, "must skip 3s leading silence, got {}", p_sil.incoming_mix_in_sec);

        // 2. False half-time BPM (68.2) on NoBeatmatch must NEVER stretch echo_out_blend to 14s
        let mut tp_ht = make_timing(68.2, 300.0, 0.75, 0.80);
        tp_ht.is_variable_tempo = false;
        let out_ht = TrackTransitionInput {
            track_id: "desi".to_string(),
            deck_id: 0,
            title: "Desi Girl".to_string(),
            duration_sec: 300.0,
            bpm: Some(68.2),
            camelot_key: Some("5A".to_string()),
            sections: vec![marker("chorus", 90.0, 140.0, 0.90)],
            timing_profile: Some(tp_ht),
            ..Default::default()
        };
        let inc_pop = TrackTransitionInput {
            track_id: "rick".to_string(),
            deck_id: 1,
            title: "Rick".to_string(),
            duration_sec: 213.0,
            bpm: Some(113.4),
            camelot_key: Some("4B".to_string()),
            sections: vec![marker("groove", 15.0, 60.0, 0.90)],
            timing_profile: Some(make_timing(113.4, 213.0, 0.75, 0.80)),
            ..Default::default()
        };
        let ctx_l3 = PartyDecisionContext {
            dj_level: DjLevel::Level3AdvancedPerformance,
            mood_id: "cocktail_night".to_string(),
            target_energy: 0.60,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level3AdvancedPerformance),
        };
        let p_ht = plan_dj_transition(&out_ht, &inc_pop, &ctx_l3);
        assert_eq!(p_ht.bpm_relationship, BpmRelationship::NoBeatmatch);
        assert!(p_ht.duration_sec <= 4.0, "NoBeatmatch blend must be capped <= 4.0s, got {}", p_ht.duration_sec);

        // 3. Strict non-overlapping bass swap schedule
        assert!(
            p_sil.eq_bass_handover_schedule.outgoing_low_cut_at_frac
                <= p_sil.eq_bass_handover_schedule.incoming_low_cut_until_frac,
            "outgoing bass must cut at or before incoming bass opens"
        );

        // 4. Party anthem -> romantic ballad upgrades hard cut to echo_out_blend into intro (0.0)
        let out_party = TrackTransitionInput {
            track_id: "party".to_string(),
            deck_id: 0,
            title: "Badtameez".to_string(),
            duration_sec: 270.0,
            bpm: Some(109.8),
            camelot_key: Some("2A".to_string()),
            overall_energy: Some(0.67),
            genre_tags: vec!["bollywood".to_string(), "pop".to_string()],
            sections: vec![marker("chorus", 110.0, 140.0, 0.85)],
            timing_profile: Some(make_timing(109.8, 270.0, 0.25, 0.80)),
            ..Default::default()
        };
        let inc_ballad = TrackTransitionInput {
            track_id: "ballad".to_string(),
            deck_id: 1,
            title: "Channa".to_string(),
            duration_sec: 345.0,
            bpm: Some(175.6),
            camelot_key: Some("8B".to_string()),
            overall_energy: Some(0.98), // falsely saturated legacy DB energy
            genre_tags: vec!["bollywood".to_string(), "romantic".to_string()],
            sections: vec![marker("groove", 32.8, 80.0, 0.90)],
            timing_profile: Some(make_timing(175.6, 345.0, 0.25, 0.80)),
            ..Default::default()
        };
        let ctx_l2 = PartyDecisionContext {
            dj_level: DjLevel::Level2SmartMixing,
            mood_id: "shaadi".to_string(),
            target_energy: 0.76,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level2SmartMixing),
        };
        let p_bal_l2 = plan_dj_transition(&out_party, &inc_ballad, &ctx_l2);
        assert_eq!(p_bal_l2.selected_technique, "filter_sweep_drop");
        assert!(p_bal_l2.incoming_mix_in_sec <= 1.0, "must route ballad transition to opening intro, got {}", p_bal_l2.incoming_mix_in_sec);
        let p_bal_l3 = plan_dj_transition(&out_party, &inc_ballad, &ctx_l3);
        assert_eq!(p_bal_l3.selected_technique, "echo_out_blend");
        assert!(p_bal_l3.incoming_mix_in_sec <= 1.0, "must route ballad transition to opening intro, got {}", p_bal_l3.incoming_mix_in_sec);
    }

    #[test]
    fn stage_f_predicted_tier_cap_l1_boundary_disparate_filter_and_tail_guard() {
        // 1. Stage 2+ predicted tier with populated predicted_beatgrid_ms caps confidence <= 0.44
        let mut tp_pred = make_timing(124.0, 200.0, 0.72, 0.80);
        tp_pred.beatgrid_validation_tier = "predicted".to_string();
        tp_pred.predicted_beatgrid_ms = vec![0, 484, 968, 1452];
        tp_pred.onset_agreement_score = 0.30;
        let out_pred = TrackTransitionInput {
            track_id: "pred_a".to_string(),
            deck_id: 0,
            title: "Pred A".to_string(),
            duration_sec: 200.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("chorus", 80.0, 130.0, 0.88)],
            timing_profile: Some(tp_pred),
            ..Default::default()
        };
        let inc_val = TrackTransitionInput {
            track_id: "val_b".to_string(),
            deck_id: 1,
            title: "Val B".to_string(),
            duration_sec: 200.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("groove", 16.0, 60.0, 0.88)],
            timing_profile: Some(make_timing(124.0, 200.0, 0.80, 0.80)),
            ..Default::default()
        };
        let ctx_l3 = PartyDecisionContext {
            dj_level: DjLevel::Level3AdvancedPerformance,
            mood_id: "desi_club".to_string(),
            target_energy: 0.85,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level3AdvancedPerformance),
        };
        let p_pred = plan_dj_transition(&out_pred, &inc_val, &ctx_l3);
        assert!(p_pred.beatgrid_confidence <= 0.44, "predicted tier must cap <= 0.44, got {}", p_pred.beatgrid_confidence);
        assert_eq!(p_pred.bpm_relationship, BpmRelationship::NoBeatmatch);

        // 2. Level 1 must NEVER leak echo_out_blend even on extreme party -> romantic drop
        let mut inc_bal = TrackTransitionInput {
            track_id: "bal_c".to_string(),
            deck_id: 1,
            title: "Romantic Ballad".to_string(),
            duration_sec: 240.0,
            bpm: Some(88.0),
            camelot_key: Some("4A".to_string()),
            overall_energy: Some(0.38),
            is_acoustic_ballad: true,
            genre_tags: vec!["romantic".to_string()],
            sections: vec![marker("intro", 0.0, 30.0, 0.80)],
            timing_profile: Some(make_timing(88.0, 240.0, 0.75, 0.80)),
            ..Default::default()
        };
        inc_bal.sections.push(marker("chorus", 70.0, 120.0, 0.85));
        let ctx_l1 = PartyDecisionContext {
            dj_level: DjLevel::Level1TwoDeckMixer,
            mood_id: "shaadi".to_string(),
            target_energy: 0.75,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level1TwoDeckMixer),
        };
        let p_l1 = plan_dj_transition(&inc_val, &inc_bal, &ctx_l1);
        assert_ne!(p_l1.selected_technique, "echo_out_blend", "Level 1 must not leak echo FX");
        assert_eq!(p_l1.selected_technique, "eq3_handover");

        // 3. Disparate tempo (>8%) at Level 2 rejects filter_sweep_drop
        let inc_fast = TrackTransitionInput {
            track_id: "fast_d".to_string(),
            deck_id: 1,
            title: "Fast 166".to_string(),
            duration_sec: 220.0,
            bpm: Some(166.7),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("drop", 15.0, 60.0, 0.88)],
            timing_profile: Some(make_timing(166.7, 220.0, 0.82, 0.80)),
            ..Default::default()
        };
        let out_mid = TrackTransitionInput {
            track_id: "mid_e".to_string(),
            deck_id: 0,
            title: "Mid 107".to_string(),
            duration_sec: 200.0,
            bpm: Some(107.1),
            camelot_key: Some("8A".to_string()),
            sections: vec![marker("chorus", 80.0, 130.0, 0.88)],
            timing_profile: Some(make_timing(107.1, 200.0, 0.82, 0.80)),
            ..Default::default()
        };
        let ctx_l2 = PartyDecisionContext {
            dj_level: DjLevel::Level2SmartMixing,
            mood_id: "shaadi".to_string(),
            target_energy: 0.85,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(DjLevel::Level2SmartMixing),
        };
        let p_disp = plan_dj_transition(&out_mid, &inc_fast, &ctx_l2);
        assert_eq!(p_disp.selected_technique, "safe_quick_cut");

        // 4. Incoming trailing_silence_ms guards against late tail cue-in
        let mut tp_tail = make_timing(124.0, 180.0, 0.80, 0.80);
        tp_tail.trailing_silence_ms = 10_000;
        let inc_tail = TrackTransitionInput {
            track_id: "tail_f".to_string(),
            deck_id: 1,
            title: "Tail Guard".to_string(),
            duration_sec: 180.0,
            bpm: Some(124.0),
            camelot_key: Some("8A".to_string()),
            sections: vec![
                marker("groove", 20.0, 60.0, 0.88),
                marker("chorus", 150.0, 172.0, 0.92),
            ],
            timing_profile: Some(tp_tail),
            ..Default::default()
        };
        let p_tail = plan_dj_transition(&inc_val, &inc_tail, &ctx_l2);
        assert!(p_tail.incoming_mix_in_sec < 100.0, "must not cue in tail near 150s when active end is 170s, got {}", p_tail.incoming_mix_in_sec);
    }
}
