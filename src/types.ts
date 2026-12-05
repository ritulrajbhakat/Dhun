export type DjLevel = 1 | 2 | 3 | 4;

export type DjTechniqueId =
  | 'safe_quick_cut'
  | 'eq3_handover'
  | 'phrase_long_blend'
  | 'timed_bass_swap'
  | 'filter_sweep_drop'
  | 'echo_out_blend'
  | 'beat_roll_buildup'
  | 'filtered_buildup_drop'
  | 'four_deck_layer'
  | 'stutter_gate_drop'
  | 'backspin_cut'
  | 'echo_freeze_drop'
  | 'tempo_ramp_bridge'
  | 'creative_mashup_layer'
  | 'bass_swap'
  | 'quick_cut'
  | 'phrase_sync'
  | 'filter_sweep';

export interface DjSkillProfile {
  level: DjLevel;
  name: string;
  summary: string;
  exposed_decks: number;
  internal_deck_capacity: number;
  max_tempo_stretch_pct: number;
  supports_auto_bpm_match: boolean;
  supports_half_double_match: boolean;
  supports_harmonic_key_match: boolean;
  supports_gain_match: boolean;
  supports_bass_swap: boolean;
  supports_echo_out: boolean;
  supports_beat_roll: boolean;
  supports_four_deck_layering: boolean;
  supports_stutter_gate: boolean;
  supports_backspin_cut: boolean;
  supports_echo_freeze: boolean;
  supports_tempo_ramp: boolean;
  supports_creative_mashup: boolean;
  unlocked_techniques: string[];
}

export interface DjRecommendation {
  submission_id: string;
  title: string;
  artist: string;
  category: 'best_next' | 'harmonic_match' | 'energy_builder' | 'safe_transition' | 'creative_layer' | string;
  category_label: string;
  compatibility_score: number;
  confidence: number;
  is_playable: boolean;
  playability_label: 'playable_now' | 'processing' | 'metadata_only_restricted' | 'failed' | string;
  reasons: string[];
  known_signals: string[];
  missing_signals: string[];
  suggested_technique: string;
  technique_label: string;
  technique_reason: string;
  predicted_energy_direction?: 'boost' | 'sustain' | 'relief' | string;
}

export interface TrackSectionMarker {
  section_type:
    | 'intro'
    | 'verse'
    | 'pre_chorus'
    | 'chorus'
    | 'instrumental'
    | 'groove'
    | 'breakdown'
    | 'build'
    | 'drop'
    | 'bridge'
    | 'peak'
    | 'outro'
    | 'phrase'
    | string;
  start_ms: number;
  end_ms: number;
  energy_level: number;
  bass_energy?: number;
  vocal_activity?: number;
  confidence?: number;
  bar_index?: number;
  sub_bass_energy?: number;
  mid_energy?: number;
  high_energy?: number;
  loudness_lufs_est?: number;
}

export interface TempoSegment {
  start_ms: number;
  end_ms: number;
  bpm: number;
  confidence: number;
}

export interface MeterAnalysis {
  beats_per_bar: number;
  meter_label: '4/4' | '3/4' | '6/8' | 'uncertain' | string;
  confidence: number;
}

export interface TrackTimingProfile {
  average_bpm: number;
  beatgrid_confidence: number;
  bpm_confidence?: number;
  downbeat_confidence?: number;
  downbeat_offset_ms: number;
  is_variable_tempo: boolean;
  tempo_drift_bpm: number;
  meter: MeterAnalysis;
  tempo_map: TempoSegment[];
  beat_timestamps_ms: number[];
  downbeat_timestamps_ms: number[];
  // Version 3 enriched musical analysis:
  alternative_bpms?: number[];
  sub_bass_energy?: number;
  mid_energy?: number;
  high_energy?: number;
  dynamic_range_db?: number;
  kick_presence?: number;
  snare_clap_presence?: number;
  hihat_presence?: number;
  syncopation_index?: number;
  rhythmic_pattern_detected?: string;
  rhythm_confidence?: number;
  has_lead_vocal?: boolean;
  has_backing_vocal?: boolean;
  vocal_confidence?: number;
  // Version 4 multi-cue & non-musical structural classification:
  first_musical_ms?: number;
  dialogue_end_ms?: number;
  main_drop_ms?: number;
  first_vocal_entry_ms?: number;
  first_hook_ms?: number;
  has_theatrical_alaap?: boolean;
  theatrical_alaap_start_ms?: number;
  theatrical_alaap_end_ms?: number;
  mix_in_point_ms?: number;
  mix_out_point_ms?: number;
  // Version 5 Hook Intelligence & Audience Heatmap Fusion:
  hook_candidates?: HookCandidate[];
  timeline_alignment?: TimelineAlignment | null;
  profile_version?: number;
}

