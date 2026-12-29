//! DJ decision matrix: every mood x every DJ level x {no, poor, trusted} timing profile x six deterministic pair scenarios.
//!
//! Moods come from `get_preset_moods()` and levels from the `DjLevel` enum in src/dj/levels.rs (a guard test fails if the enum
//! gains a level this matrix does not cover). Each case drives the REAL planner `plan_dj_transition` and records the decision
//! columns to CSV (`DHUN_MATRIX_OUT`, default <tmp>/dj_matrix). Fixtures are synthetic and deterministic: this proves what the
//! PLANNER decides for given evidence, NOT how real music sounds and NOT how Web Audio executes the plan.
//! Execution outcomes are NOT covered here: they need a browser AudioContext.
use dhun_lib::db::models::{
    AudioAsset, MeterAnalysis, PhraseMarker, PlayableTrackCandidate, Track, TrackAnalysis, TrackTimingProfile,
};
use dhun_lib::dj::decision_engine::{plan_dj_transition, PartyDecisionContext, TempoQualityPolicy, TrackTransitionInput};
use dhun_lib::dj::levels::DjLevel;
use dhun_lib::dj::moods::{get_preset_moods, MoodDefinition};
use dhun_lib::dj::selector::{calculate_bpm_compatibility, calculate_camelot_compatibility, TrackSelector};
use std::fmt::Write as _;
use std::path::PathBuf;

const LEVELS: [DjLevel; 4] = [
    DjLevel::Level1TwoDeckMixer,
    DjLevel::Level2SmartMixing,
    DjLevel::Level3AdvancedPerformance,
    DjLevel::Level4CreativeTools,
];

#[derive(Clone, Copy, Debug, PartialEq)]
enum Timing {
    None,
    Poor,
    Trusted,
}
impl Timing {
    fn label(self) -> &'static str {
        match self {
            Timing::None => "none",
            Timing::Poor => "poor",
            Timing::Trusted => "trusted",
        }
    }
    /// (beatgrid/bpm confidence, downbeat confidence)
    fn confidences(self) -> Option<(f64, f64)> {
        match self {
            Timing::None => None,
            // DHUN_MATRIX_MUTATE=poor_is_trusted is a deliberate sabotage used to prove the poor-timing contract can fail.
            Timing::Poor if std::env::var("DHUN_MATRIX_MUTATE").as_deref() == Ok("poor_is_trusted") => Some((0.92, 0.92)),
            Timing::Poor => Some((0.30, 0.30)),
            Timing::Trusted => Some((0.92, 0.92)),
        }
    }
}
const TIMINGS: [Timing; 3] = [Timing::None, Timing::Poor, Timing::Trusted];

