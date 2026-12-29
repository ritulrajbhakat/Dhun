// DHUN Dedicated DJ Transition Decision Engine & Timeline Scheduler
//
// Strictly separates musical transition PLANNING (WHEN, WHERE, HOW, HOW LONG, WHICH BPM relationship)
// from DSP EXECUTION (`WebAudioEngine.ts`). Zero AI dependencies — 100% deterministic musical rules.

import {
  BpmRelationshipType,
  DjLevel,
  DjTechniqueId,
  EqBassHandoverSchedule,
  PairwiseTransitionPlanRecord,
  RejectedTechniqueAlternative,
  TrackSectionMarker,
  TrackTimingProfile,
  TransitionDecisionPlan,
} from '../types';

export interface TempoQualityPolicy {
  maxDirectStretchPct: number;
  maxHalfDoubleStretchPct: number;
  maxGradualRampPct: number;
  minBeatgridConfidence: number;
  maxVariableDriftBpm: number;
  allowThreeQuarterBridge: boolean;
}

export function createTempoPolicyForLevel(level: DjLevel): TempoQualityPolicy {
  switch (level) {
    case 1:
      return {
        maxDirectStretchPct: 4.0,
        maxHalfDoubleStretchPct: 0.0,
        maxGradualRampPct: 0.0,
        minBeatgridConfidence: 0.55,
        maxVariableDriftBpm: 3.0,
        allowThreeQuarterBridge: false,
      };
    case 2:
      return {
        maxDirectStretchPct: 8.0,
        maxHalfDoubleStretchPct: 6.0,
        maxGradualRampPct: 0.0,
        minBeatgridConfidence: 0.50,
        maxVariableDriftBpm: 3.5,
        allowThreeQuarterBridge: false,
      };
    case 3:
      return {
        maxDirectStretchPct: 10.0,
        maxHalfDoubleStretchPct: 8.0,
        maxGradualRampPct: 11.0,
        minBeatgridConfidence: 0.48,
        maxVariableDriftBpm: 4.0,
        allowThreeQuarterBridge: true,
      };
    case 4:
    default:
      return {
        maxDirectStretchPct: 12.0,
        maxHalfDoubleStretchPct: 10.0,
        maxGradualRampPct: 16.0,
        minBeatgridConfidence: 0.45,
        maxVariableDriftBpm: 4.5,
        allowThreeQuarterBridge: true,
      };
  }
}

export interface ExposureWindowPolicy {
  minListeningSec: number;
  minHookExposureSec: number;
  targetWindowSec: number;
  hardMaxExposureSec: number;
}

export function computeExposureWindowPolicy(
  durationSec: number,
  targetEnergy: number
): ExposureWindowPolicy {
  const safeDur = Math.max(4.0, durationSec || 180.0);
  const e = Math.max(0.0, Math.min(1.0, Number.isFinite(targetEnergy) ? targetEnergy : 0.7));
  const minListeningSec =
    safeDur < 24.0
      ? Math.max(4.0, Math.min(10.0, safeDur * 0.45))
      : e >= 0.78
        ? 10.0
        : 12.0;
  const minHookExposureSec = e >= 0.80 ? 10.0 : e < 0.65 ? 15.0 : 12.0;
  const targetWindowSec = Math.max(120.0, Math.min(150.0, 150.0 - e * 30.0));
  return {
    minListeningSec,
    minHookExposureSec,
    targetWindowSec,
    hardMaxExposureSec: 180.0,
  };
}

export function extractVerifiedHookWindows(
  sections: TrackSectionMarker[] = [],
  timingProfile: TrackTimingProfile | null = null,
  durationSec: number = 300.0
): Array<[number, number]> {
  const safeDur = Math.max(0.0, durationSec || 0.0);
  const raw: Array<[number, number]> = [];
  if (timingProfile?.hook_candidates) {
    for (const cand of timingProfile.hook_candidates) {
      const alignedOk = Boolean(cand.is_aligned_hook || cand.alignment_status === 'verified');
      if (!alignedOk || !(cand.is_musical_hook || cand.is_audience_popular) || (cand.combined_hook_score ?? 0) < 0.55) {
        continue;
      }
      const stMs = (cand.audio_start_ms ?? 0) > 0 ? cand.audio_start_ms! : cand.entry_cue_ms;
      const enMs = (cand.audio_end_ms ?? 0) > 0 ? cand.audio_end_ms! : cand.exit_cue_ms;
      const st = Math.max(0.0, stMs / 1000.0);
      const en = Math.min(safeDur, enMs / 1000.0);
      if (en > st + 2.5) raw.push([st, en]);
    }
  }
  for (const sec of sections) {
    if ((sec.confidence ?? 0) < 0.55) continue;
    if (['chorus', 'hook', 'drop', 'peak'].includes(sec.section_type)) {
      const st = Math.max(0.0, sec.start_ms / 1000.0);
      const en = Math.min(safeDur, sec.end_ms / 1000.0);
      if (en > st + 2.5) raw.push([st, en]);
    }
  }
  if (raw.length === 0) return raw;
  raw.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [st, en] of raw) {
    const last = merged[merged.length - 1];
    if (last && st <= last[1] + 0.1) {
      if (en > last[1]) last[1] = en;
    } else {
      merged.push([st, en]);
    }
  }
  return merged;
}

export function calculateCumulativeHookExposureSec(
  verifiedHooks: Array<[number, number]>,
  fromSec: number,
  toSec: number
): number {
  if (toSec <= fromSec) return 0.0;
  let total = 0.0;
  for (const [hs, he] of verifiedHooks) {
    const lo = Math.max(hs, fromSec);
    const hi = Math.min(he, toSec);
    if (hi > lo) total += hi - lo;
  }
  return total;
}

export interface TrackDecisionInput {
  trackId: string;
  deckId: number;
  title: string;
  artist: string;
  durationSec: number;
  currentPosSec: number;
  cueInSec?: number;
  bpm?: number | null;
  camelotKey?: string | null;
  overallEnergy?: number | null;
  genreTags?: string[];
  sections?: TrackSectionMarker[];
  timingProfile?: TrackTimingProfile | null;
  vocalDensity?: number | null;
  isElectronicDance?: boolean;
  isAcousticBallad?: boolean;
  isPercussionHeavy?: boolean;
  predictedEnergyDirection?: string | null;
  vocalStyle?: string | null;
  maxExposureSec?: number;
  minListeningSec?: number;
  minHookExposureSec?: number;
  targetWindowSec?: number;
}

const MOOD_TRANSITION_BEAT_LIMITS: Record<string, [number, number]> = {
  shaadi: [8, 32],
  baraat: [4, 8],
  mehendi: [16, 32],
  haldi: [8, 16],
  sangeet: [8, 16],
  desi_club: [16, 64],
  punjabi_tashan: [4, 16],
  garba: [16, 32],
  dandiya: [8, 16],
  retro_bollywood: [8, 32],
  house_party: [8, 16],
  cocktail_night: [32, 64],
  festival_mode: [8, 16],
  international_party: [8, 32],
};

export interface PartyDecisionContext {
  djLevel: DjLevel;
  moodId: string;
  targetEnergy: number;
  recentTechniques: string[];
  tempoPolicy?: TempoQualityPolicy;
}

export interface BpmRelationshipDecision {
  relationship: BpmRelationshipType;
  targetBpm: number | null;
  incomingPlaybackRate: number;
  outgoingTargetRate: number;
  adjustmentPct: number;
  direction: 'up' | 'down' | 'none';
  reason: string;
}

export function calculateCamelotCompatibility(keyA?: string | null, keyB?: string | null): number {
  if (!keyA || !keyB) return 0.65;
  const parse = (k: string): [number, string] | null => {
    const m = k.trim().toUpperCase().match(/^(\d{1,2})([AB])$/);
    if (!m) return null;
    const num = Number(m[1]);
    if (num < 1 || num > 12) return null;
    return [num, m[2]];
  };
  const a = parse(keyA);
  const b = parse(keyB);
  if (!a || !b) return 0.65;
  if (a[0] === b[0] && a[1] === b[1]) return 1.0;
  if (a[0] === b[0] && a[1] !== b[1]) return 0.90;
  const dist = Math.min(Math.abs(a[0] - b[0]), 12 - Math.abs(a[0] - b[0]));
  if (a[1] === b[1] && dist === 1) return 0.90;
  if (a[1] === b[1] && dist === 2) return 0.75;
  return 0.35;
}

export function localBpmAtSec(track: TrackDecisionInput, positionSec: number): number | null {
  const tp = track.timingProfile;
  if (tp) {
    const posMs = Math.round(positionSec * 1000);
    if (tp.tempo_map && tp.tempo_map.length > 0) {
      const seg =
        tp.tempo_map.find((s) => posMs >= s.start_ms && posMs <= s.end_ms) ||
        tp.tempo_map[tp.tempo_map.length - 1];
      if (seg && seg.bpm > 40) return seg.bpm;
    }
    if (tp.average_bpm > 40) return tp.average_bpm;
  }
  return track.bpm && track.bpm > 40 ? track.bpm : null;
}