export type TimelineAlignmentStatus =
  | 'verified'
  | 'partially_verified'
  | 'unverified'
  | 'incompatible'
  | 'unavailable';

export interface TimelineAlignment {
  video_to_audio_offset_ms: number;
  alignment_confidence: number;
  matched_event_count: number;
  duration_discrepancy_ms: number;
  alignment_method: string;
  status: TimelineAlignmentStatus;
}

export interface ReplayRegion {
  id: string;
  start_ms: number;
  end_ms: number;
  peak_ms: number;
  peak_intensity: number;
  avg_intensity: number;
  is_youtube_labelled: boolean;
  label?: string;
}

export interface HeatmapMarker {
  start_ms: number;
  duration_ms: number;
  intensity: number;
}

export interface HookCandidate {
  id: string;
  track_id: string;
  video_id?: string;
  video_start_ms?: number;
  video_end_ms?: number;
  audio_start_ms: number;
  audio_end_ms: number;
  dhun_musical_score: number;
  audience_replay_score?: number | null;
  combined_hook_score: number;
  alignment_status: TimelineAlignmentStatus;
  alignment_offset_ms: number;
  dj_usability_score: number;
  is_audience_popular: boolean;
  is_musical_hook: boolean;
  is_aligned_hook: boolean;
  is_usable_entry: boolean;
  is_usable_exit: boolean;
  candidate_type: string;
  entry_cue_ms: number;
  exit_cue_ms: number;
  usability_reasons?: string[];
  rejection_reasons?: string[];
}

export type BpmRelationshipType =
  | 'direct'
  | 'half_time'
  | 'double_time'
  | 'three_quarter_bridge'
  | 'gradual_tempo_ramp'
  | 'no_beatmatch';

export interface EqBassHandoverSchedule {
  incoming_low_cut_until_frac: number;
  bass_swap_at_frac: number;
  outgoing_low_cut_at_frac: number;
  mid_carve_db: number;
  high_handover_frac: number;
  lookahead_vocal_ducking_sec?: number | null;
  lookahead_vocal_ducking_db?: number | null;
  filter_resonance_q?: number | null;
  tension_fill_type?: string | null;
}

export interface RejectedTechniqueAlternative {
  technique: string;
  reason: string;
}

export interface TransitionDecisionPlan {
  plan_id?: string;
  queue_revision?: number;
  from_audio_fingerprint?: string;
  to_audio_fingerprint?: string;
  from_analysis_version?: number;
  to_analysis_version?: number;
  beatmix_verified?: boolean;
  fallback_ready?: boolean;
  authoritative?: boolean;
  fallback_technique?: string | null;
  status: 'planned' | 'rejected' | 'deferred' | 'cancelled' | 'executed' | 'scheduled' | 'interrupted' | 'degraded' | 'failed' | string;
  outgoing_track_id: string;
  outgoing_deck_id: number;
  incoming_track_id: string;
  incoming_deck_id: number;
  outgoing_mix_out_sec: number;
  outgoing_phrase_boundary_sec: number;
  incoming_mix_in_sec: number;
  incoming_phrase_boundary_sec: number;
  outgoing_section_type: string;
  incoming_section_type: string;
  current_bpm?: number | null;
  incoming_bpm?: number | null;
  target_bpm?: number | null;
  bpm_relationship: BpmRelationshipType;
  tempo_adjustment_pct: number;
  tempo_direction: 'up' | 'down' | 'none' | string;
  incoming_playback_rate: number;
  outgoing_target_rate: number;
  beat_alignment_offset_sec: number;
  meter_compatible: boolean;
  meter_summary: string;
  beatgrid_confidence: number;
  bpm_confidence?: number;
  downbeat_confidence?: number;
  meter_confidence?: number;
  duration_beats: number;
  duration_bars: number;
  duration_sec: number;
  audio_crossfade_sec?: number;
  musical_duration_sec?: number;
  vocal_overlap_policy: string;
  energy_progression: string;
  musical_purpose?: string;
  vocal_handover_type?: string;
  eq_bass_handover_schedule: EqBassHandoverSchedule;
  selected_technique: DjTechniqueId;
  scheduled_execution_sec: number;
  confidence: number;
  layered_deck_id?: number | null;
  layered_role?: string | null;
  reasons: string[];
  rejected_alternatives: RejectedTechniqueAlternative[];
  rejection_reason?: string | null;
  // Stage 5 Independent Exposure Window Telemetry:
  min_listening_sec?: number;
  min_hook_exposure_sec?: number;
  target_window_sec?: number;
  max_exposure_sec?: number;
  hook_verified?: boolean;
  selected_exit_reason?: string;
  max_exposure_enforced?: boolean;
}

