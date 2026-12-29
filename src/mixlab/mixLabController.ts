// Calibration-Only Mix Lab Audio & Transition Orchestrator
// Runs exclusively in isolated calibration mode over FourDeckWebAudioEngine without affecting ordinary party playback.

import {
  DeckDspTelemetry,
  DeckTrackMetadata,
  FourDeckWebAudioEngine,
  webAudioEngine,
} from '../audio/WebAudioEngine';
import {
  DjTechniqueExecutionRecord,
  TransitionDecisionPlan,
} from '../types';
import {
  MIX_LAB_TECHNIQUES,
  MIX_LAB_TRACK_A,
  MIX_LAB_TRACK_B,
  MixLabDemoTrack,
  MixLabTechniqueId,
  MixLabTechniqueSpec,
} from './demoTracks';

export type CalibrationVerdict = 'works_well' | 'feels_off' | 'needs_tuning';

export interface CalibrationFeedbackEntry {
  techniqueId: MixLabTechniqueId;
  verdict: CalibrationVerdict | null;
  note: string;
  updatedAt: string | null;
}

export interface MixLabActiveTransition {
  techniqueId: MixLabTechniqueId;
  label: string;
  startedAtMs: number;
  durationSec: number;
  preRollSec: number;
  tempoMatchRatio: number;
  fromCueSec: number;
  toCueSec: number;
  phaseAlignedBeatSec: number;
}

export interface MixLabState {
  loadStatus: 'idle' | 'loading' | 'ready' | 'error';
  loadError: string | null;
  selectedTechnique: MixLabTechniqueId;
  isPlayingBoth: boolean;
  deckA: DeckDspTelemetry;
  deckB: DeckDspTelemetry;
  cursorA: number;
  cursorB: number;
  customSeekB: boolean;
  masterMeter: { rms: number; peak: number };
  activeTransition: MixLabActiveTransition | null;
  lastExecution: DjTechniqueExecutionRecord | null;
  feedbackByTechnique: Record<MixLabTechniqueId, CalibrationFeedbackEntry>;
}

const FEEDBACK_STORAGE_KEY = 'dhun_mixlab_calibration_v1';

function emptyFeedbackMap(): Record<MixLabTechniqueId, CalibrationFeedbackEntry> {
  const result = {} as Record<MixLabTechniqueId, CalibrationFeedbackEntry>;
  for (const spec of MIX_LAB_TECHNIQUES) {
    result[spec.id] = {
      techniqueId: spec.id,
      verdict: null,
      note: '',
      updatedAt: null,
    };
  }
  return result;
}

function loadStoredFeedback(): Record<MixLabTechniqueId, CalibrationFeedbackEntry> {
  const base = emptyFeedbackMap();
  if (typeof window === 'undefined' || !window.localStorage) return base;
  try {
    const raw = window.localStorage.getItem(FEEDBACK_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<MixLabTechniqueId, CalibrationFeedbackEntry>>;
    for (const spec of MIX_LAB_TECHNIQUES) {
      const saved = parsed?.[spec.id];
      if (saved && typeof saved === 'object') {
        base[spec.id] = {
          techniqueId: spec.id,
          verdict: saved.verdict ?? null,
          note: typeof saved.note === 'string' ? saved.note : '',
          updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null,
        };
      }
    }
  } catch {
    // Ignore corrupt local storage entries cleanly
  }
  return base;
}

function saveStoredFeedback(map: Record<MixLabTechniqueId, CalibrationFeedbackEntry>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage quota or privacy mode is non-fatal
  }
}

function toDeckMeta(track: MixLabDemoTrack): DeckTrackMetadata {
  return {
    submissionId: track.id,
    cacheId: track.id,
    title: track.title,
    artist: track.artist,
    bpm: track.bpm,
    camelotKey: track.camelotKey,
    overallEnergy: track.overallEnergy,
    sections: track.sections,
    timingProfile: track.timingProfile,
    audioFingerprint: `mixlab_${track.id}`,
    analysisVersion: 3,
  };
}

