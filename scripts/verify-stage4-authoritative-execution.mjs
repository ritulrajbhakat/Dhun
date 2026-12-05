// Deterministic Stage 4 Verification:
// Authoritative Backend Plan -> Web Audio Sample-Accurate Execution Contract,
// Stale-Plan Rejection (Revision / Fingerprint / Version / DJ Level / Mood),
// Recovery on Pause / Resume / Seek / Skip / Missed Boundary, and Honest Telemetry.

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const esbuild = require(path.join(rootDir, 'node_modules', 'esbuild'));

function loadTs(relPath) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(rootDir, relPath)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
  });
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', out.outputFiles[0].text)(mod.exports, require, mod);
  return mod.exports;
}

const { FourDeckWebAudioEngine } = loadTs('src/audio/WebAudioEngine.ts');

class InstrumentedParam {
  constructor(name, v = 1.0) {
    this.name = name;
    this.value = v;
    this.events = [];
  }
  cancelScheduledValues(t) {
    this.events.push({ op: 'cancel', t });
  }
  setValueAtTime(v, t) {
    this.events.push({ op: 'set', v, t });
    this.value = v;
  }
  linearRampToValueAtTime(v, t) {
    this.events.push({ op: 'linear', v, t });
    this.value = v;
  }
  exponentialRampToValueAtTime(v, t) {
    this.events.push({ op: 'exp', v, t });
    this.value = v;
  }
  setTargetAtTime(v, t, tc) {
    this.events.push({ op: 'target', v, t, tc });
    this.value = v;
  }
}

class MockNode {
  connect(dest) { return dest; }
  disconnect() {}
}

class MockAudioContext {
  constructor(startTime = 100.0) {
    this.sampleRate = 44100;
    this.currentTime = startTime;
    this.state = 'running';
    this.destination = new MockNode();
    this.sources = [];
  }
  createGain() { return Object.assign(new MockNode(), { gain: new InstrumentedParam('gain', 1.0) }); }
  createBiquadFilter() {
    return Object.assign(new MockNode(), {
      type: 'allpass',
      frequency: new InstrumentedParam('frequency', 1000),
      Q: new InstrumentedParam('Q', 1.0),
      gain: new InstrumentedParam('gain', 0.0),
    });
  }
  createDelay() { return Object.assign(new MockNode(), { delayTime: new InstrumentedParam('delayTime', 0.3) }); }
  createDynamicsCompressor() {
    return Object.assign(new MockNode(), {
      threshold: new InstrumentedParam('threshold', -1),
      knee: new InstrumentedParam('knee', 0),
      ratio: new InstrumentedParam('ratio', 20),
      attack: new InstrumentedParam('attack', 0.002),
      release: new InstrumentedParam('release', 0.05),
    });
  }
  createAnalyser() {
    return Object.assign(new MockNode(), {
      fftSize: 256,
      smoothingTimeConstant: 0.8,
      getByteTimeDomainData(a) { a.fill(128); },
    });
  }
  createBufferSource() {
    const src = Object.assign(new MockNode(), {
      buffer: null,
      playbackRate: new InstrumentedParam('playbackRate', 1.0),
      onended: null,
      started: null,
      stoppedAt: null,
      start(when = 0, offset = 0) {
        this.started = { when, offset };
      },
      stop(when = 0) {
        this.stoppedAt = when;
      },
    });
    this.sources.push(src);
    return src;
  }
}

function makeBuf(durationSec = 180) {
  const sampleRate = 44100;
  const len = Math.floor(durationSec * sampleRate);
  const data = new Float32Array(Math.min(len, sampleRate * 4)).fill(0.2);
  return {
    duration: durationSec,
    sampleRate,
    length: len,
    numberOfChannels: 2,
    getChannelData: () => data,
  };
}