export interface DjTechniqueExecutionRecord {
  id: string;
  timestamp: number;
  djLevel: DjLevel;
  techniqueId: DjTechniqueId;
  techniqueLabel: string;
  outgoingTitle: string;
  incomingTitle: string;
  fromDeckId: number;
  toDeckId: number;
  durationSec: number;
  tempoMatchRatio: number;
  gainMatchDb: number;
  fallbackUsed: boolean;
  reason: string;
  sectionLabel?: string;
  cueInSec?: number;
  cueOutSec?: number;
  layeredDeckId?: number | null;
  planId?: string;
  queueRevision?: number;
  beatmixVerified?: boolean;
  plannedExecutionSec?: number;
  actualExecutionSec?: number;
  timingDeviationMs?: number;
  outcomeStatus?: TransitionOutcomeStatus;
  selectedExitReason?: string;
  maxExposureEnforced?: boolean;
  hookVerified?: boolean;
  beatmixOrFallback?: 'beatmix' | 'fallback' | 'interrupted';
}

export interface MoodProfile {
  id: string;
  display_name: string;
  description: string;
  min_bpm: number;
  max_bpm: number;
  target_energy: number;
  transition_style: 'bass_swap' | 'quick_cut' | 'phrase_sync' | 'filter_sweep' | string;
  repetition_cooldown_mins: number;
  artist_cooldown_mins: number;
  preferred_fx_index?: number;
  genre_weights?: [string, number][];

  // Enriched DJ Personality & Musical Identity Attributes
  musical_identity?: string;
  energy_curve?: string;
  bpm_flexibility?: string;
  acceptable_tempo_relationships?: string[];
  vocal_preference?: string;
  preferred_percussion?: string;
  transition_preferences?: string[];
  min_transition_beats?: number;
  max_transition_beats?: number;
  recovery_period_bars?: number;
  contrast_tolerance?: number;
  subgenre_weights?: [string, number][];
}

export interface LocalPartyRoom {
  room_id: string;
  room_code: string;
  party_name: string;
  status: 'created' | 'live' | 'closed';
  dj_level: DjLevel;
  primary_mood_id: string;
  secondary_mood_id?: string | null;
  created_at: number;
  started_at?: number | null;
  closed_at?: number | null;
  updated_at: number;
  party_size?: '1-5' | '6-25' | '26-50' | string;
  attendee_count?: number;
  target_cache_capacity?: number;
  music_style?: string | null;
  queue_revision?: number;
}

