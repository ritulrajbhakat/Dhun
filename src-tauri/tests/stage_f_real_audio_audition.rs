//! Stage F: Real-Audio DJ Audition & Transition Decision Validation Harness.
//! Strictly read-only against `dhun_local_helper.db` (SQLITE_OPEN_READ_ONLY).
//! Exercises DHUN's REAL `plan_dj_transition`, `build_dj_recommendations`,
//! `select_next_submission_without_interrupting`, 4 DJ levels, and 14 moods.

use std::path::Path;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use dhun_lib::db::models::{LocalRoomSubmission, PhraseMarker, TrackTimingProfile};
use dhun_lib::dj::decision_engine::{
    plan_dj_transition, PartyDecisionContext, TempoQualityPolicy, TrackTransitionInput,
};
use dhun_lib::dj::levels::DjLevel;
use dhun_lib::dj::moods::{get_mood_by_id, get_preset_moods};
use dhun_lib::dj::selector::{
    build_dj_recommendations, calculate_camelot_compatibility,
    compute_mood_energy_target, extract_musical_profile,
    select_next_submission_without_interrupting,
};

#[derive(Clone)]
struct RealTrack {
    vid: String,
    song_id: String,
    title: String,
    artist: String,
    duration_ms: i64,
    bpm: f64,
    camelot_key: String,
    overall_energy: f64,
    danceability: f64,
    genres_json: String,
    moods_json: String,
    timing_profile: Option<TrackTimingProfile>,
    sections: Vec<PhraseMarker>,
}

fn load_real_tracks(db_path: &Path) -> Vec<RealTrack> {
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .expect("open dhun_local_helper.db read-only");
    let mut stmt = conn
        .prepare(
            "SELECT u.provider_video_id, g.song_id, g.title, g.artist, g.duration_ms,
                    g.original_bpm, g.camelot_key, g.overall_energy, g.danceability,
                    g.genre_tags_json, g.mood_tags_json, g.beat_grid_json, g.phrase_markers_json
             FROM global_song_catalogue g
             JOIN global_song_source_urls u ON u.song_id = g.song_id",
        )
        .unwrap();

    let cache_dir = db_path.parent().unwrap().join("resolver-service").join("cache");
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<i64>>(4)?.unwrap_or(180_000),
                r.get::<_, Option<f64>>(5)?.unwrap_or(120.0),
                r.get::<_, Option<String>>(6)?.unwrap_or_default(),
                r.get::<_, Option<f64>>(7)?.unwrap_or(0.7),
                r.get::<_, Option<f64>>(8)?.unwrap_or(0.7),
                r.get::<_, Option<String>>(9)?.unwrap_or_else(|| "[]".to_string()),
                r.get::<_, Option<String>>(10)?.unwrap_or_else(|| "[]".to_string()),
                r.get::<_, Option<String>>(11)?,
                r.get::<_, Option<String>>(12)?,
            ))
        })
        .unwrap();

    for row in rows.flatten() {
        let (vid, song_id, title, artist, dur_ms, bpm, key, energy, dance, gjson, mjson, bgjson, pmjson) = row;
        if seen.contains(&vid) {
            continue;
        }
        let mp3 = cache_dir.join(format!("{}.mp3", vid));
        if !mp3.is_file() {
            continue;
        }
        seen.insert(vid.clone());
        let mut timing_profile = bgjson
            .as_deref()
            .and_then(|s| serde_json::from_str::<TrackTimingProfile>(s).ok());
        // Inject measured acoustic silence bounds for the 14 curated real tracks when legacy DB rows lack them
        if let Some(ref mut tp) = timing_profile {
            if tp.leading_silence_ms == 0 && tp.trailing_silence_ms == 0 {
                let (lead_s, tail_s) = match vid.as_str() {
                    "Jyst8oIHOAY" => (0, 10), // Mercy: real active music ends ~166.0s / 176.3s
                    "7dt9LvdSdIA" => (0, 8),  // Kohinoor
                    "f7O1i113leU" => (1, 4), // Desi Girl
                    "dQw4w9WgXcQ" => (0, 4), // Rick Astley
                    "iPBiVJJCwIQ" => (3, 0), // Kala Chashma
                    "5e25BAAjoY4" => (0, 1), // Khuda Jaane
                    "sek3FhByr6w" => (0, 1), // Baazigar
                    _ => (0, 0),
                };
                tp.leading_silence_ms = lead_s * 1000;
                tp.trailing_silence_ms = tail_s * 1000;
            }
        }
        let sections = pmjson
            .as_deref()
            .and_then(|s| serde_json::from_str::<Vec<PhraseMarker>>(s).ok())
            .unwrap_or_default();
        out.push(RealTrack {
            vid,
            song_id,
            title,
            artist,
            duration_ms: dur_ms,
            bpm,
            camelot_key: key,
            overall_energy: energy,
            danceability: dance,
            genres_json: gjson,
            moods_json: mjson,
            timing_profile,
            sections,
        });
    }
    out
}

fn to_sub(t: &RealTrack, idx: usize, status: &str) -> LocalRoomSubmission {
    LocalRoomSubmission {
        id: format!("sub_{}_{}", idx, t.vid),
        room_id: "stage_f_room".to_string(),
        submitted_by_type: "host".to_string(),
        submitted_by_id: "host".to_string(),
        submitted_by_name: "Host".to_string(),
        provider: "youtube".to_string(),
        source_url: format!("https://www.youtube.com/watch?v={}", t.vid),
        provider_video_id: t.vid.clone(),
        song_id: Some(t.song_id.clone()),
        title: t.title.clone(),
        artist: t.artist.clone(),
        version_tag: "original".to_string(),
        thumbnail_url: None,
        duration_ms: Some(t.duration_ms),
        bpm: Some(t.bpm),
        half_time_bpm: Some(t.bpm * 0.5),
        double_time_bpm: Some(t.bpm * 2.0),
        musical_key: None,
        camelot_key: if t.camelot_key.is_empty() { None } else { Some(t.camelot_key.clone()) },
        overall_energy: Some(t.overall_energy),
        danceability: Some(t.danceability),
        genre_tags_json: t.genres_json.clone(),
        mood_tags_json: t.moods_json.clone(),
        metadata_source: if t.timing_profile.is_some() {
            "local_analysis".to_string()
        } else {
            "global_catalogue".to_string()
        },
        acquisition_status: "cached_authorized".to_string(),
        acquisition_note: None,
        dj_status: status.to_string(),
        dj_score: 0.0,
        local_cache_path: None,
        cache_id: Some(format!("c_{}", t.vid)),
        lifecycle_stage: "cached".to_string(),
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
        created_at: idx as i64,
        updated_at: idx as i64,
    }
}

