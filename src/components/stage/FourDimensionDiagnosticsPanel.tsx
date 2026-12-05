import React from 'react';
import {
  Activity,
  Pause,
  Play,
  SkipForward,
  Volume2,
  Gauge,
} from 'lucide-react';
import {
  DjRecommendation,
  LocalRoomSubmission,
  PairwiseTransitionPlanRecord,
  TrackAnalysisDiagnostic,
  TransitionOutcomeRecord,
} from '../../types';
import { WebAudioDeckStatus } from '../../audio/WebAudioEngine';

interface FourDimensionDiagnosticsPanelProps {
  recommendations: DjRecommendation[];
  trackAnalysisDiagnostics: TrackAnalysisDiagnostic[];
  activeAdjacentPlans: PairwiseTransitionPlanRecord[];
  authoritativePlan: PairwiseTransitionPlanRecord | null;
  recentTransitionOutcomes: TransitionOutcomeRecord[];
  submissions: LocalRoomSubmission[];
  deckSnapshots: WebAudioDeckStatus[];
  audioContextState: 'uninitialized' | 'suspended' | 'running' | 'closed';
  exposedDecks: number;
  disableEvaluate: boolean;
  onEvaluatePool: () => void;
  onPauseDeck: (deckId: number) => void;
  onResumeDeck: (deckId: number) => void;
  onSeekDeck: (deckId: number, positionSec: number) => void;
  onSkipDeck: (deckId: number) => void;
  onUnlockAudio: () => void;
}

function tierBadge(tier: string): { cls: string; label: string } {
  if (tier === 'verified_bar_structure') {
    return {
      cls: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
      label: 'verified_bar_structure',
    };
  }
  if (tier === 'audio_validated') {
    return {
      cls: 'bg-sky-500/20 border-sky-500/40 text-sky-300',
      label: 'audio_validated',
    };
  }
  return {
    cls: 'bg-amber-500/20 border-amber-500/40 text-amber-300',
    label: tier || 'predicted',
  };
}

function planStatusBadge(status?: string): string {
  switch (status) {
    case 'verified':
      return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300';
    case 'planned':
      return 'bg-sky-500/20 border-sky-500/40 text-sky-300';
    case 'fallback_required':
      return 'bg-amber-500/20 border-amber-500/40 text-amber-300';
    case 'analysing':
      return 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300';
    case 'failed':
      return 'bg-rose-500/20 border-rose-500/40 text-rose-300';
    default:
      return 'bg-zinc-800 border-white/15 text-slate-300';
  }
}

function outcomeStatusBadge(status?: string): string {
  switch (status) {
    case 'executed':
      return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300';
    case 'degraded':
      return 'bg-amber-500/20 border-amber-500/40 text-amber-300';
    case 'scheduled':
      return 'bg-sky-500/20 border-sky-500/40 text-sky-300';
    case 'interrupted':
      return 'bg-orange-500/20 border-orange-500/40 text-orange-300';
    case 'failed':
      return 'bg-rose-500/20 border-rose-500/40 text-rose-300';
    default:
      return 'bg-zinc-800 border-white/15 text-slate-300';
  }
}