export function evaluateBpmRelationship(
  outBpm: number | null,
  inBpm: number | null,
  beatgridConf: number,
  meterCompatible: boolean,
  outVariable: boolean,
  inVariable: boolean,
  policy: TempoQualityPolicy
): BpmRelationshipDecision {
  if (!outBpm || !inBpm) {
    return {
      relationship: 'no_beatmatch',
      targetBpm: null,
      incomingPlaybackRate: 1.0,
      outgoingTargetRate: 1.0,
      adjustmentPct: 0,
      direction: 'none',
      reason: 'BPM unavailable on one or both tracks — refusing forced beatmatch.',
    };
  }

  if (beatgridConf < policy.minBeatgridConfidence) {
    return {
      relationship: 'no_beatmatch',
      targetBpm: inBpm,
      incomingPlaybackRate: 1.0,
      outgoingTargetRate: 1.0,
      adjustmentPct: 0,
      direction: 'none',
      reason: `Beatgrid confidence (${Math.round(beatgridConf * 100)}%) below threshold (${Math.round(policy.minBeatgridConfidence * 100)}%) — no beatmatch.`,
    };
  }

  if (!meterCompatible) {
    return {
      relationship: 'no_beatmatch',
      targetBpm: inBpm,
      incomingPlaybackRate: 1.0,
      outgoingTargetRate: 1.0,
      adjustmentPct: 0,
      direction: 'none',
      reason: 'Incompatible rhythmic meters (e.g., 3/4 or 6/8 vs 4/4) — preserving natural rhythm without beatmatch.',
    };
  }

  const dir = (r: number): 'up' | 'down' | 'none' =>
    r > 1.001 ? 'up' : r < 0.999 ? 'down' : 'none';

  if (outVariable || inVariable) {
    const directPct = (Math.abs(outBpm - inBpm) / outBpm) * 100;
    if (directPct <= 3.0) {
      const rate = Math.max(0.97, Math.min(1.03, outBpm / inBpm));
      return {
        relationship: 'direct',
        targetBpm: outBpm,
        incomingPlaybackRate: Number(rate.toFixed(3)),
        outgoingTargetRate: 1.0,
        adjustmentPct: Number((Math.abs(rate - 1) * 100).toFixed(1)),
        direction: dir(rate),
        reason: 'Variable-tempo tracks within 3% local BPM — light direct beat-assist.',
      };
    }
    return {
      relationship: 'no_beatmatch',
      targetBpm: inBpm,
      incomingPlaybackRate: 1.0,
      outgoingTargetRate: 1.0,
      adjustmentPct: 0,
      direction: 'none',
      reason: 'Variable percussion tempo drift detected — avoiding pitch stretch to protect live rhythm.',
    };
  }

  // 1. Direct match
  const directRate = outBpm / inBpm;
  const directPct = Math.abs(directRate - 1) * 100;
  if (directPct <= policy.maxDirectStretchPct) {
    return {
      relationship: 'direct',
      targetBpm: outBpm,
      incomingPlaybackRate: Number(directRate.toFixed(3)),
      outgoingTargetRate: 1.0,
      adjustmentPct: Number(directPct.toFixed(1)),
      direction: dir(directRate),
      reason: `Direct BPM match (${inBpm.toFixed(1)} → ${outBpm.toFixed(1)} BPM, ${directPct.toFixed(1)}% shift).`,
    };
  }

  // 2. Half-time & 3. Double-time
  if (policy.maxHalfDoubleStretchPct > 0) {
    const halfRate = outBpm / (inBpm * 2);
    const halfPct = Math.abs(halfRate - 1) * 100;
    if (halfPct <= policy.maxHalfDoubleStretchPct) {
      return {
        relationship: 'half_time',
        targetBpm: Number((outBpm * 0.5).toFixed(1)),
        incomingPlaybackRate: Number(halfRate.toFixed(3)),
        outgoingTargetRate: 1.0,
        adjustmentPct: Number(halfPct.toFixed(1)),
        direction: dir(halfRate),
        reason: `Half-time rhythmic lock (${inBpm.toFixed(1)} BPM aligned 1:2 with ${outBpm.toFixed(1)} BPM).`,
      };
    }

    const doubleRate = outBpm / (inBpm * 0.5);
    const doublePct = Math.abs(doubleRate - 1) * 100;
    if (doublePct <= policy.maxHalfDoubleStretchPct) {
      return {
        relationship: 'double_time',
        targetBpm: Number((outBpm * 2).toFixed(1)),
        incomingPlaybackRate: Number(doubleRate.toFixed(3)),
        outgoingTargetRate: 1.0,
        adjustmentPct: Number(doublePct.toFixed(1)),
        direction: dir(doubleRate),
        reason: `Double-time rhythmic lock (${inBpm.toFixed(1)} BPM aligned 2:1 with ${outBpm.toFixed(1)} BPM).`,
      };
    }
  }

  // 4. Gradual tempo ramp
  if (policy.maxGradualRampPct > 0 && directPct <= policy.maxGradualRampPct) {
    const outTarget = Math.max(0.84, Math.min(1.16, inBpm / outBpm));
    const inStart = Math.max(0.84, Math.min(1.16, outBpm / inBpm));
    return {
      relationship: 'gradual_tempo_ramp',
      targetBpm: inBpm,
      incomingPlaybackRate: Number(inStart.toFixed(3)),
      outgoingTargetRate: Number(outTarget.toFixed(3)),
      adjustmentPct: Number(directPct.toFixed(1)),
      direction: inBpm > outBpm ? 'up' : 'down',
      reason: `Gradual tempo ramp bridging ${outBpm.toFixed(1)} → ${inBpm.toFixed(1)} BPM (${directPct.toFixed(1)}% shift).`,
    };
  }

  // 5. 3:4 / 4:3 rhythmic bridge
  if (policy.allowThreeQuarterBridge) {
    const r34 = (outBpm * 0.75) / inBpm;
    const r43 = (outBpm * (4 / 3)) / inBpm;
    const p34 = Math.abs(r34 - 1) * 100;
    const p43 = Math.abs(r43 - 1) * 100;
    if (p34 <= 4.0 || p43 <= 4.0) {
      const bestR = p34 <= p43 ? r34 : r43;
      const bestP = Math.min(p34, p43);
      return {
        relationship: 'three_quarter_bridge',
        targetBpm: inBpm,
        incomingPlaybackRate: Number(bestR.toFixed(3)),
        outgoingTargetRate: 1.0,
        adjustmentPct: Number(bestP.toFixed(1)),
        direction: dir(bestR),
        reason: `3:4 rhythmic tempo bridge (${outBpm.toFixed(1)} → ${inBpm.toFixed(1)} BPM).`,
      };
    }
  }

  return {
    relationship: 'no_beatmatch',
    targetBpm: inBpm,
    incomingPlaybackRate: 1.0,
    outgoingTargetRate: 1.0,
    adjustmentPct: Number(directPct.toFixed(1)),
    direction: 'none',
    reason: `BPM gap (${outBpm.toFixed(1)} → ${inBpm.toFixed(1)} BPM, ${directPct.toFixed(1)}%) exceeds musical quality limit — refusing beatmatch.`,
  };
}

function classifyMoodRhythm(moodId: string, outGenres: string[], inGenres: string[]) {
  const m = (moodId || '').toLowerCase();
  const g = [...outGenres, ...inGenres].join(' ').toLowerCase();

  const isShaadiRegal = m.includes('shaadi');
  const isBaraatDholProcession = m.includes('baraat');
  const isMehendiWarmth = m.includes('mehendi');
  const isHaldiFolk = m.includes('haldi');
  const isSangeetChoreography = m.includes('sangeet');
  const isDesiClub = m.includes('desi_club');
  const isPunjabiTashan = m.includes('punjabi_tashan');
  const isGarbaCyclic = m.includes('garba') && !m.includes('dandiya');
  const isDandiyaSticks = m.includes('dandiya');
  const isRetroBollywood = m.includes('retro');
  const isHouseParty = m.includes('house_party');
  const isCocktailLounge = m.includes('cocktail');
  const isFestivalMainstage = m.includes('festival');
  const isInternationalGlobal = m.includes('international');

  const isCyclicFolkGarba =
    isGarbaCyclic || isDandiyaSticks || g.includes('garba') || g.includes('dandiya');
  const isPercussionHeavyDhol =
    isBaraatDholProcession || isPunjabiTashan || g.includes('dhol') || g.includes('bhangra');
  const isIndianVocalCentric =
    isShaadiRegal ||
    isMehendiWarmth ||
    isHaldiFolk ||
    isSangeetChoreography ||
    isRetroBollywood ||
    g.includes('bollywood') ||
    g.includes('punjabi') ||
    g.includes('sufi');
  const isElectronicClub =
    isDesiClub ||
    isFestivalMainstage ||
    isCocktailLounge ||
    m.includes('house') ||
    m.includes('club') ||
    g.includes('edm') ||
    g.includes('house') ||
    g.includes('techno') ||
    g.includes('remix');

  return {
    isShaadiRegal,
    isBaraatDholProcession,
    isMehendiWarmth,
    isHaldiFolk,
    isSangeetChoreography,
    isDesiClub,
    isPunjabiTashan,
    isGarbaCyclic,
    isDandiyaSticks,
    isRetroBollywood,
    isHouseParty,
    isCocktailLounge,
    isFestivalMainstage,
    isInternationalGlobal,
    isCyclicFolkGarba,
    isPercussionHeavyDhol,
    isIndianVocalCentric,
    isElectronicClub,
    preferShortCleanMix: isBaraatDholProcession || (isPercussionHeavyDhol && !isShaadiRegal && !isMehendiWarmth),
  };
}

/**
 * Core deterministic DJ Transition Decision Engine.
 */
export interface PlanOptions {
  /**
   * When set, the planner is restricted to an EMERGENCY, non-authoritative safe quick cut (no analysis-driven technique,
   * no beatmix) scheduled near the end of the outgoing track. Rust owns approved plans; this exists only so playback never
   * dead-airs when no valid authoritative plan is available.
   */
  emergencyReason?: string;
}