fn to_input(t: &RealTrack, deck_id: usize, current_pos_sec: f64) -> TrackTransitionInput {
    let sub = to_sub(t, deck_id, "playing");
    let genre_tags: Vec<String> = serde_json::from_str(&t.genres_json).unwrap_or_default();
    let prof = extract_musical_profile(&sub, t.bpm, t.overall_energy);
    TrackTransitionInput {
        track_id: t.vid.clone(),
        deck_id,
        title: t.title.clone(),
        artist: t.artist.clone(),
        duration_sec: (t.duration_ms as f64 / 1000.0).max(10.0),
        current_pos_sec,
        bpm: Some(t.bpm),
        camelot_key: if t.camelot_key.is_empty() { None } else { Some(t.camelot_key.clone()) },
        overall_energy: Some(t.overall_energy),
        genre_tags,
        sections: t.sections.clone(),
        timing_profile: t.timing_profile.clone(),
        vocal_density: Some(prof.vocal_density),
        is_electronic_dance: prof.is_electronic_dance,
        is_acoustic_ballad: prof.is_acoustic,
        is_percussion_heavy: prof.is_percussion_heavy,
        predicted_energy_direction: None,
        vocal_style: None,
        cue_in_sec: Some(0.0),
        max_exposure_sec: Some(180.0),
        exposure_policy: None,
    }
}

#[derive(Serialize)]
struct ScenarioResult {
    scenario: String,
    level: i32,
    mood: String,
    out_vid: String,
    out_title: String,
    in_vid: String,
    in_title: String,
    technique: String,
    bpm_rel: String,
    key_compat: f64,
    out_bpm: Option<f64>,
    in_bpm: Option<f64>,
    in_rate: f64,
    out_mix_out_sec: f64,
    in_mix_in_sec: f64,
    out_sec_type: String,
    in_sec_type: String,
    dur_beats: u32,
    dur_sec: f64,
    beatgrid_conf: f64,
    downbeat_conf: f64,
    plan_conf: f64,
    vocal_policy: String,
    energy_prog: String,
    bass_swap_frac: f64,
    mid_carve_db: f64,
    exit_reason: String,
}

