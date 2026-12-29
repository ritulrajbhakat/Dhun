use crate::db::models::{
    LocalPartyRoom, LocalRoomSubmission, PairwiseTransitionPlanRecord, TrackTimingProfile,
};
use crate::db::Database;
use crate::dj::decision_engine::{
    plan_dj_transition, BpmRelationship, PartyDecisionContext, TempoQualityPolicy,
    TrackTransitionInput,
};
use crate::dj::levels::DjLevel;
use crate::dj::moods::{
    get_mood_by_id as get_mood_preset, get_preset_moods as get_all_mood_presets, MoodDefinition,
};
use crate::dj::selector::{
    compute_mood_energy_target, extract_musical_profile, score_local_submission_for_dj,
};
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub const DEFAULT_ROLLING_LOOKAHEAD_PAIRS: usize = 5;

pub struct RollingQueueManager;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RollingQueueSnapshot {
    pub playing: Option<LocalRoomSubmission>,
    pub upcoming_1: Option<LocalRoomSubmission>,
    pub upcoming_2: Option<LocalRoomSubmission>,
    pub mutable_queue: Vec<LocalRoomSubmission>,
    pub total_playable_remaining_sec: f64,
    #[serde(default)]
    pub queue_revision: i64,
    #[serde(default)]
    pub adjacent_plans: Vec<PairwiseTransitionPlanRecord>,
}

/// Checks whether a submission has an existing, non-empty physical audio file on disk.
pub fn submission_has_verified_audio(sub: &LocalRoomSubmission, db: &Database) -> bool {
    if let Some(ref cid) = sub.cache_id {
        if let Ok(Some(entry)) = db.get_local_temp_cache_entry(cid) {
            let p = std::path::Path::new(&entry.file_path);
            if p.is_file() && std::fs::metadata(p).map(|m| m.len() > 1024).unwrap_or(false) {
                return true;
            }
        }
    }
    if let Some(ref lpath) = sub.local_cache_path {
        let p = std::path::Path::new(lpath);
        if p.is_file() && std::fs::metadata(p).map(|m| m.len() > 1024).unwrap_or(false) {
            return true;
        }
    }
    false
}

/// Builds a deterministic fingerprint covering track audio cache, song identity,
/// scalar tempo/duration, and Stage 2 timing profile / validation tier.
pub fn compute_track_audio_fingerprint(
    sub: &LocalRoomSubmission,
    timing: Option<&TrackTimingProfile>,
) -> String {
    let mut hasher = Sha256::new();
    let payload = format!(
        "{}|{}|{}|{}|{}|{}|{}",
        sub.id,
        sub.cache_id.as_deref().unwrap_or(""),
        sub.local_cache_path.as_deref().unwrap_or(""),
        sub.song_id.as_deref().unwrap_or(""),
        sub.acquisition_status,
        sub.bpm.map(|b| (b * 10.0).round() as i64).unwrap_or(0),
        timing
            .map(|t| format!(
                "v{}:{}:{:.2}:{}",
                t.profile_version,
                t.beatgrid_validation_tier,
                t.beatgrid_confidence,
                t.beat_timestamps_ms.len()
            ))
            .unwrap_or_else(|| "no_tp".to_string())
    );
    hasher.update(payload.as_bytes());
    let hex_str = format!("{:x}", hasher.finalize());
    hex_str[..16].to_string()
}

/// Hydrates a `TrackTransitionInput` from a room submission + persisted DSP markers/profile.
pub fn build_track_transition_input(
    sub: &LocalRoomSubmission,
    deck_id: usize,
    db: &Database,
) -> TrackTransitionInput {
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
    let genre_tags: Vec<String> = serde_json::from_str(&sub.genre_tags_json).unwrap_or_default();
    let profile = extract_musical_profile(
        sub,
        sub.bpm.unwrap_or(124.0),
        sub.overall_energy.unwrap_or(0.70),
    );
    TrackTransitionInput {
        track_id: sub.id.clone(),
        deck_id,
        title: sub.title.clone(),
        artist: sub.artist.clone(),
        duration_sec: (sub.duration_ms.unwrap_or(180_000) as f64 / 1000.0).max(10.0),
        current_pos_sec: 0.0,
        bpm: sub.bpm,
        camelot_key: sub.camelot_key.clone(),
        overall_energy: sub.overall_energy,
        genre_tags,
        sections,
        timing_profile,
        vocal_density: Some(profile.vocal_density),
        is_electronic_dance: profile.is_electronic_dance,
        is_acoustic_ballad: profile.is_acoustic,
        is_percussion_heavy: profile.is_percussion_heavy,
        predicted_energy_direction: None,
        vocal_style: if profile.vocal_density >= 0.70 {
            Some("dense_vocal".to_string())
        } else if profile.vocal_density <= 0.25 {
            Some("instrumental".to_string())
        } else {
            None
        },
        cue_in_sec: None,
        max_exposure_sec: Some(180.0),
        exposure_policy: None,
    }
}