struct Scenario {
    name: &'static str,
    out: (f64, &'static str, f64), // bpm, camelot, energy
    inc: (f64, &'static str, f64),
    vocal: f64,           // vocal activity in every section (and vocal_density)
    sections: bool,       // false => NO phrase/section evidence at all
    dur_pos: (f64, f64),  // outgoing duration, current position
}
fn hostile_inc() -> (f64, &'static str, f64) {
    // DHUN_MATRIX_MUTATE=hostile_is_compatible sabotages the incompatible-tempo scenario (102 BPM instead of 140, i.e. genuinely compatible with the 100 BPM outgoing track).
    if std::env::var("DHUN_MATRIX_MUTATE").as_deref() == Ok("hostile_is_compatible") { (102.0, "9A", 0.90) } else { (140.0, "2B", 0.90) }
}
const SCENARIOS: [Scenario; 6] = [
    Scenario { name: "compatible", out: (124.0, "8A", 0.70), inc: (126.0, "9A", 0.75), vocal: 0.25, sections: true, dur_pos: (240.0, 150.0) },
    Scenario { name: "hostile", out: (100.0, "8A", 0.30), inc: (140.0, "2B", 0.90), vocal: 0.25, sections: true, dur_pos: (240.0, 150.0) },
    Scenario { name: "key_clash", out: (124.0, "8A", 0.70), inc: (126.0, "2B", 0.75), vocal: 0.25, sections: true, dur_pos: (240.0, 150.0) },
    Scenario { name: "vocal_dense", out: (124.0, "8A", 0.70), inc: (126.0, "9A", 0.75), vocal: 0.90, sections: true, dur_pos: (240.0, 150.0) },
    Scenario { name: "no_sections", out: (124.0, "8A", 0.70), inc: (126.0, "9A", 0.75), vocal: 0.25, sections: false, dur_pos: (240.0, 150.0) },
    Scenario { name: "past_exposure_cap", out: (124.0, "8A", 0.70), inc: (126.0, "9A", 0.75), vocal: 0.25, sections: true, dur_pos: (300.0, 250.0) },
];

fn timing_profile(bpm: f64, conf: (f64, f64), duration: f64) -> TrackTimingProfile {
    let step_ms = (60_000.0 / bpm).round() as i64;
    let max_ms = (duration * 1000.0) as i64;
    let (mut beats, mut downbeats, mut ms, mut idx) = (Vec::new(), Vec::new(), 0i64, 0usize);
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
        beatgrid_confidence: conf.0,
        bpm_confidence: conf.0,
        downbeat_confidence: conf.1,
        downbeat_offset_ms: 0,
        is_variable_tempo: false,
        tempo_drift_bpm: 0.1,
        meter: MeterAnalysis { beats_per_bar: 4, confidence: 0.9, meter_label: "4/4".to_string() },
        tempo_map: Vec::new(),
        beat_timestamps_ms: beats,
        downbeat_timestamps_ms: downbeats,
        ..Default::default()
    }
}

fn marker(t: &str, s: f64, e: f64, energy: f64, vocal: f64) -> PhraseMarker {
    PhraseMarker {
        section_type: t.to_string(),
        start_ms: (s * 1000.0) as i64,
        end_ms: (e * 1000.0) as i64,
        energy_level: energy,
        bass_energy: energy,
        vocal_activity: vocal,
        confidence: 0.85,
        bar_index: 0,
        sub_bass_energy: 0.6,
        mid_energy: 0.6,
        high_energy: 0.6,
        loudness_lufs_est: -10.0,
    }
}

fn sections(dur: f64, vocal: f64) -> Vec<PhraseMarker> {
    // Same shape as before for dur=240; scaled tail for longer tracks.
    let tail_groove_end = dur - 32.0;
    vec![
        marker("intro", 0.0, 16.0, 0.35, 0.0),
        marker("groove", 16.0, 48.0, 0.60, vocal.min(0.1).max(vocal * 0.4)),
        marker("build", 48.0, 64.0, 0.75, vocal.max(0.2)),
        marker("drop", 64.0, 112.0, 0.95, vocal.max(0.3)),
        marker("breakdown", 112.0, 144.0, 0.45, vocal.max(0.6)),
        marker("groove", 144.0, tail_groove_end, 0.70, vocal.max(0.3)),
        marker("outro", tail_groove_end, dur, 0.35, 0.0),
    ]
}

fn track(id: &str, deck: usize, p: (f64, &str, f64), sc: &Scenario, outgoing: bool, timing: Timing) -> TrackTransitionInput {
    let (duration, pos) = if outgoing { sc.dur_pos } else { (240.0, 0.0) };
    TrackTransitionInput {
        track_id: id.to_string(),
        deck_id: deck,
        title: id.to_string(),
        artist: "Matrix".to_string(),
        duration_sec: duration,
        current_pos_sec: pos,
        bpm: Some(p.0),
        camelot_key: Some(p.1.to_string()),
        overall_energy: Some(p.2),
        genre_tags: vec!["house".to_string()],
        sections: if sc.sections { sections(duration, sc.vocal) } else { Vec::new() },
        timing_profile: timing.confidences().map(|c| timing_profile(p.0, c, duration)),
        vocal_density: Some(sc.vocal),
        is_electronic_dance: true,
        ..Default::default()
    }
}

fn out_dir() -> PathBuf {
    let d = std::env::var("DHUN_MATRIX_OUT").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir().join("dj_matrix"));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn levels_in_source() -> usize {
    let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/dj/levels.rs")).unwrap();
    let start = src.find("pub enum DjLevel {").expect("DjLevel enum");
    let body = &src[start..];
    let end = body.find('}').unwrap();
    body[..end].lines().filter(|l| l.contains(" = ")).count()
}

#[test]
fn matrix_covers_every_level_in_source() {
    assert_eq!(levels_in_source(), LEVELS.len(), "src/dj/levels.rs gained/lost a DjLevel: update LEVELS in this matrix");
}

#[test]
fn moods_are_enumerated_from_source_and_unique() {
    let moods = get_preset_moods();
    assert!(!moods.is_empty());
    let mut ids: Vec<_> = moods.iter().map(|m| m.id.clone()).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), moods.len(), "duplicate mood ids");
}