export interface LocalRoomSubmission {
  id: string;
  room_id: string;
  submitted_by_type: 'guest' | 'host';
  submitted_by_id: string;
  submitted_by_name: string;
  provider: string; // 'youtube' | 'youtube_music'
  source_url: string;
  provider_video_id: string;
  song_id?: string | null;
  title: string;
  artist: string;
  version_tag: string;
  thumbnail_url?: string | null;
  duration_ms?: number | null;
  bpm?: number | null;
  half_time_bpm?: number | null;
  double_time_bpm?: number | null;
  musical_key?: string | null;
  camelot_key?: string | null;
  overall_energy?: number | null;
  danceability?: number | null;
  metadata_source: string;
  acquisition_status: 'restricted_by_provider' | 'cached_authorized' | 'pending' | 'failed' | string;
  acquisition_note?: string | null;
  dj_status: 'queued_for_dj' | 'prepared' | 'playing' | 'played' | 'skipped_unplayable' | string;
  dj_score: number;
  cache_id?: string | null;
  lifecycle_stage?: 'recommended' | 'acquisition_pending' | 'downloading' | 'downloaded' | 'verified' | 'cached' | 'decoding' | 'playback_prepared' | 'playing' | 'played' | 'failed' | string;
  queue_position?: number | null;
  is_opening_sequence?: boolean;
  is_protected?: boolean;
  is_vetoed?: boolean;
  vetoed_at?: number | null;
  meaningful_exposure_sec?: number;
  hook_exposure_sec?: number;
  listening_seconds?: number;
  active_deck_id?: number | null;
  cache_lock_count?: number;
  created_at: number;
  updated_at: number;
}

export interface RollingQueueSnapshot {
  playing?: LocalRoomSubmission | null;
  upcoming_1?: LocalRoomSubmission | null;
  upcoming_2?: LocalRoomSubmission | null;
  mutable_queue: LocalRoomSubmission[];
  total_playable_remaining_sec: number;
  queue_revision?: number;
  adjacent_plans?: PairwiseTransitionPlanRecord[];
}

export type PairwisePlanStatus =
  | 'not_started'
  | 'analysing'
  | 'planned'
  | 'verified'
  | 'fallback_required'
  | 'failed';

export type TransitionOutcomeStatus =
  | 'scheduled'
  | 'executed'
  | 'interrupted'
  | 'degraded'
  | 'failed';

export interface PairwiseTransitionPlanRecord {
  id: string;
  room_id: string;
  from_submission_id: string;
  to_submission_id: string;
  from_cue_out_sec: number;
  to_cue_in_sec: number;
  primary_technique: string;
  primary_duration_sec: number;
  alternative_techniques_json: string;
  tempo_compatibility: number;
  beatgrid_confidence: number;
  downbeat_aligned: boolean;
  beat_phase_aligned: boolean;
  transient_aligned: boolean;
  phrase_compatible: boolean;
  vocal_overlap_safe: boolean;
  energy_progression: string;
  confidence: number;
  is_safe_beatmix: boolean;
  fallback_technique?: string | null;
  status?: PairwisePlanStatus;
  beatmix_ready?: boolean;
  fallback_ready?: boolean;
  transition_executable?: boolean;
  from_audio_fingerprint?: string;
  to_audio_fingerprint?: string;
  from_analysis_version?: number;
  to_analysis_version?: number;
  dj_level?: number;
  mood_id?: string;
  queue_revision?: number;
  superseded?: boolean;
  incoming_playback_rate?: number;
  outgoing_target_rate?: number;
  beat_alignment_offset_sec?: number;
  scheduled_execution_sec?: number;
  bpm_relationship?: BpmRelationshipType | string;
  current_bpm?: number | null;
  incoming_bpm?: number | null;
  outgoing_section_type?: string;
  incoming_section_type?: string;
  vocal_overlap_policy?: string;
  vocal_handover_type?: string;
  duration_beats?: number;
  eq_bass_handover_schedule_json?: string;
  from_cue_in_sec?: number;
  min_listening_sec?: number;
  min_hook_exposure_sec?: number;
  target_window_sec?: number;
  max_exposure_sec?: number;
  hook_verified?: boolean;
  selected_exit_reason?: string;
  max_exposure_enforced?: boolean;
  created_at: number;
}

