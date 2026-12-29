import { describe, expect, it } from 'vitest';
import {
  planDjTransition,
  TransitionTimelineScheduler,
  type PartyDecisionContext,
  type TrackDecisionInput,
} from './TransitionDecisionEngine';

/** Trusted, deterministic timing evidence: constant tempo, long, clean 4/4 grid. */
function trustedProfile(bpm: number, durationSec: number) {
  const beatMs = 60000 / bpm;
  const beats: number[] = [];
  for (let t = 0; t < durationSec * 1000; t += beatMs) beats.push(Math.round(t));
  return {
    average_bpm: bpm,
    beatgrid_confidence: 0.95,
    bpm_confidence: 0.95,
    downbeat_confidence: 0.95,
    downbeat_offset_ms: 0,
    is_variable_tempo: false,
    tempo_drift_bpm: 0.05,
    meter: { beats_per_bar: 4, meter_label: '4/4', confidence: 0.95 },
    tempo_map: [],
    beat_timestamps_ms: beats,
    downbeat_timestamps_ms: beats.filter((_, i) => i % 4 === 0),
  };
}

function track(id: string, bpm: number, posSec: number, durationSec = 300): TrackDecisionInput {
  return {
    trackId: id, deckId: 0, title: id, artist: 'A', durationSec, currentPosSec: posSec, bpm, camelotKey: '8A',
    overallEnergy: 0.7, genreTags: ['house'], timingProfile: trustedProfile(bpm, durationSec) as never,
  } as TrackDecisionInput;
}

const party: PartyDecisionContext = { djLevel: 3, moodId: 'house_party', targetEnergy: 0.7, recentTechniques: [] };