#[derive(Clone, Debug, PartialEq)]
struct Row {
    scenario: &'static str,
    mood: String,
    level: i32,
    timing: Timing,
    mood_target_energy: f64,
    mood_min_beats: u32,
    mood_max_beats: u32,
    mood_style: String,
    policy_min_grid_conf: f64,
    key_compat: f64,
    bpm_compat: f64,
    status: String,
    technique: String,
    duration_beats: u32,
    bpm_relationship: String,
    grid_conf_used: f64,
    downbeat_conf_used: f64,
    meter_conf_used: f64,
    out_section: String,
    in_section: String,
    out_mix_out_sec: f64,
    out_phrase_sec: f64,
    in_mix_in_sec: f64,
    in_phrase_sec: f64,
    vocal_policy: String,
    vocal_handover: String,
    hook_verified: bool,
    min_hook_exposure_sec: f64,
    max_exposure_sec: f64,
    max_exposure_enforced: bool,
    exit_reason: String,
    energy_progression: String,
    purpose: String,
    confidence: f64,
    n_rejected: usize,
    rejection_reason: String,
    first_reason: String,
    unlocked: bool,
    duration_sec: f64,
    scheduled_start_sec: f64,
    out_duration_sec: f64,
}

fn run_matrix() -> Vec<Row> {
    let moods = get_preset_moods();
    let mut rows = Vec::new();
    for sc in SCENARIOS.iter() {
        for mood in &moods {
            for level in LEVELS {
                for t in TIMINGS {
                    let out = track("out", 0, sc.out, sc, true, t);
                    let inc_p = if sc.name == "hostile" { hostile_inc() } else { sc.inc };
                    let inc = track("inc", 1, inc_p, sc, false, t);
                    let policy = TempoQualityPolicy::for_dj_level(level);
                    let party = PartyDecisionContext {
                        dj_level: level,
                        mood_id: mood.id.clone(),
                        target_energy: mood.target_energy,
                        recent_techniques: Vec::new(),
                        tempo_policy: policy.clone(),
                    };
                    let p = plan_dj_transition(&out, &inc, &party);
                    rows.push(Row {
                        scenario: sc.name,
                        mood: mood.id.clone(),
                        level: level as i32,
                        timing: t,
                        mood_target_energy: mood.target_energy,
                        mood_min_beats: mood.min_transition_beats,
                        mood_max_beats: mood.max_transition_beats,
                        mood_style: mood.transition_style.clone(),
                        policy_min_grid_conf: policy.min_beatgrid_confidence,
                        key_compat: calculate_camelot_compatibility(sc.out.1, inc_p.1),
                        bpm_compat: calculate_bpm_compatibility(sc.out.0, inc_p.0),
                        status: p.status.to_string(),
                        technique: p.selected_technique.to_string(),
                        duration_beats: p.duration_beats as u32,
                        bpm_relationship: format!("{:?}", p.bpm_relationship),
                        grid_conf_used: p.beatgrid_confidence,
                        downbeat_conf_used: p.downbeat_confidence,
                        meter_conf_used: p.meter_confidence,
                        out_section: p.outgoing_section_type.to_string(),
                        in_section: p.incoming_section_type.to_string(),
                        out_mix_out_sec: p.outgoing_mix_out_sec,
                        out_phrase_sec: p.outgoing_phrase_boundary_sec,
                        in_mix_in_sec: p.incoming_mix_in_sec,
                        in_phrase_sec: p.incoming_phrase_boundary_sec,
                        vocal_policy: p.vocal_overlap_policy.to_string(),
                        vocal_handover: p.vocal_handover_type.to_string(),
                        hook_verified: p.hook_verified,
                        min_hook_exposure_sec: p.min_hook_exposure_sec,
                        max_exposure_sec: p.max_exposure_sec,
                        max_exposure_enforced: p.max_exposure_enforced,
                        exit_reason: p.selected_exit_reason.to_string(),
                        energy_progression: p.energy_progression.to_string(),
                        purpose: p.musical_purpose.to_string(),
                        confidence: p.confidence,
                        n_rejected: p.rejected_alternatives.len(),
                        rejection_reason: p.rejection_reason.clone().unwrap_or_default(),
                        first_reason: p.reasons.first().cloned().unwrap_or_default(),
                        unlocked: level.skill_profile().unlocked_techniques.iter().any(|u| u == &p.selected_technique),
                        duration_sec: p.duration_sec,
                        scheduled_start_sec: p.scheduled_execution_sec,
                        out_duration_sec: sc.dur_pos.0,
                    });
                }
            }
        }
    }
    rows
}

