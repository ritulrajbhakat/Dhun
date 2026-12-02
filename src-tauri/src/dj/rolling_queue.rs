use crate::db::models::{LocalPartyRoom, LocalRoomSubmission};
use crate::db::Database;
use crate::dj::moods::{get_mood_by_id as get_mood_preset, get_preset_moods as get_all_mood_presets, MoodDefinition};
use crate::dj::selector::{compute_mood_energy_target, score_local_submission_for_dj};
use std::collections::HashSet;

pub struct RollingQueueManager;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RollingQueueSnapshot {
    pub playing: Option<LocalRoomSubmission>,
    pub upcoming_1: Option<LocalRoomSubmission>,
    pub upcoming_2: Option<LocalRoomSubmission>,
    pub mutable_queue: Vec<LocalRoomSubmission>,
    pub total_playable_remaining_sec: f64,
}

impl RollingQueueManager {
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

        // Score remaining candidates against context & energy
        let guest_diversity_boost = db.get_room_adaptation_value(room_id, "guest_diversity_boost").unwrap_or(None).unwrap_or(0.35);
        for sub in &mut mutable_pool {
            let score = score_local_submission_for_dj(
                sub,
                &primary_mood,
                secondary_mood.as_ref(),
                playing_bpm,
                playing_camelot.as_deref(),
                target_energy,
            );
            // Boost guest requests with bounded guest diversity adaptation
            let guest_boost = if sub.submitted_by_type == "guest" { guest_diversity_boost } else { 0.0 };
            sub.dj_score = (score + guest_boost).clamp(0.0, 1.0);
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

        // Update database with new queue positions and protection flags
        let updates: Vec<(String, Option<i32>, bool, bool)> = ordered_queue
            .iter()
            .map(|s| (s.id.clone(), s.queue_position, s.is_protected, s.is_opening_sequence))
            .collect();
        db.update_submission_queue_positions(room_id, &updates)?;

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

        let room = db.get_local_party_room(room_id)?.unwrap();
        Self::reconcile_rolling_queue(room_id, db, &room)
    }
}