export function planDjTransition(
  outgoing: TrackDecisionInput,
  incoming: TrackDecisionInput,
  party: PartyDecisionContext,
  options: PlanOptions = {}
): TransitionDecisionPlan {
  const policy = party.tempoPolicy || createTempoPolicyForLevel(party.djLevel);
  const outTrailingSilenceSec = Math.min(
    Math.max(0, outgoing.durationSec * 0.45),
    Math.max(0, ((outgoing.timingProfile as any)?.trailing_silence_ms ?? 0) / 1000)
  );
  const effectiveOutDurationSec = Math.max(1.0, outgoing.durationSec - outTrailingSilenceSec);
  const inLeadingSilenceSec = Math.min(
    Math.max(0, incoming.durationSec * 0.30),
    Math.max(0, ((incoming.timingProfile as any)?.leading_silence_ms ?? 0) / 1000)
  );
  const remainingSec = Math.max(0, effectiveOutDurationSec - outgoing.currentPosSec);
  const reasons: string[] = [];
  const rejectedAlternatives: RejectedTechniqueAlternative[] = [];
  if (outTrailingSilenceSec >= 0.5) {
    reasons.push(`Trimmed ${outTrailingSilenceSec.toFixed(1)}s trailing silence from outgoing track (active end ${effectiveOutDurationSec.toFixed(1)}s).`);
  }

  // Never fabricate high audio-validated confidence when timingProfile is absent or empty.
  if (!outgoing.timingProfile || !incoming.timingProfile) {
    reasons.push(
      'Missing timing profile on one or both tracks — capping beatgrid/BPM/downbeat confidence to unverified baseline; refusing forced beatmatch.'
    );
  }
  const profileBeatgridConf = (t: TrackDecisionInput): number => {
    const tp = t.timingProfile;
    if (!tp) return t.bpm ? 0.35 : 0.15;
    if (
      (tp as any).beatgrid_validation_tier === 'predicted' &&
      (
        !tp.beat_timestamps_ms ||
        tp.beat_timestamps_ms.length === 0 ||
        ((tp as any).predicted_beatgrid_ms?.length ?? 0) > 0 ||
        ((tp as any).onset_agreement_score ?? 0) > 0
      )
    ) {
      return Math.min(tp.beatgrid_confidence, 0.44);
    }
    return tp.beatgrid_confidence;
  };
  const outConf = profileBeatgridConf(outgoing);
  const inConf = profileBeatgridConf(incoming);
  const beatgridConfidence = Number(Math.min(outConf, inConf).toFixed(2));

  const outBpmConf = outgoing.timingProfile?.bpm_confidence ?? (outgoing.bpm ? 0.40 : 0.20);
  const inBpmConf = incoming.timingProfile?.bpm_confidence ?? (incoming.bpm ? 0.40 : 0.20);
  const bpmConfidence = Number(Math.min(outBpmConf, inBpmConf).toFixed(2));

  const downbeatConfidence = outgoing.timingProfile?.downbeat_confidence ?? 0.25;

  const outMeter = outgoing.timingProfile?.meter || { beats_per_bar: 4, meter_label: '4/4', confidence: 0.30 };
  const inMeter = incoming.timingProfile?.meter || { beats_per_bar: 4, meter_label: '4/4', confidence: 0.30 };
  const meterConfidence = Number(Math.min(outMeter.confidence ?? 0.30, inMeter.confidence ?? 0.30).toFixed(2));
  const meterUncertain = outMeter.meter_label === 'uncertain' || inMeter.meter_label === 'uncertain';
  // Low confidence meter measurement is never treated as confirmed incompatibility!
  const meterCompatible = meterUncertain ? true : outMeter.beats_per_bar === inMeter.beats_per_bar;
  const meterSummary = `${outMeter.meter_label} → ${inMeter.meter_label}`;
  const beatsPerBar = meterCompatible && !meterUncertain ? Math.max(3, outMeter.beats_per_bar) : 4;

  const outVariable = Boolean(
    outgoing.timingProfile &&
    (outgoing.timingProfile.is_variable_tempo ||
      outgoing.timingProfile.tempo_drift_bpm >= policy.maxVariableDriftBpm)
  );
  const inVariable = Boolean(
    incoming.timingProfile &&
    (incoming.timingProfile.is_variable_tempo ||
      incoming.timingProfile.tempo_drift_bpm >= policy.maxVariableDriftBpm)
  );

  // Reject transition cleanly when remaining playback time is insufficient (< 1.2s)
  const emergency = options.emergencyReason;
  if (remainingSec < 1.2 || emergency) {
    return {
      status: emergency ? 'planned' : 'rejected',
      outgoing_track_id: outgoing.trackId,
      outgoing_deck_id: outgoing.deckId,
      incoming_track_id: incoming.trackId,
      incoming_deck_id: incoming.deckId,
      outgoing_mix_out_sec: outgoing.durationSec,
      outgoing_phrase_boundary_sec: outgoing.durationSec,
      incoming_mix_in_sec: 0,
      incoming_phrase_boundary_sec: 0,
      outgoing_section_type: 'end',
      incoming_section_type: 'intro',
      current_bpm: localBpmAtSec(outgoing, outgoing.currentPosSec),
      incoming_bpm: localBpmAtSec(incoming, 0),
      target_bpm: localBpmAtSec(incoming, 0),
      bpm_relationship: 'no_beatmatch',
      tempo_adjustment_pct: 0,
      tempo_direction: 'none',
      incoming_playback_rate: 1.0,
      outgoing_target_rate: 1.0,
      beat_alignment_offset_sec: 0,
      meter_compatible: meterCompatible,
      meter_summary: meterSummary,
      beatgrid_confidence: beatgridConfidence,
      bpm_confidence: bpmConfidence,
      downbeat_confidence: downbeatConfidence,
      meter_confidence: meterConfidence,
      duration_beats: 1,
      duration_bars: 0,
      duration_sec: 0.25,
      audio_crossfade_sec: 0.25,
      musical_duration_sec: 0.50,
      vocal_overlap_policy: 'clean_cut_handover',
      energy_progression: 'reset',
      musical_purpose: 'create_breathing_room',
      vocal_handover_type: 'clean_instrumental',
      eq_bass_handover_schedule: {
        incoming_low_cut_until_frac: 0,
        bass_swap_at_frac: 0.5,
        outgoing_low_cut_at_frac: 0.5,
        mid_carve_db: 0,
        high_handover_frac: 0.5,
        lookahead_vocal_ducking_sec: null,
        lookahead_vocal_ducking_db: null,
        filter_resonance_q: null,
        tension_fill_type: null,
      },
      selected_technique: 'safe_quick_cut',
      scheduled_execution_sec: emergency
        ? Math.max(outgoing.currentPosSec, outgoing.durationSec - 3.0)
        : outgoing.currentPosSec,
      authoritative: false,
      confidence: 0.2,
      reasons: [emergency ?? 'Insufficient remaining playback time (< 1.2s) for a musical transition.'],
      rejected_alternatives: [],
      rejection_reason: emergency ? undefined : 'Insufficient remaining playback time (< 1.2s).',
    };
  }

  const outGenres = outgoing.genreTags || [];
  const inGenres = incoming.genreTags || [];
  const moodRhythm = classifyMoodRhythm(party.moodId, outGenres, inGenres);
  const genresConflict =
    outGenres.length > 0 &&
    inGenres.length > 0 &&
    !outGenres.some((og) => inGenres.some((ig) => og.toLowerCase() === ig.toLowerCase()));

  const exposurePolicy = computeExposureWindowPolicy(outgoing.durationSec, party.targetEnergy);
  if (typeof outgoing.minListeningSec === 'number' && outgoing.minListeningSec > 0) {
    exposurePolicy.minListeningSec = Math.max(4.0, Math.min(12.0, outgoing.minListeningSec));
  }
  if (typeof outgoing.minHookExposureSec === 'number' && outgoing.minHookExposureSec > 0) {
    exposurePolicy.minHookExposureSec = Math.max(10.0, Math.min(15.0, outgoing.minHookExposureSec));
  }
  if (typeof outgoing.targetWindowSec === 'number' && outgoing.targetWindowSec > 0) {
    exposurePolicy.targetWindowSec = Math.max(120.0, Math.min(150.0, outgoing.targetWindowSec));
  }
  if (typeof outgoing.maxExposureSec === 'number' && outgoing.maxExposureSec > 0) {
    exposurePolicy.hardMaxExposureSec = Math.max(16.0, Math.min(180.0, outgoing.maxExposureSec));
  }

  const outCueInSec = Math.max(0.0, Math.min(Math.max(0.0, outgoing.durationSec - 4.0), outgoing.cueInSec ?? 0.0));
  const minEarliestExitSec = Math.min(
    Math.max(outgoing.currentPosSec, outCueInSec) + exposurePolicy.minListeningSec,
    Math.max(1.0, outgoing.durationSec - 2.0)
  );
  const hardMaxExitSec = Math.max(
    minEarliestExitSec,
    Math.min(outgoing.durationSec, outCueInSec + exposurePolicy.hardMaxExposureSec)
  );
  const softTargetExitSec = Math.min(hardMaxExitSec, outCueInSec + exposurePolicy.targetWindowSec);

  const verifiedHooks = extractVerifiedHookWindows(
    outgoing.sections || [],
    outgoing.timingProfile || null,
    outgoing.durationSec
  );
  const hookVerified = verifiedHooks.some(([s, e]) => e > outCueInSec + 1.0 && s < hardMaxExitSec - 1.0);
  if (!hookVerified) {
    reasons.push('No high-confidence verified hook markers; using safe musical phrase structure without stalling.');
  }

  // Select outgoing exit phrase boundary inside [minEarliestExitSec, hardMaxExitSec]
  const outSections = outgoing.sections || [];
  const upcomingOut = outSections.filter((s) => {
    const stSec = s.start_ms / 1000;
    const enSec = s.end_ms / 1000;
    return enSec > minEarliestExitSec + 0.5 && stSec < hardMaxExitSec;
  });
  const activeOut = outSections.find(
    (s) => outgoing.currentPosSec >= s.start_ms / 1000 && outgoing.currentPosSec < s.end_ms / 1000
  );
  const protectingBuild = Boolean(activeOut && activeOut.section_type === 'build' && (activeOut.confidence ?? 0) >= 0.55);

  let foundPhraseExit = false;
  let outMixOutSec = Math.max(minEarliestExitSec, Math.min(hardMaxExitSec, hardMaxExitSec - 4.0));
  let outSectionType = 'phrase';
  let outVocalAct = 0.45;
  let outEnergy = outgoing.overallEnergy ?? 0.7;

  if (upcomingOut.length > 0) {
    let best: { sec: TrackSectionMarker; exitPt: number; sc: number; sType: string; vocalAct: number; energyLevel: number } | null = null;
    for (let i = 0; i < upcomingOut.length; i++) {
      const sec = upcomingOut[i] as any;
      const sType = sec.section_type || sec.sectionType || 'phrase';
      const startMs = sec.start_ms ?? sec.startMs ?? 0;
      const endMs = sec.end_ms ?? sec.endMs ?? (outgoing.durationSec * 1000);
      const st = Math.max(minEarliestExitSec, startMs / 1000);
      const en = Math.min(hardMaxExitSec, endMs / 1000);
      if (st > hardMaxExitSec) continue;
      if (sType === 'build') {
        const nextSec = upcomingOut[i + 1] as any;
        const nextType = nextSec ? (nextSec.section_type || nextSec.sectionType) : null;
        if (nextType && ['drop', 'peak', 'chorus'].includes(nextType) && en < hardMaxExitSec - 4.0) {
          continue; // Never cut a build-up right before its drop/payoff unless near hard cap!
        }
      }
      let sc = 0;
      let rawExitPt = Math.max(minEarliestExitSec, st);
      switch (sType) {
        case 'outro':
          sc += 5.0;
          rawExitPt = st;
          break;
        case 'breakdown':
          sc += 4.2;
          rawExitPt = st;
          break;
        case 'instrumental':
        case 'groove':
          sc += 3.8;
          rawExitPt = st;
          break;
        case 'chorus':
        case 'peak':
          sc += 3.4;
          rawExitPt = Math.max(st, en - 8.0);
          break;
        case 'drop':
          sc += 2.6;
          rawExitPt = Math.max(st, en - 4.0);
          break;
        case 'verse':
          sc += 2.2;
          rawExitPt = Math.max(st, Math.min(en, hardMaxExitSec - 2.0));
          break;
        default:
          sc += 1.5;
          rawExitPt = st;
      }
      const exitPt = Math.max(minEarliestExitSec, Math.min(hardMaxExitSec, rawExitPt));

      if (hookVerified) {
        const hookExpAtExit = calculateCumulativeHookExposureSec(verifiedHooks, outCueInSec, exitPt);
        if (hookExpAtExit >= exposurePolicy.minHookExposureSec) {
          sc += 4.5;
        } else {
          sc -= 6.0;
        }
      }

      const spanFromCue = exitPt - outCueInSec;
      if (spanFromCue >= exposurePolicy.targetWindowSec * 0.85) {
        sc += 2.2;
      } else if (outgoing.durationSec > exposurePolicy.targetWindowSec + 15.0 && exitPt < softTargetExitSec - 30.0) {
        sc -= 1.8;
      }

      if (outgoing.durationSec - exitPt < 2.0 && outgoing.durationSec <= hardMaxExitSec + 0.5) sc -= 2.5;
      const vocalAct = sec.vocal_activity ?? sec.vocalActivity ?? 0.45;
      if (vocalAct < 0.40) sc += 0.8;
      if (!best || sc > best.sc) best = { sec, exitPt, sc, sType, vocalAct, energyLevel: sec.energy_level ?? sec.energyLevel ?? 0.7 };
    }
    if (best) {
      foundPhraseExit = true;
      if (protectingBuild) {
        reasons.push('Protected active build-up so its drop/payoff completes before mix-out.');
      }
      outMixOutSec = best.exitPt;
      outSectionType = best.sType;
      outVocalAct = best.vocalAct;
      outEnergy = best.energyLevel;
    }
  }

  // Select incoming entry point (avoiding vocal clash & competing drops!)
  const inSections = incoming.sections || [];
  const inDialogueEndSec = (incoming.timingProfile?.dialogue_end_ms ?? 0) / 1000;
  const inMainDropSec = (incoming.timingProfile?.main_drop_ms ?? 0) / 1000;
  const inHasTheatricalAlaap = incoming.timingProfile?.has_theatrical_alaap ?? false;
  const inFirstHookSec = (incoming.timingProfile?.first_hook_ms ?? 0) / 1000;

  let inMixInSec = inMainDropSec > 0 ? inMainDropSec : inDialogueEndSec;
  let inSectionType = 'intro';
  let inVocalAct = 0.25;
  let inEnergy = incoming.overallEnergy ?? 0.7;

  const inTrailingSilenceSec = Math.min(
    Math.max(0, incoming.durationSec * 0.45),
    Math.max(0, ((incoming.timingProfile as any)?.trailing_silence_ms ?? 0) / 1000)
  );
  const effectiveInDurationSec = Math.max(1.0, incoming.durationSec - inTrailingSilenceSec);
  if (inSections.length > 0) {
    let bestIn: { sec: TrackSectionMarker; sc: number; sType: string; vocalAct: number; energyLevel: number } | null = null;
    for (const raw of inSections) {
      const sec = raw as any;
      const sType = sec.section_type || sec.sectionType || 'intro';
      const startMs = sec.start_ms ?? sec.startMs ?? 0;
      const st = Math.max(0, startMs / 1000);
      if (effectiveInDurationSec - st < 36.0 || st > effectiveInDurationSec * 0.72 || sType === 'outro') continue;

      // CRITICAL: Never cue inside spoken dialogue / comedy skits!
      if (inDialogueEndSec > 0 && st < inDialogueEndSec) continue;

      let sc = 0;
      const vocalAct = sec.vocal_activity ?? sec.vocalActivity ?? 0.25;
      const energyLevel = sec.energy_level ?? sec.energyLevel ?? (incoming.overallEnergy ?? 0.7);

      if (sType === 'intro' && ['chorus', 'peak', 'outro', 'verse'].includes(outSectionType)) sc += 4.5;
      else if ((sType === 'instrumental' || sType === 'groove') && outVocalAct >= 0.50) sc += 4.8;
      else if (sType === 'breakdown' && ['outro', 'peak', 'chorus'].includes(outSectionType)) sc += 4.0;
      else if (sType === 'build' && ['breakdown', 'groove', 'outro'].includes(outSectionType)) sc += 4.3;
      else if (['drop', 'chorus', 'peak'].includes(sType) && outSectionType === 'breakdown') sc += 4.6;
      else if (sType === 'intro') sc += 3.2;
      else if (sType === 'groove' || sType === 'instrumental') sc += 3.5;
      else if (sType === 'chorus') sc += 2.4;

      // High energy preference: favor main drops and hooks over beatless intros
      if (party.targetEnergy >= 0.65 || outEnergy >= 0.70) {
        if (Math.abs(st - inMainDropSec) < 1.5 || Math.abs(st - inFirstHookSec) < 1.5 || sType === 'drop') {
          sc += 4.0;
        } else if (sType === 'intro' && energyLevel < 0.50) {
          sc -= 3.5;
        }
      }

      // Stage 4 Hook Candidate Intelligence Fusion:
      if (incoming.timingProfile?.hook_candidates) {
        const matchingCand = incoming.timingProfile.hook_candidates.find(
          c => Math.abs(c.entry_cue_ms / 1000 - st) < 1.5
        );
        if (matchingCand) {
          if (matchingCand.is_usable_entry) {
            const popBonus = matchingCand.is_audience_popular ? 2.5 : 0;
            const musBonus = matchingCand.is_musical_hook ? 1.5 : 0;
            sc += popBonus + musBonus + matchingCand.combined_hook_score * 3.0;
          } else {
            sc -= 5.0; // Unusable entry penalized
          }
        }
      }

      if (outVocalAct >= 0.55 && vocalAct >= 0.55) sc -= 4.5;
      if (outSectionType === 'drop' && sType === 'drop') sc -= 5.0;
      sc -= Math.abs(energyLevel - party.targetEnergy) * 1.2;

      if (!bestIn || sc > bestIn.sc) bestIn = { sec, sc, sType, vocalAct, energyLevel };
    }
    if (bestIn) {
      const rawSec = bestIn.sec as any;
      inMixInSec = Math.max(0, (rawSec.start_ms ?? rawSec.startMs ?? 0) / 1000);
      inSectionType = bestIn.sType;
      inVocalAct = bestIn.vocalAct;
      inEnergy = bestIn.energyLevel;
    }
  }

  // Evaluate BPM relationship at ACTUAL mix-out & mix-in local tempos
  const outLocalBpm = localBpmAtSec(outgoing, outMixOutSec);
  const inLocalBpm = localBpmAtSec(incoming, inMixInSec);
  const bpmDecision = evaluateBpmRelationship(
    outLocalBpm,
    inLocalBpm,
    beatgridConfidence,
    meterCompatible,
    outVariable,
    inVariable,
    policy
  );
  reasons.push(bpmDecision.reason);

  // 4. Musical Vocal Interaction, Vocal Overlap Policy & Harmonic Key Evaluation
  const outHasVocal = outSectionType === 'outro'
    ? outVocalAct >= 0.45
    : outVocalAct >= 0.40 || Boolean(outgoing.isAcousticBallad) || ((outgoing.vocalDensity ?? 0) >= 0.65 && !['instrumental', 'groove', 'breakdown'].includes(outSectionType));

  const inHasVocal = inSectionType === 'intro'
    ? inVocalAct >= 0.45
    : inVocalAct >= 0.40 || ((incoming.vocalDensity ?? 0) >= 0.65 && !['instrumental', 'groove'].includes(inSectionType));

  const outIsChorus = outSectionType === 'chorus' || outSectionType === 'peak';
  const inIsChorus = inSectionType === 'chorus' || inSectionType === 'peak';
  const outIsRap = (outgoing.genreTags || []).some((g) => {
    const gl = g.toLowerCase();
    return gl.includes('rap') || gl.includes('hip') || gl.includes('trap');
  });
  const inIsRap = (incoming.genreTags || []).some((g) => {
    const gl = g.toLowerCase();
    return gl.includes('rap') || gl.includes('hip') || gl.includes('trap');
  });

  const isRapMelodicPair =
    (outIsRap && !inIsRap && (outHasVocal || inHasVocal)) ||
    (!outIsRap && inIsRap && (outHasVocal || Boolean(outgoing.isAcousticBallad))) ||
    (Boolean(outgoing.isAcousticBallad) && inIsRap);

  const vocalClash = outVocalAct >= 0.55 && inVocalAct >= 0.55;
  const vocalHandoverType = isRapMelodicPair
    ? 'rap_to_melodic'
    : outHasVocal && inHasVocal
      ? outIsChorus && inIsChorus
        ? 'chorus_to_chorus'
        : moodRhythm.isIndianVocalCentric && (outSectionType === 'verse' || inSectionType === 'verse')
          ? 'call_and_response'
          : 'competing_lead_vocals'
      : outHasVocal && !inHasVocal
        ? 'vocal_over_instrumental'
        : !outHasVocal && inHasVocal
          ? 'instrumental_to_vocal'
          : 'clean_instrumental';

  const vocalOverlapPolicy = vocalClash
    ? 'avoid_vocal_clash'
    : vocalHandoverType === 'vocal_over_instrumental'
      ? 'instrumental_under_vocal'
      : vocalHandoverType === 'instrumental_to_vocal'
        ? 'instrumental_lift_into_vocal'
        : vocalHandoverType === 'rap_to_melodic'
          ? 'rap_melodic_carve'
          : vocalHandoverType === 'call_and_response'
            ? 'call_and_response_handover'
            : bpmDecision.relationship === 'no_beatmatch'
              ? 'clean_cut_handover'
              : 'vocal_clear_blend';

  if (vocalClash) {
    reasons.push('High vocal activity on both decks — enforcing vocal-clash avoidance (clean handover / mid carve).');
  } else if (vocalHandoverType === 'vocal_over_instrumental') {
    reasons.push('Incoming instrumental/intro cleanly supports outgoing vocal phrase.');
  } else if (vocalHandoverType === 'chorus_to_chorus') {
    reasons.push('Chorus-to-chorus handover: delaying mix-out until outgoing hook phrase completes, then launching incoming hook on downbeat.');
  } else if (vocalHandoverType === 'rap_to_melodic') {
    reasons.push('Rap-to-melodic transition: carving low-mids on melodic/vocal range while cleanly catching rhyme scheme/groove entrance.');
  }

  const keyCompat = calculateCamelotCompatibility(outgoing.camelotKey, incoming.camelotKey);
  const energyDelta = inEnergy - outEnergy;
  const energyProgression =
    energyDelta >= 0.12
      ? 'build'
      : energyDelta <= -0.14
        ? 'drop_relief'
        : outEnergy >= 0.8 && inEnergy >= 0.8
          ? 'peak_hold'
          : 'sustain';

  const musicalPurpose = (protectingBuild || (activeOut?.section_type === 'chorus' && outSectionType === 'chorus'))
    ? 'protect_hook'
    : energyDelta >= 0.10 || incoming.predictedEnergyDirection === 'boost' || moodRhythm.isBaraatDholProcession || moodRhythm.isFestivalMainstage
      ? 'build_excitement'
      : energyDelta <= -0.12 || incoming.predictedEnergyDirection === 'relief' || moodRhythm.isMehendiWarmth
        ? 'create_breathing_room'
        : outSectionType === 'breakdown' && (inSectionType === 'drop' || inSectionType === 'peak')
          ? 'dramatic_drop'
          : bpmDecision.relationship === 'half_time' || bpmDecision.relationship === 'double_time'
            ? 'intentional_surprise'
            : genresConflict && party.djLevel >= 3
              ? 'smooth_genre_shift'
              : outSectionType !== inSectionType && !outgoing.isElectronicDance && (incoming.isPercussionHeavy || incoming.isElectronicDance)
                ? 'introduce_new_groove'
                : 'preserve_dance_momentum';

  const djLevel = party.djLevel ?? (party as any).dj_level ?? 1;
  const recentTechs = party.recentTechniques ?? (party as any).recent_techniques ?? [];
  const recentUsed = (name: string) => recentTechs.slice(0, 2).includes(name);
  const hasSectionEvidence = (outgoing.sections?.length ?? 0) > 0 && (incoming.sections?.length ?? 0) > 0;
  const outBpmVal = outgoing.bpm ?? 120;
  const inBpmVal = incoming.bpm ?? 120;
  const isDisparateTempoAll = Math.abs(outBpmVal - inBpmVal) / Math.max(outBpmVal, inBpmVal, 1) > 0.08;

  let selectedTechnique: DjTechniqueId;
  if (!hasSectionEvidence) {
    rejectedAlternatives.push(
      { technique: 'phrase_long_blend', reason: 'Rejected: missing structural section/phrase evidence — refusing sustained blend blind to track phrasing.' },
      { technique: 'timed_bass_swap', reason: 'Rejected: missing structural section/phrase evidence — refusing multi-bar bass-swap blend without phrase boundaries.' }
    );
    if (djLevel >= 4 && (genresConflict || isDisparateTempoAll || keyCompat < 0.40) && !recentUsed('backspin_cut')) {
      reasons.push('Missing section/phrase structure — Level 4 crisp vinyl backspin cut.');
      selectedTechnique = 'backspin_cut';
    } else if (djLevel >= 3 && !moodRhythm.isPercussionHeavyDhol && Boolean(outgoing.bpm) && Boolean(incoming.bpm)) {
      reasons.push('Missing section/phrase structure — Level 3+ beat-free echo-out tail avoiding blind multi-bar blend.');
      selectedTechnique = 'echo_out_blend';
    } else {
      reasons.push('Missing section/phrase structure — enforcing safe quick cut instead of blind multi-bar blend.');
      selectedTechnique = 'safe_quick_cut';
    }
  } else if (bpmDecision.relationship === 'no_beatmatch') {
    rejectedAlternatives.push(
      { technique: 'phrase_long_blend', reason: 'Rejected: no reliable beatmatch/meter alignment for multi-bar blend.' },
      { technique: 'timed_bass_swap', reason: 'Rejected: requires beat-locked tempo match.' }
    );
    const outBpm = outgoing.bpm ?? 120;
    const inBpm = incoming.bpm ?? 120;
    const bpmDeltaRatio = Math.abs(outBpm - inBpm) / Math.max(outBpm, inBpm, 1);
    const isDisparateTempo = bpmDeltaRatio > 0.08;

    if (isDisparateTempo) {
      rejectedAlternatives.push({
        technique: 'eq3_handover',
        reason: 'Rejected: multi-bar EQ blend on disparate tempos (>8% delta) produces rhythmic clash / trainwreck.',
      });
    }

    if (djLevel >= 4 && (genresConflict || isDisparateTempo) && !recentUsed('backspin_cut')) {
      reasons.push('Level 4 dramatic genre/tempo shift without forced pitch stretch: vinyl backspin cut.');
      selectedTechnique = 'backspin_cut';
    } else if (
      djLevel >= 3 &&
      !moodRhythm.isPercussionHeavyDhol &&
      Boolean(outgoing.bpm) &&
      Boolean(incoming.bpm)
    ) {
      reasons.push('Beatmatch unavailable/unsuitable — Level 3+ beat-free echo-out tail into clean incoming drop.');
      selectedTechnique = 'echo_out_blend';
    } else if (djLevel === 2 && !isDisparateTempo && beatgridConfidence >= 0.50 && remainingSec >= 5.0 && !recentUsed('filter_sweep_drop')) {
      reasons.push('Level 2 filter sweep drop resolves cleanly into incoming track without tempo clash.');
      selectedTechnique = 'filter_sweep_drop';
    } else if ((djLevel === 1 || djLevel === 2) && !isDisparateTempo && beatgridConfidence >= 0.50 && (remainingSec >= 6.0 || outSectionType === 'outro' || inSectionType === 'intro')) {
      reasons.push('Phrase-aligned 2-deck EQ handover selected to transition cleanly between unbeatmatched / differing meter tracks.');
      selectedTechnique = 'eq3_handover';
    } else {
      reasons.push('Safe clean quick cut preserves rhythmic integrity when remaining runway is short, tempos are disparate (>8%), or beatgrid is unreliable.');
      selectedTechnique = 'safe_quick_cut';
    }
  } else if (bpmDecision.relationship === 'gradual_tempo_ramp') {
    rejectedAlternatives.push({
      technique: 'timed_bass_swap',
      reason: 'Rejected: BPM difference exceeds static pitch-lock limit; gradual ramp required.',
    });
    selectedTechnique = djLevel >= 4 ? 'tempo_ramp_bridge' : 'echo_out_blend';
  } else if (bpmDecision.relationship === 'three_quarter_bridge') {
    rejectedAlternatives.push({
      technique: 'phrase_long_blend',
      reason: 'Rejected: 3:4 bridge works best via echo-out/cut rather than sustained overlap.',
    });
    if (djLevel >= 3) {
      selectedTechnique = 'echo_out_blend';
    } else if (djLevel === 2) {
      selectedTechnique = 'filter_sweep_drop';
    } else {
      selectedTechnique = 'eq3_handover';
    }
  } else if (vocalClash || moodRhythm.preferShortCleanMix) {
    rejectedAlternatives.push({
      technique: 'phrase_long_blend',
      reason: vocalClash
        ? 'Rejected: long overlap would cause vocal-vs-vocal clash.'
        : 'Rejected: Indian dhol/garba percussion clarity degrades under long overlapping blends.',
    });
    if (djLevel === 1) selectedTechnique = 'eq3_handover';
    else if (djLevel === 2) {
      selectedTechnique = moodRhythm.isPercussionHeavyDhol && genresConflict
        ? 'safe_quick_cut'
        : !recentUsed('timed_bass_swap')
          ? 'timed_bass_swap'
          : 'filter_sweep_drop';
    } else if (djLevel === 3) selectedTechnique = 'echo_out_blend';
    else selectedTechnique = outSectionType === 'breakdown' || energyDelta >= 0.1 ? 'echo_freeze_drop' : 'echo_out_blend';
  } else {
    if (djLevel === 1) {
      rejectedAlternatives.push({
        technique: 'timed_bass_swap',
        reason: 'Rejected: Level 1 preserves classic 2-deck EQ/phrase mixing.',
      });
      selectedTechnique = bpmDecision.adjustmentPct <= 3.0 && keyCompat >= 0.75 ? 'phrase_long_blend' : 'eq3_handover';
    } else if (djLevel === 2) {
      rejectedAlternatives.push({
        technique: 'beat_roll_buildup',
        reason: 'Rejected: performance FX unlocked at Level 3+.',
      });
      selectedTechnique = keyCompat >= 0.80 && !recentUsed('timed_bass_swap')
        ? 'timed_bass_swap'
        : !recentUsed('filter_sweep_drop')
          ? 'filter_sweep_drop'
          : 'eq3_handover';
    } else if (djLevel === 3) {
      if ((outSectionType === 'breakdown' || energyDelta >= 0.08) && !recentUsed('beat_roll_buildup')) {
        selectedTechnique = 'beat_roll_buildup';
      } else if (moodRhythm.isElectronicClub && keyCompat >= 0.85 && !recentUsed('four_deck_layer')) {
        selectedTechnique = 'four_deck_layer';
      } else if (energyDelta <= -0.10) {
        selectedTechnique = 'echo_out_blend';
      } else if (!recentUsed('filtered_buildup_drop')) {
        selectedTechnique = 'filtered_buildup_drop';
      } else {
        selectedTechnique = 'beat_roll_buildup';
      }
    } else {
      if (keyCompat < 0.40) {
        rejectedAlternatives.push({
          technique: 'echo_freeze_drop',
          reason: 'Rejected: sustained echo wash across severe harmonic clash creates tonal dissonance.',
        });
        selectedTechnique = !recentUsed('backspin_cut') ? 'backspin_cut' : 'stutter_gate_drop';
      } else if (keyCompat >= 0.88 && inVocalAct <= 0.45 && !recentUsed('creative_mashup_layer')) {
        selectedTechnique = 'creative_mashup_layer';
      } else if ((outSectionType === 'breakdown' || energyDelta >= 0.08) && !recentUsed('stutter_gate_drop')) {
        selectedTechnique = 'stutter_gate_drop';
      } else if (!recentUsed('echo_freeze_drop')) {
        selectedTechnique = 'echo_freeze_drop';
      } else {
        selectedTechnique = 'four_deck_layer';
      }
    }
  }

  // Adaptive transition length in beats (4 | 8 | 16 | 32 | 64) -> seconds from real tempo!
  const refBpm = Math.max(60, Math.min(200, outLocalBpm || inLocalBpm || 124));
  const beatSec = 60 / refBpm;
  let rawBeats = 16;
  if (selectedTechnique === 'safe_quick_cut' || selectedTechnique === 'backspin_cut') rawBeats = 4;
  else if (
    selectedTechnique === 'stutter_gate_drop' ||
    selectedTechnique === 'beat_roll_buildup' ||
    selectedTechnique === 'echo_freeze_drop'
  ) {
    rawBeats = 8;
  } else if (selectedTechnique === 'echo_out_blend') {
    rawBeats = vocalClash || moodRhythm.preferShortCleanMix || keyCompat < 0.65 || !meterCompatible ? 8 : 16;
  } else if (
    selectedTechnique === 'eq3_handover' ||
    selectedTechnique === 'timed_bass_swap' ||
    selectedTechnique === 'filter_sweep_drop' ||
    selectedTechnique === 'filtered_buildup_drop' ||
    selectedTechnique === 'tempo_ramp_bridge'
  ) {
    rawBeats =
      moodRhythm.isCocktailLounge
        ? 32
        : moodRhythm.isBaraatDholProcession
          ? 8
          : vocalClash || (moodRhythm.isIndianVocalCentric && !moodRhythm.isShaadiRegal) || genresConflict || musicalPurpose === 'build_excitement'
            ? 8
            : moodRhythm.isElectronicClub && inVocalAct < 0.35 && musicalPurpose === 'preserve_dance_momentum'
              ? 32
              : 16;
  } else if (selectedTechnique === 'phrase_long_blend') {
    rawBeats =
      moodRhythm.isCocktailLounge
        ? 64
        : moodRhythm.isElectronicClub && outVocalAct < 0.3 && inVocalAct < 0.3 && keyCompat >= 0.85
          ? 64
          : vocalClash || (moodRhythm.isIndianVocalCentric && !moodRhythm.isShaadiRegal)
            ? 16
            : 32;
  } else if (selectedTechnique === 'four_deck_layer' || selectedTechnique === 'creative_mashup_layer') {
    rawBeats = moodRhythm.isElectronicClub && outVocalAct < 0.35 && inVocalAct < 0.35 ? 64 : 32;
  }

  // Enforce declared mood min/max transition beat bounds on non-cut overlapping blends
  const moodLimits = MOOD_TRANSITION_BEAT_LIMITS[(party.moodId || '').toLowerCase()];
  const isCutTechnique = selectedTechnique === 'safe_quick_cut' || selectedTechnique === 'backspin_cut' || selectedTechnique === 'filter_sweep_drop';
  if (moodLimits && !isCutTechnique) {
    const [minBeats, maxBeats] = moodLimits;
    const allowFloor = hasSectionEvidence && bpmDecision.relationship !== 'no_beatmatch' && !vocalClash && keyCompat >= 0.40;
    const floored = allowFloor ? Math.max(rawBeats, minBeats) : rawBeats;
    rawBeats = Math.min(floored, maxBeats);
  }

  // Guard against sustained harmonic dissonance on severe key clashes (e.g. tritone)
  if (keyCompat < 0.40 && rawBeats > 8) {
    reasons.push(`Severe harmonic clash (key compatibility ${keyCompat.toFixed(2)}) — capping transition overlap to 8 beats.`);
    rawBeats = 8;
  }

  // Technique-specific cue refinement:
  if (['safe_quick_cut', 'backspin_cut', 'filter_sweep_drop', 'stutter_gate_drop'].includes(selectedTechnique)) {
    if (inMainDropSec > 0) {
      inMixInSec = inMainDropSec;
      inSectionType = 'drop';
    } else if (inDialogueEndSec > 0) {
      inMixInSec = Math.max(inMixInSec, inDialogueEndSec);
    }
  } else if (selectedTechnique === 'echo_out_blend') {
    if (inHasTheatricalAlaap) {
      inMixInSec = inDialogueEndSec;
      inSectionType = 'alaap';
    } else if (inDialogueEndSec > 0) {
      inMixInSec = Math.max(inMixInSec, inDialogueEndSec);
    }
  }

  const incomingIsRomanticOrChill = Boolean(
    incoming.isAcousticBallad ||
    (incoming.genreTags ?? []).some((g) => ['romantic', 'ballad', 'acoustic', 'sufi', 'chill', 'ghazal', 'lofi'].includes(g.toLowerCase()))
  );
  const outgoingIsPartyOrPeak = !outgoing.isAcousticBallad && (
    Boolean(outgoing.isElectronicDance) ||
    Boolean(outgoing.isPercussionHeavy) ||
    outEnergy >= 0.65 ||
    ['chorus', 'peak', 'drop'].includes(outSectionType)
  );
  const balladTransitionNeeded = incomingIsRomanticOrChill && outgoingIsPartyOrPeak && remainingSec >= 4.0;
  if ((selectedTechnique === 'safe_quick_cut' && outEnergy >= 0.75 && energyDelta <= -0.22 && remainingSec >= 4.0) ||
    (selectedTechnique === 'safe_quick_cut' && balladTransitionNeeded)) {
    selectedTechnique = djLevel >= 3
      ? 'echo_out_blend'
      : djLevel === 2
        ? 'filter_sweep_drop'
        : 'eq3_handover';
    reasons.push(`Extreme energy/mood drop (party anthem → romantic/low-energy track) — upgrading hard cut to Level ${djLevel}-scoped ${selectedTechnique} into incoming intro.`);
  }
  if (balladTransitionNeeded && inMixInSec > 8.0) {
    inMixInSec = inLeadingSilenceSec;
    inSectionType = 'intro';
  }
  inMixInSec = Math.max(inMixInSec, inLeadingSilenceSec);

  const maxFitSec = Math.max(
    0.5,
    Math.min(
      Math.max(effectiveOutDurationSec - outMixOutSec, remainingSec * 0.5),
      remainingSec - 0.3,
      (incoming.durationSec - inMixInSec) * 0.45
    )
  );
  const allowedLengths = [64, 32, 16, 8, 4];
  const durationBeats = allowedLengths.find((b) => b <= rawBeats && b * beatSec <= maxFitSec) ?? 4;
  const durationBars = Math.max(1, Math.floor(durationBeats / Math.max(3, beatsPerBar)));
  const musicalDurationSec = Number((durationBeats * beatSec).toFixed(2));
  const rawCrossfadeSec =
    selectedTechnique === 'safe_quick_cut'
      ? Math.max(0.20, Math.min(0.28, beatSec * 0.48))
      : selectedTechnique === 'backspin_cut'
        ? Math.max(0.65, Math.min(1.35, beatSec * 2.0))
        : Math.max(0.5, Math.min(maxFitSec, musicalDurationSec));
  let audioCrossfadeSec = rawCrossfadeSec;
  if (bpmDecision.relationship === 'no_beatmatch') {
    const capSec = vocalClash || (outHasVocal && inHasVocal) ? 2.2 : 4.0;
    if (rawCrossfadeSec > capSec) {
      reasons.push(`NoBeatmatch wall-clock cap applied (${rawCrossfadeSec.toFixed(2)}s → ${capSec.toFixed(2)}s) to prevent tempo/vocal clash.`);
      audioCrossfadeSec = capSec;
    }
  } else if (vocalClash && selectedTechnique === 'echo_out_blend' && rawCrossfadeSec > 2.5) {
    reasons.push(`Vocal clash cap applied on echo_out_blend (${rawCrossfadeSec.toFixed(2)}s → 2.50s).`);
    audioCrossfadeSec = 2.5;
  }
  const durationSec = audioCrossfadeSec;

  // Snap scheduled execution time strictly inside [minEarliestExitSec, maxAllowedExec]
  const maxAllowedExec = Math.max(
    minEarliestExitSec,
    Math.min(hardMaxExitSec, Math.max(outgoing.currentPosSec, effectiveOutDurationSec - audioCrossfadeSec))
  );
  let scheduledExecutionSec = Math.max(
    minEarliestExitSec,
    Math.min(maxAllowedExec, outMixOutSec)
  );
  let beatAlignmentOffsetSec = 0;
  let snappedDownbeatBeforeCap = false;

  if ((downbeatConfidence >= 0.50 && beatgridConfidence >= 0.50) && outgoing.timingProfile?.downbeat_timestamps_ms?.length) {
    const targetMs = Math.round(scheduledExecutionSec * 1000);
    const futureDownbeats = outgoing.timingProfile.downbeat_timestamps_ms.filter((ms) => {
      const s = ms / 1000;
      return s >= Math.max(outgoing.currentPosSec, minEarliestExitSec - 0.5) && s <= maxAllowedExec;
    });
    if (futureDownbeats.length > 0) {
      let nearest = futureDownbeats[0];
      for (const ms of futureDownbeats) {
        if (Math.abs(ms - targetMs) < Math.abs(nearest - targetMs)) nearest = ms;
      }
      const snapped = nearest / 1000;
      if (Math.abs(snapped - scheduledExecutionSec) <= beatSec * 4.0 && snapped + audioCrossfadeSec <= effectiveOutDurationSec) {
        beatAlignmentOffsetSec = Number((snapped - scheduledExecutionSec).toFixed(3));
        scheduledExecutionSec = snapped;
        snappedDownbeatBeforeCap = true;
      }
    }
  }

  let finalDurationSec = audioCrossfadeSec;
  let finalDurationBeats = durationBeats;
  let finalDurationBars = durationBars;
  let finalTechnique = selectedTechnique;
  let finalBpmRel = bpmDecision.relationship;
  let finalIncomingRate = bpmDecision.incomingPlaybackRate;
  let finalOutgoingRate = bpmDecision.outgoingTargetRate;
  let finalAdjPct = bpmDecision.adjustmentPct;
  let finalDirection = bpmDecision.direction;

  const capTruncated = outgoing.durationSec > hardMaxExitSec + 4.0 && scheduledExecutionSec >= hardMaxExitSec - 8.0;
  const maxExposureEnforced = capTruncated || scheduledExecutionSec >= hardMaxExitSec - 1.5;
  const hasSafeBeatmixAtExit =
    finalBpmRel !== 'no_beatmatch' &&
    meterCompatible &&
    beatgridConfidence >= 0.65 &&
    (snappedDownbeatBeforeCap || foundPhraseExit);

  let selectedExitReason: string;
  if (maxExposureEnforced && !hasSafeBeatmixAtExit) {
    finalTechnique = 'safe_quick_cut';
    beatAlignmentOffsetSec = 0.0;
    finalDurationSec = Number(Math.max(0.25, Math.min(0.50, beatSec * 0.70)).toFixed(2));
    finalDurationBeats = 4;
    finalDurationBars = 1;
    finalBpmRel = 'no_beatmatch';
    finalIncomingRate = 1.0;
    finalOutgoingRate = 1.0;
    finalAdjPct = 0;
    finalDirection = 'none';
    selectedExitReason = 'hard_max_exposure_fallback';
    reasons.push(
      `Hard maximum exposure (${exposurePolicy.hardMaxExposureSec}s) reached without safe beatmix boundary — enforcing safe fallback cut.`
    );
  } else if (maxExposureEnforced) {
    selectedExitReason = 'hard_max_exposure_beatmix';
    reasons.push(`Enforced ${exposurePolicy.hardMaxExposureSec}s hard maximum exposure at aligned boundary (${scheduledExecutionSec.toFixed(2)}s).`);
  } else if (hookVerified) {
    const hookHeard = calculateCumulativeHookExposureSec(verifiedHooks, outCueInSec, scheduledExecutionSec);
    selectedExitReason =
      scheduledExecutionSec - outCueInSec >= exposurePolicy.targetWindowSec * 0.85 &&
        hookHeard >= exposurePolicy.minHookExposureSec
        ? 'phrase_after_hook_and_target'
        : 'phrase_after_verified_hook';
  } else {
    selectedExitReason = 'phrase_window_no_verified_hook';
  }
  const finalAudioCrossfadeSec = finalDurationSec;

  const midCarveDb = vocalClash || vocalHandoverType === 'competing_lead_vocals' || vocalHandoverType === 'rap_to_melodic' || outgoing.isAcousticBallad
    ? -12
    : vocalHandoverType === 'clean_instrumental'
      ? -3
      : outVocalAct >= 0.50 || (outgoing.vocalDensity ?? 0) >= 0.60
        ? -8
        : -4;

  const bassSwapFrac = ['filter_sweep_drop', 'filtered_buildup_drop', 'beat_roll_buildup', 'stutter_gate_drop'].includes(
    selectedTechnique
  )
    ? 0.86
    : selectedTechnique === 'echo_freeze_drop'
      ? 0.56
      : incoming.isPercussionHeavy
        ? 0.48
        : 0.50;

  const [incLowCutFrac, outLowCutFrac, finalMidCarveDb] = durationBeats >= 32
    ? [Math.max(bassSwapFrac, 0.48), Math.min(bassSwapFrac - 0.06, keyCompat < 0.50 ? 0.36 : 0.44), Math.min(midCarveDb, -6)]
    : selectedTechnique === 'safe_quick_cut'
      ? [0.45, 0.45, midCarveDb]
      : (() => {
        const strictOutCut = Math.max(0.30, bassSwapFrac - 0.06);
        const strictIncCut = Math.min(0.92, Math.max(strictOutCut + 0.02, bassSwapFrac - 0.02));
        return [
          strictIncCut,
          keyCompat < 0.50 ? Math.min(strictOutCut, 0.35) : vocalClash ? Math.min(strictOutCut, 0.40) : strictOutCut,
          midCarveDb,
        ];
      })();

  const lookaheadVocalDuckingSec = (inHasVocal || inSectionType === 'intro' || inFirstHookSec > 0)
    ? Math.max(0.40, Math.min(0.90, beatSec))
    : null;
  const lookaheadVocalDuckingDb = lookaheadVocalDuckingSec !== null ? -2.0 : null;

  const filterResonanceQ = (selectedTechnique === 'filter_sweep_drop' || selectedTechnique === 'filtered_buildup_drop')
    ? 1.414
    : 0.707;

  let tensionFillType: string | null = null;
  if (selectedTechnique === 'safe_quick_cut' || selectedTechnique === 'backspin_cut' || musicalPurpose === 'build_excitement') {
    if (moodRhythm.isPunjabiTashan || moodRhythm.isBaraatDholProcession || moodRhythm.isShaadiRegal) {
      tensionFillType = 'dhol_roll';
    } else if (moodRhythm.isSangeetChoreography || moodRhythm.isHaldiFolk) {
      tensionFillType = 'dholak_taan';
    } else if (moodRhythm.isHouseParty || moodRhythm.isCocktailLounge) {
      tensionFillType = 'shaker_sweep';
    } else {
      tensionFillType = 'white_noise_riser';
    }
  }

  const eqBassHandoverSchedule: EqBassHandoverSchedule = {
    incoming_low_cut_until_frac: incLowCutFrac,
    bass_swap_at_frac: bassSwapFrac,
    outgoing_low_cut_at_frac: outLowCutFrac,
    mid_carve_db: finalMidCarveDb,
    high_handover_frac: incoming.isPercussionHeavy ? 0.28 : 0.35,
    lookahead_vocal_ducking_sec: lookaheadVocalDuckingSec,
    lookahead_vocal_ducking_db: lookaheadVocalDuckingDb,
    filter_resonance_q: filterResonanceQ,
    tension_fill_type: tensionFillType,
  };

  reasons.push(
    `Exit ${outgoing.title} at ${scheduledExecutionSec.toFixed(1)}s (${outSectionType}) → Enter ${incoming.title} at ${inMixInSec.toFixed(1)}s (${inSectionType}) over ${durationBeats} beats (${durationBars} bars, ${musicalDurationSec.toFixed(1)}s) [crossfade: ${audioCrossfadeSec.toFixed(2)}s] via ${selectedTechnique}.`
  );

  const confidence = Number(
    Math.max(
      0.2,
      Math.min(
        0.98,
        beatgridConfidence * 0.45 +
        (meterCompatible ? 0.25 : 0.05) +
        (vocalClash ? 0.05 : 0.15) +
        keyCompat * 0.15
      )
    ).toFixed(2)
  );

  return {
    status: 'planned',
    outgoing_track_id: outgoing.trackId,
    outgoing_deck_id: outgoing.deckId,
    incoming_track_id: incoming.trackId,
    incoming_deck_id: incoming.deckId,
    outgoing_mix_out_sec: Number(scheduledExecutionSec.toFixed(2)),
    outgoing_phrase_boundary_sec: Number(outMixOutSec.toFixed(2)),
    incoming_mix_in_sec: Number(inMixInSec.toFixed(2)),
    incoming_phrase_boundary_sec: Number(inMixInSec.toFixed(2)),
    outgoing_section_type: outSectionType,
    incoming_section_type: inSectionType,
    current_bpm: outLocalBpm,
    incoming_bpm: inLocalBpm,
    target_bpm: bpmDecision.targetBpm,
    bpm_relationship: finalBpmRel,
    tempo_adjustment_pct: finalAdjPct,
    tempo_direction: finalDirection,
    incoming_playback_rate: finalIncomingRate,
    outgoing_target_rate: finalOutgoingRate,
    beat_alignment_offset_sec: beatAlignmentOffsetSec,
    meter_compatible: meterCompatible,
    meter_summary: meterSummary,
    beatgrid_confidence: beatgridConfidence,
    bpm_confidence: bpmConfidence,
    downbeat_confidence: downbeatConfidence,
    meter_confidence: meterConfidence,
    duration_beats: finalDurationBeats,
    duration_bars: finalDurationBars,
    duration_sec: finalAudioCrossfadeSec,
    audio_crossfade_sec: finalAudioCrossfadeSec,
    musical_duration_sec: musicalDurationSec,
    vocal_overlap_policy: vocalOverlapPolicy,
    energy_progression: energyProgression,
    musical_purpose: musicalPurpose,
    vocal_handover_type: vocalHandoverType,
    eq_bass_handover_schedule: eqBassHandoverSchedule,
    selected_technique: finalTechnique,
    scheduled_execution_sec: Number(scheduledExecutionSec.toFixed(2)),
    confidence,
    layered_deck_id:
      djLevel >= 3 && finalTechnique === 'four_deck_layer'
        ? 2
        : djLevel >= 4 && finalTechnique === 'creative_mashup_layer'
          ? 2
          : null,
    layered_role:
      djLevel >= 3 && finalTechnique === 'four_deck_layer'
        ? 'percussion_groove_layer'
        : djLevel >= 4 && finalTechnique === 'creative_mashup_layer'
          ? 'vocal_mashup_over_groove'
          : null,
    reasons,
    rejected_alternatives: rejectedAlternatives,
    rejection_reason: null,
    min_listening_sec: exposurePolicy.minListeningSec,
    min_hook_exposure_sec: exposurePolicy.minHookExposureSec,
    target_window_sec: exposurePolicy.targetWindowSec,
    max_exposure_sec: exposurePolicy.hardMaxExposureSec,
    hook_verified: hookVerified,
    selected_exit_reason: selectedExitReason,
    max_exposure_enforced: maxExposureEnforced,
  };
}

