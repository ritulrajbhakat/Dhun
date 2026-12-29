import { describe, expect, it, vi, beforeEach } from 'vitest';
import { FourDeckWebAudioEngine } from '../audio/WebAudioEngine';
import {
  MIX_LAB_TECHNIQUES,
  MIX_LAB_TRACK_A,
  MIX_LAB_TRACK_B,
  MixLabTechniqueId,
} from './demoTracks';
import { MixLabController } from './mixLabController';

interface ParamEvent {
  type: 'set' | 'linear' | 'exp' | 'target' | 'cancel';
  time: number;
  value: number;
}

class MockAudioParam {
  public value: number;
  public events: ParamEvent[] = [];

  constructor(initialValue = 0) {
    this.value = initialValue;
  }

  setValueAtTime(value: number, startTime: number) {
    this.value = value;
    this.events.push({ type: 'set', time: startTime, value });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number) {
    this.value = value;
    this.events.push({ type: 'linear', time: endTime, value });
    return this;
  }

  exponentialRampToValueAtTime(value: number, endTime: number) {
    this.value = value;
    this.events.push({ type: 'exp', time: endTime, value });
    return this;
  }

  setTargetAtTime(target: number, startTime: number) {
    this.value = target;
    this.events.push({ type: 'target', time: startTime, value: target });
    return this;
  }

  cancelScheduledValues(cancelTime: number) {
    this.events.push({ type: 'cancel', time: cancelTime, value: this.value });
    return this;
  }
}

class MockAudioNode {
  connect() {
    return this;
  }
  disconnect() {}
}

class MockGainNode extends MockAudioNode {
  public gain = new MockAudioParam(1);
}

class MockBiquadFilterNode extends MockAudioNode {
  public type: BiquadFilterType = 'allpass';
  public frequency = new MockAudioParam(1000);
  public Q = new MockAudioParam(1);
  public gain = new MockAudioParam(0);
}

class MockDelayNode extends MockAudioNode {
  public delayTime = new MockAudioParam(0);
}

class MockDynamicsCompressorNode extends MockAudioNode {
  public threshold = new MockAudioParam(-1);
  public knee = new MockAudioParam(0);
  public ratio = new MockAudioParam(20);
  public attack = new MockAudioParam(0.002);
  public release = new MockAudioParam(0.05);
}

class MockAnalyserNode extends MockAudioNode {
  public fftSize = 256;
  public smoothingTimeConstant = 0.8;
  getByteTimeDomainData(arr: Uint8Array) {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = i % 2 === 0 ? 156 : 100;
    }
  }
}

class MockBufferSourceNode extends MockAudioNode {
  public buffer: AudioBuffer | null = null;
  public playbackRate = new MockAudioParam(1);
  public onended: (() => void) | null = null;
  public startedAt: number | null = null;
  public startOffset: number | null = null;
  public stopped = false;

  start(when = 0, offset = 0) {
    this.startedAt = when;
    this.startOffset = offset;
  }

  stop() {
    this.stopped = true;
  }
}

class MockAudioContext {
  public currentTime = 10.0;
  public state: AudioContextState = 'running';
  public destination = new MockAudioNode();
  public gains: MockGainNode[] = [];
  public filters: MockBiquadFilterNode[] = [];
  public delays: MockDelayNode[] = [];
  public sources: MockBufferSourceNode[] = [];

  async resume() {
    this.state = 'running';
  }

  createGain() {
    const g = new MockGainNode();
    this.gains.push(g);
    return g as unknown as GainNode;
  }

  createBiquadFilter() {
    const f = new MockBiquadFilterNode();
    this.filters.push(f);
    return f as unknown as BiquadFilterNode;
  }

  createDelay() {
    const d = new MockDelayNode();
    this.delays.push(d);
    return d as unknown as DelayNode;
  }

  createDynamicsCompressor() {
    return new MockDynamicsCompressorNode() as unknown as DynamicsCompressorNode;
  }

  createAnalyser() {
    return new MockAnalyserNode() as unknown as AnalyserNode;
  }

  createBufferSource() {
    const s = new MockBufferSourceNode();
    this.sources.push(s);
    return s as unknown as AudioBufferSourceNode;
  }
}

