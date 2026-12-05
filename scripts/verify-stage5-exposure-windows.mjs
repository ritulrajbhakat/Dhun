// Stage 5 Deterministic Verification:
// Independent Minimum Listening Guard (10-12s), Verified Meaningful Hook Exposure (10-15s),
// Soft Target Window (120-150s), Hard Maximum Exposure Cap (180s) & Graceful Missing-Hook Handling.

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

const {
  computeExposureWindowPolicy,
  extractVerifiedHookWindows,
  planDjTransition,
  createTempoPolicyForLevel,
  TransitionTimelineScheduler,
} = loadTs('src/audio/TransitionDecisionEngine.ts');
const { FourDeckWebAudioEngine, planMusicalPerformanceWindow } = loadTs('src/audio/WebAudioEngine.ts');

class MockParam {
  constructor(v = 1) { this.value = v; this.ev = []; }
  cancelScheduledValues(t) { this.ev.push(['cancel', t]); }
  setValueAtTime(v, t) { this.value = v; this.ev.push(['set', v, t]); }
  linearRampToValueAtTime(v, t) { this.value = v; this.ev.push(['lin', v, t]); }
  exponentialRampToValueAtTime(v, t) { this.value = v; this.ev.push(['exp', v, t]); }
  setTargetAtTime(v, t) { this.value = v; this.ev.push(['tgt', v, t]); }
}
const mkNode = () => ({ connect() {}, disconnect() {} });
function makeCtx(start = 10.0) {
  return {
    sampleRate: 44100,
    currentTime: start,
    state: 'running',
    destination: mkNode(),
    createGain: () => ({ ...mkNode(), gain: new MockParam(1) }),
    createBiquadFilter: () => ({ ...mkNode(), type: 'allpass', frequency: new MockParam(1000), Q: new MockParam(1), gain: new MockParam(0) }),
    createDelay: () => ({ ...mkNode(), delayTime: new MockParam(0.3) }),
    createDynamicsCompressor: () => ({ ...mkNode(), threshold: new MockParam(-1), knee: new MockParam(0), ratio: new MockParam(20), attack: new MockParam(0.002), release: new MockParam(0.05) }),
    createAnalyser: () => ({ ...mkNode(), fftSize: 256, smoothingTimeConstant: 0.8, getByteTimeDomainData(a) { a.fill(128); } }),
    createBufferSource: () => ({ ...mkNode(), buffer: null, playbackRate: new MockParam(1), onended: null, started: null, start(w = 0, o = 0) { this.started = { w, o }; }, stop() {} }),
  };
}
function makeBuf(durationSec) {
  return { duration: durationSec, sampleRate: 44100, length: Math.floor(durationSec * 44100), numberOfChannels: 2, getChannelData: () => new Float32Array(44100).fill(0.2) };
}
function makeTiming(bpm, durationSec) {
  const stepMs = Math.round(60000 / bpm);
  const beats = [];
  const downbeats = [];
  for (let ms = 0; ms <= durationSec * 1000; ms += stepMs) {
    beats.push(ms);
    if ((beats.length - 1) % 4 === 0) downbeats.push(ms);
  }
  return {
    average_bpm: bpm,
    beatgrid_confidence: 0.90,
    bpm_confidence: 0.90,
    downbeat_confidence: 0.88,
    downbeat_offset_ms: 0,
    is_variable_tempo: false,
    tempo_drift_bpm: 0.1,
    meter: { beats_per_bar: 4, beat_unit: 4, confidence: 0.9, meter_label: '4/4' },
    tempo_map: [],
    beat_timestamps_ms: beats,
    downbeat_timestamps_ms: downbeats,
    hook_candidates: [],
  };
}