function makeAuthPlan(overrides = {}) {
  return {
    id: 'plan_auth_A_to_B',
    room_id: 'rm_stage4',
    from_submission_id: 'sub_A',
    to_submission_id: 'sub_B',
    from_cue_out_sec: 110.5,
    to_cue_in_sec: 14.25,
    primary_technique: 'timed_bass_swap',
    primary_duration_sec: 12.0,
    alternative_techniques_json: JSON.stringify(['eq3_handover']),
    tempo_compatibility: 0.96,
    beatgrid_confidence: 0.91,
    downbeat_aligned: true,
    beat_phase_aligned: true,
    transient_aligned: true,
    phrase_compatible: true,
    vocal_overlap_safe: true,
    energy_progression: 'build',
    confidence: 0.89,
    is_safe_beatmix: true,
    fallback_technique: 'safe_quick_cut',
    status: 'verified',
    beatmix_ready: true,
    fallback_ready: true,
    transition_executable: true,
    from_audio_fingerprint: 'fp_A_v1',
    to_audio_fingerprint: 'fp_B_v1',
    from_analysis_version: 2,
    to_analysis_version: 3,
    dj_level: 2,
    mood_id: 'house_party',
    queue_revision: 7,
    superseded: false,
    incoming_playback_rate: 1.016,
    outgoing_target_rate: 1.0,
    beat_alignment_offset_sec: 0.012,
    scheduled_execution_sec: 110.5,
    bpm_relationship: 'direct_match',
    current_bpm: 124.0,
    incoming_bpm: 122.0,
    outgoing_section_type: 'chorus',
    incoming_section_type: 'verse',
    vocal_overlap_policy: 'avoid_vocal_clash',
    vocal_handover_type: 'clean_instrumental',
    duration_beats: 24,
    eq_bass_handover_schedule_json: JSON.stringify({ handover_fraction: 0.52 }),
    created_at: Date.now(),
    ...overrides,
  };
}

function setupDecks(engine, metaAOverrides = {}, metaBOverrides = {}) {
  engine.loadDecodedDeckBuffer(0, makeBuf(180), {
    submissionId: 'sub_A',
    cacheId: 'cache_A',
    title: 'Track A',
    artist: 'Artist A',
    bpm: 124,
    camelotKey: '8A',
    audioFingerprint: 'fp_A_v1',
    analysisVersion: 2,
    ...metaAOverrides,
  });
  engine.loadDecodedDeckBuffer(1, makeBuf(180), {
    submissionId: 'sub_B',
    cacheId: 'cache_B',
    title: 'Track B',
    artist: 'Artist B',
    bpm: 122,
    camelotKey: '9A',
    audioFingerprint: 'fp_B_v1',
    analysisVersion: 3,
    ...metaBOverrides,
  });
}

// ============================================================================
// TEST 1: Authoritative Backend Plan Governs Cues, Technique, Rate & Lookahead
// ============================================================================
{
  const ctx = new MockAudioContext(100.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');

  const outcomes = [];
  const executions = [];
  engine.setCallbacks({
    onTransitionOutcome: (o) => outcomes.push(o),
    onTechniqueExecuted: (e) => executions.push(e),
  });

  setupDecks(engine);
  const plan = makeAuthPlan();
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [plan],
  });

  assert.equal(engine.startDeck(0, 1.0, 0), true);
  // Deck 0 started at ctx.currentTime = 100.0, offset 0 => scheduled_execution_sec = 110.5 corresponds to ctxTime = 210.5s
  const scheduled = engine.schedulePlannedTransition(0, 1);
  assert(scheduled, 'Authoritative plan must schedule cleanly');
  assert.equal(scheduled.authoritative, true);
  assert.equal(scheduled.plan_id, 'plan_auth_A_to_B');
  assert.equal(scheduled.outgoing_mix_out_sec, 110.5);
  assert.equal(scheduled.incoming_mix_in_sec, 14.25);
  assert.equal(scheduled.selected_technique, 'timed_bass_swap');
  assert.equal(scheduled.duration_sec, 12.0);
  assert.equal(scheduled.scheduled_execution_sec, 110.5);
  assert(outcomes.some((o) => o.status === 'scheduled'), 'Scheduling must emit scheduled lifecycle outcome');

  // Tick far before lookahead window (pos = 100s < 110.5 - 0.65): must NOT execute yet
  ctx.currentTime = 200.0;
  engine.processClockTick();
  assert.equal(executions.length, 0, 'Must not trigger before lookahead window');

  // Tick inside lookahead window [target - 0.65, target - 0.05): pos = 110.1s -> exactCtxTime = 210.5s
  ctx.currentTime = 210.1;
  engine.processClockTick();
  assert.equal(executions.length, 1, 'Lookahead window must schedule sample-accurate execution once');
  assert.equal(executions[0].beatmixVerified, true);
  assert.equal(executions[0].outcomeStatus, 'executed');
  assert.equal(executions[0].timingDeviationMs, 0, 'Sample-accurate lookahead should achieve 0.0ms deviation');
  assert.equal(engine.decks[1].sourceNode.started.when, 210.5, 'BufferSource must commit at exact future AudioContext time');
  assert.equal(engine.decks[1].sourceNode.started.offset, 14.25, 'BufferSource must start at backend to_cue_in_sec');
  assert.equal(engine.decks[1].playbackRate, 1.016, 'Incoming deck must apply backend incoming_playback_rate');
  assert(
    engine.decks[1].sourceNode.playbackRate.events.some((e) => e.op === 'set' && e.v === 1.016 && e.t === 210.5 + 12.0),
    'Incoming playbackRate recovery ramp must hold 1.016 through end of mix'
  );

  // Check EQ/Crossfade automation was anchored at exactCtxTime (210.5s), NOT 210.1s!
  assert(
    engine.decks[1].crossfadeGain.gain.events.some((e) => e.op === 'set' && e.t === 210.5 && e.v === 0.0),
    'Deck 1 crossfadeGain must anchor to 0.0 at exact future AudioContext time 210.5'
  );
  assert(
    engine.decks[1].crossfadeGain.gain.events.some((e) => e.op === 'linear' && e.t === 210.5 + 12.0 * 0.65 && e.v === 1.0),
    'Deck 1 crossfadeGain must ramp to 1.0 at timed_bass_swap 0.65 endpoint (218.3s)'
  );
  assert(
    engine.decks[0].crossfadeGain.gain.events.some((e) => e.op === 'linear' && e.t === 222.5 && e.v === 0.0),
    'Deck 0 crossfadeGain must ramp to 0.0 at 210.5 + 12.0s'
  );
  assert(
    engine.decks[1].eqLow.gain.events.some((e) => e.op === 'set' && e.t === 210.5 && e.v === -28),
    'Deck 1 eqLow must anchor at -28dB at exact future AudioContext time 210.5'
  );
  const execOutcome = outcomes.find((o) => o.status === 'executed');
  assert(execOutcome, 'Must emit executed lifecycle outcome');
  assert.equal(execOutcome.timing_deviation_ms, 0);
}