export interface TransitionOutcomeRecord {
  id: string;
  room_id: string;
  from_submission_id: string;
  to_submission_id: string;
  planned_technique: string;
  actual_technique: string;
  planned_duration_sec: number;
  actual_duration_sec: number;
  beat_alignment_maintained: boolean;
  vocal_phrase_cut: boolean;
  interrupted: boolean;
  interruption_reason?: string | null;
  host_skipped: boolean;
  error_detail?: string | null;
  confidence: number;
  feedback_score: number;
  status?: TransitionOutcomeStatus;
  planned_execution_sec?: number | null;
  actual_execution_sec?: number | null;
  timing_deviation_ms?: number | null;
  actual_listening_sec?: number | null;
  actual_hook_exposure_sec?: number | null;
  min_listening_sec?: number;
  min_hook_exposure_sec?: number;
  target_window_sec?: number;
  max_exposure_sec?: number;
  selected_exit_reason?: string;
  max_exposure_enforced?: boolean;
  hook_verified?: boolean;
  beatmix_or_fallback?: 'beatmix' | 'fallback' | 'interrupted' | string;
  created_at: number;
}

export interface TransitionLifecycleOutcome {
  plan_id?: string | null;
  from_submission_id: string;
  to_submission_id: string;
  planned_technique: string;
  actual_technique: string;
  planned_duration_sec: number;
  actual_duration_sec: number;
  planned_execution_sec: number | null;
  actual_execution_sec: number | null;
  timing_deviation_ms: number | null;
  beat_alignment_maintained: boolean;
  vocal_phrase_cut: boolean;
  interrupted: boolean;
  interruption_reason: string | null;
  host_skipped: boolean;
  error_detail: string | null;
  confidence: number;
  feedback_score: number;
  status: TransitionOutcomeStatus;
  actual_listening_sec?: number | null;
  actual_hook_exposure_sec?: number | null;
  min_listening_sec?: number;
  min_hook_exposure_sec?: number;
  target_window_sec?: number;
  max_exposure_sec?: number;
  selected_exit_reason?: string;
  max_exposure_enforced?: boolean;
  hook_verified?: boolean;
  beatmix_or_fallback?: 'beatmix' | 'fallback' | 'interrupted';
  queue_revision?: number | null;
}

export interface PlayableCandidateSummary {
  submission_id: string;
  title: string;
  artist: string;
  cache_id?: string | null;
  duration_ms?: number | null;
  bpm?: number | null;
  camelot_key?: string | null;
}

export interface RoomReadinessResponse {
  room_id: string;
  status: string;
  party_size: string;
  attendee_count: number;
  recommendations_target: number;
  reserve_target: number;
  total_target: number;
  cached_count: number;
  unplayed_cached_count: number;
  pending_acquisition_count: number;
  opening_set_ready: boolean;
  next_deck_ready: boolean;
  opening_sequence_count?: number;
  opening_duration_sec?: number;
  audio_files_verified?: boolean;
  dsp_analysis_verified?: boolean;
  transition_plans_verified?: boolean;
  beatmix_ready?: boolean;
  fallback_ready?: boolean;
  transition_executable?: boolean;
  real_progress_pct?: number;
  real_stage_label?: string;
  candidate_pool_size: number;
  first_playable_candidate?: PlayableCandidateSummary | null;
  second_playable_candidate?: PlayableCandidateSummary | null;
}

export interface SchedulerStatusResponse {
  room_id: string;
  active: boolean;
  unplayed_cached_count: number;
  target_capacity: number;
  reserve_threshold: number;
  needs_replenishment: boolean;
  last_checked_at: number;
}

export interface PlayableCandidatePointer {
  submission_id: string;
  cache_id: string;
  stream_url: string;
  title: string;
  artist: string;
  bpm?: number | null;
  camelot_key?: string | null;
  duration_ms?: number | null;
  overall_energy?: number | null;
  genre_tags?: string[];
  sections?: TrackSectionMarker[];
  timing_profile?: TrackTimingProfile | null;
  audio_fingerprint?: string | null;
  analysis_version?: number | null;
}

export interface LocalTempCacheStats {
  track_count: number;
  max_tracks: number;
  total_bytes: number;
  locked_tracks: number;
}

export interface SyncStatusOverview {
  pending_count: number;
  in_flight_count: number;
  synced_count: number;
  failed_count: number;
}

export interface LocalHelperHealth {
  status: string;
  service: string;
  version: string;
  port: number;
  lan_reachable: boolean;
  detected_lan_ip: string | null;
  cache_stats: LocalTempCacheStats;
  sync_overview: SyncStatusOverview;
  timestamp: number;
}