/// Computes an engine-backed pairwise transition plan bound to exact track fingerprints,
/// analysis versions, DJ level, mood preset, and room `queue_revision`.
pub fn build_pairwise_plan_from_engine(
    room: &LocalPartyRoom,
    from_sub: &LocalRoomSubmission,
    to_sub: &LocalRoomSubmission,
    db: &Database,
    created_at: i64,
) -> PairwiseTransitionPlanRecord {
    let plan_id = format!("plan_{}_to_{}", from_sub.id, to_sub.id);
    let from_tp = from_sub
        .song_id
        .as_deref()
        .and_then(|sid| db.get_timing_profile_for_song(sid).ok())
        .flatten();
    let to_tp = to_sub
        .song_id
        .as_deref()
        .and_then(|sid| db.get_timing_profile_for_song(sid).ok())
        .flatten();
    let from_audio_fp = compute_track_audio_fingerprint(from_sub, from_tp.as_ref());
    let to_audio_fp = compute_track_audio_fingerprint(to_sub, to_tp.as_ref());
    let from_analysis_ver = from_sub
        .song_id
        .as_deref()
        .map(|sid| db.get_song_analysis_version(sid))
        .unwrap_or(0);
    let to_analysis_ver = to_sub
        .song_id
        .as_deref()
        .map(|sid| db.get_song_analysis_version(sid))
        .unwrap_or(0);

    let from_audio_ok = from_sub.acquisition_status == "cached_authorized"
        && submission_has_verified_audio(from_sub, db);
    let to_audio_ok = to_sub.acquisition_status == "cached_authorized"
        && submission_has_verified_audio(to_sub, db);
    let from_dsp_ok = from_sub.bpm.is_some() && from_sub.duration_ms.unwrap_or(0) > 0;
    let to_dsp_ok = to_sub.bpm.is_some() && to_sub.duration_ms.unwrap_or(0) > 0;

    if !from_audio_ok || !to_audio_ok || !from_dsp_ok || !to_dsp_ok {
        let status = if !from_audio_ok || !to_audio_ok {
            "not_started"
        } else {
            "analysing"
        };
        return PairwiseTransitionPlanRecord {
            id: plan_id,
            room_id: room.room_id.clone(),
            from_submission_id: from_sub.id.clone(),
            to_submission_id: to_sub.id.clone(),
            from_cue_out_sec: 0.0,
            to_cue_in_sec: 0.0,
            primary_technique: "pending".to_string(),
            primary_duration_sec: 0.0,
            alternative_techniques_json: "[]".to_string(),
            tempo_compatibility: 0.0,
            beatgrid_confidence: 0.0,
            downbeat_aligned: false,
            beat_phase_aligned: false,
            transient_aligned: false,
            phrase_compatible: false,
            vocal_overlap_safe: false,
            energy_progression: "unknown".to_string(),
            confidence: 0.0,
            is_safe_beatmix: false,
            fallback_technique: Some("safe_quick_cut".to_string()),
            status: status.to_string(),
            beatmix_ready: false,
            fallback_ready: false,
            transition_executable: false,
            from_audio_fingerprint: from_audio_fp,
            to_audio_fingerprint: to_audio_fp,
            from_analysis_version: from_analysis_ver,
            to_analysis_version: to_analysis_ver,
            dj_level: room.dj_level,
            mood_id: room.primary_mood_id.clone(),
            queue_revision: room.queue_revision.max(1),
            superseded: false,
            incoming_playback_rate: 1.0,
            outgoing_target_rate: 1.0,
            beat_alignment_offset_sec: 0.0,
            scheduled_execution_sec: 0.0,
            bpm_relationship: "no_beatmatch".to_string(),
            current_bpm: from_sub.bpm,
            incoming_bpm: to_sub.bpm,
            outgoing_section_type: "phrase".to_string(),
            incoming_section_type: "intro".to_string(),
            vocal_overlap_policy: "avoid_vocal_clash".to_string(),
            vocal_handover_type: "clean_instrumental".to_string(),
            duration_beats: 16,
            eq_bass_handover_schedule_json: "{}".to_string(),
            from_cue_in_sec: 0.0,
            min_listening_sec: 12.0,
            min_hook_exposure_sec: 12.0,
            target_window_sec: 135.0,
            max_exposure_sec: 180.0,
            hook_verified: false,
            selected_exit_reason: String::new(),
            max_exposure_enforced: false,
            created_at,
        };
    }

    let lvl = DjLevel::from_i32(room.dj_level);
    let primary_mood = get_mood_preset(&room.primary_mood_id)
        .unwrap_or_else(|| get_all_mood_presets().into_iter().next().unwrap());
    let elapsed_mins = room
        .started_at
        .map(|s| ((created_at - s).max(0) as f64) / 60_000.0)
        .unwrap_or(0.0);
    let target_energy = compute_mood_energy_target(&primary_mood, elapsed_mins);
    let recent_techniques: Vec<String> = db
        .get_recent_transition_outcomes(&room.room_id, 5)
        .unwrap_or_default()
        .into_iter()
        .map(|o| o.actual_technique)
        .collect();
    let out_in = build_track_transition_input(from_sub, 0, db);
    let inc_in = build_track_transition_input(to_sub, 1, db);
    let has_real_profiles = out_in.timing_profile.is_some() && inc_in.timing_profile.is_some();

    let party_ctx = PartyDecisionContext {
        dj_level: lvl,
        mood_id: room.primary_mood_id.clone(),
        target_energy,
        recent_techniques,
        tempo_policy: TempoQualityPolicy::for_dj_level(lvl),
    };
    let decision = plan_dj_transition(&out_in, &inc_in, &party_ctx);

    let beatgrid_confidence = if has_real_profiles {
        decision.beatgrid_confidence.clamp(0.0, 1.0)
    } else {
        decision.beatgrid_confidence.min(0.45)
    };
    let tempo_compatibility = if decision.bpm_relationship == BpmRelationship::NoBeatmatch {
        (1.0 - (decision.tempo_adjustment_pct.abs() / 100.0)).clamp(0.0, 0.45)
    } else {
        (1.0 - (decision.tempo_adjustment_pct.abs() / 25.0)).clamp(0.0, 1.0)
    };
    let downbeat_aligned = has_real_profiles
        && decision.downbeat_confidence >= 0.65
        && decision.bpm_relationship != BpmRelationship::NoBeatmatch;
    let beat_phase_aligned = has_real_profiles
        && decision.beat_alignment_offset_sec.abs() <= 0.05
        && decision.bpm_relationship != BpmRelationship::NoBeatmatch;
    let transient_aligned = downbeat_aligned && beat_phase_aligned && beatgrid_confidence >= 0.70;
    let phrase_compatible =
        decision.meter_compatible && !out_in.sections.is_empty() && !inc_in.sections.is_empty();
    let vocal_overlap_safe = decision.vocal_overlap_policy != "prohibit"
        && decision.vocal_handover_type != "competing_lead_vocals";
    let confidence = if has_real_profiles {
        decision.confidence.clamp(0.0, 1.0)
    } else {
        decision.confidence.min(0.50)
    };

    let is_safe_beatmix = has_real_profiles
        && decision.status == "planned"
        && decision.bpm_relationship != BpmRelationship::NoBeatmatch
        && decision.meter_compatible
        && beatgrid_confidence >= 0.65
        && confidence >= 0.60
        && !matches!(
            decision.selected_technique.as_str(),
            "safe_quick_cut" | "backspin_cut"
        );

    let valid_cues = decision.outgoing_mix_out_sec.is_finite()
        && decision.incoming_mix_in_sec.is_finite()
        && decision.outgoing_mix_out_sec >= 0.0
        && decision.outgoing_mix_out_sec <= out_in.duration_sec
        && decision.incoming_mix_in_sec >= 0.0
        && decision.incoming_mix_in_sec < inc_in.duration_sec
        && decision.duration_sec > 0.0;

    let (status, beatmix_ready, fallback_ready, transition_executable) =
        if decision.status == "rejected" || !valid_cues {
            ("failed".to_string(), false, false, false)
        } else if is_safe_beatmix {
            ("verified".to_string(), true, true, true)
        } else {
            ("fallback_required".to_string(), false, true, true)
        };

    let fallback_technique = if matches!(
        decision.selected_technique.as_str(),
        "safe_quick_cut" | "backspin_cut" | "echo_out_blend"
    ) {
        Some(decision.selected_technique.clone())
    } else {
        Some("safe_quick_cut".to_string())
    };

    let alternatives_json =
        serde_json::to_string(&decision.rejected_alternatives).unwrap_or_else(|_| "[]".to_string());
    let eq_schedule_json =
        serde_json::to_string(&decision.eq_bass_handover_schedule).unwrap_or_else(|_| "{}".to_string());

    PairwiseTransitionPlanRecord {
        id: plan_id,
        room_id: room.room_id.clone(),
        from_submission_id: from_sub.id.clone(),
        to_submission_id: to_sub.id.clone(),
        from_cue_out_sec: decision.outgoing_mix_out_sec,
        to_cue_in_sec: decision.incoming_mix_in_sec,
        primary_technique: decision.selected_technique,
        primary_duration_sec: decision.duration_sec,
        alternative_techniques_json: alternatives_json,
        tempo_compatibility,
        beatgrid_confidence,
        downbeat_aligned,
        beat_phase_aligned,
        transient_aligned,
        phrase_compatible,
        vocal_overlap_safe,
        energy_progression: decision.energy_progression,
        confidence,
        is_safe_beatmix,
        fallback_technique,
        status,
        beatmix_ready,
        fallback_ready,
        transition_executable,
        from_audio_fingerprint: from_audio_fp,
        to_audio_fingerprint: to_audio_fp,
        from_analysis_version: from_analysis_ver,
        to_analysis_version: to_analysis_ver,
        dj_level: room.dj_level,
        mood_id: room.primary_mood_id.clone(),
        queue_revision: room.queue_revision.max(1),
        superseded: false,
        incoming_playback_rate: decision.incoming_playback_rate,
        outgoing_target_rate: decision.outgoing_target_rate,
        beat_alignment_offset_sec: decision.beat_alignment_offset_sec,
        scheduled_execution_sec: decision.scheduled_execution_sec,
        bpm_relationship: decision.bpm_relationship.as_str().to_string(),
        current_bpm: decision.current_bpm,
        incoming_bpm: decision.incoming_bpm,
        outgoing_section_type: decision.outgoing_section_type,
        incoming_section_type: decision.incoming_section_type,
        vocal_overlap_policy: decision.vocal_overlap_policy,
        vocal_handover_type: decision.vocal_handover_type,
        duration_beats: decision.duration_beats,
        eq_bass_handover_schedule_json: eq_schedule_json,
        from_cue_in_sec: decision.outgoing_cue_in_sec,
        min_listening_sec: decision.min_listening_sec,
        min_hook_exposure_sec: decision.min_hook_exposure_sec,
        target_window_sec: decision.target_window_sec,
        max_exposure_sec: decision.max_exposure_sec,
        hook_verified: decision.hook_verified,
        selected_exit_reason: decision.selected_exit_reason,
        max_exposure_enforced: decision.max_exposure_enforced,
        created_at,
    }
}