function defaultTelemetry(deckId: number, durationSec: number): DeckDspTelemetry {
  return {
    deckId,
    isLoaded: false,
    isPlaying: false,
    isPaused: false,
    transitionTriggered: false,
    positionSec: 0,
    durationSec,
    playbackRate: 1,
    channelGain: 1,
    crossfadeGain: deckId === 0 ? 1 : 0,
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
  };
}

export class MixLabController {
  private engine: FourDeckWebAudioEngine;
  private listeners = new Set<(state: MixLabState) => void>();
  private loadStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  private loadError: string | null = null;
  private selectedTechnique: MixLabTechniqueId = 'quick_cut';
  private isPlayingBoth = false;
  private cursorA = 0;
  private cursorB = 0;
  private customSeekB = false;
  private activeTransition: MixLabActiveTransition | null = null;
  private lastExecution: DjTechniqueExecutionRecord | null = null;
  private feedbackByTechnique: Record<MixLabTechniqueId, CalibrationFeedbackEntry>;
  private lastReplayConfig: {
    techniqueId: MixLabTechniqueId;
    outStartSec: number;
    toCueInSec: number;
    preRollSec: number;
  } | null = null;
  private transitionEndTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightLoad: Promise<boolean> | null = null;
  private disposed = false;
  private cachedRawBytes: [ArrayBuffer, ArrayBuffer] | null = null;

  constructor(engine: FourDeckWebAudioEngine = webAudioEngine) {
    this.engine = engine;
    this.feedbackByTechnique = loadStoredFeedback();
  }

  public subscribe(listener: (state: MixLabState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public getState(): MixLabState {
    const tA = this.engine.getDeckDspTelemetry(0) ?? defaultTelemetry(0, MIX_LAB_TRACK_A.durationSec);
    const tB = this.engine.getDeckDspTelemetry(1) ?? defaultTelemetry(1, MIX_LAB_TRACK_B.durationSec);
    return {
      loadStatus: this.loadStatus,
      loadError: this.loadError,
      selectedTechnique: this.selectedTechnique,
      isPlayingBoth: this.isPlayingBoth && tA.isPlaying && tB.isPlaying,
      deckA: tA,
      deckB: tB,
      cursorA: tA.isPlaying || tA.isPaused ? tA.positionSec : this.cursorA,
      cursorB: tB.isPlaying || tB.isPaused ? tB.positionSec : this.cursorB,
      customSeekB: this.customSeekB,
      masterMeter: this.engine.getMasterMeterData(),
      activeTransition: this.activeTransition,
      lastExecution: this.lastExecution,
      feedbackByTechnique: { ...this.feedbackByTechnique },
    };
  }

  private startUiTelemetryLoop(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      const a = this.engine.getDeckDspTelemetry(0);
      const b = this.engine.getDeckDspTelemetry(1);
      if (a?.isPlaying) this.cursorA = a.positionSec;
      if (b?.isPlaying) this.cursorB = b.positionSec;
      if (!a?.isPlaying && !b?.isPlaying) {
        this.isPlayingBoth = false;
      }
      this.emit();
    }, 80);
  }

  private stopUiTelemetryLoop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private clearTransitionTimers(): void {
    if (this.transitionEndTimer) {
      clearTimeout(this.transitionEndTimer);
      this.transitionEndTimer = null;
    }
  }