/**
 * Converts a persisted authoritative backend `PairwiseTransitionPlanRecord` directly into
 * a `TransitionDecisionPlan` without re-deriving cue points or techniques locally.
 */
export function convertBackendPairwisePlanToDecisionPlan(
  record: PairwiseTransitionPlanRecord,
  outgoingDeckId: number,
  incomingDeckId: number,
  outgoingDurationSec: number,
  incomingDurationSec: number
): TransitionDecisionPlan {
  const safeOutDur = Math.max(2.0, outgoingDurationSec || 180.0);
  const safeInDur = Math.max(2.0, incomingDurationSec || 180.0);
  const beatmixVerified = Boolean(
    record.beatmix_ready && record.status === 'verified' && record.is_safe_beatmix
  );
  const rawTechnique = beatmixVerified
    ? record.primary_technique
    : record.fallback_technique || record.primary_technique || 'safe_quick_cut';
  const selectedTechnique = (rawTechnique || 'safe_quick_cut') as DjTechniqueId;

  const rawOutCue =
    record.scheduled_execution_sec && record.scheduled_execution_sec > 0
      ? record.scheduled_execution_sec
      : record.from_cue_out_sec;
  const clampedOutSec = Number(
    Math.max(0.5, Math.min(safeOutDur - 0.5, rawOutCue)).toFixed(2)
  );
  const clampedInSec = Number(
    Math.max(0.0, Math.min(safeInDur - 2.0, record.to_cue_in_sec || 0.0)).toFixed(2)
  );
  const durSec = Number(
    Math.max(0.3, Math.min(Math.max(0.5, safeInDur - clampedInSec - 0.5), record.primary_duration_sec || 2.0)).toFixed(2)
  );

  let eqSchedule: EqBassHandoverSchedule = {
    incoming_low_cut_until_frac: 0.45,
    bass_swap_at_frac: 0.5,
    outgoing_low_cut_at_frac: 0.48,
    mid_carve_db: -6.0,
    high_handover_frac: 0.35,
  };
  if (record.eq_bass_handover_schedule_json) {
    try {
      const parsed = JSON.parse(record.eq_bass_handover_schedule_json);
      if (parsed && typeof parsed.bass_swap_at_frac === 'number') {
        eqSchedule = parsed;
      }
    } catch { }
  }

  let rejectedAlts: RejectedTechniqueAlternative[] = [];
  if (record.alternative_techniques_json) {
    try {
      const parsed = JSON.parse(record.alternative_techniques_json);
      if (Array.isArray(parsed)) {
        rejectedAlts = parsed.map((item) =>
          typeof item === 'string'
            ? { technique: item, reason: 'Alternative from authoritative backend plan' }
            : item
        );
      }
    } catch { }
  }

  return {
    plan_id: record.id,
    queue_revision: record.queue_revision ?? 1,
    from_audio_fingerprint: record.from_audio_fingerprint ?? '',
    to_audio_fingerprint: record.to_audio_fingerprint ?? '',
    from_analysis_version: record.from_analysis_version ?? 0,
    to_analysis_version: record.to_analysis_version ?? 0,
    beatmix_verified: beatmixVerified,
    fallback_ready: Boolean(record.fallback_ready),
    authoritative: true,
    fallback_technique: record.fallback_technique ?? 'safe_quick_cut',
    status: 'planned',
    outgoing_track_id: record.from_submission_id,
    outgoing_deck_id: outgoingDeckId,
    incoming_track_id: record.to_submission_id,
    incoming_deck_id: incomingDeckId,
    outgoing_mix_out_sec: clampedOutSec,
    outgoing_phrase_boundary_sec: Number(
      Math.max(0.5, Math.min(safeOutDur - 0.5, record.from_cue_out_sec)).toFixed(2)
    ),
    incoming_mix_in_sec: clampedInSec,
    incoming_phrase_boundary_sec: clampedInSec,
    outgoing_section_type: record.outgoing_section_type || 'phrase',
    incoming_section_type: record.incoming_section_type || 'intro',
    current_bpm: record.current_bpm ?? null,
    incoming_bpm: record.incoming_bpm ?? null,
    target_bpm: record.current_bpm ?? record.incoming_bpm ?? null,
    bpm_relationship: (beatmixVerified
      ? record.bpm_relationship || 'direct'
      : 'no_beatmatch') as BpmRelationshipType,
    tempo_adjustment_pct: Number(((1.0 - (record.incoming_playback_rate ?? 1.0)) * -100).toFixed(2)),
    tempo_direction:
      (record.incoming_playback_rate ?? 1.0) > 1.001
        ? 'up'
        : (record.incoming_playback_rate ?? 1.0) < 0.999
          ? 'down'
          : 'none',
    incoming_playback_rate: record.incoming_playback_rate ?? 1.0,
    outgoing_target_rate: record.outgoing_target_rate ?? 1.0,
    beat_alignment_offset_sec: record.beat_alignment_offset_sec ?? 0.0,
    meter_compatible: record.phrase_compatible,
    meter_summary: '4/4 → 4/4',
    beatgrid_confidence: record.beatgrid_confidence,
    bpm_confidence: record.tempo_compatibility,
    downbeat_confidence: record.downbeat_aligned ? Math.max(0.75, record.beatgrid_confidence) : 0.4,
    meter_confidence: record.phrase_compatible ? 0.8 : 0.4,
    duration_beats: record.duration_beats ?? 16,
    duration_bars: Math.max(1, Math.round((record.duration_beats ?? 16) / 4)),
    duration_sec: durSec,
    audio_crossfade_sec: durSec,
    musical_duration_sec: durSec,
    vocal_overlap_policy: record.vocal_overlap_policy || 'avoid_vocal_clash',
    energy_progression: record.energy_progression || 'sustain',
    musical_purpose: beatmixVerified ? 'preserve_dance_momentum' : 'safe_fallback_handover',
    vocal_handover_type: record.vocal_handover_type || 'clean_instrumental',
    eq_bass_handover_schedule: eqSchedule,
    selected_technique: selectedTechnique,
    scheduled_execution_sec: clampedOutSec,
    confidence: record.confidence,
    layered_deck_id: null,
    layered_role: null,
    reasons: [
      `Authoritative backend plan ${record.id} (rev=${record.queue_revision ?? 1}, status=${record.status}, beatmix_verified=${beatmixVerified}, exit_reason=${record.selected_exit_reason || 'n/a'})`,
    ],
    rejected_alternatives: rejectedAlts,
    rejection_reason: null,
    min_listening_sec: record.min_listening_sec ?? 12.0,
    min_hook_exposure_sec: record.min_hook_exposure_sec ?? 12.0,
    target_window_sec: record.target_window_sec ?? 135.0,
    max_exposure_sec: record.max_exposure_sec ?? 180.0,
    hook_verified: Boolean(record.hook_verified),
    selected_exit_reason: record.selected_exit_reason || (beatmixVerified ? 'authoritative_beatmix' : 'authoritative_fallback'),
    max_exposure_enforced: Boolean(record.max_exposure_enforced),
  };
}

