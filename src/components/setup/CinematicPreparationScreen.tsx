import React, { useEffect, useState } from 'react';
import { useDhunStore } from '../../store/useDhunStore';
import { webAudioEngine } from '../../audio/WebAudioEngine';
import { Disc, Disc3, CheckCircle2, Circle, AlertCircle, ArrowRight, ShieldCheck, Music } from 'lucide-react';

export const CinematicPreparationScreen: React.FC = () => {
  const {
    activeRoom,
    preparationStatusMessage,
    preparationProgress,
    isOpeningSetReady,
    readinessMetrics,
    setCurrentScreen,
    submissions,
  } = useDhunStore();

  const [displayProgress, setDisplayProgress] = useState(preparationProgress || 15);
  const [eqHeights, setEqHeights] = useState<number[]>(Array(16).fill(25));
  const [skipNotice, setSkipNotice] = useState<string | null>(null);

  // Smooth visual interpolator towards the REAL preparation progress
  useEffect(() => {
    const timer = setInterval(() => {
      setDisplayProgress((prev) => {
        const target = preparationProgress;
        if (prev < target) return Math.min(target, prev + 1);
        if (prev > target) return target;
        return prev;
      });
    }, 30);
    return () => clearInterval(timer);
  }, [preparationProgress]);

  // Audio equalizer visualizer with amplitude reflecting real progress
  useEffect(() => {
    const eqTimer = setInterval(() => {
      const activeFactor = isOpeningSetReady ? 1.0 : displayProgress / 100;
      setEqHeights(
        Array(16)
          .fill(0)
          .map((_, i) => {
            const base = 20 + Math.sin(Date.now() / 180 + i * 0.4) * (20 * activeFactor);
            const variance = Math.random() * (45 * activeFactor);
            return Math.min(95, Math.max(12, base + variance));
          })
      );
    }, 70);
    return () => clearInterval(eqTimer);
  }, [displayProgress, isOpeningSetReady]);

  const cachedCount = readinessMetrics?.cached_count ?? submissions.filter(
    (s) => s.acquisition_status === 'cached_authorized' && Boolean(s.cache_id)
  ).length;

  const openingCount = readinessMetrics?.opening_sequence_count ?? 3;
  const openingDurationSec = Math.round(readinessMetrics?.opening_duration_sec ?? 360);
  const audioFilesVerified = readinessMetrics?.audio_files_verified ?? false;
  const dspVerified = readinessMetrics?.dsp_analysis_verified ?? false;
  const beatmixReady =
    readinessMetrics?.beatmix_ready ??
    readinessMetrics?.transition_plans_verified ??
    false;
  const fallbackReady = readinessMetrics?.fallback_ready ?? false;
  const plansExecutable =
    readinessMetrics?.transition_executable ??
    (beatmixReady || fallbackReady);

  const handleSkipToStage = async () => {
    if (cachedCount > 0 || isOpeningSetReady) {
      void webAudioEngine.ensureRunning(100);
      try {
        if (activeRoom) {
          const state = useDhunStore.getState();
          await state.refreshRoomDashboard();
          if (activeRoom.status !== 'live') {
            const { localHelperClient } = await import('../../api/client');
            await localHelperClient.startLocalRoom(activeRoom.room_id);
          }
          await state.refreshRoomDashboard();
          await state.driveAutoDjLoop();
        }
      } catch {
        // Proceed to stage view
      }
      setCurrentScreen('live');
    } else {
      setSkipNotice('Waiting for first opening audio buffer to verify before live stage can launch.');
      setTimeout(() => setSkipNotice(null), 3500);
    }
  };

  const starterTitle = readinessMetrics?.first_playable_candidate?.title || 'Starter Deck A';
  const starterArtist = readinessMetrics?.first_playable_candidate?.artist || 'Autonomous DJ';

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#07090E] text-slate-200 flex flex-col justify-between font-sans select-none p-6 sm:p-8">
      {/* Background ambient lighting */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute top-1/4 left-1/3 w-[550px] h-[550px] bg-cyan-600/10 rounded-full blur-[160px] animate-pulse" />
        <div className="absolute bottom-1/4 right-1/4 w-[500px] h-[500px] bg-indigo-600/10 rounded-full blur-[170px]" />
      </div>

      {/* Top Header */}
      <header className="relative z-10 w-full max-w-5xl mx-auto flex items-center justify-between border-b border-[#1A2234] pb-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#1C2436] to-[#0F1420] border border-cyan-500/40 flex items-center justify-center shadow-md">
            <Disc className="w-4 h-4 text-cyan-400 animate-spin-slow" />
          </div>
          <div>
            <span className="text-base font-black tracking-widest text-white uppercase font-mono">
              DHUN <span className="text-cyan-400 font-sans font-light">PREP</span>
            </span>
            <span className="text-[10px] uppercase font-bold tracking-widest ml-2 px-2 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800/60 font-mono">
              Opening Set Preparation
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className="px-3 py-1.5 rounded-lg bg-[#0E121B] border border-[#1E2536] text-xs flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
            <span className="text-slate-300 font-mono text-[11px]">
              {activeRoom?.party_name || 'Autonomous Session'}
            </span>
          </div>
          <button
            onClick={handleSkipToStage}
            className="px-3.5 py-1.5 rounded-lg bg-[#141A26] hover:bg-[#1D2536] text-slate-300 hover:text-white text-xs font-semibold border border-[#232D42] transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <span>Skip to Stage</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Center Stage: Rotating Vinyl & Real Hardware Telemetry */}
      <main className="relative z-10 flex flex-col items-center justify-center gap-6 my-auto w-full max-w-3xl mx-auto text-center">
        {/* Vinyl Disc Container */}
        <div className="relative flex items-center justify-center">
          {/* Subtle Outer Glow */}
          <div className="absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full bg-cyan-500/15 blur-2xl animate-pulse" />

          {/* 3D Rotating Vinyl Record */}
          <div
            className="relative w-56 h-56 sm:w-64 sm:h-64 rounded-full shadow-2xl shadow-black flex items-center justify-center border-4 border-[#1A2234]"
            style={{
              background: `radial-gradient(circle, #0a0e1a 0%, #111827 30%, #030712 55%, #1f2937 70%, #030712 85%, #111827 100%)`,
              animation: 'spin 4s linear infinite',
            }}
          >
            {/* Grooved Rings */}
            <div className="absolute inset-3 rounded-full border border-slate-700/25 pointer-events-none" />
            <div className="absolute inset-6 rounded-full border border-slate-800/35 pointer-events-none" />
            <div className="absolute inset-10 rounded-full border border-slate-700/20 pointer-events-none" />
            <div className="absolute inset-14 rounded-full border border-slate-800/30 pointer-events-none" />
            <div className="absolute inset-18 rounded-full border border-slate-700/20 pointer-events-none" />

            {/* Turntable Sheen */}
            <div
              className="absolute inset-0 rounded-full pointer-events-none opacity-20"
              style={{
                background:
                  'linear-gradient(135deg, rgba(255,255,255,0.4) 0%, transparent 40%, rgba(255,255,255,0.2) 60%, transparent 100%)',
              }}
            />

            {/* Center Label */}
            <div className="w-20 h-20 rounded-full bg-gradient-to-br from-[#1C2436] via-[#101624] to-[#0A0D15] flex flex-col items-center justify-center p-2 text-center shadow-inner border border-cyan-500/40">
              <span className="text-[9px] uppercase font-mono font-black tracking-widest text-cyan-400">DHUN</span>
              <span className="text-[8px] font-mono text-slate-300 truncate max-w-[65px]">
                {activeRoom?.primary_mood_id?.replace(/_/g, ' ') || 'DJ Set'}
              </span>
              <div className="w-2.5 h-2.5 rounded-full bg-[#05070B] border border-cyan-500/40 mt-1" />
            </div>
          </div>

          {/* Tonearm Visual */}
          <div
            className="absolute -top-5 -right-5 w-20 h-32 pointer-events-none hidden sm:block"
            style={{ transform: 'rotate(-10deg)', transformOrigin: 'top right' }}
          >
            <div className="absolute top-0 right-0 w-7 h-7 rounded-full bg-[#202738] border border-[#303B52] shadow-md" />
            <div className="absolute top-3 right-3 w-1.5 h-24 bg-gradient-to-b from-[#94A3B8] to-[#475569] rounded-full" />
            <div className="absolute bottom-0 right-0.5 w-5 h-3 bg-cyan-400 rounded-sm shadow-sm" />
          </div>
        </div>

        {/* 16-Bar Audio Equalizer Visualizer */}
        <div className="flex items-end justify-center gap-1.5 h-12 w-full max-w-xs px-4">
          {eqHeights.map((h, idx) => (
            <div
              key={idx}
              className="w-2 rounded-t transition-all duration-75"
              style={{
                height: `${h}%`,
                background: `linear-gradient(to top, #06b6d4, #6366f1, #a855f7)`,
                boxShadow: `0 0 6px rgba(6, 182, 212, 0.3)`,
              }}
            />
          ))}
        </div>

        {/* Dynamic Status & Meaningful Stage */}
        <div className="space-y-2">
          <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white font-mono">
            {isOpeningSetReady ? 'OPENING PLAYBACK SET READY' : 'PREPARING OPENING 5-6 MIN SET'}
          </h2>
          <p className="text-xs sm:text-sm text-cyan-300 font-mono max-w-lg mx-auto">
            {preparationStatusMessage}
          </p>
          {skipNotice && (
            <div className="flex items-center justify-center gap-1.5 text-xs text-amber-300 bg-amber-950/30 border border-amber-500/30 py-1 px-3 rounded-lg max-w-md mx-auto">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{skipNotice}</span>
            </div>
          )}
        </div>

        {/* Real Progress Percentage Bar */}
        <div className="w-full max-w-md space-y-2">
          <div className="flex justify-between items-center text-xs font-mono font-bold">
            <span className="text-slate-400 uppercase tracking-wider">Opening Readiness</span>
            <span className="text-cyan-400 text-sm">{displayProgress}%</span>
          </div>
          <div className="h-2 w-full bg-[#0E121B] rounded-full overflow-hidden border border-[#1E2536] p-0.5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-500 to-cyan-400 transition-all duration-300 shadow-[0_0_12px_rgba(6,182,212,0.4)]"
              style={{ width: `${displayProgress}%` }}
            />
          </div>
          <div className="flex justify-between items-center text-[11px] font-mono text-slate-500 pt-0.5">
            <span>Verified Audio: {cachedCount} / {openingCount} tracks</span>
            <span>Planned Duration: ~{openingDurationSec}s</span>
          </div>
        </div>

        {/* Real Preparation Verification Checklist */}
        <div className="w-full max-w-lg p-3.5 rounded-xl bg-[#0B0E16] border border-[#1A2234] text-left space-y-2">
          <div className="text-[10px] font-mono uppercase tracking-wider font-bold text-slate-400 border-b border-[#182030] pb-1.5 flex items-center justify-between">
            <span>Work Verification Checkpoints</span>
            <span className="text-cyan-400 font-semibold">{cachedCount >= 3 ? '3/3 Complete' : 'In Progress'}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="text-slate-300">Opening 3 Tracks Frozen</span>
            </div>
            <div className="flex items-center gap-2">
              {audioFilesVerified ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-amber-400 shrink-0 animate-pulse" />
              )}
              <span className={audioFilesVerified ? 'text-slate-300' : 'text-amber-300'}>
                Audio Files on Disk ({cachedCount}/3)
              </span>
            </div>
            <div className="flex items-center gap-2">
              {dspVerified ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <span className={dspVerified ? 'text-slate-300' : 'text-slate-500'}>
                DSP, BPM & Beatgrids
              </span>
            </div>
            <div className="flex items-center gap-2">
              {beatmixReady ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : fallbackReady ? (
                <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <span
                className={
                  beatmixReady
                    ? 'text-emerald-300'
                    : fallbackReady
                    ? 'text-amber-300'
                    : 'text-slate-500'
                }
                data-testid="prep-transition-dimension"
              >
                {beatmixReady
                  ? 'Beatmix Ready (Verified Phase)'
                  : plansExecutable
                  ? 'Safe Fallback Ready (Non-Beatmix)'
                  : 'Pairwise Transition Pending'}
              </span>
            </div>
          </div>
        </div>
      </main>

      {/* Footer Readout */}
      <footer className="relative z-10 w-full max-w-3xl mx-auto grid grid-cols-1 sm:grid-cols-3 gap-3 text-center text-xs border-t border-[#1A2234] pt-4 font-mono">
        <div className="p-2.5 rounded-lg bg-[#0E121B] border border-[#1A2234]">
          <span className="text-[10px] uppercase text-slate-500 block">Deck A Preload</span>
          <span className="font-bold text-white truncate block">{starterTitle}</span>
        </div>
        <div className="p-2.5 rounded-lg bg-[#0E121B] border border-[#1A2234]">
          <span className="text-[10px] uppercase text-slate-500 block">Planned Content</span>
          <span className="font-bold text-cyan-400 block">{openingDurationSec}s Playable (~{Math.round(openingDurationSec / 60)} min)</span>
        </div>
        <div className="p-2.5 rounded-lg bg-[#0E121B] border border-[#1A2234]">
          <span className="text-[10px] uppercase text-slate-500 block">Engine State</span>
          <span className={`font-bold block ${isOpeningSetReady ? 'text-emerald-400' : 'text-amber-400'}`}>
            {isOpeningSetReady ? 'Deck A Ready' : 'Verifying Buffers'}
          </span>
        </div>
      </footer>

      <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
};