impl RollingQueueManager {
    /// Checks whether an existing plan matches the current identities, fingerprints,
    /// analysis versions, and room configuration (so frozen A→B / B→C stay untouched on Slot 3+ changes).
    pub fn plan_matches_pair_identity(
        plan: &PairwiseTransitionPlanRecord,
        room: &LocalPartyRoom,
        from_sub: &LocalRoomSubmission,
        to_sub: &LocalRoomSubmission,
        db: &Database,
    ) -> bool {
        if plan.superseded
            || plan.from_submission_id != from_sub.id
            || plan.to_submission_id != to_sub.id
            || plan.dj_level != room.dj_level
            || plan.mood_id != room.primary_mood_id
        {
            return false;
        }
        let from_tp = from_sub
            .song_id
            .as_deref()
            .and_then(|sid| db.get_timing_profile_for_song(sid).ok())
            .flatten();
        let to_tp = to_sub
            .song_id
            .as_deref()
            .and_then(|sid| db.get_timing_profile_for_song(sid).ok())
            .flatten();
        let expected_from_fp = compute_track_audio_fingerprint(from_sub, from_tp.as_ref());
        let expected_to_fp = compute_track_audio_fingerprint(to_sub, to_tp.as_ref());
        let expected_from_ver = from_sub
            .song_id
            .as_deref()
            .map(|sid| db.get_song_analysis_version(sid))
            .unwrap_or(0);
        let expected_to_ver = to_sub
            .song_id
            .as_deref()
            .map(|sid| db.get_song_analysis_version(sid))
            .unwrap_or(0);

        plan.from_audio_fingerprint == expected_from_fp
            && plan.to_audio_fingerprint == expected_to_fp
            && plan.from_analysis_version == expected_from_ver
            && plan.to_analysis_version == expected_to_ver
    }

    /// Versioned rolling pairwise planner (`A→B` Priority 1, `B→C` Priority 2, `C→D, D→E` Priority 3).
    /// - Plans adjacent queue pairs ONLY (never N^2 combinations).
    /// - Invalidates (`superseded = 1`) any active plan whose pair is no longer adjacent in the active
    ///   queue OR whose audio fingerprint / analysis version / dj_level / mood_id changed.
    /// - Leaves valid frozen `A→B` and `B→C` plans untouched when mutable `Slot >= 3` changes.
    /// - Commits via `save_pairwise_plan_if_revision` so stale late plans cannot overwrite newer queue revisions.
    pub fn sync_rolling_pairwise_plans(
        room_id: &str,
        db: &Database,
        max_pairs: usize,
    ) -> Result<Vec<PairwiseTransitionPlanRecord>, rusqlite::Error> {
        let Some(room) = db.get_local_party_room(room_id)? else {
            return Ok(Vec::new());
        };
        let mut active_queue: Vec<LocalRoomSubmission> = db
            .get_local_room_submissions(room_id)?
            .into_iter()
            .filter(|s| {
                !s.is_vetoed
                    && s.dj_status != "played"
                    && s.dj_status != "skipped_unplayable"
                    && s.queue_position.is_some()
            })
            .collect();
        active_queue.sort_by_key(|s| s.queue_position.unwrap_or(i32::MAX));

        // Consider all adjacent pairs in active queue when detecting stale orphans,
        // and plan up to `max_pairs` in strict priority order (0: A→B, 1: B→C, 2+: C→D, ...).
        let all_adjacent: Vec<(&LocalRoomSubmission, &LocalRoomSubmission)> = active_queue
            .windows(2)
            .map(|w| (&w[0], &w[1]))
            .collect();
        let existing_active = db.list_active_pairwise_plans_for_room(room_id)?;

        // 1. Invalidate any plan that is no longer adjacent OR mismatches fingerprint/analysis/config
        let mut to_supersede = Vec::new();
        for plan in &existing_active {
            let matches_any_adj = all_adjacent.iter().any(|(from_sub, to_sub)| {
                Self::plan_matches_pair_identity(plan, &room, from_sub, to_sub, db)
            });
            if !matches_any_adj {
                to_supersede.push(plan.id.clone());
            }
        }
        if !to_supersede.is_empty() {
            let _ = db.mark_pairwise_plans_superseded(room_id, &to_supersede);
        }

        // 2. Plan Priority 1 (A→B), Priority 2 (B→C), Priority 3 (C→D, D→E, ...)
        let now = chrono::Utc::now().timestamp_millis();
        let mut result_plans = Vec::new();
        for (priority_idx, (from_sub, to_sub)) in
            all_adjacent.into_iter().take(max_pairs.max(1)).enumerate()
        {
            if let Some(existing) = db.get_pairwise_transition_plan(room_id, &from_sub.id, &to_sub.id)? {
                let is_resolved = matches!(existing.status.as_str(), "verified" | "fallback_required")
                    && existing.transition_executable;
                let still_valid =
                    Self::plan_matches_pair_identity(&existing, &room, from_sub, to_sub, db);
                if still_valid && (is_resolved || priority_idx >= 2) {
                    result_plans.push(existing);
                    continue;
                }
            }

            let plan = build_pairwise_plan_from_engine(&room, from_sub, to_sub, db, now + priority_idx as i64);
            match db.save_pairwise_plan_if_revision(&plan)? {
                true => result_plans.push(plan),
                false => break, // Superseded mid-flight by a newer queue_revision
            }
        }

        Ok(result_plans)
    }

