// Pure read-only translator from real DHUN playback/analysis/transition state into DJ performer & booth kinematics.
// Animation never drives audio; every posture, platter spin, fader glide, and activity badge reflects genuine state.

import { DeckDspTelemetry, WebAudioDeckStatus } from '../../audio/WebAudioEngine';
import { LocalRoomSubmission, TrackSectionMarker } from '../../types';

export type DjStagePerformanceMode = 'paused' | 'idle' | 'groove' | 'buildup' | 'drop' | 'transition';

export type PerformanceQualityTier = 'auto' | 'lite' | 'still';

export interface ResolvedStageMotionProfile {
  tier: 'full' | 'lite' | 'still';
  targetFps: number;
  enableFxCanvas: boolean;
  enableHeavyGlow: boolean;
}

export interface DjPerformanceSnapshot {
  mode: DjStagePerformanceMode;
  activityLabel: string;
  upcomingHint: string | null;
  isPlaying: boolean;
  isPaused: boolean;
  isTransitioning: boolean;
  deckASpinning: boolean;
  deckBSpinning: boolean;
  deckAGain: number;
  deckBGain: number;
  crossfaderNorm: number; // 0 = left Deck A/C, 1 = right Deck B/D
  bpm: number;
  beatPhase: number; // 0..1 within current beat
  beatPulse: number; // sharp attack / smooth decay 0..1 synced to beat
  energy: number; // 0..1
  masterRms: number; // 0..1
  activeDeckSide: 'left' | 'right';
}

export function resolveStageMotionProfile(
  preference: PerformanceQualityTier,
  prefersReducedMotion: boolean,
  hardwareConcurrency?: number,
  viewportWidth?: number
): ResolvedStageMotionProfile {
  if (prefersReducedMotion || preference === 'still') {
    return {
      tier: 'still',
      targetFps: 0,
      enableFxCanvas: false,
      enableHeavyGlow: false,
    };
  }
  if (preference === 'lite') {
    return {
      tier: 'lite',
      targetFps: 30,
      enableFxCanvas: false,
      enableHeavyGlow: false,
    };
  }
  const lowCores = typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0 && hardwareConcurrency <= 4;
  const smallPhone = typeof viewportWidth === 'number' && viewportWidth > 0 && viewportWidth < 640;
  if (lowCores || smallPhone) {
    return {
      tier: 'lite',
      targetFps: 30,
      enableFxCanvas: false,
      enableHeavyGlow: false,
    };
  }
  return {
    tier: 'full',
    targetFps: 60,
    enableFxCanvas: true,
    enableHeavyGlow: true,
  };
}

export function findActiveSectionType(
  sections: TrackSectionMarker[] | undefined,
  positionSec: number
): string | null {
  if (!sections || sections.length === 0 || !Number.isFinite(positionSec)) return null;
  const posMs = positionSec * 1000;
  for (const s of sections) {
    if (posMs >= s.start_ms && posMs <= s.end_ms) {
      return s.section_type || null;
    }
  }
  return null;
}

export function computeBeatPhase(
  positionSec: number,
  bpm: number,
  beatTimestampsMs?: number[]
): number {
  const safeBpm = Math.max(60, Math.min(185, bpm || 124));
  if (beatTimestampsMs && beatTimestampsMs.length >= 2) {
    const posMs = Math.max(0, positionSec * 1000);
    // Locate surrounding beat interval cleanly without mutating array
    let lo = 0;
    let hi = beatTimestampsMs.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (beatTimestampsMs[mid] <= posMs) lo = mid;
      else hi = mid;
    }
    const startMs = beatTimestampsMs[lo];
    const endMs = beatTimestampsMs[hi];
    if (posMs >= startMs && endMs > startMs) {
      return Math.max(0, Math.min(0.999, (posMs - startMs) / (endMs - startMs)));
    }
  }
  const beats = (Math.max(0, positionSec) * safeBpm) / 60;
  return beats - Math.floor(beats);
}

export function formatFriendlyTechnique(rawTechnique?: string | null): string {
  switch (rawTechnique) {
    case 'timed_bass_swap':
    case 'bass_swap':
      return 'Bass swap blend';
    case 'filter_sweep_drop':
    case 'filter_sweep':
      return 'Filter sweep mix';
    case 'filtered_buildup_drop':
      return 'Build & drop mix';
    case 'echo_out_blend':
      return 'Echo tail mix';
    case 'phrase_long_blend':
    case 'phrase_sync':
      return 'Smooth long blend';
    case 'eq3_handover':
      return 'Layered beatmix';
    case 'safe_quick_cut':
    case 'quick_cut':
      return 'Crisp beat cut';
    case 'stutter_gate_drop':
    case 'beat_roll_buildup':
      return 'Rhythmic build mix';
    case 'backspin_cut':
      return 'Spinback cut';
    case 'echo_freeze_drop':
      return 'Echo freeze drop';
    case 'tempo_ramp_bridge':
      return 'Tempo bridge mix';
    case 'four_deck_layer':
    case 'creative_mashup_layer':
      return 'Multi-deck blend';
    default:
      return 'Seamless blend';
  }
}

export interface DeriveSignalsInput {
  isPartyLive: boolean;
  audioContextState: 'uninitialized' | 'suspended' | 'running' | 'closed';
  autoDjPlaybackState: string;
  deckSnapshots: WebAudioDeckStatus[];
  deckATel: DeckDspTelemetry | null;
  deckBTel: DeckDspTelemetry | null;
  deckCTel?: DeckDspTelemetry | null;
  deckDTel?: DeckDspTelemetry | null;
  activeSubmission: LocalRoomSubmission | null;
  preparedSubmission: LocalRoomSubmission | null;
  activeSections?: TrackSectionMarker[];
  activeBeatTimestampsMs?: number[];
  moodBpm: number;
  moodEnergy: number;
  masterRms: number;
  scheduledOutSec?: number | null;
  plannedTechnique?: string | null;
}