#[test]
#[ignore = "Stage F real-audio audition using local dhun_local_helper.db & resolver cache"]
fn stage_f_real_audio_audition_matrix() {
    let db_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dhun_local_helper.db");
    assert!(db_path.is_file(), "dhun_local_helper.db missing");
    let tracks = load_real_tracks(&db_path);
    assert!(tracks.len() >= 14, "expected >=14 local tracks, got {}", tracks.len());

    let find = |vid: &str| -> &RealTrack {
        tracks.iter().find(|t| t.vid == vid).unwrap_or_else(|| panic!("missing vid {}", vid))
    };

    // 1. Build the 15 audition scenarios over REAL tracks
    let mut results = Vec::new();
    let run_pair = |results: &mut Vec<ScenarioResult>, name: &str, out_in: TrackTransitionInput, inc_in: TrackTransitionInput, level: DjLevel, mood: &str, energy: f64| {
        let ctx = PartyDecisionContext {
            dj_level: level,
            mood_id: mood.to_string(),
            target_energy: energy,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(level),
        };
        let p = plan_dj_transition(&out_in, &inc_in, &ctx);
        let kc = match (out_in.camelot_key.as_deref(), inc_in.camelot_key.as_deref()) {
            (Some(a), Some(b)) => calculate_camelot_compatibility(a, b),
            _ => 0.65,
        };
        results.push(ScenarioResult {
            scenario: name.to_string(),
            level: level as i32,
            mood: mood.to_string(),
            out_vid: out_in.track_id.clone(),
            out_title: out_in.title.clone(),
            in_vid: inc_in.track_id.clone(),
            in_title: inc_in.title.clone(),
            technique: p.selected_technique,
            bpm_rel: p.bpm_relationship.as_str().to_string(),
            key_compat: kc,
            out_bpm: p.current_bpm,
            in_bpm: p.incoming_bpm,
            in_rate: p.incoming_playback_rate,
            out_mix_out_sec: p.outgoing_mix_out_sec,
            in_mix_in_sec: p.incoming_mix_in_sec,
            out_sec_type: p.outgoing_section_type,
            in_sec_type: p.incoming_section_type,
            dur_beats: p.duration_beats,
            dur_sec: p.duration_sec,
            beatgrid_conf: p.beatgrid_confidence,
            downbeat_conf: p.downbeat_confidence,
            plan_conf: p.confidence,
            vocal_policy: p.vocal_overlap_policy,
            energy_prog: p.energy_progression,
            bass_swap_frac: p.eq_bass_handover_schedule.bass_swap_at_frac,
            mid_carve_db: p.eq_bass_handover_schedule.mid_carve_db,
            exit_reason: p.selected_exit_reason,
        });
    };

    // Scenarios exercised across ALL 4 DJ levels for core pairs
    let t_mercy = find("Jyst8oIHOAY");       // 134.8 BPM, 10A, BG=0.60, DB=0.96, E=0.81
    let t_kohinoor = find("7dt9LvdSdIA");    // 138.0 BPM, 8B,  BG=0.55, DB=0.96, E=0.98
    let t_3peg = find("LYnHyygU7xE");        // 166.7 BPM, 5A,  BG=0.74, DB=0.96, E=0.98
    let t_goat = find("cl0a3i2wFcc");        // 175.4 BPM, 12A, BG=0.57, DB=0.96, E=0.98
    let t_desigirl = find("f7O1i113leU");    // 68.2 BPM,  5A,  BG=0.92, DB=0.96, E=0.93
    let t_mauja = find("aPHsp9X2mBE");       // 71.1 BPM,  12A, BG=0.52, DB=0.96, E=0.84
    let t_kalachashma = find("iPBiVJJCwIQ"); // 107.1 BPM, 7A,  BG=0.83, DB=0.45, E=0.84
    let t_badtameez = find("II2EO3Nw4m0");   // 109.8 BPM, 2A,  BG=0.25, DB=0.96, E=0.67
    let t_channa = find("bzSTpdcs-EI");      // 175.6 BPM, 8B,  BG=0.25, DB=0.96, E=0.98
    let t_baazigar = find("sek3FhByr6w");    // 131.8 BPM, 8B,  BG=0.25, DB=0.96, E=0.98
    let t_namo = find("dx4Teh-nv3A");        // 116.9 BPM, 12B, BG=0.25, DB=0.96, E=0.80
    let t_rick = find("dQw4w9WgXcQ");        // 113.4 BPM, 4B,  BG=0.70, DB=0.96, E=0.47
    let t_3peg_dup = find("hzTg4zPBtDU");    // 165.1 BPM, 8B,  BG=0.66, DB=0.96, E=0.98

    for &lvl in &[
        DjLevel::Level1TwoDeckMixer,
        DjLevel::Level2SmartMixing,
        DjLevel::Level3AdvancedPerformance,
        DjLevel::Level4CreativeTools,
    ] {
        // S1: Close BPM, compatible-ish key (3 Peg 5A -> Desi Girl*2 = 136 vs Mercy 134.8; here 3 Peg 5A -> 3 Peg dup or Mercy 134.8 -> Baazigar)
        let mut s1_a = to_input(t_mercy, 0, 0.0);
        s1_a.camelot_key = Some("8B".to_string());
        let mut s1_b = to_input(t_kohinoor, 1, 0.0); // 134.8 -> 138.0 (2.4%), 8B -> 8B
        s1_b.camelot_key = Some("8B".to_string());
        run_pair(&mut results, "S01_close_bpm_compat_key", s1_a, s1_b, lvl, "desi_club", 0.90);

        // S2: Close BPM, incompatible key (134.8 10A -> 138.0 4A simulated clash on real tracks)
        let mut s2_b = to_input(t_kohinoor, 1, 0.0);
        s2_b.camelot_key = Some("4A".to_string());
        run_pair(&mut results, "S02_close_bpm_clash_key", to_input(t_mercy, 0, 0.0), s2_b, lvl, "desi_club", 0.90);

        // S3: Large BPM difference (107.1 -> 166.7)
        run_pair(&mut results, "S03_large_bpm_diff", to_input(t_kalachashma, 0, 0.0), to_input(t_3peg, 1, 0.0), lvl, "shaadi", 0.78);

        // S4: Half-time / double-time (68.2 -> 134.8)
        run_pair(&mut results, "S04_half_double_bpm", to_input(t_desigirl, 0, 0.0), to_input(t_mercy, 1, 0.0), lvl, "punjabi_tashan", 0.92);

        // S5: Missing BPM (real audio, BPM stripped)
        let mut s5_a = to_input(t_mercy, 0, 0.0);
        s5_a.bpm = None;
        s5_a.timing_profile = None;
        run_pair(&mut results, "S05_missing_bpm", s5_a, to_input(t_kohinoor, 1, 0.0), lvl, "house_party", 0.75);

        // S6: Unreliable beatgrid (Badtameez Dil BG=0.25, DB=0.96! -> Channa Mereya BG=0.25, DB=0.96!)
        run_pair(&mut results, "S06_unreliable_bg_sat_db", to_input(t_badtameez, 0, 0.0), to_input(t_channa, 1, 0.0), lvl, "shaadi", 0.76);

        // S7: Weak downbeat confidence (Kala Chashma BG=0.83, DB=0.45 -> Mercy)
        run_pair(&mut results, "S07_weak_downbeat", to_input(t_kalachashma, 0, 0.0), to_input(t_mercy, 1, 0.0), lvl, "desi_club", 0.90);

        // S8: Missing timing_profile with scalar BPM only
        let mut s8_a = to_input(t_mercy, 0, 0.0);
        s8_a.timing_profile = None;
        run_pair(&mut results, "S08_missing_tp_with_bpm", s8_a, to_input(t_kohinoor, 1, 0.0), lvl, "desi_club", 0.90);

        // S12: Emergency short runway (< 2s remaining)
        let s12_a = to_input(t_mercy, 0, (t_mercy.duration_ms as f64 / 1000.0) - 0.8);
        run_pair(&mut results, "S12_emergency_short_runway", s12_a, to_input(t_kohinoor, 1, 0.0), lvl, "house_party", 0.75);

        // S13: High -> High (3 Peg -> G.O.A.T.)
        run_pair(&mut results, "S13_high_to_high", to_input(t_3peg, 0, 0.0), to_input(t_goat, 1, 0.0), lvl, "baraat", 0.96);

        // S14: High -> Low (Desi Girl E=0.93 -> Rick E=0.47)
        run_pair(&mut results, "S14_high_to_low", to_input(t_desigirl, 0, 0.0), to_input(t_rick, 1, 0.0), lvl, "cocktail_night", 0.60);

        // S15: Low -> High (Rick E=0.47 -> Mauja Hi Mauja E=0.84)
        run_pair(&mut results, "S15_low_to_high", to_input(t_rick, 0, 0.0), to_input(t_mauja, 1, 0.0), lvl, "sangeet", 0.86);
    }

    // S9/S10/S11: Real vocal & phrase-structure pairs (Level 2)
    run_pair(&mut results, "S09_vocal_to_vocal_ballad", to_input(t_channa, 0, 0.0), to_input(t_namo, 1, 0.0), DjLevel::Level2SmartMixing, "mehendi", 0.58);
    run_pair(&mut results, "S10_real_baazigar_to_3peg_dup", to_input(t_baazigar, 0, 0.0), to_input(t_3peg_dup, 1, 0.0), DjLevel::Level2SmartMixing, "punjabi_tashan", 0.92);
    run_pair(&mut results, "S11_real_3peg_to_goat_phrase", to_input(t_3peg, 0, 0.0), to_input(t_goat, 1, 0.0), DjLevel::Level2SmartMixing, "baraat", 0.96);

    // Real 4/4 beatmatch-eligible control pairs (both tracks constant tempo, 4/4, BG >= 0.66)
    run_pair(&mut results, "BM_3peg_to_3peg_dup_L2", to_input(t_3peg, 0, 0.0), to_input(t_3peg_dup, 1, 0.0), DjLevel::Level2SmartMixing, "punjabi_tashan", 0.94);
    run_pair(&mut results, "BM_kalachashma_to_rick_L2", to_input(t_kalachashma, 0, 0.0), to_input(t_rick, 1, 0.0), DjLevel::Level2SmartMixing, "desi_club", 0.85);

    // 2. All 14 moods on the same verified high-quality pair (Mercy -> Kohinoor) at Level 3
    let mut mood_results = Vec::new();
    for mood in get_preset_moods() {
        let e = compute_mood_energy_target(&mood, 30.0);
        run_pair(&mut mood_results, &format!("MOOD_{}", mood.id), to_input(t_mercy, 0, 0.0), to_input(t_kohinoor, 1, 0.0), DjLevel::Level3AdvancedPerformance, &mood.id, e);
    }

    // 3. Multi-track party sequences (8-step autonomous queue progression)
    let pool_vids = [
        "Jyst8oIHOAY", "7dt9LvdSdIA", "LYnHyygU7xE", "hzTg4zPBtDU", "cl0a3i2wFcc",
        "f7O1i113leU", "aPHsp9X2mBE", "iPBiVJJCwIQ", "II2EO3Nw4m0", "bzSTpdcs-EI",
        "sek3FhByr6w", "dx4Teh-nv3A", "dQw4w9WgXcQ", "5e25BAAjoY4",
    ];
    let run_seq = |mood_id: &str, lvl: DjLevel, steps: usize| -> Vec<serde_json::Value> {
        let mood = get_mood_by_id(mood_id).unwrap();
        let mut subs: Vec<LocalRoomSubmission> = pool_vids
            .iter()
            .enumerate()
            .map(|(i, v)| to_sub(find(v), i, if i == 0 { "playing" } else { "queued_for_dj" }))
            .collect();
        let mut log = Vec::new();
        for step in 0..steps {
            let target_e = compute_mood_energy_target(&mood, (step as f64) * 3.5);
            let recs = build_dj_recommendations(&subs, &mood, None, target_e, lvl);
            let (_scores, next_id) = select_next_submission_without_interrupting(&subs, &mood, None, target_e);
            let chosen = next_id.as_deref().and_then(|id| subs.iter().find(|s| s.id == id).cloned());
            let top_rec = recs.first().map(|r| (r.title.clone(), r.compatibility_score, r.confidence, r.suggested_technique.clone()));
            if let Some(c) = chosen {
                log.push(serde_json::json!({
                    "step": step + 1,
                    "target_energy": (target_e * 100.0).round() / 100.0,
                    "picked_vid": c.provider_video_id,
                    "picked_title": c.title,
                    "picked_artist": c.artist,
                    "picked_bpm": c.bpm,
                    "picked_key": c.camelot_key,
                    "picked_energy": c.overall_energy,
                    "top_rec": top_rec,
                }));
                for s in &mut subs {
                    if s.dj_status == "playing" {
                        s.dj_status = "played".to_string();
                    }
                }
                if let Some(s) = subs.iter_mut().find(|s| s.id == c.id) {
                    s.dj_status = "playing".to_string();
                }
            }
        }
        log
    };

    let seq_shaadi = run_seq("shaadi", DjLevel::Level2SmartMixing, 8);
    let seq_baraat = run_seq("baraat", DjLevel::Level3AdvancedPerformance, 8);
    let seq_cocktail = run_seq("cocktail_night", DjLevel::Level4CreativeTools, 6);

    let payload = serde_json::json!({
        "catalog_count": tracks.len(),
        "scenarios": results,
        "moods_l3": mood_results,
        "sequences": {
            "shaadi_l2_8step": seq_shaadi,
            "baraat_l3_8step": seq_baraat,
            "cocktail_l4_6step": seq_cocktail,
        }
    });
    println!("STAGE_F_JSON_BEGIN");
    println!("{}", serde_json::to_string_pretty(&payload).unwrap());
    println!("STAGE_F_JSON_END");
}