// ============================================================================
// TEST 1: Four Independent Policy Bounds & No L1-L4 Tight 52/68/110s Truncation
// ============================================================================
{
  const polHigh = computeExposureWindowPolicy(280, 0.85);
  const polLow = computeExposureWindowPolicy(280, 0.45);
  assert(polHigh.minListeningSec >= 10 && polHigh.minListeningSec <= 12);
  assert(polLow.minListeningSec >= 10 && polLow.minListeningSec <= 12);
  assert(polHigh.minHookExposureSec >= 10 && polHigh.minHookExposureSec <= 15);
  assert(polLow.minHookExposureSec >= 10 && polLow.minHookExposureSec <= 15);
  assert(polHigh.targetWindowSec >= 120 && polHigh.targetWindowSec <= 150);
  assert(polLow.targetWindowSec >= 120 && polLow.targetWindowSec <= 150);
  assert.equal(polHigh.hardMaxExposureSec, 180);

  // Even at DJ Level 4, long body tracks must NOT truncate at 52s/68s!
  const longSections = [
    { section_type: 'intro', start_ms: 0, end_ms: 16000, energy_level: 0.4, confidence: 0.85 },
    { section_type: 'verse', start_ms: 16000, end_ms: 75000, energy_level: 0.72, confidence: 0.85 },
    { section_type: 'chorus', start_ms: 75000, end_ms: 105000, energy_level: 0.92, confidence: 0.88 },
    { section_type: 'groove', start_ms: 105000, end_ms: 155000, energy_level: 0.78, confidence: 0.84 },
    { section_type: 'outro', start_ms: 155000, end_ms: 210000, energy_level: 0.45, confidence: 0.85 },
  ];
  const winL4 = planMusicalPerformanceWindow({ submissionId: 'long1', cacheId: 'c', title: 'Long', artist: 'A', bpm: 124, sections: longSections }, 210, 4, 0.80, new Set());
  assert(winL4.cueOutSec >= 120, `Level 4 must respect 120-150s soft target window instead of truncating at 52s (got cueOutSec=${winL4.cueOutSec})`);
  assert(winL4.cueOutSec - winL4.cueInSec <= 180.0, 'Window span must remain <= 180s hard max');
}