/**
 * Musical Transition Timeline Scheduler (Section 7):
 * Plans ahead, waits for the exact outgoing musical boundary on `AudioContext.currentTime`,
 * replans cleanly when preparation is delayed past a beat boundary, and cancels safely if
 * the incoming deck fails or becomes unavailable.
 */
export class TransitionTimelineScheduler {
  private activePlan: TransitionDecisionPlan | null = null;
  private diagnosticHistory: TransitionDecisionPlan[] = [];

  public getActivePlan(): TransitionDecisionPlan | null {
    return this.activePlan;
  }

  public getDiagnosticLog(): TransitionDecisionPlan[] {
    return [...this.diagnosticHistory];
  }

  private recordDiagnostic(plan: TransitionDecisionPlan): void {
    this.diagnosticHistory.unshift({ ...plan });
    if (this.diagnosticHistory.length > 40) {
      this.diagnosticHistory.length = 40;
    }
  }

  public setAuthoritativePlan(plan: TransitionDecisionPlan): TransitionDecisionPlan {
    this.recordDiagnostic(plan);
    this.activePlan = plan.status === 'planned' ? plan : null;
    return plan;
  }

  public scheduleOrReplan(
    outgoing: TrackDecisionInput,
    incoming: TrackDecisionInput,
    party: PartyDecisionContext
  ): TransitionDecisionPlan {
    // PRODUCTION FALLBACK ONLY: reached when no valid authoritative (Rust) plan exists. Restricted to a safe quick cut;
    // full browser-side planning must never approve or execute a transition on its own.
    const plan = planDjTransition(outgoing, incoming, party, {
      emergencyReason: 'Emergency fallback: no valid authoritative (Rust) plan; restricted to a non-authoritative safe quick cut.',
    });
    this.recordDiagnostic(plan);
    if (plan.status === 'planned') {
      this.activePlan = plan;
    } else {
      this.activePlan = null;
    }
    return plan;
  }