export function deriveDjPerformanceSnapshot(input: DeriveSignalsInput): DjPerformanceSnapshot {
  const running = input.audioContextState === 'running';
  const playingDecks = input.deckSnapshots.filter((d) => d.isPlaying);
  const pausedDecks = input.deckSnapshots.filter((d) => d.isPaused);

  const primaryDeck = playingDecks[0] || pausedDecks[0] || null;
  const isPlaying = Boolean(running && playingDecks.length > 0);
  const isPaused = Boolean(!isPlaying && pausedDecks.length > 0);

  const deckAGain = Math.max(
    input.deckATel?.isPlaying ? input.deckATel.crossfadeGain : 0,
    input.deckCTel?.isPlaying ? input.deckCTel.crossfadeGain : 0
  );
  const deckBGain = Math.max(
    input.deckBTel?.isPlaying ? input.deckBTel.crossfadeGain : 0,
    input.deckDTel?.isPlaying ? input.deckDTel.crossfadeGain : 0
  );

  const deckASpinning = Boolean(
    running && ((input.deckATel?.isPlaying && !input.deckATel.isPaused) || (input.deckCTel?.isPlaying && !input.deckCTel.isPaused))
  );
  const deckBSpinning = Boolean(
    running && ((input.deckBTel?.isPlaying && !input.deckBTel.isPaused) || (input.deckDTel?.isPlaying && !input.deckDTel.isPaused))
  );

  const totalGain = deckAGain + deckBGain;
  let crossfaderNorm = 0;
  if (totalGain > 0.02) {
    crossfaderNorm = deckBGain / totalGain;
  } else if (primaryDeck) {
    crossfaderNorm = primaryDeck.deckId % 2 === 1 ? 1 : 0;
  }

  const activeDeckSide: 'left' | 'right' =
    primaryDeck && primaryDeck.deckId % 2 === 1 ? 'right' : 'left';

  const isTransitioning = Boolean(
    isPlaying &&
      (input.autoDjPlaybackState === 'transitioning' ||
        playingDecks.length >= 2 ||
        input.deckATel?.transitionTriggered ||
        input.deckBTel?.transitionTriggered)
  );

  const bpm =
    primaryDeck?.bpm ||
    input.activeSubmission?.bpm ||
    input.moodBpm ||
    124;

  const beatPhase = isPlaying && primaryDeck
    ? computeBeatPhase(
        primaryDeck.positionSec,
        bpm,
        input.activeBeatTimestampsMs
      )
    : 0;
  const beatPulse = isPlaying ? Math.exp(-beatPhase * 4.5) : 0;

  const section = primaryDeck
    ? findActiveSectionType(input.activeSections, primaryDeck.positionSec) ||
      primaryDeck.sectionLabel ||
      null
    : null;

  const remainingToCueSec =
    isPlaying && primaryDeck
      ? Math.max(
          0,
          (input.scheduledOutSec && input.scheduledOutSec > primaryDeck.positionSec
            ? input.scheduledOutSec
            : primaryDeck.cueOutSec || primaryDeck.durationSec) - primaryDeck.positionSec
        )
      : null;

  const nearMixWindow = remainingToCueSec !== null && remainingToCueSec <= 9 && remainingToCueSec > 0.4;
  const energy = Math.max(
    0.15,
    Math.min(1, input.activeSubmission?.overall_energy ?? input.moodEnergy ?? 0.72)
  );

  let mode: DjStagePerformanceMode = 'idle';
  let activityLabel = 'Standing by at the decks';

  if (isPaused || (input.isPartyLive && input.audioContextState === 'suspended')) {
    mode = 'paused';
    activityLabel = input.audioContextState === 'suspended' ? 'Waiting for audio tap' : 'Paused at the decks';
  } else if (!isPlaying) {
    mode = 'idle';
    activityLabel =
      input.autoDjPlaybackState === 'preparing'
        ? 'Selecting opening track'
        : input.isPartyLive
          ? 'Warming up the room'
          : 'Ready to perform';
  } else if (isTransitioning) {
    mode = 'transition';
    activityLabel = 'Mixing into next track';
  } else if (section === 'build' || nearMixWindow) {
    mode = 'buildup';
    activityLabel = nearMixWindow ? 'Cueing up next mix' : 'Building the energy';
  } else if (section === 'drop' || section === 'peak' || energy >= 0.85) {
    mode = 'drop';
    activityLabel = 'Dropping peak groove';
  } else {
    mode = 'groove';
    activityLabel = 'Spinning live';
  }

  let upcomingHint: string | null = null;
  if (isTransitioning) {
    upcomingHint = `${formatFriendlyTechnique(input.plannedTechnique)} in progress`;
  } else if (input.preparedSubmission) {
    if (remainingToCueSec !== null && remainingToCueSec <= 25) {
      upcomingHint = `Incoming mix in ~${Math.max(1, Math.round(remainingToCueSec))}s`;
    } else {
      upcomingHint = `Next up • ${formatFriendlyTechnique(input.plannedTechnique)}`;
    }
  }

  return {
    mode,
    activityLabel,
    upcomingHint,
    isPlaying,
    isPaused,
    isTransitioning,
    deckASpinning,
    deckBSpinning,
    deckAGain,
    deckBGain,
    crossfaderNorm,
    bpm,
    beatPhase,
    beatPulse,
    energy,
    masterRms: isPlaying ? Math.max(0, Math.min(1, input.masterRms)) : 0,
    activeDeckSide,
  };
}