  /** Initializes Web Audio in calibration mode and loads both fixed compressed Bollywood demo tracks. */
  public async initAndLoadTracks(options?: {
    customCtx?: BaseAudioContext;
    fetchFn?: typeof fetch;
    decodedBuffers?: [AudioBuffer, AudioBuffer];
  }): Promise<boolean> {
    this.disposed = false;
    const deckALoaded = Boolean(this.engine.getDeckDspTelemetry(0)?.isLoaded);
    const deckBLoaded = Boolean(this.engine.getDeckDspTelemetry(1)?.isLoaded);

    if (this.loadStatus === 'ready' && deckALoaded && deckBLoaded) {
      this.engine.setCalibrationMode(true);
      this.engine.setDjLevel(4);
      this.startUiTelemetryLoop();
      this.emit();
      return true;
    }

    if (this.inFlightLoad) {
      this.loadStatus = 'loading';
      this.emit();
      return this.inFlightLoad;
    }

    this.loadStatus = 'loading';
    this.loadError = null;
    this.emit();

    const runLoad = async (): Promise<boolean> => {
      try {
        this.engine.init(options?.customCtx);
        this.engine.setCalibrationMode(true);
        this.engine.setDjLevel(4);
        this.engine.setCallbacks({
          onTechniqueExecuted: (record) => {
            this.lastExecution = record;
            this.emit();
          },
          onSnapshot: () => {
            this.emit();
          },
        });

        const metaA = toDeckMeta(MIX_LAB_TRACK_A);
        const metaB = toDeckMeta(MIX_LAB_TRACK_B);

        if (options?.decodedBuffers) {
          this.engine.loadDecodedDeckBuffer(0, options.decodedBuffers[0], metaA);
          this.engine.loadDecodedDeckBuffer(1, options.decodedBuffers[1], metaB);
        } else {
          if (!this.cachedRawBytes) {
            const fetchImpl = options?.fetchFn ?? window.fetch.bind(window);
            const [respA, respB] = await Promise.all([
              fetchImpl(MIX_LAB_TRACK_A.audioUrl),
              fetchImpl(MIX_LAB_TRACK_B.audioUrl),
            ]);
            if (!respA.ok || !respB.ok) {
              throw new Error(`Failed to fetch fixed Mix Lab audio assets (${respA.status}/${respB.status})`);
            }
            const [bufA, bufB] = await Promise.all([respA.arrayBuffer(), respB.arrayBuffer()]);
            this.cachedRawBytes = [bufA, bufB];
          }

          if (this.disposed) {
            return false;
          }

          this.engine.setCalibrationMode(true);
          this.engine.setDjLevel(4);
          const okA = await this.engine.prepareAuthorizedDeckBuffer(0, this.cachedRawBytes[0], metaA);
          const okB = await this.engine.prepareAuthorizedDeckBuffer(1, this.cachedRawBytes[1], metaB);
          if (!okA || !okB) {
            throw new Error('Web Audio failed to decode fixed Mix Lab audio assets.');
          }
        }

        if (this.disposed) {
          return false;
        }

        this.engine.setCalibrationMode(true);
        this.engine.setDjLevel(4);
        this.engine.setDeckCueRange(0, 0, MIX_LAB_TRACK_A.durationSec);
        this.engine.setDeckCueRange(1, 0, MIX_LAB_TRACK_B.durationSec);
        this.loadStatus = 'ready';
        this.cursorA = 0;
        this.cursorB = 0;
        this.startUiTelemetryLoop();
        this.emit();
        return true;
      } catch (err) {
        if (!this.disposed) {
          this.loadStatus = 'error';
          this.loadError = err instanceof Error ? err.message : String(err);
          this.emit();
        }
        return false;
      } finally {
        this.inFlightLoad = null;
      }
    };

    this.inFlightLoad = runLoad();
    return this.inFlightLoad;
  }

  public selectTechnique(techniqueId: MixLabTechniqueId): void {
    this.selectedTechnique = techniqueId;
    this.emit();
  }

  public async togglePlayPause(deckId: 0 | 1): Promise<boolean> {
    if (this.loadStatus !== 'ready') return false;
    await this.engine.resumeFromGesture();
    this.clearTransitionTimers();
    this.activeTransition = null;
    this.isPlayingBoth = false;

    const tel = this.engine.getDeckDspTelemetry(deckId);
    if (!tel || !tel.isLoaded) return false;

    if (tel.isPlaying) {
      const ok = this.engine.pauseDeck(deckId);
      if (deckId === 0) this.cursorA = tel.positionSec;
      else this.cursorB = tel.positionSec;
      this.emit();
      return ok;
    }

    const startOffset = deckId === 0 ? this.cursorA : this.cursorB;
    const otherPlaying = this.engine.getDeckDspTelemetry(deckId === 0 ? 1 : 0)?.isPlaying ?? false;
    const ok = this.engine.startDeck(
      deckId,
      1.0,
      otherPlaying ? 0.78 : 1.0,
      startOffset
    );
    this.emit();
    return ok;
  }