  /**
   * Handles incoming track preparation delay and lookahead AudioContext clock scheduling.
   * Returns `'schedule_lookahead'` inside `[target - 0.65s, target - 0.05s)`, `'execute'` at or slightly past target,
   * or `'replan_needed'` if the scheduled boundary slipped by > 1.5s while enough runway remains.
   */
  public evaluateClockTick(
    outgoingPosSec: number,
    outgoingDurationSec: number,
    runtimeExposure?: {
      listeningSeconds?: number;
      hookExposureSec?: number;
      cueInSec?: number;
    }
  ): 'none' | 'wait' | 'schedule_lookahead' | 'execute' | 'replan_needed' {
    if (!this.activePlan || this.activePlan.status !== 'planned') return 'none';
    const target = this.activePlan.scheduled_execution_sec;
    const remaining = Math.max(0, outgoingDurationSec - outgoingPosSec);
    const cueInSec = runtimeExposure?.cueInSec ?? 0.0;
    const listeningSec =
      typeof runtimeExposure?.listeningSeconds === 'number'
        ? runtimeExposure.listeningSeconds
        : Math.max(0, outgoingPosSec - cueInSec);
    const hookExposureSec = runtimeExposure?.hookExposureSec ?? 0.0;

    const minListeningSec = Math.min(
      this.activePlan.min_listening_sec ?? 12.0,
      Math.max(4.0, outgoingDurationSec - 2.0)
    );
    const minHookSec = this.activePlan.min_hook_exposure_sec ?? 12.0;
    const maxExposureSec = this.activePlan.max_exposure_sec ?? 180.0;
    const hardMaxExit = Math.min(outgoingDurationSec, cueInSec + maxExposureSec);

    // 1. Minimum listening exposure guard (10-12s actual elapsed listening, never satisfied early by late cue-in!)
    if (listeningSec < minListeningSec && outgoingPosSec < hardMaxExit - 1.5) {
      return 'wait';
    }

    // 4. Hard maximum exposure ceiling (~180s): enforce transition / safe fallback if cap is reached
    if (listeningSec >= maxExposureSec - 1.2 || outgoingPosSec >= hardMaxExit - 0.65) {
      if (target <= outgoingPosSec + 1.0 && outgoingPosSec > target + 1.5 && remaining > 1.5) {
        return 'replan_needed';
      }
      return outgoingPosSec < hardMaxExit - 0.05 ? 'schedule_lookahead' : 'execute';
    }

    // 2. Meaningful verified hook guard: if verified hook markers exist and hook exposure hasn't finished yet,
    // wait safely until hook finishes or track approaches hardMaxExit / buffer end (never wait if !hook_verified).
    if (
      this.activePlan.hook_verified &&
      hookExposureSec < minHookSec &&
      outgoingPosSec >= target - 0.65 &&
      outgoingPosSec < hardMaxExit - 6.0 &&
      remaining > this.activePlan.duration_sec + 8.0 &&
      target <= outgoingPosSec + 1.5
    ) {
      return 'replan_needed';
    }

    // If preparation finished late and we already passed target by > 1.5s while plenty of track remains, replan!
    if (outgoingPosSec > target + 1.5 && remaining > this.activePlan.duration_sec + 4.0) {
      return 'replan_needed';
    }

    // Sample-accurate WebAudio lookahead window (0.65s prior to AudioContext cue time)
    if (outgoingPosSec >= target - 0.65 && outgoingPosSec < target - 0.05) {
      return 'schedule_lookahead';
    }

    // Immediate execution when already inside [-0.05s, +1.5s] window
    if (outgoingPosSec >= target - 0.05) {
      return 'execute';
    }

    return 'wait';
  }