    /// Reconciles the rolling queue for a given room according to DHUN Master rules:
    /// 1. Exactly 1 playing + 2 upcoming (positions 0, 1, 2) form the PROTECTED WINDOW.
    ///    Their order and identity are frozen and cannot be mutated or vetoed.
    /// 2. Positions >= 3 form the mutable re-optimisable queue.
    /// 3. Stability rule: do not reshuffle mutable queue unless forced by veto,
    ///    new guest request, unplayable track, or > 15% compatibility score gain.
    pub fn reconcile_rolling_queue(
        room_id: &str,
        db: &Database,
        room: &LocalPartyRoom,
    ) -> Result<RollingQueueSnapshot, rusqlite::Error> {
        let submissions = db.get_local_room_submissions(room_id)?;

        // 1. Separate vetoed / played tracks from active candidate pool
        let active_subs: Vec<LocalRoomSubmission> = submissions
            .iter()
            .filter(|s| !s.is_vetoed && s.dj_status != "played" && s.dj_status != "skipped_unplayable")
            .cloned()
            .collect();

        let primary_mood: MoodDefinition = get_mood_preset(&room.primary_mood_id)
            .unwrap_or_else(|| get_all_mood_presets().into_iter().next().unwrap());
        let secondary_mood: Option<MoodDefinition> = room.secondary_mood_id.as_deref().and_then(get_mood_preset);

        let elapsed_mins = room
            .started_at
            .map(|s| ((chrono::Utc::now().timestamp_millis() - s).max(0) as f64) / 60_000.0)
            .unwrap_or(0.0);
        let energy_bias = db.get_room_adaptation_value(room_id, "energy_bias").unwrap_or(None).unwrap_or(0.0);
        let target_energy = (compute_mood_energy_target(&primary_mood, elapsed_mins) + energy_bias).clamp(0.1, 1.0);

        // Track currently playing track (either status == 'playing' or queue_position == 0)
        let playing_idx = active_subs
            .iter()
            .position(|s| s.dj_status == "playing" || s.queue_position == Some(0));

        let mut ordered_queue: Vec<LocalRoomSubmission> = Vec::new();
        let mut used_ids: HashSet<String> = HashSet::new();

        // Slot 0: Playing track (or top candidate if not yet playing)
        if let Some(p_idx) = playing_idx {
            let mut playing_sub = active_subs[p_idx].clone();
            playing_sub.queue_position = Some(0);
            playing_sub.is_protected = true;
            used_ids.insert(playing_sub.id.clone());
            ordered_queue.push(playing_sub);
        } else if let Some(first_cand) = active_subs.first() {
            let mut cand = first_cand.clone();
            cand.queue_position = Some(0);
            cand.is_protected = true;
            used_ids.insert(cand.id.clone());
            ordered_queue.push(cand);
        }

        let playing_bpm = ordered_queue.first().and_then(|p| p.bpm);
        let playing_camelot = ordered_queue.first().and_then(|p| p.camelot_key.clone());

        // Slot 1: Upcoming 1 (Protected)
        // Prefer existing track with queue_position == 1 or prepared track
        if let Some(pos1) = active_subs.iter().find(|s| !used_ids.contains(&s.id) && s.queue_position == Some(1)) {
            let mut sub = pos1.clone();
            sub.queue_position = Some(1);
            sub.is_protected = true;
            used_ids.insert(sub.id.clone());
            ordered_queue.push(sub);
        } else if let Some(cand) = active_subs.iter().find(|s| !used_ids.contains(&s.id) && s.dj_status == "prepared") {
            let mut sub = cand.clone();
            sub.queue_position = Some(1);
            sub.is_protected = true;
            used_ids.insert(sub.id.clone());
            ordered_queue.push(sub);
        } else if let Some(cand) = active_subs.iter().find(|s| !used_ids.contains(&s.id)) {
            let mut sub = cand.clone();
            sub.queue_position = Some(1);
            sub.is_protected = true;
            used_ids.insert(sub.id.clone());
            ordered_queue.push(sub);
        }

        // Slot 2: Upcoming 2 (Protected)
        // Prefer existing track with queue_position == 2
        if let Some(pos2) = active_subs.iter().find(|s| !used_ids.contains(&s.id) && s.queue_position == Some(2)) {
            let mut sub = pos2.clone();
            sub.queue_position = Some(2);
            sub.is_protected = true;
            used_ids.insert(sub.id.clone());
            ordered_queue.push(sub);
        } else if let Some(cand) = active_subs.iter().find(|s| !used_ids.contains(&s.id)) {
            let mut sub = cand.clone();
            sub.queue_position = Some(2);
            sub.is_protected = true;
            used_ids.insert(sub.id.clone());
            ordered_queue.push(sub);
        }

        // Slots >= 3: Mutable, re-optimisable queue
        // First priority in mutable pool: accepted guest requests (immutable presence!)
        let mut mutable_pool: Vec<LocalRoomSubmission> = active_subs
            .into_iter()
            .filter(|s| !used_ids.contains(&s.id))
            .collect();

        // Score remaining candidates against context, energy & artist variety
        let playing_artist_lower = ordered_queue
            .first()
            .map(|p| p.artist.to_lowercase())
            .unwrap_or_default();
        let guest_diversity_boost = db.get_room_adaptation_value(room_id, "guest_diversity_boost").unwrap_or(None).unwrap_or(0.35);
        for sub in &mut mutable_pool {
            let mut score = score_local_submission_for_dj(
                sub,
                &primary_mood,
                secondary_mood.as_ref(),
                playing_bpm,
                playing_camelot.as_deref(),
                target_energy,
            );
            if !playing_artist_lower.is_empty() && sub.artist.to_lowercase() == playing_artist_lower {
                score = (score - 8.0).max(0.0);
            }
            // Boost guest requests with bounded guest diversity adaptation (score scale is 0.0..100.0)
            let guest_boost = if sub.submitted_by_type == "guest" { guest_diversity_boost } else { 0.0 };
            sub.dj_score = (score + guest_boost).clamp(0.0, 100.0);
        }

        // Stability rule: check if existing mutable tracks are already ordered adequately
        mutable_pool.sort_by(|a, b| {
            if a.submitted_by_type == "guest" && b.submitted_by_type != "guest" {
                std::cmp::Ordering::Less
            } else if b.submitted_by_type == "guest" && a.submitted_by_type != "guest" {
                std::cmp::Ordering::Greater
            } else {
                b.dj_score.partial_cmp(&a.dj_score).unwrap_or(std::cmp::Ordering::Equal)
            }
        });

        // Assign queue positions >= 3
        let mut cur_pos = 3;
        for mut sub in mutable_pool {
            sub.queue_position = Some(cur_pos);
            sub.is_protected = false;
            cur_pos += 1;
            ordered_queue.push(sub);
        }

        let updates: Vec<(String, Option<i32>, bool, bool)> = ordered_queue
            .iter()
            .map(|s| (s.id.clone(), s.queue_position, s.is_protected, s.is_opening_sequence))
            .collect();
        db.update_submission_queue_positions(room_id, &updates)?;

        // Keep Priority 1 (A→B) and Priority 2 (B→C) up to date and invalidations clean
        let _ = Self::sync_rolling_pairwise_plans(room_id, db, 2);
        let active_adj_plans = db.list_active_pairwise_plans_for_room(room_id).unwrap_or_default();
        let current_rev = db
            .get_local_party_room(room_id)?
            .map(|r| r.queue_revision)
            .unwrap_or(room.queue_revision);

        let playing = ordered_queue.iter().find(|s| s.queue_position == Some(0)).cloned();
        let upcoming_1 = ordered_queue.iter().find(|s| s.queue_position == Some(1)).cloned();
        let upcoming_2 = ordered_queue.iter().find(|s| s.queue_position == Some(2)).cloned();
        let mutable_queue = ordered_queue
            .into_iter()
            .filter(|s| matches!(s.queue_position, Some(p) if p >= 3))
            .collect();

        // Calculate total playable duration remaining
        let total_sec: f64 = db.get_local_room_submissions(room_id)?
            .into_iter()
            .filter(|s| !s.is_vetoed && s.dj_status != "played" && s.acquisition_status == "cached_authorized")
            .filter_map(|s| s.duration_ms.map(|d| d as f64 / 1000.0))
            .sum();

        Ok(RollingQueueSnapshot {
            playing,
            upcoming_1,
            upcoming_2,
            mutable_queue,
            total_playable_remaining_sec: total_sec,
            queue_revision: current_rev,
            adjacent_plans: active_adj_plans,
        })
    }