describe('browser planner is restricted to an emergency, non-authoritative safe cut', () => {
  it('sanity: the full planner (diagnostics/preview only) does plan something richer for strong evidence', () => {
    const plan = planDjTransition(track('out', 124, 100), track('in', 124, 0), party);
    expect(plan.status).toBe('planned');
    expect(plan.selected_technique).not.toBe('safe_quick_cut'); // proves the restriction below is what forces the safe cut
  });

  it('scheduleOrReplan (the only production caller) NEVER returns an analysis-driven plan, even with trusted evidence', () => {
    const plan = new TransitionTimelineScheduler().scheduleOrReplan(track('out', 124, 100), track('in', 124, 0), party);
    expect(plan.selected_technique).toBe('safe_quick_cut');
    expect(plan.authoritative).toBe(false);
    expect(plan.status).toBe('planned'); // executable, so playback never dead-airs...
    expect(plan.bpm_relationship).toBe('no_beatmatch'); // ...but it is never a beatmix
    expect(plan.duration_sec).toBeLessThanOrEqual(0.5);
    expect(plan.reasons[0]).toMatch(/Emergency fallback/);
  });

  it('schedules the emergency cut near the END of the outgoing track, not immediately', () => {
    const plan = new TransitionTimelineScheduler().scheduleOrReplan(track('out', 124, 100, 300), track('in', 124, 0), party);
    expect(plan.scheduled_execution_sec).toBeGreaterThanOrEqual(300 - 3.0);
  });

  it('cuts immediately when almost no runway remains', () => {
    const plan = new TransitionTimelineScheduler().scheduleOrReplan(track('out', 124, 299, 300), track('in', 124, 0), party);
    expect(plan.selected_technique).toBe('safe_quick_cut');
    expect(plan.scheduled_execution_sec).toBeCloseTo(299, 1);
  });

  it.each([1, 2, 3, 4] as const)('is restricted at every DJ level (level %i)', (djLevel) => {
    const plan = new TransitionTimelineScheduler().scheduleOrReplan(track('o', 124, 100), track('i', 124, 0), { ...party, djLevel });
    expect(plan.selected_technique).toBe('safe_quick_cut');
    expect(plan.authoritative).toBe(false);
  });

  it('missing timingProfile caps confidence and refuses forced beatmatch in browser planner mirror', () => {
    const unverifiedOut: TrackDecisionInput = {
      trackId: 'out_no_tp', deckId: 0, title: 'Out', artist: 'A', durationSec: 200,
      currentPosSec: 0, bpm: 124, camelotKey: '8A', overallEnergy: 0.7, genreTags: ['house'],
      timingProfile: null,
    };
    const plan = planDjTransition(unverifiedOut, track('in', 124, 0, 200), { ...party, djLevel: 2 });
    expect(plan.beatgrid_confidence).toBeLessThanOrEqual(0.35);
    expect(plan.bpm_confidence).toBeLessThanOrEqual(0.40);
    expect(plan.downbeat_confidence).toBeLessThanOrEqual(0.25);
    expect(plan.bpm_relationship).toBe('no_beatmatch');
    expect(plan.selected_technique).toBe('safe_quick_cut');
  });

  it('missing BPM refuses tempo-synced echo_out_blend even at Level 3', () => {
    const noBpmOut: TrackDecisionInput = {
      trackId: 'out_no_bpm', deckId: 0, title: 'Out', artist: 'A', durationSec: 200,
      currentPosSec: 0, bpm: null, camelotKey: '8A', overallEnergy: 0.7, genreTags: ['house'],
      timingProfile: null,
    };
    const plan = planDjTransition(noBpmOut, track('in', 124, 0, 200), { ...party, djLevel: 3 });
    expect(plan.beatgrid_confidence).toBeLessThanOrEqual(0.15);
    expect(plan.bpm_relationship).toBe('no_beatmatch');
    expect(plan.selected_technique).toBe('safe_quick_cut');
  });

  it('downbeat snap requires both downbeat_confidence and beatgrid_confidence >= 0.50', () => {
    const lowBg = trustedProfile(120, 200);
    lowBg.beatgrid_confidence = 0.25;
    lowBg.downbeat_confidence = 0.96;
    lowBg.downbeat_timestamps_ms = Array.from({ length: 100 }, (_, i) => i * 2000 + 600);
    const outLowBg: TrackDecisionInput = {
      ...track('out_low_bg', 120, 0, 200),
      timingProfile: lowBg as never,
    };
    const pLowBg = planDjTransition(outLowBg, track('in', 120, 0, 200), { ...party, djLevel: 2 });
    expect(pLowBg.beat_alignment_offset_sec).toBe(0);

    const lowDb = trustedProfile(120, 200);
    lowDb.beatgrid_confidence = 0.83;
    lowDb.downbeat_confidence = 0.45;
    lowDb.downbeat_timestamps_ms = Array.from({ length: 100 }, (_, i) => i * 2000 + 600);
    const outLowDb: TrackDecisionInput = {
      ...track('out_low_db', 120, 0, 200),
      timingProfile: lowDb as never,
    };
    const pLowDb = planDjTransition(outLowDb, track('in', 120, 0, 200), { ...party, djLevel: 2 });
    expect(pLowDb.beat_alignment_offset_sec).toBe(0);
  });

  it('trims silence bounds, caps NoBeatmatch half-time blends <= 4s, and enforces non-overlapping bass swap', () => {
    const outTp = trustedProfile(134.8, 176) as any;
    outTp.trailing_silence_ms = 8000;
    const inTp = trustedProfile(138.0, 200) as any;
    inTp.leading_silence_ms = 3000;
    const pSil = planDjTransition(
      { ...track('mercy', 134.8, 0, 176), timingProfile: outTp },
      { ...track('koh', 138.0, 0, 200), timingProfile: inTp },
      { ...party, djLevel: 1 }
    );
    expect(pSil.outgoing_mix_out_sec).toBeLessThanOrEqual(168.0);
    expect(pSil.incoming_mix_in_sec).toBeGreaterThanOrEqual(3.0);
    expect(pSil.eq_bass_handover_schedule.outgoing_low_cut_at_frac).toBeLessThanOrEqual(
      pSil.eq_bass_handover_schedule.incoming_low_cut_until_frac
    );

    const pHt = planDjTransition(
      track('desi', 68.2, 0, 300),
      track('rick', 113.4, 0, 213),
      { ...party, djLevel: 3, moodId: 'cocktail_night' }
    );
    expect(pHt.bpm_relationship).toBe('no_beatmatch');
    expect(pHt.duration_sec).toBeLessThanOrEqual(4.0);
  });

  it('caps Stage 2+ predicted tier confidence <= 0.44 and bounds Level 1 ballad drop to eq3_handover', () => {
    const predTp = trustedProfile(124, 200) as any;
    predTp.beatgrid_validation_tier = 'predicted';
    predTp.beatgrid_confidence = 0.72;
    predTp.predicted_beatgrid_ms = [0, 484, 968, 1452];
    predTp.onset_agreement_score = 0.30;

    const predTrack: TrackDecisionInput = {
      ...track('pred_ts', 124, 0, 200),
      timingProfile: predTp,
    };
    const pPred = planDjTransition(predTrack, track('val_ts', 124, 0, 200), party);
    expect(pPred.beatgrid_confidence).toBeLessThanOrEqual(0.44);
    expect(pPred.bpm_relationship).toBe('no_beatmatch');

    const partyTrack: TrackDecisionInput = {
      ...track('party_ts', 124, 0, 200),
      sections: [
        { section_type: 'chorus', start_ms: 110000, end_ms: 140000, vocal_activity: 0.7, energy_level: 0.85, confidence: 0.85 } as any,
      ],
    };
    const ballad: TrackDecisionInput = {
      ...track('bal_ts', 88, 0, 240),
      overallEnergy: 0.38,
      isAcousticBallad: true,
      genreTags: ['romantic'],
      sections: [
        { section_type: 'intro', start_ms: 0, end_ms: 30000, vocal_activity: 0.25, energy_level: 0.38, confidence: 0.85 } as any,
      ],
    };
    const pL1 = planDjTransition(partyTrack, ballad, { ...party, djLevel: 1 });
    expect(pL1.selected_technique).toBe('eq3_handover');
  });

  it('refuses multi-bar beatmix blends without section evidence and enforces mood beat limits in browser planner mirror', () => {
    const pNoSecL2 = planDjTransition(track('ns1', 124, 100, 200), track('ns2', 124, 0, 200), { ...party, djLevel: 2 });
    expect(['safe_quick_cut', 'backspin_cut', 'echo_out_blend']).toContain(pNoSecL2.selected_technique);

    const pNoSecL3 = planDjTransition(track('ns3', 124, 100, 200), track('ns4', 124, 0, 200), { ...party, djLevel: 3 });
    expect(['safe_quick_cut', 'backspin_cut', 'echo_out_blend']).toContain(pNoSecL3.selected_technique);

    const secOut: TrackDecisionInput = {
      ...track('sec_out', 124, 100, 200),
      genreTags: ['house'],
      sections: [
        { section_type: 'groove', start_ms: 0, end_ms: 140000, vocal_activity: 0.2, energy_level: 0.7, confidence: 0.9 } as any,
      ],
    };
    const secIn: TrackDecisionInput = {
      ...track('sec_in', 126, 0, 240),
      genreTags: ['house'],
      sections: [
        { section_type: 'intro', start_ms: 0, end_ms: 48000, vocal_activity: 0.15, energy_level: 0.65, confidence: 0.9 } as any,
      ],
    };

    const pCocktail = planDjTransition(secOut, secIn, { ...party, djLevel: 2, moodId: 'cocktail_night' });
    expect(pCocktail.duration_beats).toBeGreaterThanOrEqual(32);
    expect(pCocktail.duration_beats).toBeLessThanOrEqual(64);

    const pBaraat = planDjTransition(secOut, secIn, { ...party, djLevel: 3, moodId: 'baraat' });
    expect(pBaraat.duration_beats).toBeLessThanOrEqual(8);
  });
});