fn csv_of(rows: &[Row]) -> String {
    let clean = |s: &str| s.replace(',', ";").replace('\n', " ");
    let mut csv = String::from(
        "scenario,mood,level,timing,mood_target_energy,mood_min_beats,mood_max_beats,mood_style,policy_min_grid_conf,key_compat,bpm_compat,status,technique,duration_beats,\
bpm_relationship,grid_conf_used,downbeat_conf_used,meter_conf_used,out_section,in_section,out_mix_out_sec,out_phrase_sec,in_mix_in_sec,in_phrase_sec,vocal_overlap_policy,\
vocal_handover,hook_verified,min_hook_exposure_sec,max_exposure_sec,max_exposure_enforced,exit_reason,energy_progression,purpose,confidence,n_rejected,rejection_reason,\
first_reason,level_unlocks_technique,duration_sec,scheduled_execution_sec,out_duration_sec\n",
    );
    for r in rows {
        let _ = writeln!(
            csv,
            "{},{},{},{},{:.2},{},{},{},{:.2},{:.2},{:.2},{},{},{},{},{:.2},{:.2},{:.2},{},{},{:.1},{:.1},{:.1},{:.1},{},{},{},{:.1},{:.1},{},{},{},{},{:.2},{},{},{},{},{:.3},{:.3},{:.1}",
            r.scenario, r.mood, r.level, r.timing.label(), r.mood_target_energy, r.mood_min_beats, r.mood_max_beats, clean(&r.mood_style),
            r.policy_min_grid_conf, r.key_compat, r.bpm_compat, r.status, r.technique, r.duration_beats, r.bpm_relationship, r.grid_conf_used,
            r.downbeat_conf_used, r.meter_conf_used, r.out_section, r.in_section, r.out_mix_out_sec, r.out_phrase_sec, r.in_mix_in_sec,
            r.in_phrase_sec, r.vocal_policy, r.vocal_handover, r.hook_verified, r.min_hook_exposure_sec, r.max_exposure_sec,
            r.max_exposure_enforced, r.exit_reason, r.energy_progression, r.purpose, r.confidence, r.n_rejected, clean(&r.rejection_reason),
            clean(&r.first_reason), r.unlocked, r.duration_sec, r.scheduled_start_sec, r.out_duration_sec
        );
    }
    csv
}