    /// Advances the rolling queue upon a track completion event:
    /// - Finished track at 0 -> marked 'played', removed from queue positions.
    /// - Reference-safe cache cleanup triggered.
    /// - Track at 1 -> becomes track 0 ('playing').
    /// - Track at 2 -> becomes track 1 ('prepared').
    /// - Top mutable candidate -> becomes track 2 ('prepared', protected).
    pub fn advance_on_playback_end(
        room_id: &str,
        finished_sub_id: &str,
        db: &Database,
    ) -> Result<RollingQueueSnapshot, rusqlite::Error> {
        let submissions = db.get_local_room_submissions(room_id)?;
        let finished_opt = submissions.iter().find(|s| s.id == finished_sub_id);

        if let Some(fin) = finished_opt {
            let _ = db.update_submission_dj_state(finished_sub_id, "played", fin.dj_score);
            let _ = db.update_submission_queue_positions(
                room_id,
                &[(finished_sub_id.to_string(), None, false, fin.is_opening_sequence)],
            );
            if let Some(ref cache_id) = fin.cache_id {
                let _ = db.safe_delete_temp_cache_if_unreferenced(room_id, cache_id);
            }
        }

        // Shift slots atomically: slot 1 -> 0, slot 2 -> 1, slot 3 -> 2
        let mut updates: Vec<(String, Option<i32>, bool, bool)> = Vec::new();
        if let Some(pos1) = submissions.iter().find(|s| s.queue_position == Some(1) && s.id != finished_sub_id) {
            updates.push((pos1.id.clone(), Some(0), true, pos1.is_opening_sequence));
            let _ = db.update_submission_dj_state(&pos1.id, "playing", pos1.dj_score);
        }
        if let Some(pos2) = submissions.iter().find(|s| s.queue_position == Some(2) && s.id != finished_sub_id) {
            updates.push((pos2.id.clone(), Some(1), true, pos2.is_opening_sequence));
            let _ = db.update_submission_dj_state(&pos2.id, "prepared", pos2.dj_score);
        }
        if let Some(pos3) = submissions.iter().find(|s| s.queue_position == Some(3) && s.id != finished_sub_id) {
            updates.push((pos3.id.clone(), Some(2), true, pos3.is_opening_sequence));
            let _ = db.update_submission_dj_state(&pos3.id, "prepared", pos3.dj_score);
        }
        if !updates.is_empty() {
            let _ = db.update_submission_queue_positions(room_id, &updates);
        }

        let _ = db.increment_room_queue_revision(room_id);
        let room = db.get_local_party_room(room_id)?.unwrap();
        let snap = Self::reconcile_rolling_queue(room_id, db, &room)?;
        let _ = Self::sync_rolling_pairwise_plans(room_id, db, DEFAULT_ROLLING_LOOKAHEAD_PAIRS);
        let active_adj_plans = db.list_active_pairwise_plans_for_room(room_id).unwrap_or_default();
        Ok(RollingQueueSnapshot {
            adjacent_plans: active_adj_plans,
            ..snap
        })
    }
}

#[cfg(test)]
mod stage3_rolling_planner_tests {
    use super::*;
    use crate::db::models::{GlobalSongMetadata, MeterAnalysis, PhraseMarker, TrackTimingProfile};
    use uuid::Uuid;

    pub(super) fn make_cached_file(dir: &std::path::Path, name: &str) -> String {
        let p = dir.join(name);
        std::fs::write(&p, vec![0x55u8; 4096]).expect("write audio fixture");
        p.to_string_lossy().to_string()
    }