function makeFakeAudioBuffer(durationSec: number): AudioBuffer {
  const len = Math.floor(44100 * 2);
  const channel = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    channel[i] = Math.sin((i / 44100) * 440 * Math.PI * 2) * 0.25;
  }
  return {
    duration: durationSec,
    length: len,
    numberOfChannels: 2,
    sampleRate: 44100,
    getChannelData: () => channel,
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

function getDeckChain(engine: FourDeckWebAudioEngine, deckId: number) {
  return (engine as unknown as {
    decks: Array<{
      eqLow: MockBiquadFilterNode;
      eqMid: MockBiquadFilterNode;
      eqHigh: MockBiquadFilterNode;
      filter: MockBiquadFilterNode;
      gateGain: MockGainNode;
      echoSend: MockGainNode;
      echoFeedback: MockGainNode;
      echoDelay: MockDelayNode;
      crossfadeGain: MockGainNode;
      sourceNode: MockBufferSourceNode | null;
      buffer: AudioBuffer | null;
      isPlaying: boolean;
    }>;
  }).decks[deckId];
}

describe('Calibration Mix Lab & 7 Web Audio Transition Techniques', () => {
  let ctx: MockAudioContext;
  let engine: FourDeckWebAudioEngine;
  let controller: MixLabController;

  beforeEach(async () => {
    vi.restoreAllMocks();
    ctx = new MockAudioContext();
    engine = new FourDeckWebAudioEngine();
    controller = new MixLabController(engine);
    await controller.initAndLoadTracks({
      customCtx: ctx as unknown as BaseAudioContext,
      decodedBuffers: [
        makeFakeAudioBuffer(MIX_LAB_TRACK_A.durationSec),
        makeFakeAudioBuffer(MIX_LAB_TRACK_B.durationSec),
      ],
    });
  });

  it('loads exactly two fixed demo tracks with Stage 2 precomputed beatgrid and phrase analysis', async () => {
    const state = controller.getState();
    expect(state.loadStatus).toBe('ready');
    expect(state.deckA.isLoaded).toBe(true);
    expect(state.deckB.isLoaded).toBe(true);
    expect(MIX_LAB_TRACK_A.audioUrl).toMatch(/lets-nacho-demo.*\.mp3/);
    expect(MIX_LAB_TRACK_B.audioUrl).toMatch(/humma-demo.*\.mp3/);
    expect(MIX_LAB_TRACK_A.timingProfile.beat_timestamps_ms.length).toBeGreaterThan(100);
    expect(MIX_LAB_TRACK_B.timingProfile.beat_timestamps_ms.length).toBeGreaterThan(100);
    expect(MIX_LAB_TRACK_B.sections.some((s) => s.section_type === 'drop')).toBe(true);
    expect(MIX_LAB_TECHNIQUES.map((t) => t.id)).toEqual([
      'quick_cut',
      'smooth_crossfade',
      'bass_swap',
      'echo_out',
      'filter_transition',
      'beatmix',
      'drop_transition',
    ]);
  });

  it('supports independent play, pause, seek, and playing both tracks together simultaneously', async () => {
    expect(await controller.togglePlayPause(0)).toBe(true);
    expect(controller.getState().deckA.isPlaying).toBe(true);
    expect(controller.getState().deckB.isPlaying).toBe(false);

    ctx.currentTime += 3.5;
    expect(controller.seekTrack(0, 22.0)).toBe(true);
    expect(controller.getState().cursorA).toBeCloseTo(22.0, 2);
    expect(controller.getState().deckA.isPlaying).toBe(true);

    expect(await controller.togglePlayPause(0)).toBe(true);
    expect(controller.getState().deckA.isPaused).toBe(true);

    // Seek Track B while stopped without unexpectedly auto-starting playback
    expect(controller.seekTrack(1, 18.0)).toBe(true);
    expect(controller.getState().deckB.isPlaying).toBe(false);
    expect(controller.getState().cursorB).toBeCloseTo(18.0, 2);

    // Play both together schedules overlapping AudioBufferSourceNodes at the same AudioContext time
    expect(await controller.playBothTogether(true)).toBe(true);
    const s = controller.getState();
    expect(s.isPlayingBoth).toBe(true);
    expect(s.deckA.isPlaying).toBe(true);
    expect(s.deckB.isPlaying).toBe(true);
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);
    expect(deckA.sourceNode?.startedAt).toBeCloseTo(deckB.sourceNode?.startedAt ?? -1, 3);
    expect(deckA.crossfadeGain.gain.value).toBeCloseTo(0.78, 2);
    expect(deckB.crossfadeGain.gain.value).toBeCloseTo(0.78, 2);
  });

  it('executes Quick Cut with sharp ~0.16s gain cut and overlapping source start', async () => {
    await controller.hearTransition('quick_cut');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);
    const state = controller.getState();

    expect(state.activeTransition?.durationSec).toBeCloseTo(0.16, 2);
    expect(deckA.sourceNode).not.toBeNull();
    expect(deckB.sourceNode).not.toBeNull();
    expect(deckA.crossfadeGain.gain.events.some((e) => e.type === 'linear' && e.value === 0)).toBe(true);
    expect(deckB.crossfadeGain.gain.events.some((e) => e.type === 'linear' && e.value === 1)).toBe(true);
  });

  it('executes Smooth Crossfade with equal-power curve steps and gentle low-end trim', async () => {
    await controller.hearTransition('smooth_crossfade');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);

    const linearOut = deckA.crossfadeGain.gain.events.filter((e) => e.type === 'linear');
    const linearIn = deckB.crossfadeGain.gain.events.filter((e) => e.type === 'linear');
    expect(linearOut.length).toBeGreaterThanOrEqual(16);
    expect(linearIn.length).toBeGreaterThanOrEqual(16);
    expect(deckB.eqLow.gain.events.some((e) => e.type === 'set' && e.value === -12)).toBe(true);
    expect(deckA.eqLow.gain.events.some((e) => e.type === 'linear' && e.value === -14)).toBe(true);
  });

  it('executes Bass Swap with midpoint low-EQ cut/boost handover', async () => {
    await controller.hearTransition('bass_swap');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);

    expect(deckB.eqLow.gain.events.some((e) => e.type === 'set' && e.value === -28)).toBe(true);
    expect(deckB.eqLow.gain.events.some((e) => e.type === 'linear' && e.value === 0)).toBe(true);
    expect(deckA.eqLow.gain.events.some((e) => e.type === 'linear' && e.value === -28)).toBe(true);
  });

  it('executes Echo Out with beat-synced echo delay, feedback decay, and dry signal cut', async () => {
    await controller.hearTransition('echo_out');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);

    expect(deckA.echoDelay.delayTime.value).toBeGreaterThan(0.2);
    expect(deckA.echoSend.gain.events.some((e) => e.type === 'linear' && e.value >= 0.8)).toBe(true);
    expect(deckA.echoFeedback.gain.events.some((e) => e.type === 'set' && e.value === 0.56)).toBe(true);
    expect(deckA.echoFeedback.gain.events.some((e) => e.type === 'linear' && e.value === 0)).toBe(true);
    expect(deckA.crossfadeGain.gain.events.some((e) => e.type === 'linear' && e.value === 0)).toBe(true);
    expect(deckB.crossfadeGain.gain.events.some((e) => e.type === 'linear' && e.value === 1)).toBe(true);
  });

  it('executes Filter Transition with resonant high-pass sweep on Track A and bass open on Track B', async () => {
    await controller.hearTransition('filter_transition');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);

    expect(deckA.filter.type).toBe('highpass');
    expect(deckA.filter.Q.events.some((e) => e.value >= 3.5)).toBe(true);
    expect(deckA.filter.frequency.events.some((e) => e.type === 'exp' && e.value >= 5000)).toBe(true);
    expect(deckB.eqLow.gain.events.some((e) => e.type === 'set' && e.value === -26)).toBe(true);
    expect(deckB.eqLow.gain.events.some((e) => e.type === 'linear' && e.value === 0)).toBe(true);
  });

  it('executes Beatmix with progressive High/Mid/Low 3-band EQ handover and tempo lock', async () => {
    await controller.hearTransition('beatmix');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);
    const state = controller.getState();

    expect(state.activeTransition?.tempoMatchRatio).toBeCloseTo(1.0, 2);
    expect(deckB.eqHigh.gain.events.some((e) => e.type === 'set' && e.value === -16)).toBe(true);
    expect(deckB.eqMid.gain.events.some((e) => e.type === 'set' && e.value === -14)).toBe(true);
    expect(deckB.eqLow.gain.events.some((e) => e.type === 'set' && e.value === -24)).toBe(true);
    expect(deckA.eqLow.gain.events.some((e) => e.type === 'linear' && e.value === -24)).toBe(true);
  });

  it('executes Drop Transition landing incoming slam directly on Track B drop cue', async () => {
    await controller.hearTransition('drop_transition');
    const deckA = getDeckChain(engine, 0);
    const deckB = getDeckChain(engine, 1);
    const state = controller.getState();

    // Build duration * 0.88 leads smoothly straight into Track B's 29.908s analyzed drop downbeat
    const expectedCueB = MIX_LAB_TRACK_B.defaultDropCueSec - (state.activeTransition?.durationSec ?? 0) * 0.88;
    expect(deckB.sourceNode?.startOffset).toBeCloseTo(expectedCueB, 2);
    expect(deckA.filter.type).toBe('highpass');
    expect(deckA.filter.Q.events.some((e) => e.value === 5.2)).toBe(true);
    expect(deckA.echoSend.gain.events.some((e) => e.type === 'linear' && e.value === 0.58)).toBe(true);
    expect(deckB.crossfadeGain.gain.events.some((e) => e.type === 'linear' && e.value === 1)).toBe(true);
  });

  it('replays the last transition cleanly and resets the demo back to pristine initial state', async () => {
    await controller.hearTransition('echo_out');
    const firstCueA = controller.getState().activeTransition?.fromCueSec;
    const firstCueB = controller.getState().activeTransition?.toCueSec;

    ctx.currentTime += 5.0;
    const replayed = await controller.replayTransition();
    expect(replayed).toBe(true);
    expect(controller.getState().activeTransition?.techniqueId).toBe('echo_out');
    expect(controller.getState().activeTransition?.fromCueSec).toBeCloseTo(firstCueA ?? -1, 1);
    expect(controller.getState().activeTransition?.toCueSec).toBeCloseTo(firstCueB ?? -1, 2);

    controller.resetDemo();
    const afterReset = controller.getState();
    expect(afterReset.activeTransition).toBeNull();
    expect(afterReset.deckA.isPlaying).toBe(false);
    expect(afterReset.deckB.isPlaying).toBe(false);
    expect(afterReset.cursorA).toBe(0);
    expect(afterReset.cursorB).toBe(0);
    expect(afterReset.deckA.isLoaded).toBe(true);
    expect(afterReset.deckB.isLoaded).toBe(true);
  });

  it('stores plain-English calibration feedback and exits calibration mode cleanly without clearing engine mode', () => {
    controller.setFeedback('bass_swap', { verdict: 'works_well', note: 'Tight kick handoff.' });
    const fb = controller.getState().feedbackByTechnique.bass_swap;
    expect(fb.verdict).toBe('works_well');
    expect(fb.note).toBe('Tight kick handoff.');

    controller.dispose();
    expect((engine as unknown as { calibrationMode: boolean }).calibrationMode).toBe(false);
  });

  it.each<MixLabTechniqueId>([
    'quick_cut',
    'smooth_crossfade',
    'bass_swap',
    'echo_out',
    'filter_transition',
    'beatmix',
    'drop_transition',
  ])('completes audition scheduling and emits execution telemetry for %s', async (techId) => {
    const ok = await controller.hearTransition(techId);
    expect(ok).toBe(true);
    const exec = controller.getState().lastExecution;
    expect(exec).not.toBeNull();
    expect(exec?.fromDeckId).toBe(0);
    expect(exec?.toDeckId).toBe(1);
    expect(exec?.durationSec).toBeGreaterThan(0.1);
  });
});