  public degradeActivePlanToFallback(
    outgoingPosSec: number,
    outgoingDurationSec: number,
    reason: string
  ): TransitionDecisionPlan | null {
    if (!this.activePlan) return null;
    const safeRemaining = Math.max(0.5, outgoingDurationSec - outgoingPosSec - 0.3);
    const fallbackTech = (this.activePlan.fallback_technique || 'safe_quick_cut') as DjTechniqueId;
    const dur = Number(Math.min(Math.max(0.4, this.activePlan.duration_sec || 2.0), safeRemaining, 3.0).toFixed(2));
    const execAt = Number(Math.min(outgoingDurationSec - dur - 0.2, outgoingPosSec + 0.25).toFixed(2));
    const degraded: TransitionDecisionPlan = {
      ...this.activePlan,
      status: 'planned',
      beatmix_verified: false,
      bpm_relationship: 'no_beatmatch',
      incoming_playback_rate: 1.0,
      outgoing_target_rate: 1.0,
      selected_technique: fallbackTech,
      duration_sec: dur,
      scheduled_execution_sec: Math.max(outgoingPosSec, execAt),
      outgoing_mix_out_sec: Math.max(outgoingPosSec, execAt),
      musical_purpose: 'safe_fallback_handover',
      reasons: [...this.activePlan.reasons, `Degraded to safe fallback (${fallbackTech}): ${reason}`],
      selected_exit_reason:
        reason.toLowerCase().includes('maximum') || reason.toLowerCase().includes('cap')
          ? 'hard_max_exposure_fallback'
          : 'missed_boundary_fallback',
      max_exposure_enforced:
        Boolean(this.activePlan.max_exposure_enforced) ||
        reason.toLowerCase().includes('maximum') ||
        reason.toLowerCase().includes('cap'),
    };
    this.recordDiagnostic(degraded);
    this.activePlan = degraded;
    return degraded;
  }