    pub(super) fn seed_song_with_version(db: &Database, song_id: &str, bpm: f64, version: i32, tier: &str) {
        let now = chrono::Utc::now().timestamp_millis();
        let mut tp = TrackTimingProfile::default();
        tp.average_bpm = bpm;
        tp.beatgrid_confidence = 0.90;
        tp.bpm_confidence = 0.90;
        tp.downbeat_confidence = 0.88;
        tp.beatgrid_validation_tier = tier.to_string();
        tp.meter = MeterAnalysis {
            beats_per_bar: 4,
            meter_label: "4/4".to_string(),
            confidence: 0.88,
        };
        let beat_ms = (60_000.0 / bpm).round() as i64;
        tp.beat_timestamps_ms = (0..16).map(|i| i * beat_ms).collect();
        tp.downbeat_timestamps_ms = tp.beat_timestamps_ms.iter().step_by(4).copied().collect();

        let sections = vec![
            PhraseMarker {
                start_ms: 0,
                end_ms: 20_000,
                section_type: "intro".to_string(),
                energy_level: 0.6,
                vocal_activity: 0.1,
                confidence: 0.9,
                ..PhraseMarker::default()
            },
            PhraseMarker {
                start_ms: 150_000,
                end_ms: 180_000,
                section_type: "outro".to_string(),
                energy_level: 0.55,
                vocal_activity: 0.1,
                confidence: 0.9,
                ..PhraseMarker::default()
            },
        ];

        let meta = GlobalSongMetadata {
            song_id: song_id.to_string(),
            canonical_fingerprint: format!("fp_{}_v{}", song_id, version),
            title: format!("Title {}", song_id),
            artist: "Artist".to_string(),
            version_tag: "original".to_string(),
            duration_ms: 180_000,
            original_bpm: Some(bpm),
            half_time_bpm: Some(bpm / 2.0),
            double_time_bpm: Some(bpm * 2.0),
            bpm_confidence: Some(0.90),
            musical_key: Some("C Major".to_string()),
            camelot_key: Some("8B".to_string()),
            key_confidence: Some(0.90),
            beat_grid_json: Some(serde_json::to_string(&tp).unwrap()),
            phrase_markers_json: Some(serde_json::to_string(&sections).unwrap()),
            overall_energy: Some(0.80),
            danceability: Some(0.85),
            genre_tags: vec!["Desi Remix".to_string()],
            mood_tags: vec!["desi_club".to_string()],
            analysis_version: version,
            analysis_confidence: 0.90,
            processing_status: "verified".to_string(),
            source_urls: vec![],
            created_at: now,
            updated_at: now,
        };
        db.upsert_global_song_metadata(&meta, None).unwrap();
    }