export const FourDimensionDiagnosticsPanel: React.FC<FourDimensionDiagnosticsPanelProps> = ({
  recommendations,
  trackAnalysisDiagnostics,
  activeAdjacentPlans,
  authoritativePlan,
  recentTransitionOutcomes,
  submissions,
  deckSnapshots,
  audioContextState,
  exposedDecks,
  disableEvaluate,
  onEvaluatePool,
  onPauseDeck,
  onResumeDeck,
  onSeekDeck,
  onSkipDeck,
  onUnlockAudio,
}) => {
  const titleForSubmission = (subId: string) =>
    submissions.find((s) => s.id === subId)?.title || subId.slice(0, 12);

  const plansToRender =
    activeAdjacentPlans.length > 0
      ? activeAdjacentPlans
      : authoritativePlan
      ? [authoritativePlan]
      : [];

  return (
    <div className="space-y-4" data-testid="four-dimension-diagnostics">
      {/* DIMENSION 4: PLAYBACK READINESS & LIVE DECK CONTROLS */}
      <div
        className="bg-zinc-900/90 p-3.5 rounded-xl border border-cyan-500/25 space-y-2.5"
        data-testid="diag-playback-readiness"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h4 className="text-xs font-bold text-cyan-300 uppercase flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5" />
            <span>4. Playback Readiness &amp; Deck Controls</span>
          </h4>
          <div className="flex items-center gap-1.5">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                audioContextState === 'running'
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-500/20 border-amber-500/40 text-amber-300'
              }`}
              data-testid="audio-context-state"
            >
              AudioContext: {audioContextState}
            </span>
            {audioContextState !== 'running' && (
              <button
                type="button"
                onClick={onUnlockAudio}
                className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10px] font-bold text-emerald-200 cursor-pointer"
              >
                Unlock Audio
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {Array.from({ length: exposedDecks }).map((_, deckId) => {
            const snap = deckSnapshots.find((d) => d.deckId === deckId);
            const bufferState = snap?.isLoaded ? 'AudioBuffer Decoded' : 'No Buffer';
            const playbackLabel = snap?.isPlaying
              ? 'Playing'
              : snap?.isLoaded
              ? 'Paused / Armed'
              : 'Idle';
            const posSec = snap?.positionSec ?? 0;
            const durSec = snap?.durationSec ?? 0;
            const deckLetter = String.fromCharCode(65 + deckId);

            return (
              <div
                key={deckId}
                className="p-2.5 rounded-lg bg-black/55 border border-white/10 space-y-1.5"
                data-testid={`deck-readiness-${deckId}`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                  <span className="font-bold text-white">Deck {deckLetter}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded border ${
                      snap?.isPlaying
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : snap?.isLoaded
                        ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                        : 'bg-zinc-800 border-white/10 text-slate-400'
                    }`}
                  >
                    {playbackLabel} • {bufferState}
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-slate-200 truncate">
                  {snap?.title || 'Empty Deck'}
                </p>
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>
                    {posSec.toFixed(1)}s / {durSec.toFixed(1)}s
                  </span>
                  {snap?.bpm ? <span>{Math.round(snap.bpm)} BPM</span> : <span>BPM —</span>}
                </div>
                <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                  {snap?.isPlaying ? (
                    <button
                      type="button"
                      onClick={() => onPauseDeck(deckId)}
                      data-testid={`deck-${deckId}-pause`}
                      className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-[10px] font-bold text-amber-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Pause className="w-3 h-3" />
                      <span>Pause</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!snap?.isLoaded}
                      onClick={() => onResumeDeck(deckId)}
                      data-testid={`deck-${deckId}-resume`}
                      className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-[10px] font-bold text-emerald-200 disabled:opacity-35 flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Resume</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!snap?.isLoaded || durSec <= 1}
                    onClick={() => onSeekDeck(deckId, Math.max(0, posSec - 8))}
                    data-testid={`deck-${deckId}-seek-back`}
                    className="px-1.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-[10px] font-mono text-slate-200 disabled:opacity-35 cursor-pointer"
                  >
                    -8s
                  </button>
                  <button
                    type="button"
                    disabled={!snap?.isLoaded || durSec <= 1}
                    onClick={() => onSeekDeck(deckId, Math.min(Math.max(0, durSec - 1), posSec + 8))}
                    data-testid={`deck-${deckId}-seek-fwd`}
                    className="px-1.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-[10px] font-mono text-slate-200 disabled:opacity-35 cursor-pointer"
                  >
                    +8s
                  </button>
                  <button
                    type="button"
                    disabled={!snap?.isLoaded}
                    onClick={() => onSkipDeck(deckId)}
                    data-testid={`deck-${deckId}-skip`}
                    className="px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-[10px] font-bold text-rose-200 disabled:opacity-35 flex items-center gap-1 cursor-pointer"
                  >
                    <SkipForward className="w-3 h-3" />
                    <span>Skip</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* DIMENSION 3: PAIRWISE TRANSITION READINESS & OUTCOMES */}
      <div
        className="bg-zinc-900/90 p-3.5 rounded-xl border border-amber-400/25 space-y-2.5"
        data-testid="diag-transition-readiness"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-amber-300 uppercase flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            <span>3. Pairwise Transition Readiness &amp; Execution</span>
          </h4>
          <span className="text-[10px] font-mono text-slate-400">
            {plansToRender.length} Adjacent Pair(s)
          </span>
        </div>

        {plansToRender.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            No rolling adjacent pairwise plans computed yet (`not_started`).
          </p>
        ) : (
          <div className="space-y-2">
            {plansToRender.map((plan, idx) => {
              const beatmixReady = Boolean(plan.beatmix_ready);
              const fallbackReady = Boolean(plan.fallback_ready);
              const planStatus = plan.status || (plan.is_safe_beatmix ? 'verified' : 'fallback_required');

              return (
                <div
                  key={plan.id}
                  className="p-2.5 rounded-lg bg-black/55 border border-white/10 space-y-1.5 text-[10px]"
                  data-testid={`pairwise-plan-${idx}`}
                >
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <span className="font-bold text-white truncate">
                      {idx === 0 ? 'A→B Active Pair: ' : `Pair ${idx + 1}: `}
                      {titleForSubmission(plan.from_submission_id)} &rarr;{' '}
                      {titleForSubmission(plan.to_submission_id)}
                    </span>
                    <div className="flex items-center gap-1 flex-wrap font-mono">
                      <span className={`px-1.5 py-0.5 rounded border font-bold ${planStatusBadge(planStatus)}`}>
                        {planStatus}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border ${
                          beatmixReady
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                            : 'bg-zinc-800 border-white/10 text-slate-400'
                        }`}
                      >
                        {beatmixReady ? 'beatmix_ready' : 'not_beatmix_ready'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border ${
                          fallbackReady
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                            : 'bg-zinc-800 border-white/10 text-slate-400'
                        }`}
                      >
                        {fallbackReady ? 'fallback_ready' : 'no_fallback'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-slate-300">
                    <span>Tech: {plan.primary_technique}</span>
                    <span>
                      Cue: {plan.from_cue_out_sec.toFixed(1)}s &rarr; {plan.to_cue_in_sec.toFixed(1)}s
                    </span>
                    <span>Dur: {plan.primary_duration_sec.toFixed(1)}s</span>
                    <span>qRev: #{plan.queue_revision ?? 1}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9px] text-slate-400">
                    <span>
                      MinListen: {(plan.min_listening_sec ?? 12).toFixed(0)}s
                    </span>
                    <span>•</span>
                    <span>
                      MinHook: {(plan.min_hook_exposure_sec ?? 12).toFixed(0)}s (
                      {plan.hook_verified ? 'hook_verified' : 'unverified_hook'})
                    </span>
                    <span>•</span>
                    <span>Target: {(plan.target_window_sec ?? 135).toFixed(0)}s</span>
                    <span>•</span>
                    <span>MaxCap: {(plan.max_exposure_sec ?? 180).toFixed(0)}s</span>
                    {plan.selected_exit_reason && (
                      <>
                        <span>•</span>
                        <span className="text-sky-300">Exit: {plan.selected_exit_reason}</span>
                      </>
                    )}
                    {plan.max_exposure_enforced && (
                      <span className="px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        max_exposure_enforced
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* SQLite Persisted Live Transition Execution Outcomes */}
        <div className="pt-1 border-t border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-300 font-bold uppercase">
              Persisted Handover Outcomes ({recentTransitionOutcomes.length})
            </span>
            <span className="text-slate-500">SQLite transition_outcomes</span>
          </div>
          {recentTransitionOutcomes.length === 0 ? (
            <p className="text-[10px] text-slate-400">
              No SQLite handover outcomes recorded yet in this room.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
              {recentTransitionOutcomes.slice(0, 6).map((out) => (
                <div
                  key={out.id}
                  className="p-2 rounded bg-black/50 border border-white/10 text-[10px] font-mono space-y-0.5"
                  data-testid="persisted-outcome-row"
                >
                  <div className="flex items-center justify-between gap-1 flex-wrap">
                    <span className="text-white font-bold">
                      {titleForSubmission(out.from_submission_id)} &rarr;{' '}
                      {titleForSubmission(out.to_submission_id)}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className={`px-1.5 py-0.5 rounded border ${outcomeStatusBadge(out.status)}`}>
                        {out.status || 'executed'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded border border-white/15 bg-zinc-800 text-slate-200">
                        {out.beatmix_or_fallback || (out.beat_alignment_maintained ? 'beatmix' : 'fallback')}
                      </span>
                    </div>
                  </div>
                  <div className="text-slate-300 flex flex-wrap gap-x-2">
                    <span>Tech: {out.actual_technique}</span>
                    <span>
                      Plan/Act:{' '}
                      {out.planned_execution_sec != null ? `${out.planned_execution_sec.toFixed(1)}s` : '—'} /{' '}
                      {out.actual_execution_sec != null ? `${out.actual_execution_sec.toFixed(1)}s` : '—'}
                    </span>
                    <span>
                      Dev:{' '}
                      {out.timing_deviation_ms != null
                        ? `${out.timing_deviation_ms >= 0 ? '+' : ''}${out.timing_deviation_ms.toFixed(1)}ms`
                        : '—'}
                    </span>
                    <span>
                      Listen:{' '}
                      {out.actual_listening_sec != null ? `${out.actual_listening_sec.toFixed(1)}s` : '—'}
                    </span>
                  </div>
                  {(out.selected_exit_reason || out.interruption_reason) && (
                    <div className="text-[9px] text-slate-400">
                      {out.selected_exit_reason && <span>Exit: {out.selected_exit_reason} </span>}
                      {out.interruption_reason && (
                        <span className="text-orange-300">({out.interruption_reason})</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* DIMENSION 2: TRACK ANALYSIS CONFIDENCE */}
      <div
        className="bg-zinc-900/90 p-3.5 rounded-xl border border-indigo-400/25 space-y-2.5"
        data-testid="diag-track-analysis"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-indigo-300 uppercase flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5" />
            <span>2. Track Analysis Confidence ({trackAnalysisDiagnostics.length})</span>
          </h4>
          <span className="text-[10px] font-mono text-slate-400">Beatgrid Tier &amp; Residuals</span>
        </div>

        {trackAnalysisDiagnostics.length === 0 ? (
          <p className="text-[11px] text-slate-400">No track timing profiles loaded yet.</p>
        ) : (
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            {trackAnalysisDiagnostics.slice(0, 8).map((tr) => {
              const tier = tierBadge(tr.beatgrid_validation_tier);
              return (
                <div
                  key={tr.submission_id}
                  className="p-2 rounded-lg bg-black/50 border border-white/10 text-[10px] space-y-1"
                  data-testid="track-analysis-row"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{tr.title}</span>
                    <span className={`px-1.5 py-0.5 rounded border font-mono text-[9px] ${tier.cls}`}>
                      {tier.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-slate-300">
                    <span>BPM: {tr.bpm ? tr.bpm.toFixed(1) : '—'}</span>
                    <span>BPM Conf: {Math.round(tr.bpm_confidence * 100)}%</span>
                    <span>Grid Conf: {Math.round(tr.beatgrid_confidence * 100)}%</span>
                    <span>Med Res: {tr.median_residual_ms.toFixed(1)}ms</span>
                    <span>p90: {tr.p90_residual_ms.toFixed(1)}ms</span>
                    <span>Drift: {Math.round(tr.drift_stability_score * 100)}%</span>
                    <span>
                      {tr.hook_verified ? (
                        <span className="text-emerald-300">Hook Verified ({tr.hook_count})</span>
                      ) : (
                        <span className="text-slate-400">Hooks Unverified ({tr.hook_count})</span>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* DIMENSION 1: RECOMMENDATION FIT (SEPARATE FROM BEATMIX VERIFICATION) */}
      <div
        className="bg-zinc-900/90 p-3.5 rounded-xl border border-white/10 space-y-2.5"
        data-testid="diag-recommendation-fit"
      >
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-xs font-bold text-teal-300 uppercase">
              1. Recommendation Fit ({recommendations.length})
            </h4>
            <p className="text-[10px] text-slate-400">
              Mood/energy/harmonic ranking only — separate from Track Analysis &amp; Pairwise Beatmix verification
            </p>
          </div>
          <button
            onClick={onEvaluatePool}
            disabled={disableEvaluate}
            className="text-[10px] font-bold text-amber-300 hover:text-amber-200 disabled:opacity-40 cursor-pointer"
          >
            Re-evaluate
          </button>
        </div>

        {recommendations.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            Submit songs to receive ranked DJ suggestions explaining mood, harmonic fit, and playability.
          </p>
        ) : (
          <div className="space-y-2">
            {recommendations.map((rec) => {
              const playabilityBadge = (() => {
                if (rec.is_playable || rec.playability_label === 'playable_now') {
                  return {
                    cls: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
                    label: 'Playable Now',
                  };
                }
                if (rec.playability_label === 'processing') {
                  return {
                    cls: 'bg-sky-500/20 border-sky-500/40 text-sky-300',
                    label: 'Processing',
                  };
                }
                if (rec.playability_label === 'failed') {
                  return {
                    cls: 'bg-rose-500/20 border-rose-500/40 text-rose-300',
                    label: 'Failed',
                  };
                }
                return {
                  cls: 'bg-amber-500/20 border-amber-500/40 text-amber-300',
                  label: 'Metadata-Only',
                };
              })();

              return (
                <div
                  key={`${rec.category}-${rec.submission_id}`}
                  className="p-2.5 rounded-lg bg-black/50 border border-white/10 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded bg-teal-500/20 border border-teal-400/35 text-[9px] font-bold uppercase text-teal-200">
                        {rec.category_label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${playabilityBadge.cls}`}>
                        {playabilityBadge.label}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-300">
                      Rec Fit <strong className="text-white">{rec.compatibility_score.toFixed(1)}</strong>{' '}
                      &bull; Signal {Math.round(rec.confidence * 100)}%
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-bold text-white truncate">{rec.title}</p>
                    <p className="text-[10px] text-slate-400 truncate">{rec.artist}</p>
                  </div>

                  <div className="text-[10px] text-slate-300 space-y-0.5">
                    {rec.reasons.slice(0, 3).map((reason, idx) => (
                      <p key={idx} className="leading-snug">
                        &bull; {reason}
                      </p>
                    ))}
                  </div>

                  <div className="text-[10px] bg-white/5 border border-white/10 rounded-md px-2 py-1 text-slate-200">
                    <span className="font-bold text-amber-300">Suggested Style: {rec.technique_label}</span> —{' '}
                    {rec.technique_reason}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