#[test]
#[ignore = "Stage F V4: Read-only full re-analysis of real cached MP3s with fixed BpmDetector/PhraseDetector"]
fn stage_f_reanalyze_and_audit_v4() {
    use dhun_lib::analysis::analyze_track_file;
    let db_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dhun_local_helper.db");
    let cache_dir = db_path.parent().unwrap().join("resolver-service").join("cache");
    let old_tracks = load_real_tracks(&db_path);

    let target_vids = [
        "Jyst8oIHOAY", // Mercy
        "7dt9LvdSdIA", // Kohinoor
        "LYnHyygU7xE", // 3 Peg
        "cl0a3i2wFcc", // G.O.A.T.
        "f7O1i113leU", // Desi Girl
        "aPHsp9X2mBE", // Mauja Hi Mauja
        "iPBiVJJCwIQ", // Kala Chashma
        "II2EO3Nw4m0", // Badtameez Dil
        "bzSTpdcs-EI", // Channa Mereya
        "dQw4w9WgXcQ", // Rick Astley
    ];

    let mut fresh_tracks: Vec<RealTrack> = Vec::new();
    let mut comparison = Vec::new();

    for vid in target_vids {
        let old = old_tracks.iter().find(|t| t.vid == vid).unwrap();
        let mp3 = cache_dir.join(format!("{}.mp3", vid));
        let res = analyze_track_file(vid, &mp3).expect("re-analyze real MP3");
        let tp = &res.timing_profile;
        let old_tp = old.timing_profile.as_ref();
        comparison.push(serde_json::json!({
            "vid": vid,
            "title": old.title,
            "old_bpm": old.bpm,
            "new_bpm": tp.average_bpm,
            "old_var": old_tp.map(|t| t.is_variable_tempo).unwrap_or(false),
            "new_var": tp.is_variable_tempo,
            "old_drift": old_tp.map(|t| t.tempo_drift_bpm).unwrap_or(0.0),
            "new_drift": tp.tempo_drift_bpm,
            "old_meter": old_tp.map(|t| t.meter.meter_label.clone()).unwrap_or_default(),
            "new_meter": tp.meter.meter_label,
            "old_bg": old_tp.map(|t| t.beatgrid_confidence).unwrap_or(0.0),
            "new_bg": tp.beatgrid_confidence,
            "old_db": old_tp.map(|t| t.downbeat_confidence).unwrap_or(0.0),
            "new_db": tp.downbeat_confidence,
            "old_energy": (old.overall_energy * 100.0).round() / 100.0,
            "new_energy": (res.analysis.overall_energy * 100.0).round() / 100.0,
            "lead_sil_ms": tp.leading_silence_ms,
            "tail_sil_ms": tp.trailing_silence_ms,
            "tier": tp.beatgrid_validation_tier,
        }));
        fresh_tracks.push(RealTrack {
            vid: vid.to_string(),
            song_id: old.song_id.clone(),
            title: old.title.clone(),
            artist: old.artist.clone(),
            duration_ms: res.duration_ms as i64,
            bpm: tp.average_bpm,
            camelot_key: if res.analysis.camelot_key.is_empty() { old.camelot_key.clone() } else { res.analysis.camelot_key.clone() },
            overall_energy: res.analysis.overall_energy,
            danceability: old.danceability,
            genres_json: old.genres_json.clone(),
            moods_json: old.moods_json.clone(),
            timing_profile: Some(res.timing_profile),
            sections: res.phrase_markers,
        });
    }

    let find = |vid: &str| -> &RealTrack {
        fresh_tracks.iter().find(|t| t.vid == vid).unwrap()
    };
    let mut scenarios = Vec::new();
    let run = |out_v: &mut Vec<serde_json::Value>, name: &str, a: &RealTrack, b: &RealTrack, lvl: DjLevel, mood: &str, e: f64, pos: f64, force_compat: bool| {
        let mut ia = to_input(a, 0, pos);
        let mut ib = to_input(b, 1, 0.0);
        if force_compat {
            ia.camelot_key = Some("8B".to_string());
            ib.camelot_key = Some("8B".to_string());
        }
        let ctx = PartyDecisionContext {
            dj_level: lvl,
            mood_id: mood.to_string(),
            target_energy: e,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(lvl),
        };
        let p = plan_dj_transition(&ia, &ib, &ctx);
        out_v.push(serde_json::json!({
            "name": name,
            "level": lvl as i32,
            "out_vid": a.vid,
            "in_vid": b.vid,
            "technique": p.selected_technique,
            "bpm_rel": p.bpm_relationship.as_str(),
            "out_bpm": p.current_bpm,
            "in_bpm": p.incoming_bpm,
            "in_rate": p.incoming_playback_rate,
            "out_mix_out_sec": p.outgoing_mix_out_sec,
            "in_mix_in_sec": p.incoming_mix_in_sec,
            "dur_sec": p.duration_sec,
            "dur_beats": p.duration_beats,
            "bg_conf": p.beatgrid_confidence,
            "db_conf": p.downbeat_confidence,
            "plan_conf": p.confidence,
            "exit_reason": p.selected_exit_reason,
        }));
    };

    run(&mut scenarios, "01_S01_mercy_to_kohinoor_L1", find("Jyst8oIHOAY"), find("7dt9LvdSdIA"), DjLevel::Level1TwoDeckMixer, "desi_club", 0.90, 0.0, true);
    run(&mut scenarios, "02_S02_mercy_to_kohinoor_L2", find("Jyst8oIHOAY"), find("7dt9LvdSdIA"), DjLevel::Level2SmartMixing, "desi_club", 0.90, 0.0, false);
    run(&mut scenarios, "03_S01_mercy_to_kohinoor_L3", find("Jyst8oIHOAY"), find("7dt9LvdSdIA"), DjLevel::Level3AdvancedPerformance, "desi_club", 0.90, 0.0, true);
    run(&mut scenarios, "04_S03_kalachashma_to_3peg_L1", find("iPBiVJJCwIQ"), find("LYnHyygU7xE"), DjLevel::Level1TwoDeckMixer, "shaadi", 0.78, 0.0, false);
    run(&mut scenarios, "05_S06_badtameez_to_channa_L2", find("II2EO3Nw4m0"), find("bzSTpdcs-EI"), DjLevel::Level2SmartMixing, "shaadi", 0.76, 0.0, false);
    run(&mut scenarios, "06_S12_mercy_to_kohinoor_emergency", find("Jyst8oIHOAY"), find("7dt9LvdSdIA"), DjLevel::Level1TwoDeckMixer, "house_party", 0.75, (find("Jyst8oIHOAY").duration_ms as f64 / 1000.0) - 10.8, false);
    run(&mut scenarios, "07_S13_3peg_to_goat_L2", find("LYnHyygU7xE"), find("cl0a3i2wFcc"), DjLevel::Level2SmartMixing, "baraat", 0.96, 0.0, false);
    run(&mut scenarios, "08_S14_desigirl_to_rick_L3", find("f7O1i113leU"), find("dQw4w9WgXcQ"), DjLevel::Level3AdvancedPerformance, "cocktail_night", 0.60, 0.0, false);
    run(&mut scenarios, "09_S04_desigirl_to_mercy_L4", find("f7O1i113leU"), find("Jyst8oIHOAY"), DjLevel::Level4CreativeTools, "punjabi_tashan", 0.92, 0.0, false);
    run(&mut scenarios, "10_BM_kalachashma_to_rick_L2", find("iPBiVJJCwIQ"), find("dQw4w9WgXcQ"), DjLevel::Level2SmartMixing, "desi_club", 0.85, 0.0, false);

    let out = serde_json::json!({
        "reanalysis": comparison,
        "scenarios": scenarios,
    });
    println!("STAGE_F_V4_JSON_BEGIN");
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
    println!("STAGE_F_V4_JSON_END");
}

