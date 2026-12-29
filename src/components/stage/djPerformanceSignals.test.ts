import { describe, expect, it } from 'vitest';
import {
  computeBeatPhase,
  deriveDjPerformanceSnapshot,
  formatFriendlyTechnique,
  resolveStageMotionProfile,
} from './djPerformanceSignals';
import type { DeckDspTelemetry, WebAudioDeckStatus } from '../../audio/WebAudioEngine';

function makeDeckSnap(overrides: Partial<WebAudioDeckStatus> = {}): WebAudioDeckStatus {
  return {
    deckId: 0,
    submissionId: 'sub_1',
    title: 'Demo Song',
    artist: 'Artist',
    isLoaded: true,
    isPlaying: true,
    isPaused: false,
    positionSec: 12.0,
    durationSec: 180.0,
    bpm: 128,
    camelotKey: '7A',
    sectionLabel: 'groove',
    cueInSec: 0,
    cueOutSec: 170,
    ...overrides,
  };
}

function makeTelemetry(overrides: Partial<DeckDspTelemetry> = {}): DeckDspTelemetry {
  return {
    deckId: 0,
    isLoaded: true,
    isPlaying: true,
    isPaused: false,
    transitionTriggered: false,
    positionSec: 12,
    durationSec: 180,
    playbackRate: 1,
    channelGain: 1,
    crossfadeGain: 1,
    eqLowDb: 0,
    eqMidDb: 0,
    eqHighDb: 0,
    filterType: 'allpass',
    filterFreqHz: 1000,
    filterQ: 1.8,
    gateGain: 1,
    echoSend: 0,
    echoFeedback: 0,
    echoDelaySec: 0.375,
    rmsGainFactor: 1,
    ...overrides,
  };
}

describe('djPerformanceSignals real-event stage mapping', () => {
  it('returns calm paused/idle pose when audio is paused or suspended (never fakes active dancing)', () => {
    const paused = deriveDjPerformanceSnapshot({
      isPartyLive: true,
      audioContextState: 'running',
      autoDjPlaybackState: 'playing',
      deckSnapshots: [makeDeckSnap({ isPlaying: false, isPaused: true })],
      deckATel: makeTelemetry({ isPlaying: false, isPaused: true, crossfadeGain: 0 }),
      deckBTel: null,
      activeSubmission: null,
      preparedSubmission: null,
      moodBpm: 128,
      moodEnergy: 0.8,
      masterRms: 0.3,
    });
    expect(paused.mode).toBe('paused');
    expect(paused.isPlaying).toBe(false);
    expect(paused.deckASpinning).toBe(false);
    expect(paused.masterRms).toBe(0);

    const suspended = deriveDjPerformanceSnapshot({
      isPartyLive: true,
      audioContextState: 'suspended',
      autoDjPlaybackState: 'standby',
      deckSnapshots: [makeDeckSnap({ isPlaying: false })],
      deckATel: null,
      deckBTel: null,
      activeSubmission: null,
      preparedSubmission: null,
      moodBpm: 128,
      moodEnergy: 0.8,
      masterRms: 0,
    });
    expect(suspended.mode).toBe('paused');
    expect(suspended.activityLabel).toMatch(/Waiting/i);
  });

  it('tracks real build, drop, and active deck transition with sliding crossfader balance', () => {
    const buildSnap = deriveDjPerformanceSnapshot({
      isPartyLive: true,
      audioContextState: 'running',
      autoDjPlaybackState: 'playing',
      deckSnapshots: [makeDeckSnap({ positionSec: 25, sectionLabel: 'build' })],
      deckATel: makeTelemetry({ isPlaying: true, crossfadeGain: 1 }),
      deckBTel: null,
      activeSubmission: null,
      preparedSubmission: null,
      moodBpm: 128,
      moodEnergy: 0.72,
      masterRms: 0.2,
    });
    expect(buildSnap.mode).toBe('buildup');
    expect(buildSnap.deckASpinning).toBe(true);
    expect(buildSnap.deckBSpinning).toBe(false);

    const dropSnap = deriveDjPerformanceSnapshot({
      isPartyLive: true,
      audioContextState: 'running',
      autoDjPlaybackState: 'playing',
      deckSnapshots: [makeDeckSnap({ positionSec: 45, sectionLabel: 'drop' })],
      deckATel: makeTelemetry({ isPlaying: true, crossfadeGain: 1 }),
      deckBTel: null,
      activeSubmission: null,
      preparedSubmission: null,
      moodBpm: 128,
      moodEnergy: 0.9,
      masterRms: 0.45,
    });
    expect(dropSnap.mode).toBe('drop');

    const txSnap = deriveDjPerformanceSnapshot({
      isPartyLive: true,
      audioContextState: 'running',
      autoDjPlaybackState: 'transitioning',
      deckSnapshots: [
        makeDeckSnap({ deckId: 0, isPlaying: true }),
        makeDeckSnap({ deckId: 1, submissionId: 'sub_2', isPlaying: true }),
      ],
      deckATel: makeTelemetry({ deckId: 0, isPlaying: true, crossfadeGain: 0.3, transitionTriggered: true }),
      deckBTel: makeTelemetry({ deckId: 1, isPlaying: true, crossfadeGain: 0.7 }),
      activeSubmission: null,
      preparedSubmission: null,
      moodBpm: 128,
      moodEnergy: 0.8,
      masterRms: 0.35,
      plannedTechnique: 'timed_bass_swap',
    });
    expect(txSnap.mode).toBe('transition');
    expect(txSnap.deckASpinning).toBe(true);
    expect(txSnap.deckBSpinning).toBe(true);
    expect(txSnap.crossfaderNorm).toBeCloseTo(0.7, 2);
    expect(txSnap.upcomingHint).toContain('Bass swap blend');
  });

  it('resolves reduced motion and low-power device performance tiers accurately', () => {
    expect(resolveStageMotionProfile('auto', true, 16, 1440).tier).toBe('still');
    expect(resolveStageMotionProfile('still', false, 16, 1440).tier).toBe('still');
    expect(resolveStageMotionProfile('auto', false, 4, 1366).tier).toBe('lite');
    expect(resolveStageMotionProfile('auto', false, 8, 390).tier).toBe('lite');
    expect(resolveStageMotionProfile('auto', false, 8, 1440)).toEqual({
      tier: 'full',
      targetFps: 60,
      enableFxCanvas: true,
      enableHeavyGlow: true,
    });
  });

  it('computes beat phase from analyzed timestamps and hides internal technique IDs', () => {
    expect(computeBeatPhase(0.75, 120, [500, 1000, 1500])).toBeCloseTo(0.5, 3);
    expect(formatFriendlyTechnique('timed_bass_swap')).toBe('Bass swap blend');
    expect(formatFriendlyTechnique('filtered_buildup_drop')).toBe('Build & drop mix');
  });
});