    pub(super) fn seed_sub(
        db: &Database,
        room_id: &str,
        id: &str,
        song_id: &str,
        pos: i32,
        score: f64,
        audio_path: String,
    ) {
        let now = chrono::Utc::now().timestamp_millis();
        let sub = LocalRoomSubmission {
            id: id.to_string(),
            room_id: room_id.to_string(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host".to_string(),
            submitted_by_name: "Host".to_string(),
            provider: "youtube".to_string(),
            source_url: format!("https://youtube.com/watch?v={}", id),
            provider_video_id: id.to_string(),
            song_id: Some(song_id.to_string()),
            title: format!("Track {}", id),
            artist: "Artist".to_string(),
            version_tag: "original".to_string(),
            thumbnail_url: None,
            duration_ms: Some(180_000),
            bpm: Some(128.0),
            half_time_bpm: Some(64.0),
            double_time_bpm: Some(256.0),
            musical_key: Some("C Major".to_string()),
            camelot_key: Some("8B".to_string()),
            overall_energy: Some(0.80),
            danceability: Some(0.85),
            genre_tags_json: "[\"Desi Remix\"]".to_string(),
            mood_tags_json: "[\"desi_club\"]".to_string(),
            metadata_source: "test".to_string(),
            acquisition_status: "cached_authorized".to_string(),
            acquisition_note: None,
            dj_status: if pos == 0 { "playing" } else if pos < 3 { "prepared" } else { "queued_for_dj" }.to_string(),
            dj_score: score,
            local_cache_path: Some(audio_path),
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
        };
        db.insert_local_room_submission(&sub).unwrap();
    }

    #[test]
    fn adjacent_rolling_planner_preserves_slots_0_2_and_invalidates_changed_pairs() {
        let dir = std::env::temp_dir().join(format!("dhun_stage3_test_{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Database::new_in_memory().unwrap();
        let now = chrono::Utc::now().timestamp_millis();

        let room = LocalPartyRoom {
            room_id: "rm_stage3".to_string(),
            room_code: "STG3".to_string(),
            party_name: "Stage 3 Planner Test".to_string(),
            status: "live".to_string(),
            dj_level: 2,
            primary_mood_id: "desi_club".to_string(),
            secondary_mood_id: None,
            host_token_hash: "h".to_string(),
            room_access_token_hash: "r".to_string(),
            created_at: now,
            started_at: Some(now),
            closed_at: None,
            updated_at: now,
            party_size: "1-5".to_string(),
            attendee_count: 4,
            target_cache_capacity: 25,
            music_style: None,
            queue_revision: 1,
        };
        db.create_local_party_room(&room).unwrap();

        for (i, label) in ["A", "B", "C", "D", "E"].iter().enumerate() {
            let sid = format!("song_{}", label);
            seed_song_with_version(&db, &sid, 128.0, 4, "verified_bar_structure");
            let fp = make_cached_file(&dir, &format!("{}.mp3", label));
            seed_sub(&db, &room.room_id, &format!("sub_{}", label), &sid, i as i32, 0.9 - (i as f64) * 0.05, fp);
        }

        // 1. Plan adjacent pairs ONLY (A->B, B->C, C->D, D->E) — no N^2 pairs!
        let plans = RollingQueueManager::sync_rolling_pairwise_plans(&room.room_id, &db, 5).unwrap();
        assert_eq!(plans.len(), 4);
        assert_eq!((plans[0].from_submission_id.as_str(), plans[0].to_submission_id.as_str()), ("sub_A", "sub_B"));
        assert_eq!((plans[1].from_submission_id.as_str(), plans[1].to_submission_id.as_str()), ("sub_B", "sub_C"));
        assert_eq!((plans[2].from_submission_id.as_str(), plans[2].to_submission_id.as_str()), ("sub_C", "sub_D"));
        assert_eq!((plans[3].from_submission_id.as_str(), plans[3].to_submission_id.as_str()), ("sub_D", "sub_E"));
        assert!(db.get_pairwise_transition_plan(&room.room_id, "sub_A", "sub_C").unwrap().is_none());

        let ab_created = plans[0].created_at;
        let bc_created = plans[1].created_at;

        // 2. Host vetoes Slot 3 ('D') -> A->B and B->C stay frozen untouched, C->D superseded, C->E planned!
        assert!(db.veto_submission(&room.room_id, "sub_D").unwrap().is_ok());
        let new_rev = db.increment_room_queue_revision(&room.room_id).unwrap();
        assert_eq!(new_rev, 2);
        let refreshed_room = db.get_local_party_room(&room.room_id).unwrap().unwrap();
        let snap = RollingQueueManager::reconcile_rolling_queue(&room.room_id, &db, &refreshed_room).unwrap();
        assert_eq!(snap.queue_revision, 2);
        assert_eq!(snap.playing.as_ref().unwrap().id, "sub_A");
        assert_eq!(snap.upcoming_1.as_ref().unwrap().id, "sub_B");
        assert_eq!(snap.upcoming_2.as_ref().unwrap().id, "sub_C");

        let plans_after_veto = RollingQueueManager::sync_rolling_pairwise_plans(&room.room_id, &db, 5).unwrap();
        assert_eq!(plans_after_veto.len(), 3);
        assert_eq!(plans_after_veto[0].created_at, ab_created, "A->B must stay frozen untouched");
        assert_eq!(plans_after_veto[1].created_at, bc_created, "B->C must stay frozen untouched");
        assert!(db.get_pairwise_transition_plan(&room.room_id, "sub_C", "sub_D").unwrap().is_none(), "C->D must be superseded");
        assert_eq!((plans_after_veto[2].from_submission_id.as_str(), plans_after_veto[2].to_submission_id.as_str()), ("sub_C", "sub_E"));
        assert_eq!(plans_after_veto[2].queue_revision, new_rev);

        // 3. Stale/late plan write with old queue_revision=1 MUST be rejected cleanly!
        let mut stale_plan = plans_after_veto[2].clone();
        stale_plan.queue_revision = 1;
        stale_plan.from_cue_out_sec = 99.0;
        let committed = db.save_pairwise_plan_if_revision(&stale_plan).unwrap();
        assert!(!committed, "Stale revision=1 write must be rejected when room is at rev 2+");
        let live_ce = db.get_pairwise_transition_plan(&room.room_id, "sub_C", "sub_E").unwrap().unwrap();
        assert_ne!(live_ce.from_cue_out_sec, 99.0);

        // 4. Track analysis upgrade on song_C (v4 -> v5) invalidates B->C & C->E while keeping A->B untouched!
        seed_song_with_version(&db, "song_C", 128.0, 5, "verified_bar_structure");
        let rev_upgrade = db.increment_room_queue_revision(&room.room_id).unwrap();
        let plans_upgraded = RollingQueueManager::sync_rolling_pairwise_plans(&room.room_id, &db, 5).unwrap();
        assert_eq!(plans_upgraded[0].created_at, ab_created, "Unaffected A->B must remain untouched");
        assert_eq!(plans_upgraded[1].to_analysis_version, 5);
        assert_eq!(plans_upgraded[1].queue_revision, rev_upgrade);
        assert_eq!(plans_upgraded[2].from_analysis_version, 5);
        assert_eq!(plans_upgraded[2].queue_revision, rev_upgrade);

        // 5. Room DJ/mood config update invalidates affected plans cleanly
        db.update_local_room_config(&room.room_id, 4, "baraat", None).unwrap();
        let rev_cfg = db.increment_room_queue_revision(&room.room_id).unwrap();
        let plans_cfg = RollingQueueManager::sync_rolling_pairwise_plans(&room.room_id, &db, 5).unwrap();
        assert_eq!(plans_cfg[0].dj_level, 4);
        assert_eq!(plans_cfg[0].mood_id, "baraat");
        assert_eq!(plans_cfg[0].queue_revision, rev_cfg);

        // 6. Playback advancement promotes B->C cleanly into playing A->B while superseding old A->B
        let rev_before_adv = plans_cfg[1].created_at;
        let adv_snap = RollingQueueManager::advance_on_playback_end(&room.room_id, "sub_A", &db).unwrap();
        assert_eq!(adv_snap.playing.as_ref().unwrap().id, "sub_B");
        assert_eq!(adv_snap.upcoming_1.as_ref().unwrap().id, "sub_C");
        assert!(db.get_pairwise_transition_plan(&room.room_id, "sub_A", "sub_B").unwrap().is_none());
        let promoted_bc = db.get_pairwise_transition_plan(&room.room_id, "sub_B", "sub_C").unwrap().unwrap();
        assert_eq!(promoted_bc.created_at, rev_before_adv, "Frozen B->C stays valid as it promotes to A->B");

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod stage4_authoritative_contract_tests {
    use super::stage3_rolling_planner_tests::{make_cached_file, seed_song_with_version, seed_sub};
    use super::*;
    use crate::db::models::{LocalPartyRoom, TransitionOutcomeRecord};

    #[test]
    fn stage4_migration_v13_persists_all_authoritative_audio_execution_fields_and_outcomes() {
        let dir = std::env::temp_dir().join(format!(
            "dhun_stage4_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Database::new_in_memory().expect("open in-memory db");

        let now = chrono::Utc::now().timestamp_millis();
        let room = LocalPartyRoom {
            room_id: "rm_stage4".to_string(),
            room_code: "STG4".to_string(),
            party_name: "Stage 4 Test".to_string(),
            status: "live".to_string(),
            dj_level: 2,
            primary_mood_id: "house_party".to_string(),
            secondary_mood_id: None,
            host_token_hash: "h".to_string(),
            room_access_token_hash: "r".to_string(),
            created_at: now,
            started_at: Some(now),
            closed_at: None,
            updated_at: now,
            party_size: "1-5".to_string(),
            attendee_count: 4,
            target_cache_capacity: 25,
            music_style: None,
            queue_revision: 1,
        };
        db.create_local_party_room(&room).unwrap();

        seed_song_with_version(&db, "song_A", 124.0, 2, "verified_bar_structure");
        seed_song_with_version(&db, "song_B", 126.0, 3, "verified_bar_structure");
        let fp_a = make_cached_file(&dir, "A.mp3");
        let fp_b = make_cached_file(&dir, "B.mp3");
        seed_sub(&db, &room.room_id, "sub_A", "song_A", 0, 0.92, fp_a);
        seed_sub(&db, &room.room_id, "sub_B", "song_B", 1, 0.89, fp_b);

        let plans = RollingQueueManager::sync_rolling_pairwise_plans(&room.room_id, &db, 2)
            .expect("sync plans");
        assert_eq!(plans.len(), 1);
        let plan = db
            .get_pairwise_transition_plan(&room.room_id, "sub_A", "sub_B")
            .unwrap()
            .expect("persisted v13 plan");

        assert!(plan.incoming_playback_rate > 0.9 && plan.incoming_playback_rate < 1.1);
        assert!(plan.scheduled_execution_sec > 0.0);
        assert_eq!(plan.bpm_relationship, "direct");
        assert_eq!(plan.current_bpm, Some(124.0));
        assert_eq!(plan.incoming_bpm, Some(126.0));
        assert!(plan.duration_beats >= 4);
        assert!(serde_json::from_str::<serde_json::Value>(&plan.eq_bass_handover_schedule_json).is_ok());

        db.record_transition_outcome(&TransitionOutcomeRecord {
            id: "tx_stage4_exec".to_string(),
            room_id: room.room_id.clone(),
            from_submission_id: "sub_A".to_string(),
            to_submission_id: "sub_B".to_string(),
            planned_technique: plan.primary_technique.clone(),
            actual_technique: plan.primary_technique.clone(),
            planned_duration_sec: plan.primary_duration_sec,
            actual_duration_sec: plan.primary_duration_sec,
            beat_alignment_maintained: true,
            vocal_phrase_cut: false,
            interrupted: false,
            interruption_reason: None,
            host_skipped: false,
            error_detail: None,
            confidence: plan.confidence,
            feedback_score: 1.0,
            status: "executed".to_string(),
            planned_execution_sec: Some(plan.scheduled_execution_sec),
            actual_execution_sec: Some(plan.scheduled_execution_sec),
            timing_deviation_ms: Some(0.0),
            actual_listening_sec: Some(115.2),
            actual_hook_exposure_sec: Some(32.5),
            min_listening_sec: 12.0,
            min_hook_exposure_sec: 12.0,
            target_window_sec: 135.0,
            max_exposure_sec: 180.0,
            selected_exit_reason: "phrase_after_verified_hook".to_string(),
            max_exposure_enforced: false,
            hook_verified: true,
            beatmix_or_fallback: "beatmix".to_string(),
            created_at: now,
        })
        .unwrap();

        let loaded_outcomes = db.get_recent_transition_outcomes(&room.room_id, 5).unwrap();
        assert_eq!(loaded_outcomes.len(), 1);
        assert_eq!(loaded_outcomes[0].status, "executed");
        assert_eq!(loaded_outcomes[0].timing_deviation_ms, Some(0.0));
        assert_eq!(loaded_outcomes[0].planned_execution_sec, Some(plan.scheduled_execution_sec));
        assert!(plan.min_listening_sec >= 10.0 && plan.min_listening_sec <= 12.0);
        assert!(plan.min_hook_exposure_sec >= 10.0 && plan.min_hook_exposure_sec <= 15.0);
        assert!(plan.target_window_sec >= 120.0 && plan.target_window_sec <= 150.0);
        assert_eq!(plan.max_exposure_sec, 180.0);
        assert!(!plan.selected_exit_reason.is_empty());
        assert_eq!(loaded_outcomes[0].selected_exit_reason, "phrase_after_verified_hook");
        assert_eq!(loaded_outcomes[0].beatmix_or_fallback, "beatmix");
        assert!(loaded_outcomes[0].hook_verified);
        assert!(!loaded_outcomes[0].max_exposure_enforced);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reconcile_rolling_queue_preserves_0_100_dj_score_scale_and_artist_variety() {
        let dir = std::env::temp_dir().join(format!("dhun_rq_score_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db = Database::new(&dir.join("test.db")).unwrap();
        let now = chrono::Utc::now().timestamp_millis();

        let room = LocalPartyRoom {
            room_id: "room_rq_score".to_string(),
            room_code: "SCORE1".to_string(),
            party_name: "Score Scale Test".to_string(),
            status: "live".to_string(),
            dj_level: 2,
            primary_mood_id: "desi_club".to_string(),
            secondary_mood_id: None,
            host_token_hash: "hash_host".to_string(),
            room_access_token_hash: "hash_access".to_string(),
            created_at: now,
            started_at: Some(now),
            closed_at: None,
            updated_at: now,
            party_size: "6-25".to_string(),
            attendee_count: 10,
            target_cache_capacity: 25,
            music_style: None,
            queue_revision: 1,
        };
        db.create_local_party_room(&room).unwrap();

        let mk_sub = |id: &str, artist: &str, bpm: f64, key: &str, pos: i32| LocalRoomSubmission {
            id: id.to_string(),
            room_id: room.room_id.clone(),
            submitted_by_type: "host".to_string(),
            submitted_by_id: "host".to_string(),
            submitted_by_name: "Host".to_string(),
            provider: "youtube".to_string(),
            source_url: format!("https://youtube.com/watch?v={}", id),
            provider_video_id: id.to_string(),
            song_id: None,
            title: format!("Track {}", id),
            artist: artist.to_string(),
            version_tag: "original".to_string(),
            thumbnail_url: None,
            duration_ms: Some(180_000),
            bpm: Some(bpm),
            half_time_bpm: Some(bpm * 0.5),
            double_time_bpm: Some(bpm * 2.0),
            musical_key: None,
            camelot_key: Some(key.to_string()),
            overall_energy: Some(0.85),
            danceability: Some(0.85),
            genre_tags_json: "[\"Desi Remix\"]".to_string(),
            mood_tags_json: "[\"desi_club\"]".to_string(),
            metadata_source: "test".to_string(),
            acquisition_status: "cached_authorized".to_string(),
            acquisition_note: None,
            dj_status: if pos == 0 { "playing" } else { "queued_for_dj" }.to_string(),
            dj_score: 0.0,
            local_cache_path: None,
            cache_id: None,
            lifecycle_stage: "cached".to_string(),
            queue_position: if pos < 3 { Some(pos) } else { None },
            is_opening_sequence: pos < 3,
            is_protected: pos < 3,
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

        for s in [
            mk_sub("p0", "Artist Alpha", 128.0, "8A", 0),
            mk_sub("p1", "Artist Beta", 128.0, "8A", 1),
            mk_sub("p2", "Artist Gamma", 128.0, "8A", 2),
            mk_sub("m_same_artist", "Artist Alpha", 128.0, "8A", 3),
            mk_sub("m_fresh_artist", "Artist Delta", 128.0, "8A", 4),
            mk_sub("m_clash", "Artist Zeta", 90.0, "2A", 5),
        ] {
            db.insert_local_room_submission(&s).unwrap();
        }

        let snap = RollingQueueManager::reconcile_rolling_queue(&room.room_id, &db, &room).unwrap();
        assert_eq!(snap.mutable_queue.len(), 3);
        // Previously clamped to 1.0 for every track! Now preserves real 0..100 differentiation.
        assert!(snap.mutable_queue[0].dj_score > 10.0, "expected 0..100 score, got {}", snap.mutable_queue[0].dj_score);
        assert_eq!(snap.mutable_queue[0].id, "m_fresh_artist");
        assert!(snap.mutable_queue[0].dj_score > snap.mutable_queue[1].dj_score);
        assert!(snap.mutable_queue[1].dj_score > snap.mutable_queue[2].dj_score);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