  public seekTrack(deckId: 0 | 1, positionSec: number): boolean {
    if (this.loadStatus !== 'ready') return false;
    const dur = deckId === 0 ? MIX_LAB_TRACK_A.durationSec : MIX_LAB_TRACK_B.durationSec;
    const clamped = Math.max(0, Math.min(dur - 0.8, positionSec));
    if (deckId === 0) {
      this.cursorA = clamped;
    } else {
      this.cursorB = clamped;
      this.customSeekB = true;
    }
    const ok = this.engine.seekDeck(deckId, clamped);
    this.emit();
    return ok;
  }

  /** Plays both fixed tracks simultaneously with balanced headroom and optional tempo lock. */
  public async playBothTogether(syncTempo: boolean = true): Promise<boolean> {
    if (this.loadStatus !== 'ready') return false;
    await this.engine.resumeFromGesture();
    this.clearTransitionTimers();
    this.activeTransition = null;

    this.engine.resetCalibrationDecks();
    const rateB = syncTempo ? MIX_LAB_TRACK_A.bpm / MIX_LAB_TRACK_B.bpm : 1.0;

    // Schedule both sources onto the exact same AudioContext start timestamp
    const syncStartCtx = this.engine.getCurrentTimeSec() + 0.025;
    const okA = this.engine.startDeck(0, 1.0, 0.78, this.cursorA, syncStartCtx);
    const okB = this.engine.startDeck(1, rateB, 0.78, this.cursorB, syncStartCtx);
    this.isPlayingBoth = okA && okB;
    this.emit();
    return this.isPlayingBoth;
  }

  private findNextBeatSec(track: MixLabDemoTrack, afterSec: number): number {
    const beatsMs = track.timingProfile.beat_timestamps_ms ?? [];
    const targetMs = afterSec * 1000;
    for (const ms of beatsMs) {
      if (ms >= targetMs) {
        return ms / 1000;
      }
    }
    const beatSec = 60 / track.bpm;
    return afterSec + beatSec;
  }

  private getSpec(techniqueId: MixLabTechniqueId): MixLabTechniqueSpec {
    return MIX_LAB_TECHNIQUES.find((t) => t.id === techniqueId) ?? MIX_LAB_TECHNIQUES[0];
  }