// ============================================================================
// TEST 2: Stale-Plan Rejection (Superseded, Fingerprint, Analysis Version, Level/Mood)
// ============================================================================
{
  const ctx = new MockAudioContext(50.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');

  const outcomes = [];
  const recoveries = [];
  engine.setCallbacks({
    onTransitionOutcome: (o) => outcomes.push(o),
    onTransitionRecoveryNeeded: (r, d) => recoveries.push({ r, d }),
  });
  setupDecks(engine);
  assert.equal(engine.startDeck(0, 1.0, 0), true);

  // 2a: Wrong DJ level
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [makeAuthPlan({ id: 'plan_2a', dj_level: 3 })],
  });
  assert.equal(engine.schedulePlannedTransition(0, 1), null, 'Mismatched dj_level must reject stale backend plan');
  assert(recoveries.length >= 1, 'Stale plan must trigger recovery request');

  // 2b: Changed audio fingerprint on Deck 1
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [makeAuthPlan({ id: 'plan_2b', to_audio_fingerprint: 'fp_B_STALE' })],
  });
  assert.equal(engine.schedulePlannedTransition(0, 1), null, 'Mismatched to_audio_fingerprint must reject stale backend plan');

  // 2c: Changed analysis version
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [makeAuthPlan({ id: 'plan_2c', from_analysis_version: 99 })],
  });
  assert.equal(engine.schedulePlannedTransition(0, 1), null, 'Mismatched analysis_version must reject stale backend plan');

  // 2d: Superseded plan cannot execute even if passed directly via pre-execution check
  const activeValid = makeAuthPlan({ id: 'plan_2d' });
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [activeValid],
  });
  const sched = engine.schedulePlannedTransition(0, 1);
  assert(sched);
  // Queue updates and marks activeValid superseded before execution fires!
  engine.syncAuthoritativeContext({
    queueRevision: 8,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [{ ...activeValid, superseded: true }],
  });
  assert.equal(engine.executePlannedTransition(sched, 160.0), false, 'Superseded plan must fail pre-execution validation');
  assert(outcomes.some((o) => o.status === 'interrupted'), 'Pre-execution stale rejection must emit interrupted outcome');

  // 2e: Deterministic plan_<from>_to_<to> ID updated at a newer queue_revision & dj_level must NOT stay poisoned
  engine.syncAuthoritativeContext({
    queueRevision: 9,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [makeAuthPlan({ id: 'plan_2a', queue_revision: 9, dj_level: 2 })],
  });
  const unpoisoned = engine.schedulePlannedTransition(0, 1);
  assert(unpoisoned && unpoisoned.queue_revision === 9, 'Fresh revision sharing deterministic plan ID must schedule cleanly');
}