const CUTS: [&str; 3] = ["safe_quick_cut", "backspin_cut", "filter_sweep_drop"];
const LAYERING: [&str; 2] = ["four_deck_layer", "creative_mashup_layer"];
fn by<'a>(rows: &'a [Row], sc: &str) -> Vec<&'a Row> {
    rows.iter().filter(|r| r.scenario == sc).collect()
}

#[test]
fn matrix_records_every_case_to_csv() {
    let rows = run_matrix();
    let moods = get_preset_moods();
    assert_eq!(rows.len(), SCENARIOS.len() * moods.len() * LEVELS.len() * TIMINGS.len());
    let path = out_dir().join("transition_matrix.csv");
    std::fs::write(&path, csv_of(&rows)).unwrap();
    println!("MATRIX cases={} moods={} levels={} scenarios={} -> {}", rows.len(), moods.len(), LEVELS.len(), SCENARIOS.len(), path.display());
}

// ----------------------------------------------------------------------------- contracts that HOLD (regression guards)
#[test]
fn contract_planning_is_deterministic() {
    assert_eq!(run_matrix(), run_matrix());
}

#[test]
fn contract_every_planned_technique_is_unlocked_for_its_level() {
    let bad: Vec<_> = run_matrix().into_iter().filter(|r| !r.unlocked).collect();
    assert!(bad.is_empty(), "{} plans use a technique not unlocked for their level, e.g. {:?}", bad.len(), bad.first().map(|r| (&r.mood, r.level, &r.technique)));
}

#[test]
fn contract_every_plan_is_planned_and_fits_the_outgoing_runway() {
    for r in run_matrix() {
        assert_eq!(r.status, "planned", "{} {} L{} {}: {}", r.scenario, r.mood, r.level, r.timing.label(), r.rejection_reason);
        assert!(r.scheduled_start_sec + r.duration_sec <= r.out_duration_sec + 0.01,
            "{} {} L{} {} {}: starts {:.1}s + {:.1}s > track {:.0}s", r.scenario, r.mood, r.level, r.timing.label(), r.technique, r.scheduled_start_sec, r.duration_sec, r.out_duration_sec);
    }
}

#[test]
fn contract_poor_timing_never_beatmatches_and_only_uses_safe_techniques() {
    for r in run_matrix().into_iter().filter(|r| r.timing == Timing::Poor) {
        assert_eq!(r.bpm_relationship, "NoBeatmatch", "{} {} L{}", r.scenario, r.mood, r.level);
        assert!(["safe_quick_cut", "echo_out_blend", "backspin_cut"].contains(&r.technique.as_str()), "{} {} L{} used {}", r.scenario, r.mood, r.level, r.technique);
    }
}

#[test]
fn contract_incompatible_tempo_never_beatmatches_at_any_evidence_level() {
    let rows = run_matrix();
    for r in by(&rows, "hostile") {
        assert_eq!(r.bpm_relationship, "NoBeatmatch", "{} L{} {}", r.mood, r.level, r.timing.label());
    }
}

#[test]
fn contract_key_clash_never_uses_layering_techniques() {
    let rows = run_matrix();
    for r in by(&rows, "key_clash") {
        assert!(!LAYERING.contains(&r.technique.as_str()), "{} L{} {} layered over a key clash (key_compat {:.2})", r.mood, r.level, r.timing.label(), r.key_compat);
    }
    assert!(by(&rows, "compatible").iter().any(|r| LAYERING.contains(&r.technique.as_str())), "sanity: layering is reachable when keys match");
}