  /**
   * Automatically queues, aligns, schedules, executes DSP automation, and cleanly stops outgoing audio
   * for the chosen transition technique without manual mixer controls.
   */
  public async hearTransition(
    techniqueId: MixLabTechniqueId = this.selectedTechnique,
    overrideConfig?: { outStartSec: number; toCueInSec: number; preRollSec: number }
  ): Promise<boolean> {
    if (this.loadStatus !== 'ready') return false;
    await this.engine.resumeFromGesture();
    this.clearTransitionTimers();
    this.selectedTechnique = techniqueId;
    this.isPlayingBoth = false;

    const spec = this.getSpec(techniqueId);
    const beatSec = 60 / MIX_LAB_TRACK_A.bpm;
    const durSec =
      spec.id === 'quick_cut'
        ? 0.16
        : Number((spec.durationBeats * beatSec).toFixed(2));
    const tempoRatio = spec.beatSynced ? MIX_LAB_TRACK_A.bpm / MIX_LAB_TRACK_B.bpm : 1.0;

    // Reset incoming deck cleanly so prior transition DSP state never leaks
    this.engine.stopDeck(1, true, true);

    const liveA = this.engine.getDeckDspTelemetry(0);
    const aAlreadyPlaying = !overrideConfig && Boolean(liveA?.isPlaying) &&
      (liveA?.positionSec ?? 0) < MIX_LAB_TRACK_A.durationSec - Math.max(durSec + 2.0, 4.0);

    let outStartSec = overrideConfig?.outStartSec ?? this.cursorA;
    let preRollSec = overrideConfig?.preRollSec ?? 0;

    if (aAlreadyPlaying && liveA) {
      outStartSec = liveA.positionSec;
      const nextBeat = this.findNextBeatSec(MIX_LAB_TRACK_A, outStartSec + 0.15);
      preRollSec = Math.max(0.15, Math.min(0.75, nextBeat - outStartSec));
      if (liveA.transitionTriggered) {
        this.engine.startDeck(0, 1.0, 1.0, outStartSec);
      }
    } else {
      // Cue Track A at musical groove section if currently at 0 or post-transition end, giving 4-beat lead-in
      if (!overrideConfig) {
        const usableCeiling = MIX_LAB_TRACK_A.durationSec - (durSec + 3.5);
        outStartSec =
          this.cursorA > 0.5 && this.cursorA < usableCeiling
            ? this.cursorA
            : MIX_LAB_TRACK_A.defaultCueOutSec;
      }
      preRollSec = overrideConfig?.preRollSec ?? beatSec * 4;
      this.engine.startDeck(0, 1.0, 1.0, outStartSec);
    }

    const baseCtxNow = this.engine.getCurrentTimeSec();
    const transitionCtxTime = baseCtxNow + preRollSec;
    const transitionOutPosSec = outStartSec + preRollSec;

    // Determine incoming Track B cue point automatically
    let toCueInSec = overrideConfig?.toCueInSec ?? 0;
    if (!overrideConfig) {
      if (spec.requiresIncomingDropCue) {
        // Align Drop Transition impact (at 88% of transition build) directly onto Track B's analyzed Drop downbeat
        const buildLeadSec = durSec * 0.88;
        toCueInSec = Math.max(0, Number((MIX_LAB_TRACK_B.defaultDropCueSec - buildLeadSec).toFixed(3)));
      } else if (this.customSeekB && this.cursorB < MIX_LAB_TRACK_B.durationSec - Math.max(durSec + 2.0, 4.0)) {
        toCueInSec = this.findNextBeatSec(MIX_LAB_TRACK_B, this.cursorB);
      } else {
        // Default incoming beat-locked entry on Humma's main energetic drop downbeat
        toCueInSec = MIX_LAB_TRACK_B.defaultDropCueSec;
      }
    }

    this.engine.setDeckCueRange(1, toCueInSec, MIX_LAB_TRACK_B.durationSec);

    const syntheticPlan: TransitionDecisionPlan = {
      plan_id: `mixlab_${spec.id}_${Date.now()}`,
      status: 'planned',
      authoritative: false,
      beatmix_verified: true,
      fallback_ready: false,
      outgoing_track_id: MIX_LAB_TRACK_A.id,
      incoming_track_id: MIX_LAB_TRACK_B.id,
      outgoing_deck_id: 0,
      incoming_deck_id: 1,
      outgoing_mix_out_sec: transitionOutPosSec,
      outgoing_phrase_boundary_sec: transitionOutPosSec,
      incoming_mix_in_sec: toCueInSec,
      incoming_phrase_boundary_sec: toCueInSec,
      outgoing_section_type: 'groove',
      incoming_section_type: spec.requiresIncomingDropCue ? 'drop' : 'peak',
      current_bpm: MIX_LAB_TRACK_A.bpm,
      incoming_bpm: MIX_LAB_TRACK_B.bpm,
      target_bpm: MIX_LAB_TRACK_B.bpm,
      incoming_playback_rate: tempoRatio,
      outgoing_target_rate: 1.0,
      bpm_relationship: spec.beatSynced ? 'direct' : 'no_beatmatch',
      tempo_adjustment_pct: Math.abs(1 - tempoRatio) * 100,
      tempo_direction: tempoRatio > 1.001 ? 'up' : tempoRatio < 0.999 ? 'down' : 'none',
      beat_alignment_offset_sec: 0,
      meter_compatible: true,
      meter_summary: '4/4 -> 4/4',
      beatgrid_confidence: 0.72,
      musical_purpose: spec.id === 'drop_transition' ? 'dramatic_drop' : 'sustain_energy',
      duration_beats: spec.durationBeats,
      duration_bars: Math.max(1, Math.round(spec.durationBeats / 4)),
      duration_sec: durSec,
      vocal_overlap_policy: 'clean_handover',
      energy_progression: 'sustain',
      eq_bass_handover_schedule: {
        incoming_low_cut_until_frac: spec.id === 'bass_swap' ? 0.5 : 0.84,
        bass_swap_at_frac: 0.5,
        outgoing_low_cut_at_frac: 0.52,
        mid_carve_db: -14,
        high_handover_frac: 0.35,
        filter_resonance_q: spec.id === 'drop_transition' ? 5.2 : 3.6,
      },
      selected_technique: spec.dspTechnique,
      scheduled_execution_sec: transitionOutPosSec,
      confidence: 0.95,
      reasons: [`Mix Lab automatic calibration audition: ${spec.label}`],
      rejected_alternatives: [],
    };

    const ok = this.engine.triggerAutomatedTransition(
      0,
      1,
      durSec,
      spec.dspTechnique,
      syntheticPlan,
      transitionCtxTime
    );

    if (ok) {
      this.cursorA = outStartSec;
      this.cursorB = toCueInSec;
      this.lastReplayConfig = {
        techniqueId: spec.id,
        outStartSec,
        toCueInSec,
        preRollSec,
      };
      this.activeTransition = {
        techniqueId: spec.id,
        label: spec.label,
        startedAtMs: Date.now(),
        durationSec: durSec,
        preRollSec,
        tempoMatchRatio: tempoRatio,
        fromCueSec: transitionOutPosSec,
        toCueSec: toCueInSec,
        phaseAlignedBeatSec: beatSec,
      };

      const totalActiveMs = Math.round((preRollSec + durSec + (spec.id === 'echo_out' ? 2.4 : spec.id === 'drop_transition' ? 1.6 : 0.3)) * 1000);
      this.transitionEndTimer = setTimeout(() => {
        this.activeTransition = null;
        this.emit();
      }, totalActiveMs);
    }

    this.emit();
    return ok;
  }