export interface CreateLocalRoomResponse {
  room: LocalPartyRoom;
  host_token: string;
  room_access_token: string;
  lan_reachable: boolean;
  detected_lan_ip: string | null;
  guest_url: string | null;
  qr_svg: string | null;
  lan_notice: string | null;
}

export interface TrackAnalysisDiagnostic {
  submission_id: string;
  song_id: string | null;
  title: string;
  artist: string;
  bpm: number | null;
  bpm_confidence: number;
  beatgrid_confidence: number;
  beatgrid_validation_tier: 'predicted' | 'audio_validated' | 'verified_bar_structure' | string;
  median_residual_ms: number;
  p90_residual_ms: number;
  drift_stability_score: number;
  onset_agreement_score: number;
  hook_verified: boolean;
  hook_count: number;
  acquisition_status: string;
  dj_status: string;
}

export interface HostRoomDashboardResponse {
  room: LocalPartyRoom;
  dj_level_name: string;
  dj_skill_profile?: DjSkillProfile;
  exposed_decks: number;
  internal_deck_capacity: number;
  auto_dj_enabled: boolean;
  lan_reachable: boolean;
  detected_lan_ip: string | null;
  submissions: LocalRoomSubmission[];
  recommendations?: DjRecommendation[];
  pending_intake_jobs?: number;
  next_playable_candidate: PlayableCandidatePointer | null;
  transition_plan?: TransitionDecisionPlan | null;
  authoritative_plan?: PairwiseTransitionPlanRecord | null;
  active_adjacent_plans?: PairwiseTransitionPlanRecord[];
  recent_transition_outcomes?: TransitionOutcomeRecord[];
  track_analysis_diagnostics?: TrackAnalysisDiagnostic[];
  transition_style: string;
  cache_stats: LocalTempCacheStats;
  sync_overview: SyncStatusOverview;
}

export interface SeedLocalRoomResponse {
  seeded_count: number;
  submissions: LocalRoomSubmission[];
  recommendations: DjRecommendation[];
  next_playable_candidate: PlayableCandidatePointer | null;
  transition_style: string;
}

export interface UnifiedSongSubmissionResponse {
  id: string;
  submitted_by_type: string;
  title: string;
  artist: string;
  version_tag: string;
  provider: string;
  status: string;
  metadata_source: string;
  acquisition_status: string;
  acquisition_note: string;
  cache_id?: string | null;
  dj_score: number;
  interrupted_current_track: boolean;
}

export interface LocalRoomEvent {
  room_id: string;
  event_type: string;
  target_guest_id?: string | null;
  host_only: boolean;
  payload: any;
  timestamp: number;
}

// Legacy compatibility shapes for auxiliary screens
export interface DeckTelemetry {
  deck_id: number;
  track_id?: string;
  position_ms: number;
  duration_ms: number;
  bpm: number;
  tempo_rate: number;
  is_playing: boolean;
  vu_l_db: number;
  vu_r_db: number;
}

export interface MasterTelemetry {
  vu_master_l_db: number;
  vu_master_r_db: number;
  crossfader_pos: number;
  underrun_count: number;
  cpu_load_pct: number;
  timestamp_ms: number;
  decks: DeckTelemetry[];
}

export type SetPhase =
  | 'warm_up'
  | 'build_up'
  | 'peak'
  | 'sustain'
  | 'recovery'
  | 'renewed_peak'
  | 'finale';

export interface ProtectedHookInfo {
  section_type: string;
  start_ms: number;
  end_ms: number;
  energy: number;
  vocal_activity: number;
}

export interface SectionEnergyProfile {
  intro_energy: number;
  mix_in_energy: number;
  body_energy: number;
  peak_energy: number;
  mix_out_energy: number;
  has_iconic_hook: boolean;
  hook_sections: ProtectedHookInfo[];
  dynamic_range_db: number;
}

export interface SetStoryReport {
  total_tracks: number;
  mood_id: string;
  energy_progression: number[];
  peak_count: number;
  peak_distribution_pct: number;
  recovery_count: number;
  recovery_intervals: number[];
  average_recovery_interval: number;
  max_consecutive_peaks_observed: number;
  hook_protection_events: number;
  controlled_surprises: number;
  mood_consistency_pct: number;
  repetition_violations: number;
}