#[test]
fn contract_vocal_dense_pairs_never_use_a_vocal_overlap_blend() {
    let rows = run_matrix();
    for r in by(&rows, "vocal_dense") {
        assert_ne!(r.vocal_policy, "vocal_clear_blend", "{} L{} {}", r.mood, r.level, r.timing.label());
    }
    assert!(by(&rows, "compatible").iter().any(|r| r.vocal_policy == "vocal_clear_blend"), "sanity: the clear-blend policy is reachable for sparse vocals");
}

#[test]
fn contract_hook_evidence_is_reported_honestly() {
    let rows = run_matrix();
    assert!(by(&rows, "no_sections").iter().all(|r| !r.hook_verified), "a hook was 'verified' with no section data");
    for sc in ["compatible", "hostile", "key_clash", "vocal_dense", "past_exposure_cap"] {
        assert!(by(&rows, sc).iter().all(|r| r.hook_verified), "{sc}: hook not verified despite section data");
    }
}

#[test]
fn contract_exposure_cap_is_enforced_and_reported_when_track_is_past_it() {
    let rows = run_matrix();
    assert!(by(&rows, "past_exposure_cap").iter().all(|r| r.max_exposure_enforced));
    assert!(by(&rows, "compatible").iter().all(|r| !r.max_exposure_enforced), "cap reported although the track is well inside it");
}

// ----------------------------------------------------------------------------- CLOSED-GAP CONTRACTS (Stage F + Phase 3B resolved contracts)

/// GAP 1 CLOSED - missing timing evidence never fabricates high confidence or forces a beatmatch.
#[test]
fn contract_missing_timing_profile_never_beatmatches_or_trusts_grid() {
    let rows = run_matrix();
    let mut cells = 0;
    for r in rows.iter().filter(|r| r.timing == Timing::None) {
        assert_eq!(r.bpm_relationship, "NoBeatmatch", "{} {} L{}", r.scenario, r.mood, r.level);
        assert!(r.grid_conf_used <= 0.35, "unverified profile grid confidence must stay <= 0.35, got {}", r.grid_conf_used);
        assert!(r.grid_conf_used < r.policy_min_grid_conf, "unverified profile must never clear level trust threshold");
        assert!(["safe_quick_cut", "echo_out_blend", "backspin_cut"].contains(&r.technique.as_str()), "{} {} L{} used {}", r.scenario, r.mood, r.level, r.technique);
        cells += 1;
    }
    assert!(cells >= 6 * 14 * 4, "expected every scenario x mood x level Timing::None cell, got {cells}");
}

/// GAP 2 CLOSED - planner reads MoodDefinition min/max transition beat bounds, enforces ceiling on all non-cut blends,
/// and enforces full [min, max] bounds on compatible safety-unconstrained transitions across all 14 moods x 4 levels.
#[test]
fn contract_mood_transition_length_limits_are_enforced() {
    let planner = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/dj/decision_engine.rs")).unwrap();
    assert!(planner.contains("min_transition_beats") && planner.contains("max_transition_beats"), "decision_engine must read mood beat limits");
    let rows = run_matrix();
    let ceiling_violations: Vec<_> = rows
        .iter()
        .filter(|r| !CUTS.contains(&r.technique.as_str()) && r.duration_beats > r.mood_max_beats)
        .collect();
    assert!(ceiling_violations.is_empty(), "blend exceeded mood max_transition_beats: {:?}", ceiling_violations.first());

    let compat_violations: Vec<_> = by(&rows, "compatible")
        .into_iter()
        .filter(|r| r.timing == Timing::Trusted && !CUTS.contains(&r.technique.as_str()) && !(r.mood_min_beats <= r.duration_beats && r.duration_beats <= r.mood_max_beats))
        .collect();
    assert!(compat_violations.is_empty(), "compatible trusted blend outside mood [min, max] range: {:?}", compat_violations.first());
}

/// GAP 3 CLOSED - without section/phrase evidence, planner refuses sustained multi-bar beatmix blends.
#[test]
fn contract_no_beatmix_blends_without_section_evidence() {
    let rows = run_matrix();
    let blends = by(&rows, "no_sections")
        .into_iter()
        .filter(|r| r.timing == Timing::Trusted && !CUTS.contains(&r.technique.as_str()) && r.technique != "echo_out_blend")
        .count();
    assert_eq!(blends, 0, "multi-bar beatmix blend planned with zero section evidence");
}