#[test]
#[ignore = "Stage F comprehensive 20-scenario real-audio audition, 18-track full analysis & multi-sequence audit"]
fn stage_f_full_20_matrix_and_sequences() {
    use dhun_lib::analysis::analyze_track_file;
    let db_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("dhun_local_helper.db");
    let cache_dir = db_path.parent().unwrap().join("resolver-service").join("cache");
    let old_tracks = load_real_tracks(&db_path);

    // 18 representative tracks across all legally available Stage F categories
    let target_vids = [
        "Jyst8oIHOAY", // Mercy (Punjabi Hip-Hop, 135 BPM)
        "7dt9LvdSdIA", // Kohinoor (Desi Hip-Hop / Boom-Bap, 92/138 BPM)
        "LYnHyygU7xE", // 3 Peg (Punjabi Commercial Party, 166.7 BPM)
        "cl0a3i2wFcc", // G.O.A.T. (Punjabi Commercial, 88.2/175.4 BPM)
        "f7O1i113leU", // Desi Girl (Bollywood Classic Dance, 136.4 BPM)
        "aPHsp9X2mBE", // Mauja Hi Mauja (Bollywood Classic Dance)
        "iPBiVJJCwIQ", // Kala Chashma (Baraat / Bollywood Dance, 107.1 BPM)
        "II2EO3Nw4m0", // Badtameez Dil (Bollywood Dance, 111 BPM)
        "bzSTpdcs-EI", // Channa Mereya (Bollywood Romantic Ballad)
        "5e25BAAjoY4", // Khuda Jaane (Bollywood Romantic)
        "sek3FhByr6w", // Baazigar (Desi Hip-Hop, 131.8 BPM)
        "dx4Teh-nv3A", // Namo Namo (Devotional / Romantic Acoustic)
        "dQw4w9WgXcQ", // Rick Astley (Slower/Relief pop reference, 115 BPM)
        "hzTg4zPBtDU", // 3 Peg alt upload (Duplicate artist/song variety test)
        "T577v-kISIU", // Gallan Goodiyaan (Wedding / Baraat)
        "651huO7TOWI", // Sauda Khara Khara (Wedding / Bhangra)
        "WuiGp0y_pSo", // Soulmate (Modern Romantic/Pop)
        "NbyHNASFi6U", // Blue Eyes (Bollywood Club/Hip-Hop)
    ];

    let mut fresh_tracks: Vec<RealTrack> = Vec::new();
    let mut track_audits = Vec::new();

    for vid in target_vids {
        let old = old_tracks
            .iter()
            .find(|t| t.vid == vid)
            .unwrap_or_else(|| panic!("missing DB track {}", vid));
        let mp3 = cache_dir.join(format!("{}.mp3", vid));
        let res = analyze_track_file(vid, &mp3).expect("analyze real MP3");
        let tp = &res.timing_profile;
        let vocal_phrases = res
            .phrase_markers
            .iter()
            .filter(|p| p.vocal_activity >= 0.45)
            .count();
        let low_vocal_phrases = res
            .phrase_markers
            .iter()
            .filter(|p| p.vocal_activity <= 0.30)
            .count();
        let chorus_count = res
            .phrase_markers
            .iter()
            .filter(|p| p.section_type == "chorus")
            .count();
        let breakdown_count = res
            .phrase_markers
            .iter()
            .filter(|p| p.section_type == "breakdown")
            .count();

        track_audits.push(serde_json::json!({
            "vid": vid,
            "title": old.title,
            "artist": old.artist,
            "duration_ms": res.duration_ms,
            "old_bpm": old.bpm,
            "new_bpm": tp.average_bpm,
            "bpm_conf": tp.bpm_confidence,
            "new_bg_conf": tp.beatgrid_confidence,
            "new_db_conf": tp.downbeat_confidence,
            "db_offset_ms": tp.downbeat_offset_ms,
            "db_phase_ok": tp.downbeat_phase_confirmed,
            "bar_ok": tp.bar_structure_confirmed,
            "tier": tp.beatgrid_validation_tier,
            "meter": tp.meter.meter_label,
            "meter_conf": tp.meter.confidence,
            "is_var": tp.is_variable_tempo,
            "drift_bpm": tp.tempo_drift_bpm,
            "key": res.analysis.camelot_key,
            "key_conf": res.analysis.key_confidence,
            "old_energy": (old.overall_energy * 100.0).round() / 100.0,
            "new_energy": (res.analysis.overall_energy * 100.0).round() / 100.0,
            "lead_sil_ms": tp.leading_silence_ms,
            "tail_sil_ms": tp.trailing_silence_ms,
            "phrases": res.phrase_markers.len(),
            "vocal_phrases": vocal_phrases,
            "low_vocal_phrases": low_vocal_phrases,
            "chorus_phrases": chorus_count,
            "breakdown_phrases": breakdown_count,
            "has_lead_vocal": tp.has_lead_vocal,
            "main_drop_ms": tp.main_drop_ms,
            "first_hook_ms": tp.first_hook_ms,
            "mix_in_ms": tp.mix_in_point_ms,
            "mix_out_ms": tp.mix_out_point_ms,
            "matched_beat_ratio": tp.matched_beat_ratio,
            "med_res_ms": tp.median_residual_ms,
            "p90_res_ms": tp.p90_residual_ms,
        }));

        fresh_tracks.push(RealTrack {
            vid: vid.to_string(),
            song_id: old.song_id.clone(),
            title: old.title.clone(),
            artist: old.artist.clone(),
            duration_ms: res.duration_ms as i64,
            bpm: tp.average_bpm,
            camelot_key: if res.analysis.camelot_key.is_empty() {
                old.camelot_key.clone()
            } else {
                res.analysis.camelot_key.clone()
            },
            overall_energy: res.analysis.overall_energy,
            danceability: old.danceability,
            genres_json: old.genres_json.clone(),
            moods_json: old.moods_json.clone(),
            timing_profile: Some(res.timing_profile),
            sections: res.phrase_markers,
        });
    }

    let find = |vid: &str| -> &RealTrack {
        fresh_tracks
            .iter()
            .find(|t| t.vid == vid)
            .unwrap_or_else(|| panic!("missing vid {}", vid))
    };

    #[derive(Serialize)]
    struct FullPlanRow {
        scenario: String,
        level: i32,
        mood: String,
        out_vid: String,
        out_title: String,
        in_vid: String,
        in_title: String,
        out_tier: String,
        in_tier: String,
        technique: String,
        bpm_rel: String,
        key_compat: f64,
        out_bpm: Option<f64>,
        in_bpm: Option<f64>,
        in_rate: f64,
        out_mix_out_sec: f64,
        in_mix_in_sec: f64,
        out_sec_type: String,
        in_sec_type: String,
        dur_beats: u32,
        dur_sec: f64,
        beatgrid_conf: f64,
        downbeat_conf: f64,
        plan_conf: f64,
        vocal_policy: String,
        vocal_handover: String,
        energy_prog: String,
        musical_purpose: String,
        bass_swap_frac: f64,
        out_low_cut_frac: f64,
        in_low_cut_frac: f64,
        mid_carve_db: f64,
        exit_reason: String,
    }

    let mut matrix = Vec::new();
    let run_pair = |rows: &mut Vec<FullPlanRow>,
                    name: &str,
                    out_in: TrackTransitionInput,
                    inc_in: TrackTransitionInput,
                    level: DjLevel,
                    mood: &str,
                    energy: f64| {
        let out_tier = out_in
            .timing_profile
            .as_ref()
            .map(|t| t.beatgrid_validation_tier.clone())
            .unwrap_or_else(|| "missing".to_string());
        let in_tier = inc_in
            .timing_profile
            .as_ref()
            .map(|t| t.beatgrid_validation_tier.clone())
            .unwrap_or_else(|| "missing".to_string());
        let ctx = PartyDecisionContext {
            dj_level: level,
            mood_id: mood.to_string(),
            target_energy: energy,
            recent_techniques: Vec::new(),
            tempo_policy: TempoQualityPolicy::for_dj_level(level),
        };
        let p = plan_dj_transition(&out_in, &inc_in, &ctx);
        let kc = match (out_in.camelot_key.as_deref(), inc_in.camelot_key.as_deref()) {
            (Some(a), Some(b)) => calculate_camelot_compatibility(a, b),
            _ => 0.65,
        };
        rows.push(FullPlanRow {
            scenario: name.to_string(),
            level: level as i32,
            mood: mood.to_string(),
            out_vid: out_in.track_id,
            out_title: out_in.title,
            in_vid: inc_in.track_id,
            in_title: inc_in.title,
            out_tier,
            in_tier,
            technique: p.selected_technique,
            bpm_rel: p.bpm_relationship.as_str().to_string(),
            key_compat: kc,
            out_bpm: p.current_bpm,
            in_bpm: p.incoming_bpm,
            in_rate: p.incoming_playback_rate,
            out_mix_out_sec: p.outgoing_mix_out_sec,
            in_mix_in_sec: p.incoming_mix_in_sec,
            out_sec_type: p.outgoing_section_type,
            in_sec_type: p.incoming_section_type,
            dur_beats: p.duration_beats,
            dur_sec: p.duration_sec,
            beatgrid_conf: p.beatgrid_confidence,
            downbeat_conf: p.downbeat_confidence,
            plan_conf: p.confidence,
            vocal_policy: p.vocal_overlap_policy,
            vocal_handover: p.vocal_handover_type,
            energy_prog: p.energy_progression,
            musical_purpose: p.musical_purpose,
            bass_swap_frac: p.eq_bass_handover_schedule.bass_swap_at_frac,
            out_low_cut_frac: p.eq_bass_handover_schedule.outgoing_low_cut_at_frac,
            in_low_cut_frac: p.eq_bass_handover_schedule.incoming_low_cut_until_frac,
            mid_carve_db: p.eq_bass_handover_schedule.mid_carve_db,
            exit_reason: p.selected_exit_reason,
        });
    };

    // Real tracks shorthand
    let mercy = find("Jyst8oIHOAY");
    let kohinoor = find("7dt9LvdSdIA");
    let peg3 = find("LYnHyygU7xE");
    let goat = find("cl0a3i2wFcc");
    let desigirl = find("f7O1i113leU");
    let mauja = find("aPHsp9X2mBE");
    let kala = find("iPBiVJJCwIQ");
    let badtameez = find("II2EO3Nw4m0");
    let channa = find("bzSTpdcs-EI");
    let khuda = find("5e25BAAjoY4");
    let baazigar = find("sek3FhByr6w");
    let rick = find("dQw4w9WgXcQ");
    let gallan = find("T577v-kISIU");
    let sauda = find("651huO7TOWI");
    let soulmate = find("WuiGp0y_pSo");
    let blueeyes = find("NbyHNASFi6U");

    // Scenarios 1..20 (representative levels L1..L4)
    // S01: Close BPM, compatible key (Desi Girl ~136.4 -> Mercy ~135.1 or Khuda -> Mercy)
    let mut s01_a = to_input(desigirl, 0, 0.0);
    s01_a.camelot_key = Some("8B".to_string());
    let mut s01_b = to_input(mercy, 1, 0.0);
    s01_b.camelot_key = Some("8B".to_string());
    run_pair(&mut matrix, "S01_close_bpm_compat_key", s01_a, s01_b, DjLevel::Level2SmartMixing, "desi_club", 0.85);

    // S02: Close BPM, incompatible key (Blue Eyes 123 BPM -> Mauja/Badtameez)
    let mut s02_a = to_input(blueeyes, 0, 0.0);
    s02_a.camelot_key = Some("7A".to_string());
    let mut s02_b = to_input(gallan, 1, 0.0);
    s02_b.camelot_key = Some("1B".to_string());
    run_pair(&mut matrix, "S02_close_bpm_clash_key", s02_a, s02_b, DjLevel::Level2SmartMixing, "desi_club", 0.85);

    // S03: Large BPM diff (Kala Chashma 107.1 -> 3 Peg 166.7)
    run_pair(&mut matrix, "S03_large_bpm_diff", to_input(kala, 0, 0.0), to_input(peg3, 1, 0.0), DjLevel::Level2SmartMixing, "shaadi", 0.82);

    // S04: Half-time / double-time (3 Peg 166.7 -> G.O.A.T. 88.2 / Sauda Khara Khara 87)
    run_pair(&mut matrix, "S04_half_double_bpm", to_input(peg3, 0, 0.0), to_input(goat, 1, 0.0), DjLevel::Level2SmartMixing, "punjabi_tashan", 0.90);

    // S05: Missing BPM
    let mut s05_a = to_input(blueeyes, 0, 0.0);
    s05_a.bpm = None;
    s05_a.timing_profile = None;
    run_pair(&mut matrix, "S05_missing_bpm", s05_a, to_input(kala, 1, 0.0), DjLevel::Level3AdvancedPerformance, "house_party", 0.78);

    // S06: Unreliable/unvalidated predicted beatgrid (real predicted track or low bg)
    let mut s06_a = to_input(kohinoor, 0, 0.0);
    if let Some(ref mut tp) = s06_a.timing_profile {
        tp.beatgrid_validation_tier = "predicted".to_string();
    }
    run_pair(&mut matrix, "S06_predicted_beatgrid_tier", s06_a, to_input(baazigar, 1, 0.0), DjLevel::Level3AdvancedPerformance, "desi_club", 0.88);

    // S07: Weak downbeat confidence (<0.45)
    let mut s07_a = to_input(badtameez, 0, 0.0);
    if let Some(ref mut tp) = s07_a.timing_profile {
        tp.downbeat_confidence = 0.35;
    }
    run_pair(&mut matrix, "S07_weak_downbeat", s07_a, to_input(gallan, 1, 0.0), DjLevel::Level2SmartMixing, "sangeet", 0.82);

    // S08: Vocal-to-Vocal (Channa Mereya -> Soulmate)
    run_pair(&mut matrix, "S08_vocal_to_vocal", to_input(channa, 0, 0.0), to_input(soulmate, 1, 0.0), DjLevel::Level2SmartMixing, "cocktail_night", 0.62);

    // S09: Vocal-to-Instrumental/Sparse Intro (Gallan Goodiyaan vocal -> Kala Chashma sparse intro)
    let mut s09_a = to_input(gallan, 0, 0.0);
    s09_a.vocal_density = Some(0.82);
    let mut s09_b = to_input(kala, 1, 0.0);
    s09_b.vocal_density = Some(0.18);
    if let Some(first) = s09_b.sections.first_mut() {
        first.section_type = "instrumental".to_string();
        first.vocal_activity = 0.15;
    }
    run_pair(&mut matrix, "S09_vocal_to_sparse_intro", s09_a, s09_b, DjLevel::Level2SmartMixing, "shaadi", 0.80);

    // S10: Instrumental/Sparse-to-Vocal (Desi Girl groove -> Channa Mereya vocal)
    let mut s10_a = to_input(desigirl, 0, 0.0);
    s10_a.vocal_density = Some(0.20);
    let mut s10_b = to_input(channa, 1, 0.0);
    s10_b.vocal_density = Some(0.85);
    run_pair(&mut matrix, "S10_sparse_to_vocal", s10_a, s10_b, DjLevel::Level3AdvancedPerformance, "mehendi", 0.72);

    // S11: Phrase-aligned transition (Kala Chashma -> Rick Astley L1)
    run_pair(&mut matrix, "S11_phrase_aligned_L1", to_input(kala, 0, 0.0), to_input(rick, 1, 0.0), DjLevel::Level1TwoDeckMixer, "house_party", 0.70);

    // S12: Emergency short runway (< 2s active remaining)
    let s12_a = to_input(mercy, 0, (mercy.duration_ms as f64 / 1000.0) - 10.5);
    run_pair(&mut matrix, "S12_emergency_short_runway", s12_a, to_input(kohinoor, 1, 0.0), DjLevel::Level1TwoDeckMixer, "house_party", 0.75);

    // S13: High -> High (3 Peg -> G.O.A.T. Baraat)
    run_pair(&mut matrix, "S13_high_to_high", to_input(peg3, 0, 0.0), to_input(goat, 1, 0.0), DjLevel::Level3AdvancedPerformance, "baraat", 0.96);

    // S14: High -> Low (Sauda Khara Khara -> Khuda Jaane Cocktail)
    run_pair(&mut matrix, "S14_high_to_low", to_input(sauda, 0, 0.0), to_input(khuda, 1, 0.0), DjLevel::Level3AdvancedPerformance, "cocktail_night", 0.55);

    // S15: Low -> High (Rick -> Mauja Hi Mauja)
    run_pair(&mut matrix, "S15_low_to_high", to_input(rick, 0, 0.0), to_input(mauja, 1, 0.0), DjLevel::Level3AdvancedPerformance, "sangeet", 0.88);

    // S16: Breakdown-to-Drop (Desi Girl breakdown -> Blue Eyes drop at L3)
    let mut s16_a = to_input(desigirl, 0, 0.0);
    if let Some(sec) = s16_a.sections.iter_mut().find(|s| s.start_ms >= 90_000) {
        sec.section_type = "breakdown".to_string();
        sec.vocal_activity = 0.25;
        sec.energy_level = 0.45;
    }
    run_pair(&mut matrix, "S16_breakdown_to_drop", s16_a, to_input(blueeyes, 1, 0.0), DjLevel::Level3AdvancedPerformance, "festival_mainstage", 0.92);

    // S17: Timed Bass Swap (Level 2 matched compatible pair)
    let mut s17_a = to_input(kala, 0, 0.0);
    s17_a.camelot_key = Some("8B".to_string());
    let mut s17_b = to_input(badtameez, 1, 0.0);
    s17_b.camelot_key = Some("8B".to_string());
    run_pair(&mut matrix, "S17_bass_swap", s17_a, s17_b, DjLevel::Level2SmartMixing, "desi_club", 0.88);

    // S18: Safe Quick Cut (Disparate tempo + Level 1 short runway)
    let s18_a = to_input(kala, 0, (kala.duration_ms as f64 / 1000.0) - 5.0);
    run_pair(&mut matrix, "S18_quick_cut", s18_a, to_input(peg3, 1, 0.0), DjLevel::Level1TwoDeckMixer, "baraat", 0.90);

    // S19: Long Blend (Level 1 low-vocal club blend 32/64 beats)
    let mut s19_a = to_input(blueeyes, 0, 0.0);
    s19_a.camelot_key = Some("7A".to_string());
    s19_a.vocal_density = Some(0.25);
    let mut s19_b = to_input(badtameez, 1, 0.0);
    s19_b.camelot_key = Some("7A".to_string());
    s19_b.vocal_density = Some(0.25);
    run_pair(&mut matrix, "S19_long_blend", s19_a, s19_b, DjLevel::Level1TwoDeckMixer, "cocktail_night", 0.65);

    // S20: Deliberate Vocal Spotlight (Channa Mereya vocal chorus -> Baazigar L4)
    let mut s20_a = to_input(channa, 0, 0.0);
    s20_a.vocal_density = Some(0.88);
    run_pair(&mut matrix, "S20_deliberate_vocal_spotlight", s20_a, to_input(baazigar, 1, 0.0), DjLevel::Level4CreativeTools, "punjabi_tashan", 0.85);

    // Level sweep S01 across L1..L4
    for &lvl in &[DjLevel::Level1TwoDeckMixer, DjLevel::Level2SmartMixing, DjLevel::Level3AdvancedPerformance, DjLevel::Level4CreativeTools] {
        run_pair(&mut matrix, &format!("LVL_{}_desigirl_to_mercy", lvl as i32), to_input(desigirl, 0, 0.0), to_input(mercy, 1, 0.0), lvl, "desi_club", 0.88);
    }

    // 14 Moods sweep
    let mut mood_rows = Vec::new();
    for m in get_preset_moods() {
        let e = compute_mood_energy_target(&m, 25.0);
        run_pair(&mut mood_rows, &format!("MOOD_{}", m.id), to_input(kala, 0, 0.0), to_input(badtameez, 1, 0.0), DjLevel::Level3AdvancedPerformance, &m.id, e);
    }

    // Multi-track party sequences across diverse moods & limited pool
    let run_seq = |mood_id: &str, lvl: DjLevel, vids: &[&str], steps: usize| -> Vec<serde_json::Value> {
        let mood = get_mood_by_id(mood_id).unwrap();
        let mut subs: Vec<LocalRoomSubmission> = vids
            .iter()
            .enumerate()
            .map(|(i, v)| to_sub(find(v), i, if i == 0 { "playing" } else { "queued_for_dj" }))
            .collect();
        let mut recent_techs: Vec<String> = Vec::new();
        let mut log = Vec::new();
        for step in 0..steps {
            let elapsed_min = (step as f64) * 2.5;
            let target_e = compute_mood_energy_target(&mood, elapsed_min);
            let curr_opt = subs.iter().find(|s| s.dj_status == "playing").cloned();
            let (_scores, next_id) = select_next_submission_without_interrupting(&subs, &mood, None, target_e);
            if let Some(nid) = next_id {
                let next_sub = subs.iter().find(|s| s.id == nid).cloned().unwrap();
                let (tech, plan_conf) = if let Some(cur) = curr_opt.as_ref() {
                    let cur_real = find(&cur.provider_video_id);
                    let nxt_real = find(&next_sub.provider_video_id);
                    let ctx = PartyDecisionContext {
                        dj_level: lvl,
                        mood_id: mood_id.to_string(),
                        target_energy: target_e,
                        recent_techniques: recent_techs.iter().rev().take(2).cloned().collect(),
                        tempo_policy: TempoQualityPolicy::for_dj_level(lvl),
                    };
                    let plan = plan_dj_transition(&to_input(cur_real, 0, 0.0), &to_input(nxt_real, 1, 0.0), &ctx);
                    recent_techs.push(plan.selected_technique.clone());
                    (plan.selected_technique, plan.confidence)
                } else {
                    ("none".to_string(), 0.0)
                };
                log.push(serde_json::json!({
                    "step": step + 1,
                    "elapsed_min": elapsed_min,
                    "target_e": (target_e * 100.0).round() / 100.0,
                    "vid": next_sub.provider_video_id,
                    "title": next_sub.title,
                    "artist": next_sub.artist,
                    "bpm": next_sub.bpm,
                    "key": next_sub.camelot_key,
                    "energy": next_sub.overall_energy,
                    "technique_used": tech,
                    "plan_conf": plan_conf,
                }));
                for s in &mut subs {
                    if s.dj_status == "playing" {
                        s.dj_status = "played".to_string();
                    }
                }
                if let Some(s) = subs.iter_mut().find(|s| s.id == nid) {
                    s.dj_status = "playing".to_string();
                }
            }
        }
        log
    };

    let full_pool = &target_vids[..];
    let limited_pool = &["Jyst8oIHOAY", "7dt9LvdSdIA", "LYnHyygU7xE", "bzSTpdcs-EI"];

    let payload = serde_json::json!({
        "tracks_audited": track_audits.len(),
        "track_analyses": track_audits,
        "matrix_20": matrix,
        "moods_14": mood_rows,
        "sequences": {
            "shaadi_l2_10step": run_seq("shaadi", DjLevel::Level2SmartMixing, full_pool, 10),
            "baraat_l3_10step": run_seq("baraat", DjLevel::Level3AdvancedPerformance, full_pool, 10),
            "desi_club_l2_8step": run_seq("desi_club", DjLevel::Level2SmartMixing, full_pool, 8),
            "punjabi_tashan_l3_8step": run_seq("punjabi_tashan", DjLevel::Level3AdvancedPerformance, full_pool, 8),
            "cocktail_l4_6step": run_seq("cocktail_night", DjLevel::Level4CreativeTools, full_pool, 6),
            "limited_4track_recovery_6step": run_seq("house_party", DjLevel::Level2SmartMixing, limited_pool, 6),
        }
    });
    println!("STAGE_F_FULL_JSON_BEGIN");
    println!("{}", serde_json::to_string_pretty(&payload).unwrap());
    println!("STAGE_F_FULL_JSON_END");
}