  public markExecuted(): TransitionDecisionPlan | null {
    if (!this.activePlan) return null;
    const executed = { ...this.activePlan, status: 'executed' };
    this.recordDiagnostic(executed);
    this.activePlan = null;
    return executed;
  }

  public cancelActivePlan(reason: string): TransitionDecisionPlan | null {
    if (!this.activePlan) return null;
    const cancelled: TransitionDecisionPlan = {
      ...this.activePlan,
      status: 'cancelled',
      rejection_reason: reason,
      reasons: [...this.activePlan.reasons, `Cancelled: ${reason}`],
    };
    this.recordDiagnostic(cancelled);
    this.activePlan = null;
    return cancelled;
  }

  public shortenActivePlan(maxDurationSec: number, reason: string): TransitionDecisionPlan | null {
    if (!this.activePlan || this.activePlan.status !== 'planned') return null;
    if (this.activePlan.duration_sec <= maxDurationSec) return this.activePlan;
    const refBpm = this.activePlan.current_bpm || this.activePlan.incoming_bpm || 124;
    const beatSec = 60 / Math.max(60, refBpm);
    const shorterBeats = [32, 16, 8, 4].find((b) => b * beatSec <= maxDurationSec) ?? 4;
    const newDurSec = Number(Math.max(0.4, Math.min(maxDurationSec, shorterBeats * beatSec)).toFixed(2));
    this.activePlan = {
      ...this.activePlan,
      duration_beats: shorterBeats,
      duration_bars: Math.max(1, Math.floor(shorterBeats / 4)),
      duration_sec: newDurSec,
      reasons: [...this.activePlan.reasons, `Shortened transition to ${shorterBeats} beats (${newDurSec}s): ${reason}`],
    };
    this.recordDiagnostic(this.activePlan);
    return this.activePlan;
  }
}
