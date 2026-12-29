import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Disc3,
  Layers,
  Pause,
  Play,
  RotateCcw,
  Repeat,
  Sliders,
  Sparkles,
  Volume2,
  AlertTriangle,
  Wrench,
} from 'lucide-react';
import {
  MIX_LAB_TECHNIQUES,
  MIX_LAB_TRACK_A,
  MIX_LAB_TRACK_B,
  MixLabDemoTrack,
  MixLabTechniqueId,
} from '../../mixlab/demoTracks';
import {
  CalibrationVerdict,
  MixLabState,
  mixLabController,
} from '../../mixlab/mixLabController';
import { DeckDspTelemetry } from '../../audio/WebAudioEngine';

interface MixLabScreenProps {
  onExit: () => void;
}

function formatTimeSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

const SECTION_COLORS: Record<string, string> = {
  intro: 'bg-slate-600/70 text-slate-200',
  groove: 'bg-cyan-600/60 text-cyan-100',
  instrumental: 'bg-indigo-600/60 text-indigo-100',
  breakdown: 'bg-amber-600/55 text-amber-100',
  build: 'bg-orange-500/70 text-orange-50',
  drop: 'bg-rose-500/80 text-white',
  peak: 'bg-fuchsia-500/75 text-white',
};

const DeckCard: React.FC<{
  label: string;
  deckId: 0 | 1;
  track: MixLabDemoTrack;
  telemetry: DeckDspTelemetry;
  cursorSec: number;
  disabled: boolean;
  onTogglePlay: () => void;
  onSeek: (pos: number) => void;
}> = ({
  label,
  track,
  telemetry,
  cursorSec,
  disabled,
  onTogglePlay,
  onSeek,
}) => {
  const duration = telemetry.durationSec > 0 ? telemetry.durationSec : track.durationSec;
  const pct = Math.max(0, Math.min(100, (cursorSec / Math.max(1, duration)) * 100));
  const gainPct = Math.round(Math.max(0, Math.min(1, telemetry.crossfadeGain)) * 100);
  const hasFilter = telemetry.filterType !== 'allpass';
  const hasEcho = telemetry.echoSend > 0.02 || telemetry.echoFeedback > 0.02;

  return (
    <div className="p-4 rounded-xl bg-[#0D121D] border border-[#1E273B] shadow-lg flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-950/90 text-cyan-300 border border-cyan-800/60">
              {label}
            </span>
            <span className="text-[11px] font-mono text-slate-400">
              {track.bpm.toFixed(1)} BPM • Key {track.camelotKey}
            </span>
            {Math.abs(telemetry.playbackRate - 1) > 0.002 && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-700/50">
                Tempo {(telemetry.playbackRate * 100).toFixed(1)}%
              </span>
            )}
          </div>
          <h3 className="text-sm font-bold text-white mt-1.5">{track.title}</h3>
          <p className="text-xs text-slate-400">{track.artist}</p>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={onTogglePlay}
          aria-label={telemetry.isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
          className={`px-3.5 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 ${
            telemetry.isPlaying
              ? 'bg-amber-500/20 border border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
              : 'bg-cyan-500/20 border border-cyan-400/60 text-cyan-200 hover:bg-cyan-500/30'
          }`}
        >
          {telemetry.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{telemetry.isPlaying ? 'Pause' : 'Play'}</span>
        </button>
      </div>

      {/* 2D Analyzed Phrase Strip */}
      <div className="space-y-1">
        <div className="relative h-6 w-full rounded-md overflow-hidden bg-[#070A10] border border-[#1B2334] flex">
          {track.sections.map((sec, idx) => {
            const start = sec.start_ms / 1000;
            const end = sec.end_ms / 1000;
            const widthPct = Math.max(2, ((end - start) / Math.max(1, duration)) * 100);
            const cls = SECTION_COLORS[sec.section_type] || 'bg-slate-700/60 text-slate-200';
            return (
              <button
                key={`${sec.section_type}_${idx}`}
                type="button"
                disabled={disabled}
                onClick={() => onSeek(start)}
                title={`Jump to ${sec.section_type} (${formatTimeSec(start)})`}
                style={{ width: `${widthPct}%` }}
                className={`h-full border-r border-black/40 text-[9px] font-mono uppercase tracking-wider truncate px-1 hover:brightness-125 transition cursor-pointer ${cls}`}
              >
                {sec.section_type}
              </button>
            );
          })}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_#fff] pointer-events-none"
            style={{ left: `${pct}%` }}
          />
        </div>

        {/* Seek Scrubber */}
        <div className="flex items-center gap-2.5">
          <span className="text-[11px] font-mono text-slate-300 w-12">
            {formatTimeSec(cursorSec)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(1, Number((duration - 0.8).toFixed(1)))}
            step={0.1}
            value={Math.min(duration - 0.8, cursorSec)}
            disabled={disabled}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label={`Seek ${track.title}`}
            className="flex-1 accent-cyan-400 cursor-pointer h-1.5"
          />
          <span className="text-[11px] font-mono text-slate-500 w-12 text-right">
            {formatTimeSec(duration)}
          </span>
        </div>
      </div>

      {/* Read-Only Automatic DSP Telemetry */}
      <div className="grid grid-cols-4 gap-2 pt-2 border-t border-white/5 text-[10px] font-mono">
        <div className="px-2 py-1 rounded bg-[#080B12] border border-[#192234]">
          <div className="text-slate-500">AUTO GAIN</div>
          <div className="text-cyan-300 font-bold">{gainPct}%</div>
        </div>
        <div className="px-2 py-1 rounded bg-[#080B12] border border-[#192234]">
          <div className="text-slate-500">LOW / MID EQ</div>
          <div className="text-slate-200 font-bold">
            {telemetry.eqLowDb.toFixed(0)} / {telemetry.eqMidDb.toFixed(0)} dB
          </div>
        </div>
        <div className="px-2 py-1 rounded bg-[#080B12] border border-[#192234]">
          <div className="text-slate-500">FILTER</div>
          <div className={hasFilter ? 'text-amber-300 font-bold' : 'text-slate-400'}>
            {hasFilter ? `${Math.round(telemetry.filterFreqHz)} Hz` : 'Open'}
          </div>
        </div>
        <div className="px-2 py-1 rounded bg-[#080B12] border border-[#192234]">
          <div className="text-slate-500">ECHO FX</div>
          <div className={hasEcho ? 'text-fuchsia-300 font-bold' : 'text-slate-400'}>
            {hasEcho ? `${Math.round(telemetry.echoSend * 100)}%` : 'Off'}
          </div>
        </div>
      </div>
    </div>
  );
};

export const MixLabScreen: React.FC<MixLabScreenProps> = ({ onExit }) => {
  const [state, setState] = useState<MixLabState>(() => mixLabController.getState());

  useEffect(() => {
    const unsub = mixLabController.subscribe(setState);
    void mixLabController.initAndLoadTracks();
    return () => {
      unsub();
      mixLabController.dispose();
    };
  }, []);

  const selectedSpec =
    MIX_LAB_TECHNIQUES.find((t) => t.id === state.selectedTechnique) ?? MIX_LAB_TECHNIQUES[0];
  const currentFeedback = state.feedbackByTechnique[state.selectedTechnique];
  const isReady = state.loadStatus === 'ready';

  const handleVerdict = (verdict: CalibrationVerdict) => {
    mixLabController.setFeedback(state.selectedTechnique, {
      verdict: currentFeedback?.verdict === verdict ? null : verdict,
    });
  };

  return (
    <div className="h-screen w-screen overflow-y-auto bg-[#07090F] text-slate-200 flex flex-col font-sans select-none">
      {/* Compact Header */}
      <header className="sticky top-0 z-30 px-6 py-3 bg-[#0C101B]/95 backdrop-blur border-b border-[#1E2638] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onExit}
            className="px-3 py-1.5 rounded-lg bg-[#12192A] hover:bg-[#192338] border border-[#253149] text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Setup</span>
          </button>
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              <h1 className="text-sm font-black uppercase tracking-wider text-white font-mono">
                DHUN Calibration Mix Lab
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                Temporary Audition Mode
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Audition all 7 automated Web Audio transitions on two fixed Bollywood demo clips. No manual mixing required.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs font-mono">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#101623] border border-[#1E2940]">
            <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-slate-400">Output</span>
            <div className="w-16 h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-75"
                style={{ width: `${Math.min(100, Math.round(state.masterMeter.rms * 240))}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            disabled={!isReady}
            onClick={() => mixLabController.resetDemo()}
            className="px-3 py-1.5 rounded-lg bg-[#141C2E] hover:bg-[#1B263D] border border-[#273452] text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Demo</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-5 space-y-5">
        {state.loadStatus === 'loading' && (
          <div className="p-4 rounded-xl bg-cyan-950/30 border border-cyan-500/30 text-cyan-200 text-sm flex items-center gap-3">
            <Disc3 className="w-5 h-5 animate-spin text-cyan-400" />
            <span>Loading and decoding both fixed demo tracks into Web Audio decks...</span>
          </div>
        )}

        {state.loadStatus === 'error' && (
          <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-sm">
            Failed to load Mix Lab tracks: {state.loadError}
          </div>
        )}

        {/* Section 1: Fixed Two Demo Tracks */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <DeckCard
            label="Track A (Outgoing)"
            deckId={0}
            track={MIX_LAB_TRACK_A}
            telemetry={state.deckA}
            cursorSec={state.cursorA}
            disabled={!isReady}
            onTogglePlay={() => void mixLabController.togglePlayPause(0)}
            onSeek={(pos) => mixLabController.seekTrack(0, pos)}
          />
          <DeckCard
            label="Track B (Incoming)"
            deckId={1}
            track={MIX_LAB_TRACK_B}
            telemetry={state.deckB}
            cursorSec={state.cursorB}
            disabled={!isReady}
            onTogglePlay={() => void mixLabController.togglePlayPause(1)}
            onSeek={(pos) => mixLabController.seekTrack(1, pos)}
          />
        </div>

        {/* Section 2: Transition Selector & Automatic Audition Controls */}
        <section className="p-5 rounded-xl bg-[#0C111C] border border-[#1D263A] shadow-lg space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/5 pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-cyan-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 font-mono">
                Transition Audition Options (Automatic Web Audio Processing)
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!isReady}
                onClick={() => void mixLabController.playBothTogether(true)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold border flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  state.isPlayingBoth
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-[#121A2B] border-[#25324E] text-slate-200 hover:border-cyan-400/50'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Play Both Together</span>
              </button>

              <button
                type="button"
                disabled={!isReady}
                onClick={() => void mixLabController.hearTransition(state.selectedTechnique)}
                className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Hear Transition</span>
              </button>

              <button
                type="button"
                disabled={!isReady}
                onClick={() => void mixLabController.replayTransition()}
                className="px-3.5 py-2 rounded-lg bg-[#141D30] hover:bg-[#1B2740] border border-[#283654] text-cyan-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>Replay Transition</span>
              </button>
            </div>
          </div>

          {/* 7 Transition Technique Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            {MIX_LAB_TECHNIQUES.map((tech, idx) => {
              const active = state.selectedTechnique === tech.id;
              const verdict = state.feedbackByTechnique[tech.id]?.verdict;
              return (
                <button
                  key={tech.id}
                  type="button"
                  onClick={() => mixLabController.selectTechnique(tech.id)}
                  className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-2 cursor-pointer ${
                    active
                      ? 'bg-cyan-950/50 border-cyan-400 text-white shadow-[0_0_12px_rgba(34,211,238,0.18)]'
                      : 'bg-[#080C14] border-[#1A2235] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10px] font-mono text-cyan-400 font-bold">
                      0{idx + 1}
                    </span>
                    {verdict === 'works_well' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                    {verdict === 'feels_off' && <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />}
                    {verdict === 'needs_tuning' && <Wrench className="w-3.5 h-3.5 text-amber-400" />}
                  </div>
                  <div className="text-xs font-bold leading-snug">{tech.label}</div>
                </button>
              );
            })}
          </div>

          {/* Plain-English Technique Guide & Live Transition Status */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1">
            <div className="lg:col-span-2 p-3.5 rounded-lg bg-[#080C15] border border-[#192235] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">{selectedSpec.label}</span>
                <span className="text-[10px] font-mono text-slate-400">
                  {selectedSpec.durationBeats < 1
                    ? 'Instant cut (~0.16s)'
                    : `${selectedSpec.durationBeats} beats • Auto BPM Match`}
                </span>
              </div>
              <p className="text-xs text-slate-300">{selectedSpec.shortSummary}</p>
              <p className="text-[11px] text-cyan-300/90">
                What to listen for: {selectedSpec.whatToListenFor}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#080C15] border border-[#192235] flex flex-col justify-center">
              <span className="text-[10px] font-mono uppercase text-slate-500">Live Engine Status</span>
              {state.activeTransition ? (
                <div className="mt-1 space-y-0.5">
                  <div className="text-xs font-bold text-emerald-400">
                    Executing: {state.activeTransition.label}
                  </div>
                  <div className="text-[11px] font-mono text-slate-300">
                    Fade {state.activeTransition.durationSec}s • Cue B @ {formatTimeSec(state.activeTransition.toCueSec)}
                  </div>
                </div>
              ) : state.lastExecution ? (
                <div className="mt-1 space-y-0.5">
                  <div className="text-xs font-semibold text-cyan-300">
                    Last Run: {state.lastExecution.techniqueLabel}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    Tempo {(state.lastExecution.tempoMatchRatio * 100).toFixed(1)}% • Gain {state.lastExecution.gainMatchDb} dB
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-400 mt-1">
                  Select a transition and click Hear Transition.
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Calibration & Comparison Feedback */}
        <section className="p-5 rounded-xl bg-[#0C111C] border border-[#1D263A] shadow-lg space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-3">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 font-mono">
                Calibration Feedback — {selectedSpec.label}
              </h2>
              <p className="text-[11px] text-slate-400">
                Record how natural this transition sounds to compare all 7 techniques side by side.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {(
                [
                  { id: 'works_well', label: 'Works Well', cls: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300' },
                  { id: 'needs_tuning', label: 'Needs Tuning', cls: 'border-amber-500/60 bg-amber-500/15 text-amber-300' },
                  { id: 'feels_off', label: 'Sounds Unnatural', cls: 'border-rose-500/60 bg-rose-500/15 text-rose-300' },
                ] as const
              ).map((opt) => {
                const active = currentFeedback?.verdict === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleVerdict(opt.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all ${
                      active
                        ? opt.cls
                        : 'border-[#212B42] bg-[#080C14] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <textarea
            rows={2}
            value={currentFeedback?.note ?? ''}
            onChange={(e) =>
              mixLabController.setFeedback(state.selectedTechnique, { note: e.target.value })
            }
            placeholder={`Notes for ${selectedSpec.label}: Did the timing feel natural? Did any vocal or bassline clash?`}
            className="w-full px-3.5 py-2 rounded-lg bg-[#070A10] border border-[#222C40] focus:border-cyan-500 text-xs text-slate-100 placeholder-slate-500 outline-none"
          />

          {/* Compact 7-Technique Comparison Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
            {MIX_LAB_TECHNIQUES.map((tech) => {
              const fb = state.feedbackByTechnique[tech.id];
              const badge =
                fb?.verdict === 'works_well'
                  ? 'Works Well'
                  : fb?.verdict === 'needs_tuning'
                  ? 'Needs Tuning'
                  : fb?.verdict === 'feels_off'
                  ? 'Unnatural'
                  : 'Not Tested';
              const badgeColor =
                fb?.verdict === 'works_well'
                  ? 'text-emerald-300'
                  : fb?.verdict === 'needs_tuning'
                  ? 'text-amber-300'
                  : fb?.verdict === 'feels_off'
                  ? 'text-rose-300'
                  : 'text-slate-500';
              return (
                <button
                  key={`cmp_${tech.id}`}
                  type="button"
                  onClick={() => mixLabController.selectTechnique(tech.id)}
                  className="p-2 rounded-lg bg-[#080C14] border border-[#192235] text-left hover:border-slate-600 cursor-pointer"
                >
                  <div className="text-[10px] font-semibold text-slate-300 truncate">{tech.label}</div>
                  <div className={`text-[10px] font-mono mt-0.5 ${badgeColor}`}>{badge}</div>
                </button>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
};

export default MixLabScreen;