// ============================================================================
// TEST 3: Pause / Resume / Seek / Skip & Missed-Boundary Degradation Recovery
// ============================================================================
{
  const ctx = new MockAudioContext(10.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');

  const outcomes = [];
  const recoveries = [];
  engine.setCallbacks({
    onTransitionOutcome: (o) => outcomes.push(o),
    onTransitionRecoveryNeeded: (r, d) => recoveries.push({ r, d }),
  });

  setupDecks(engine);
  const plan = makeAuthPlan({ id: 'plan_test5_missed', scheduled_execution_sec: 100.0, from_cue_out_sec: 112.0 });
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [plan],
  });
  assert.equal(engine.startDeck(0, 1.0, 0), true);
  assert(engine.schedulePlannedTransition(0, 1));

  // Pause at 40s
  ctx.currentTime = 50.0;
  assert.equal(engine.pauseDeck(0), true);
  assert.equal(engine.decks[0].isPaused, true);
  assert.equal(engine.decks[0].pausedAtPosSec, 40.0);
  assert(outcomes.some((o) => o.status === 'interrupted' && o.interruption_reason === 'deck_paused'));

  // Resume reloads active plan recovery path cleanly
  ctx.currentTime = 55.0;
  assert.equal(engine.resumeDeck(0), true);
  assert.equal(engine.decks[0].isPlaying, true);
  assert(recoveries.some((r) => r.r === 'deck_resumed'));
  assert(engine.schedulePlannedTransition(0, 1));

  // Seek before cue point recovers cleanly
  ctx.currentTime = 60.0;
  assert.equal(engine.seekDeck(0, 75.0), true);
  assert(outcomes.some((o) => o.status === 'interrupted' && o.interruption_reason === 'host_seek'));

  // Skip emits host_skipped = true and interrupted outcome
  assert(engine.schedulePlannedTransition(0, 1));
  assert.equal(engine.skipDeck(0), true);
  assert(outcomes.some((o) => o.status === 'interrupted' && o.host_skipped === true));
}

// ============================================================================
// TEST 4: Unverified Backend Fallback Never Claims Verified Beatmix
// ============================================================================
{
  const ctx = new MockAudioContext(10.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');

  const outcomes = [];
  const executions = [];
  engine.setCallbacks({
    onTransitionOutcome: (o) => outcomes.push(o),
    onTechniqueExecuted: (e) => executions.push(e),
  });
  setupDecks(engine);
  const fallbackPlan = makeAuthPlan({
    id: 'plan_fallback_B',
    primary_technique: 'safe_quick_cut',
    primary_duration_sec: 2.0,
    is_safe_beatmix: false,
    beatmix_ready: false,
    fallback_ready: true,
    status: 'fallback_required',
    bpm_relationship: 'no_beatmatch',
    beatgrid_confidence: 0.31,
    scheduled_execution_sec: 100.0,
    from_cue_out_sec: 102.0,
  });
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [fallbackPlan],
  });
  assert.equal(engine.startDeck(0, 1.0, 0), true);
  const sched = engine.schedulePlannedTransition(0, 1);
  assert(sched);
  assert.equal(sched.beatmix_verified, false);

  ctx.currentTime = 109.7; // 10s + 99.7s -> pos = 99.7s, inside [99.35, 99.95)
  engine.processClockTick();
  assert.equal(executions.length, 1);
  assert.equal(executions[0].beatmixVerified, false, 'Fallback transition must NEVER claim beatmixVerified = true');
  assert.equal(executions[0].outcomeStatus, 'degraded', 'Fallback execution must record status = degraded');
  assert(outcomes.some((o) => o.status === 'degraded' && o.beat_alignment_maintained === false));
}

// ============================================================================
// TEST 5: Missed Boundary Triggers Fallback Degradation When Backend Plan Missing
// ============================================================================
{
  const ctx = new MockAudioContext(10.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');

  const outcomes = [];
  const executions = [];
  engine.setCallbacks({
    onTransitionOutcome: (o) => outcomes.push(o),
    onTechniqueExecuted: (e) => executions.push(e),
  });
  setupDecks(engine);
  const plan = makeAuthPlan({ id: 'plan_test5_missed', scheduled_execution_sec: 100.0, from_cue_out_sec: 112.0 });
  engine.syncAuthoritativeContext({
    queueRevision: 7,
    djLevel: 2,
    moodId: 'house_party',
    activePlans: [plan],
  });
  assert.equal(engine.startDeck(0, 1.0, 0), true);
  assert(engine.schedulePlannedTransition(0, 1));

  // Simulate background timer throttling jumping straight past scheduled boundary (+3s) with no newer replan available
  ctx.currentTime = 113.0; // pos = 103.0s > scheduled_execution_sec (100.0) + 1.5s
  engine.processClockTick();
  assert.equal(executions.length, 1, 'Missed boundary without newer replan should execute safe degraded fallback');
  assert.equal(executions[0].outcomeStatus, 'degraded');
  assert.equal(executions[0].beatmixVerified, false);
  assert(outcomes.some((o) => o.status === 'degraded'));
}

console.log('PASSED: Stage 4 authoritative plan contract, sample-accurate AudioContext lookahead, stale-plan rejection, lifecycle telemetry & recovery checks.');
