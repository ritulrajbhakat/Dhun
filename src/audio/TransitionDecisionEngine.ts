// DHUN Dedicated DJ Transition Decision Engine & Timeline Scheduler
//
// Strictly separates musical transition PLANNING (WHEN, WHERE, HOW, HOW LONG, WHICH BPM relationship)
// from DSP EXECUTION (`WebAudioEngine.ts`). Zero AI dependencies — 100% deterministic musical rules.

import {
  BpmRelationshipType,
  DjLevel,
  DjTechniqueId,
  EqBassHandoverSchedule,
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
}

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
export function planDjTransition(
  outgoing: TrackDecisionInput,
  incoming: TrackDecisionInput,
  party: PartyDecisionContext
): TransitionDecisionPlan {
  const policy = party.tempoPolicy || createTempoPolicyForLevel(party.djLevel);
  const remainingSec = Math.max(0, outgoing.durationSec - outgoing.currentPosSec);
  const reasons: string[] = [];
  const rejectedAlternatives: RejectedTechniqueAlternative[] = [];

  const outConf = outgoing.timingProfile?.beatgrid_confidence ?? (outgoing.bpm ? 0.85 : 0.40);
  const inConf = incoming.timingProfile?.beatgrid_confidence ?? (incoming.bpm ? 0.85 : 0.40);
  const beatgridConfidence = Number(Math.min(outConf, inConf).toFixed(2));

  const outBpmConf = outgoing.timingProfile?.bpm_confidence ?? (outgoing.bpm ? 0.90 : 0.45);
  const inBpmConf = incoming.timingProfile?.bpm_confidence ?? (incoming.bpm ? 0.90 : 0.45);
  const bpmConfidence = Number(Math.min(outBpmConf, inBpmConf).toFixed(2));

  const downbeatConfidence = outgoing.timingProfile?.downbeat_confidence ?? 0.80;

  const outMeter = outgoing.timingProfile?.meter || { beats_per_bar: 4, meter_label: '4/4', confidence: 0.60 };
  const inMeter = incoming.timingProfile?.meter || { beats_per_bar: 4, meter_label: '4/4', confidence: 0.60 };
  const meterConfidence = Number(Math.min(outMeter.confidence ?? 0.60, inMeter.confidence ?? 0.60).toFixed(2));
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
  if (remainingSec < 1.2) {
    return {
      status: 'rejected',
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
      scheduled_execution_sec: outgoing.currentPosSec,
      confidence: 0.2,
      reasons: ['Insufficient remaining playback time (< 1.2s) for a musical transition.'],
      rejected_alternatives: [],
      rejection_reason: 'Insufficient remaining playback time (< 1.2s).',
    };
  }

  const outGenres = outgoing.genreTags || [];
  const inGenres = incoming.genreTags || [];
  const moodRhythm = classifyMoodRhythm(party.moodId, outGenres, inGenres);
  const genresConflict =
    outGenres.length > 0 &&
    inGenres.length > 0 &&
    !outGenres.some((og) => inGenres.some((ig) => og.toLowerCase() === ig.toLowerCase()));

  // Enforce meaningful listening exposure: outgoing track must play for at least ~10-15s before mix-out
  const minListeningExposure = Math.max(
    10.0,
    Math.min(
      12.0,
      outgoing.durationSec > 20.0 ? outgoing.durationSec - 8.0 : outgoing.durationSec * 0.5
    )
  );
  const minEarliestExitSec = Math.min(
    Math.max(outgoing.currentPosSec + minListeningExposure, (outgoing.cueInSec ?? 0) + minListeningExposure),
    Math.max(1.0, outgoing.durationSec - 3.0)
  );

  // Select outgoing exit phrase boundary (protecting build-ups, hooks & meaningful exposure!)
  const outSections = outgoing.sections || [];
  const upcomingOut = outSections.filter((s) => s.end_ms / 1000 > minEarliestExitSec + 1.0);
  const activeOut = outSections.find(
    (s) => outgoing.currentPosSec >= s.start_ms / 1000 && outgoing.currentPosSec < s.end_ms / 1000
  );
  const protectingBuild = Boolean(activeOut && activeOut.section_type === 'build' && (activeOut.confidence ?? 0) >= 0.55);

  let outMixOutSec = Math.max(minEarliestExitSec, outgoing.durationSec - 8.0);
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
      const en = Math.min(outgoing.durationSec, endMs / 1000);
      if (sType === 'build') {
        const nextSec = upcomingOut[i + 1] as any;
        const nextType = nextSec ? (nextSec.section_type || nextSec.sectionType) : null;
        if (nextType && ['drop', 'peak', 'chorus'].includes(nextType)) {
          continue; // Never cut a build-up right before its drop/payoff!
        }
      }
      let sc = 0;
      let exitPt = Math.max(minEarliestExitSec, st);
      switch (sType) {
        case 'outro':
          sc += 5.0;
          exitPt = Math.max(minEarliestExitSec, st);
          break;
        case 'breakdown':
          sc += 4.2;
          exitPt = Math.max(minEarliestExitSec, st);
          break;
        case 'instrumental':
        case 'groove':
          sc += 3.8;
          exitPt = Math.max(minEarliestExitSec, st);
          break;
        case 'chorus':
        case 'peak':
          sc += 3.4;
          exitPt = Math.max(minEarliestExitSec, Math.max(st, en - 8.0));
          break;
        case 'drop':
          sc += 2.6;
          exitPt = Math.max(minEarliestExitSec, Math.max(st, en - 4.0));
          break;
        case 'verse':
          sc += 2.2;
          exitPt = Math.max(minEarliestExitSec, Math.min(en, outgoing.durationSec - 4.0));
          break;
        default:
          sc += 1.5;
          exitPt = Math.max(minEarliestExitSec, st);
      }
      if (outgoing.durationSec - exitPt < 2.0) sc -= 2.5;
      const vocalAct = sec.vocal_activity ?? sec.vocalActivity ?? 0.45;
      if (vocalAct < 0.40) sc += 0.8;
      if (!best || sc > best.sc) best = { sec, exitPt, sc, sType, vocalAct, energyLevel: sec.energy_level ?? sec.energyLevel ?? 0.7 };
    }
    if (best) {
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

  if (inSections.length > 0) {
    let bestIn: { sec: TrackSectionMarker; sc: number; sType: string; vocalAct: number; energyLevel: number } | null = null;
    for (const raw of inSections) {
      const sec = raw as any;
      const sType = sec.section_type || sec.sectionType || 'intro';
      const startMs = sec.start_ms ?? sec.startMs ?? 0;
      const st = Math.max(0, startMs / 1000);
      if (incoming.durationSec - st < 12.0 || sType === 'outro') continue;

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

  let selectedTechnique: DjTechniqueId;
  if (bpmDecision.relationship === 'no_beatmatch') {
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
    } else if (djLevel >= 3 && !moodRhythm.isPercussionHeavyDhol) {
      reasons.push('Beatmatch unavailable/unsuitable — Level 3+ beat-free echo-out tail into clean incoming drop.');
      selectedTechnique = 'echo_out_blend';
    } else if (djLevel === 2 && beatgridConfidence >= 0.50 && remainingSec >= 5.0 && !recentUsed('filter_sweep_drop')) {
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
      if (keyCompat >= 0.88 && inVocalAct <= 0.45 && !recentUsed('creative_mashup_layer')) {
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

  const maxFitSec = Math.max(
    0.5,
    Math.min(
      Math.max(outgoing.durationSec - outMixOutSec, remainingSec * 0.5),
      remainingSec - 0.3,
      (incoming.durationSec - inMixInSec) * 0.45
    )
  );
  const allowedLengths = [64, 32, 16, 8, 4];
  const durationBeats = allowedLengths.find((b) => b <= rawBeats && b * beatSec <= maxFitSec) ?? 4;
  const durationBars = Math.max(1, Math.floor(durationBeats / Math.max(3, beatsPerBar)));
  const musicalDurationSec = Number((durationBeats * beatSec).toFixed(2));
  const audioCrossfadeSec =
    selectedTechnique === 'safe_quick_cut'
      ? Math.max(0.25, Math.min(0.50, beatSec * 0.70))
      : selectedTechnique === 'backspin_cut'
        ? Math.max(0.65, Math.min(1.35, beatSec * 2.0))
        : Math.max(0.5, Math.min(maxFitSec, musicalDurationSec));
  const durationSec = audioCrossfadeSec;

  // Snap scheduled execution time to nearest outgoing downbeat when beatgrid or downbeat is confident
  // Enforcing meaningful listening exposure (> 10-15s) so the track never cuts out prematurely!
  let scheduledExecutionSec = Math.max(
    minEarliestExitSec,
    Math.min(
      Math.max(outgoing.currentPosSec, outgoing.durationSec - durationSec),
      outMixOutSec
    )
  );
  let beatAlignmentOffsetSec = 0;

  if ((downbeatConfidence >= 0.50 || beatgridConfidence >= 0.50) && outgoing.timingProfile?.downbeat_timestamps_ms?.length) {
    const targetMs = Math.round(scheduledExecutionSec * 1000);
    const futureDownbeats = outgoing.timingProfile.downbeat_timestamps_ms.filter(
      (ms) => ms / 1000 >= Math.max(outgoing.currentPosSec, minEarliestExitSec - 1.0)
    );
    if (futureDownbeats.length > 0) {
      let nearest = futureDownbeats[0];
      for (const ms of futureDownbeats) {
        if (Math.abs(ms - targetMs) < Math.abs(nearest - targetMs)) nearest = ms;
      }
      const snapped = nearest / 1000;
      if (Math.abs(snapped - scheduledExecutionSec) <= beatSec * 4.0 && snapped + durationSec <= outgoing.durationSec) {
        beatAlignmentOffsetSec = Number((snapped - scheduledExecutionSec).toFixed(3));
        scheduledExecutionSec = snapped;
      }
    }
  }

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
    ? [0.50, 0.48, Math.min(midCarveDb, -6)]
    : selectedTechnique === 'safe_quick_cut'
    ? [0, 0.50, midCarveDb]
    : [
        incoming.isPercussionHeavy ? 0.44 : 0.48,
        vocalClash ? 0.40 : incoming.isElectronicDance ? 0.46 : 0.50,
        midCarveDb,
      ];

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
    bpm_relationship: bpmDecision.relationship,
    tempo_adjustment_pct: bpmDecision.adjustmentPct,
    tempo_direction: bpmDecision.direction,
    incoming_playback_rate: bpmDecision.incomingPlaybackRate,
    outgoing_target_rate: bpmDecision.outgoingTargetRate,
    beat_alignment_offset_sec: beatAlignmentOffsetSec,
    meter_compatible: meterCompatible,
    meter_summary: meterSummary,
    beatgrid_confidence: beatgridConfidence,
    bpm_confidence: bpmConfidence,
    downbeat_confidence: downbeatConfidence,
    meter_confidence: meterConfidence,
    duration_beats: durationBeats,
    duration_bars: durationBars,
    duration_sec: durationSec,
    audio_crossfade_sec: audioCrossfadeSec,
    musical_duration_sec: musicalDurationSec,
    vocal_overlap_policy: vocalOverlapPolicy,
    energy_progression: energyProgression,
    musical_purpose: musicalPurpose,
    vocal_handover_type: vocalHandoverType,
    eq_bass_handover_schedule: eqBassHandoverSchedule,
    selected_technique: selectedTechnique,
    scheduled_execution_sec: Number(scheduledExecutionSec.toFixed(2)),
    confidence,
    layered_deck_id:
      djLevel >= 3 && selectedTechnique === 'four_deck_layer'
        ? 2
        : djLevel >= 4 && selectedTechnique === 'creative_mashup_layer'
        ? 2
        : null,
    layered_role:
      djLevel >= 3 && selectedTechnique === 'four_deck_layer'
        ? 'percussion_groove_layer'
        : djLevel >= 4 && selectedTechnique === 'creative_mashup_layer'
        ? 'vocal_mashup_over_groove'
        : null,
    reasons,
    rejected_alternatives: rejectedAlternatives,
    rejection_reason: null,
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

  public scheduleOrReplan(
    outgoing: TrackDecisionInput,
    incoming: TrackDecisionInput,
    party: PartyDecisionContext
  ): TransitionDecisionPlan {
    const plan = planDjTransition(outgoing, incoming, party);
    this.recordDiagnostic(plan);
    if (plan.status === 'planned') {
      this.activePlan = plan;
    } else {
      this.activePlan = null;
    }
    return plan;
  }

  /**
   * Handles incoming track preparation delay: if the originally scheduled boundary was missed
   * by more than 1.5 seconds, replans to the next valid outgoing musical boundary instead of
   * forcing an off-phrase cut!
   */
  public evaluateClockTick(
    outgoingPosSec: number,
    outgoingDurationSec: number
  ): 'none' | 'wait' | 'execute' | 'replan_needed' {
    if (!this.activePlan || this.activePlan.status !== 'planned') return 'none';
    const target = this.activePlan.scheduled_execution_sec;
    const remaining = Math.max(0, outgoingDurationSec - outgoingPosSec);

    // Meaningful exposure policy: never cut away before at least 10s of listening exposure
    // unless the entire track duration is shorter than 12s.
    if (outgoingPosSec < Math.min(10.0, outgoingDurationSec - 2.0)) {
      return 'wait';
    }

    // If preparation finished late and we already passed target by > 1.5s while plenty of track remains, replan!
    if (outgoingPosSec > target + 1.5 && remaining > this.activePlan.duration_sec + 4.0) {
      return 'replan_needed';
    }

    // Trigger cleanly right at the scheduled beat/phrase boundary (within 0.2s lookahead)
    if (outgoingPosSec >= target - 0.15) {
      return 'execute';
    }

    return 'wait';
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