  /** Replays the exact last heard transition cleanly from its original pre-roll and cue points. */
  public async replayTransition(): Promise<boolean> {
    if (this.loadStatus !== 'ready') return false;
    if (!this.lastReplayConfig) {
      return this.hearTransition(this.selectedTechnique);
    }
    const { techniqueId, outStartSec, toCueInSec, preRollSec } = this.lastReplayConfig;
    this.engine.resetCalibrationDecks();
    return this.hearTransition(techniqueId, { outStartSec, toCueInSec, preRollSec });
  }

  /** Resets both tracks back to clean starting cues (0.0s) and stops all audio/FX cleanly. */
  public resetDemo(): void {
    this.clearTransitionTimers();
    this.activeTransition = null;
    this.lastExecution = null;
    this.isPlayingBoth = false;
    this.cursorA = 0;
    this.cursorB = 0;
    this.customSeekB = false;
    this.lastReplayConfig = null;
    this.engine.resetCalibrationDecks();
    this.engine.setDeckCueRange(0, 0, MIX_LAB_TRACK_A.durationSec);
    this.engine.setDeckCueRange(1, 0, MIX_LAB_TRACK_B.durationSec);
    this.emit();
  }

  public setFeedback(
    techniqueId: MixLabTechniqueId,
    updates: Partial<Pick<CalibrationFeedbackEntry, 'verdict' | 'note'>>
  ): void {
    const prev = this.feedbackByTechnique[techniqueId] ?? {
      techniqueId,
      verdict: null,
      note: '',
      updatedAt: null,
    };
    this.feedbackByTechnique[techniqueId] = {
      ...prev,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    saveStoredFeedback(this.feedbackByTechnique);
    this.emit();
  }

  /** Exits calibration mode cleanly when leaving Mix Lab so ordinary party playback stays independent. */
  public dispose(): void {
    this.disposed = true;
    this.clearTransitionTimers();
    this.stopUiTelemetryLoop();
    this.activeTransition = null;
    this.isPlayingBoth = false;
    if (!this.inFlightLoad) {
      this.loadStatus = 'idle';
    }
    this.engine.resetCalibrationDecks();
    this.engine.setCalibrationMode(false);
    this.engine.stopDeck(0, true, false);
    this.engine.stopDeck(1, true, false);
  }
}

export const mixLabController = new MixLabController();