fn cand(id: &str, genre: &str, bpm: f64, key: &str, energy: f64) -> PlayableTrackCandidate {
    PlayableTrackCandidate {
        track: Track { id: id.to_string(), title: id.to_string(), artist: format!("artist_{id}"), album: None, duration_ms: 210000, year: Some(2023),
            genre: genre.to_string(), subgenre: None, created_at: 0, updated_at: 0 },
        asset: AudioAsset { id: format!("asset_{id}"), track_id: id.to_string(), file_path: format!("{id}.mp3"), file_format: "mp3".to_string(),
            file_size_bytes: 5_000_000, sample_rate: 44100, bit_depth: Some(16), channels: 2, sha256_hash: format!("sha_{id}"),
            verification_status: "verified".to_string(), availability_status: "available".to_string(), last_verified_at: 0 },
        analysis: TrackAnalysis { track_id: id.to_string(), bpm, bpm_confidence: 0.95, key_name: "Am".to_string(), camelot_key: key.to_string(),
            key_confidence: 0.95, time_signature_num: 4, time_signature_den: 4, downbeat_offset_ms: 0, phrase_length_bars: 8,
            overall_energy: energy, dance_suitability: energy * 0.9, recommended_mix_in_ms: 0, recommended_mix_out_ms: 200000,
            analysis_version: 1, analyzed_at: 0, manual_override: false },
        compatibility_score: 0.0,
        transition_style: "timed_bass_swap".to_string(),
    }
}

#[test]
fn selection_matrix_records_winner_and_fit_per_mood() {
    let pool = vec![
        cand("now_house", "House Dance", 124.0, "8A", 0.70),
        cand("house_up", "Electro House Dance", 126.0, "9A", 0.80),
        cand("bollywood", "Bollywood Dance Pop", 120.0, "8B", 0.78),
        cand("punjabi", "Punjabi Bhangra Dhol", 132.0, "9B", 0.92),
        cand("ballad", "Slow Acoustic Ballad", 74.0, "8B", 0.32),
        cand("edm_peak", "EDM Big Room Club", 128.0, "4A", 0.98),
        cand("garba", "Garba Dholak Folk", 126.0, "10B", 0.86),
        cand("clash", "Synthwave Pop", 171.0, "2B", 0.86),
    ];
    let current = pool[0].clone();
    let mut csv = String::from("mood,target_energy,mood_bpm_range,winner,winner_bpm,winner_key,winner_energy,energy_distance,bpm_compat_to_current,key_compat_to_current,winner_in_mood_bpm_range\n");
    for mood in get_preset_moods() {
        let w = TrackSelector::score_and_select(&pool, Some(&current), &mood as &MoodDefinition, None, mood.target_energy, &[], &[], &["now_house".to_string()]);
        let (id, bpm, key, en) = match &w {
            Some(c) => (c.track.id.clone(), c.analysis.bpm, c.analysis.camelot_key.clone(), c.analysis.overall_energy),
            None => ("NONE".to_string(), 0.0, String::new(), 0.0),
        };
        let _ = writeln!(csv, "{},{:.2},{:.0}-{:.0},{},{:.0},{},{:.2},{:.2},{:.2},{:.2},{}", mood.id, mood.target_energy, mood.min_bpm, mood.max_bpm, id, bpm, key,
            en, (en - mood.target_energy).abs(), calculate_bpm_compatibility(current.analysis.bpm, bpm), calculate_camelot_compatibility(&current.analysis.camelot_key, &key),
            bpm >= mood.min_bpm && bpm <= mood.max_bpm);
    }
    std::fs::write(out_dir().join("selection_matrix.csv"), csv).unwrap();
}