// ============================================================================
// TEST 2: Real Playback Hook Counting Uses Verified Section Boundaries ONLY
// ============================================================================
{
  const uncertainSections = [
    { section_type: 'chorus', start_ms: 0, end_ms: 40000, energy_level: 0.9, confidence: 0.30 },
  ];
  assert.equal(extractVerifiedHookWindows(uncertainSections, null, 180).length, 0, 'Low-confidence chorus must NOT qualify as verified hook');

  const unalignedProfile = {
    ...makeTiming(124, 180),
    hook_candidates: [
      { id: 'h1', track_id: 't1', audio_start_ms: 10000, audio_end_ms: 40000, dhun_musical_score: 0.85, combined_hook_score: 0.85, alignment_status: 'unverified', alignment_offset_ms: 0, dj_usability_score: 0.5, is_audience_popular: true, is_musical_hook: true, is_aligned_hook: false, is_usable_entry: false, is_usable_exit: false, candidate_type: 'chorus', entry_cue_ms: 10000, exit_cue_ms: 40000 },
    ],
  };
  assert.equal(extractVerifiedHookWindows([], unalignedProfile, 180).length, 0, 'Unaligned hook candidate must NOT satisfy hook verification');

  // Verify live clock counting inside WebAudioEngine: uncertain sections yield 0.0 hookExposureSec!
  const ctx = makeCtx(10.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.loadDecodedDeckBuffer(0, makeBuf(180), {
    submissionId: 's_uncertain', cacheId: 'c1', title: 'Uncertain Hooks', artist: 'A', bpm: 124,
    sections: uncertainSections,
  });
  engine.startDeck(0, 1.0, 1.0, 0);
  for (let i = 1; i <= 50; i++) {
    ctx.currentTime = 10.0 + i * 0.5; // 25 seconds playback inside uncertain chorus
    engine.processClockTick();
  }
  assert(engine.decks[0].listeningSeconds >= 24.0, 'Listening seconds must track real playback');
  assert.equal(engine.decks[0].hookExposureSec, 0, 'Uncertain hooks must NOT accumulate hookExposureSec');
}

// ============================================================================
// TEST 3: Policy Independence (Min Listening != Hook Satisfied; Soft Target != Forced Cut)
// ============================================================================
{
  const scheduler = new TransitionTimelineScheduler();
  const trackWithLateHook = {
    trackId: 't_hook',
    deckId: 0,
    title: 'Hook Track',
    artist: 'DJ',
    durationSec: 180,
    currentPosSec: 0,
    cueInSec: 40, // started at 40s (verse/chorus)
    bpm: 124,
    sections: [
      { section_type: 'verse', start_ms: 0, end_ms: 50000, energy_level: 0.65, confidence: 0.85 },
      { section_type: 'chorus', start_ms: 50000, end_ms: 95000, energy_level: 0.94, confidence: 0.92 },
      { section_type: 'outro', start_ms: 130000, end_ms: 180000, energy_level: 0.40, confidence: 0.88 },
    ],
    timingProfile: makeTiming(124, 180),
  };
  const nextTrack = {
    trackId: 't_next', deckId: 1, title: 'Next Track', artist: 'DJ2', durationSec: 180, currentPosSec: 0, bpm: 124,
    sections: [{ section_type: 'groove', start_ms: 0, end_ms: 90000, energy_level: 0.8, confidence: 0.88 }],
    timingProfile: makeTiming(124, 180),
  };

  const plan = scheduler.scheduleOrReplan(trackWithLateHook, nextTrack, {
    djLevel: 2, moodId: 'house_party', targetEnergy: 0.75, recentTechniques: [], tempoPolicy: createTempoPolicyForLevel(2),
  });
  assert.equal(plan.hook_verified, true);
  assert(plan.outgoing_mix_out_sec >= 62.0, `Planner must NOT exit before meaningful verified hook playback (got ${plan.outgoing_mix_out_sec}s)`);

  // Min listening guard checks REAL elapsed listeningSeconds (even when pos = 44s > 10s because cueInSec = 40s!)
  assert.equal(
    scheduler.evaluateClockTick(44.0, 180, { listeningSeconds: 4.0, hookExposureSec: 15.0, cueInSec: 40.0 }),
    'wait',
    'Min listening guard must block exit at 4s listening even if cueInSec=40s and hook already satisfied'
  );

  // Reaching 135s soft target well before planned 145s exit must NOT force an automatic cut!
  scheduler.setAuthoritativePlan({
    ...plan,
    scheduled_execution_sec: 148.0,
    target_window_sec: 125.0,
  });
  assert.equal(
    scheduler.evaluateClockTick(128.0, 180, { listeningSeconds: 88.0, hookExposureSec: 20.0, cueInSec: 40.0 }),
    'wait',
    'Soft performance target must NOT force a premature cut before planned exit boundary'
  );
}

// ============================================================================
// TEST 4: Hard Maximum Exposure (180s) Enforces Exit + Safe Fallback Without Unsafe Beatmix
// ============================================================================
{
  const overlongSections = [
    { section_type: 'intro', start_ms: 0, end_ms: 20000, energy_level: 0.4, confidence: 0.85 },
    { section_type: 'groove', start_ms: 20000, end_ms: 170000, energy_level: 0.8, confidence: 0.85 },
    { section_type: 'chorus', start_ms: 170000, end_ms: 260000, energy_level: 0.92, confidence: 0.88 },
    { section_type: 'outro', start_ms: 260000, end_ms: 320000, energy_level: 0.35, confidence: 0.85 },
  ];
  // 4a: Unaligned / low-beatgrid long track approaching 180s -> MUST use safe fallback instead of unsafe beatmix!
  const unalignedLongOut = {
    trackId: 'over_long_unaligned', deckId: 0, title: 'Extended Marathon', artist: 'DJ',
    durationSec: 320, currentPosSec: 0, cueInSec: 0, bpm: 124,
    sections: [], // no phrases, no downbeat timing profile
    timingProfile: null,
  };
  const incTrack = {
    trackId: 'inc_1', deckId: 1, title: 'Next', artist: 'DJ', durationSec: 180, currentPosSec: 0, bpm: 100,
    sections: [{ section_type: 'groove', start_ms: 0, end_ms: 90000, energy_level: 0.8, confidence: 0.8 }],
    timingProfile: makeTiming(100, 180),
  };
  const capFallbackPlan = planDjTransition(unalignedLongOut, incTrack, {
    djLevel: 2, moodId: 'house_party', targetEnergy: 0.75, recentTechniques: [], tempoPolicy: createTempoPolicyForLevel(2),
  });
  assert(capFallbackPlan.scheduled_execution_sec <= 180.0, `Must strictly enforce <=180s cap (got ${capFallbackPlan.scheduled_execution_sec})`);
  assert.equal(capFallbackPlan.max_exposure_enforced, true);
  assert.equal(capFallbackPlan.selected_exit_reason, 'hard_max_exposure_fallback');
  assert.equal(capFallbackPlan.selected_technique, 'safe_quick_cut');
  assert.equal(capFallbackPlan.bpm_relationship, 'no_beatmatch');

  // 4b: Aligned 320s track with cueInSec = 10 -> hard max exit strictly <= 190.0s (cueIn + 180s)
  const ctx = makeCtx(10.0);
  const engine = new FourDeckWebAudioEngine();
  engine.init(ctx);
  engine.setDjLevel(2);
  engine.setMoodId('house_party');
  engine.loadDecodedDeckBuffer(0, makeBuf(320), {
    submissionId: 'sub_overlong', cacheId: 'c_ol', title: 'Overlong', artist: 'A', bpm: 124,
    sections: overlongSections,
    timingProfile: makeTiming(124, 320),
  });
  const deckCueIn = engine.decks[0].cueInSec;
  assert(
    engine.decks[0].cueOutSec <= deckCueIn + 180.01,
    `WebAudioEngine performance window cueOutSec (${engine.decks[0].cueOutSec}) must be capped <= cueIn (${deckCueIn}) + 180s`
  );
}

// ============================================================================
// TEST 5: Missing / Uncertain Hook Track Plays Safely Without Stalling Forever
// ============================================================================
{
  const noHookOut = {
    trackId: 't_nohook', deckId: 0, title: 'Ambient Groove', artist: 'DJ',
    durationSec: 160, currentPosSec: 0, cueInSec: 0, bpm: 122,
    sections: [
      { section_type: 'verse', start_ms: 0, end_ms: 70000, energy_level: 0.60, confidence: 0.80 },
      { section_type: 'groove', start_ms: 70000, end_ms: 130000, energy_level: 0.65, confidence: 0.82 },
      { section_type: 'outro', start_ms: 130000, end_ms: 160000, energy_level: 0.35, confidence: 0.85 },
    ],
    timingProfile: makeTiming(122, 160),
  };
  const inc = {
    trackId: 't_inc', deckId: 1, title: 'Next', artist: 'DJ2', durationSec: 160, currentPosSec: 0, bpm: 122,
    sections: [{ section_type: 'groove', start_ms: 0, end_ms: 80000, energy_level: 0.70, confidence: 0.85 }],
    timingProfile: makeTiming(122, 160),
  };
  const scheduler = new TransitionTimelineScheduler();
  const plan = scheduler.scheduleOrReplan(noHookOut, inc, {
    djLevel: 2, moodId: 'cocktail_lounge', targetEnergy: 0.6, recentTechniques: [], tempoPolicy: createTempoPolicyForLevel(2),
  });
  assert.equal(plan.hook_verified, false, 'Must explicitly report hook_verified = false when no verified hook markers exist');
  assert.equal(plan.selected_exit_reason, 'phrase_window_no_verified_hook');
  assert(plan.scheduled_execution_sec >= 12.0 && plan.scheduled_execution_sec <= 160.0);
  // Lookahead MUST fire cleanly at scheduled boundary without waiting indefinitely for missing hook!
  assert.equal(
    scheduler.evaluateClockTick(plan.scheduled_execution_sec - 0.25, 160, { listeningSeconds: plan.scheduled_execution_sec - 0.25, hookExposureSec: 0, cueInSec: 0 }),
    'schedule_lookahead',
    'Missing verified hook must never stall transition scheduling'
  );
}

console.log('PASSED: All Stage 5 independent exposure policies, verified hook counting, soft target, 180s cap & missing-hook checks.');
