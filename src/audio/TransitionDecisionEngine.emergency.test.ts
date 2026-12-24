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
});
