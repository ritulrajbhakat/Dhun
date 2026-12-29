import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useDhunStore } from '../../store/useDhunStore';
import { StageVisualFxCanvas, FX_NAMES } from './StageVisualFxCanvas';
import { IsometricDjStage } from './IsometricDjStage';
import { LedTunnelShaderCanvas } from './LedTunnelShaderCanvas';
import { StagePerformerBoothRig } from './StagePerformerBoothRig';
import {
  deriveDjPerformanceSnapshot,
  DjPerformanceSnapshot,
  PerformanceQualityTier,
  resolveStageMotionProfile,
} from './djPerformanceSignals';
import { FourDimensionDiagnosticsPanel } from './FourDimensionDiagnosticsPanel';
import { webAudioEngine } from '../../audio/WebAudioEngine';
import { TrackArtwork } from '../common/TrackArtwork';
import { HELPER_DOWNLOAD_URL } from '../../config';
import { svgToSafeDataUri } from '../../utils/safeSvg';
import { DjLevel } from '../../types';
import {
  Play,
  Pause,
  SkipForward,
  Square,
  Sliders,
  Music,
  Disc3,
  AlertTriangle,
  Link2,
  Check,
  X,
  Sparkles,
  Maximize2,
  Minimize2,
  Radio,
  Laptop,
  RefreshCw,
  ExternalLink,
  QrCode,
  CheckCircle2,
  AlertCircle,
  Copy,
  HardDrive,
  Wifi,
  CloudUpload,
  Download,
  Power,
  Ban,
  Lock,
  Volume2,
  Gauge,
} from 'lucide-react';

export const StageDisplayScreen: React.FC = () => {
  const {
    helperUrl,
    helperConnected,
    helperVersion,
    helperError,
    wsConnected,
    lanReachable,
    detectedLanIp,
    lanNotice,
    activeRoom,
    djSkillProfile,
    exposedDecks,
    internalDeckCapacity,
    guestUrl,
    qrSvg,
    submissions,
    recommendations,
    rollingQueue,
    vetoRecommendation,
    pendingIntakeJobs,
    authoritativePlan,
    activeAdjacentPlans,
    recentTransitionOutcomes,
    trackAnalysisDiagnostics,
    techniqueLog,
    deckSnapshots,
    audioContextState,
    autoDjPlaybackState,
    autoDjStatusNote,
    cacheStats,
    syncOverview,
    moodProfiles,
    selectedMoodId,
    selectedDjLevel,
    crossfader,
    decks,
    setHelperUrl,
    checkHelperHealth,
    createLocalRoom,
    startLocalRoom,
    closeLocalRoom,
    clearLocalRoomSession,
    submitSong,
    seedRoomStarter,
    evaluateDjPool,
    setDjLevel,
    setPartyMood,
    setCrossfaderPos,
    updateDeckEq,
    pauseDeckPlayback,
    resumeDeckPlayback,
    seekDeckPlayback,
    skipCurrentDeck,
    resumePlaybackFromGesture,
  } = useDhunStore();

  const [currentFxIndex, setCurrentFxIndex] = useState<number>(-1); // -1 = Default Reference Cobalt LED Tunnel Shader
  const [autoCycleFx, setAutoCycleFx] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [showHostDrawer, setShowHostDrawer] = useState(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<'party' | 'submit' | 'dj' | 'fx'>('party');
  const [showQrModal, setShowQrModal] = useState(false);
  const [motionTierPref, setMotionTierPref] = useState<PerformanceQualityTier>(() => {
    if (typeof window === 'undefined') return 'auto';
    const saved = window.localStorage?.getItem('dhun_stage_motion_pref');
    return saved === 'lite' || saved === 'still' ? saved : 'auto';
  });
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );

  // Form states
  const [helperUrlDraft, setHelperUrlDraft] = useState(helperUrl);
  const [partyNameInput, setPartyNameInput] = useState('DHUN Celebration Night');
  const [youtubeUrlInput, setYoutubeUrlInput] = useState('');

  // Action feedback states
  const [isBusy, setIsBusy] = useState(false);
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);
  const [launchingHelper, setLaunchingHelper] = useState(false);
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [roomFeedback, setRoomFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitFeedback, setSubmitFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const helperInstallerUrl = HELPER_DOWNLOAD_URL;

  const handleLaunchHelperProtocol = () => {
    setLaunchingHelper(true);
    setLaunchNotice('Opening DHUN Local Helper via dhun://start… Confirm the browser prompt if shown.');
    // Trigger registered OS protocol handler (like Zoom/Spotify/Figma desktop launchers)
    window.location.href = 'dhun://start';

    let attempts = 0;
    const poll = window.setInterval(async () => {
      attempts += 1;
      await checkHelperHealth();
      const connectedNow = useDhunStore.getState().helperConnected;
      if (connectedNow) {
        window.clearInterval(poll);
        setLaunchingHelper(false);
        setLaunchNotice(null);
      } else if (attempts >= 12) {
        window.clearInterval(poll);
        setLaunchingHelper(false);
        setLaunchNotice(
          'Helper did not respond yet. If this is your first time on this laptop, download and run the one-click DHUN Local Helper Installer below.'
        );
      }
    }, 1250);
  };

  useEffect(() => {
    setHelperUrlDraft(helperUrl);
  }, [helperUrl]);

  // Mood selection automatically influences visual FX preset
  const activeMoodProfile =
    moodProfiles.find((m) => m.id === selectedMoodId) || moodProfiles[0];

  useEffect(() => {
    if (activeMoodProfile?.preferred_fx_index !== undefined && currentFxIndex >= 0) {
      setCurrentFxIndex(activeMoodProfile.preferred_fx_index % 15);
    }
  }, [activeMoodProfile?.id]);

  const isPartyLive = activeRoom?.status === 'live';
  const stageBpm = activeMoodProfile
    ? Math.round((activeMoodProfile.min_bpm + activeMoodProfile.max_bpm) / 2)
    : 124;
  const stageEnergy = activeMoodProfile ? activeMoodProfile.target_energy : 0.75;

  const currentlyPlayingSubmission =
    submissions.find((s) => s.dj_status === 'playing') || null;
  const preparedSubmission =
    submissions.find((s) => s.dj_status === 'prepared') || null;
  const topRecommendation = recommendations[0] || null;
  const latestTechnique = techniqueLog[0] || null;

  const activeWebAudioDeck = deckSnapshots.find((d) => d.isPlaying) || null;
  const pausedWebAudioDeck = !activeWebAudioDeck
    ? deckSnapshots.find((d) => d.isPaused) || null
    : null;
  const currentDeck = activeWebAudioDeck || pausedWebAudioDeck;
  const preloadedWebAudioDeck =
    deckSnapshots.find((d) => !d.isPlaying && !d.isPaused && d.isLoaded && d.submissionId !== null) || null;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMqChange = () => setPrefersReducedMotion(Boolean(mq?.matches));
    const onResize = () => setViewportWidth(window.innerWidth);
    mq?.addEventListener?.('change', onMqChange);
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      mq?.removeEventListener?.('change', onMqChange);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const motionProfile = useMemo(
    () =>
      resolveStageMotionProfile(
        motionTierPref,
        prefersReducedMotion,
        typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined,
        viewportWidth
      ),
    [motionTierPref, prefersReducedMotion, viewportWidth]
  );

  const cycleMotionTier = () => {
    const order: PerformanceQualityTier[] = ['auto', 'lite', 'still'];
    const next = order[(order.indexOf(motionTierPref) + 1) % order.length];
    setMotionTierPref(next);
    try {
      window.localStorage?.setItem('dhun_stage_motion_pref', next);
    } catch { }
  };

  const liveDepsRef = useRef({
    isPartyLive,
    audioContextState,
    autoDjPlaybackState,
    deckSnapshots,
    currentlyPlayingSubmission,
    preparedSubmission,
    stageBpm,
    stageEnergy,
    authoritativePlan,
    latestTechnique,
  });
  liveDepsRef.current = {
    isPartyLive,
    audioContextState,
    autoDjPlaybackState,
    deckSnapshots,
    currentlyPlayingSubmission,
    preparedSubmission,
    stageBpm,
    stageEnergy,
    authoritativePlan,
    latestTechnique,
  };

  const sampleDjSnapshot = useCallback((): DjPerformanceSnapshot => {
    const d = liveDepsRef.current;
    const liveDecks = webAudioEngine.getDeckSnapshots();
    const effectiveDecks = liveDecks.some((s) => s.isLoaded) ? liveDecks : d.deckSnapshots;
    const playingOrPaused =
      effectiveDecks.find((s) => s.isPlaying) ||
      effectiveDecks.find((s) => s.isPaused) ||
      null;
    const musicalMeta = playingOrPaused
      ? webAudioEngine.getDeckMusicalMeta(playingOrPaused.deckId)
      : null;
    const meter = webAudioEngine.getMasterMeterData();
    return deriveDjPerformanceSnapshot({
      isPartyLive: d.isPartyLive,
      audioContextState: d.audioContextState,
      autoDjPlaybackState: d.autoDjPlaybackState,
      deckSnapshots: effectiveDecks,
      deckATel: webAudioEngine.getDeckDspTelemetry(0),
      deckBTel: webAudioEngine.getDeckDspTelemetry(1),
      deckCTel: webAudioEngine.getDeckDspTelemetry(2),
      deckDTel: webAudioEngine.getDeckDspTelemetry(3),
      activeSubmission: d.currentlyPlayingSubmission,
      preparedSubmission: d.preparedSubmission,
      activeSections: musicalMeta?.sections,
      activeBeatTimestampsMs: musicalMeta?.timingProfile?.beat_timestamps_ms,
      moodBpm: d.stageBpm,
      moodEnergy: d.stageEnergy,
      masterRms: meter.rms,
      scheduledOutSec:
        d.authoritativePlan?.scheduled_execution_sec ??
        d.authoritativePlan?.from_cue_out_sec ??
        null,
      plannedTechnique:
        d.latestTechnique?.techniqueId ||
        d.authoritativePlan?.primary_technique ||
        null,
    });
  }, []);

  const djSnapshotRef = useRef<DjPerformanceSnapshot>(sampleDjSnapshot());
  djSnapshotRef.current = sampleDjSnapshot();

  const nextDisplayTrack = useMemo(() => {
    if (preloadedWebAudioDeck && preloadedWebAudioDeck.title) {
      return {
        title: preloadedWebAudioDeck.title,
        artist: preloadedWebAudioDeck.artist || 'Artist',
        artwork: preparedSubmission?.thumbnail_url || null,
      };
    }
    if (preparedSubmission) {
      return {
        title: preparedSubmission.title,
        artist: preparedSubmission.artist,
        artwork: preparedSubmission.thumbnail_url || null,
      };
    }
    if (topRecommendation) {
      const matchedSub = submissions.find((s) => s.id === topRecommendation.submission_id);
      return {
        title: topRecommendation.title,
        artist: topRecommendation.artist,
        artwork: matchedSub?.thumbnail_url || null,
      };
    }
    return null;
  }, [preloadedWebAudioDeck, preparedSubmission, topRecommendation, submissions]);

  const currentDisplayTrack = useMemo(() => {
    if (currentDeck && currentDeck.title) {
      return {
        deckId: currentDeck.deckId,
        title: currentDeck.title,
        artist: currentDeck.artist || 'Artist',
        artwork: currentlyPlayingSubmission?.thumbnail_url || null,
        positionSec: currentDeck.positionSec,
        durationSec: currentDeck.durationSec,
        isPlaying: currentDeck.isPlaying,
        isPaused: Boolean(currentDeck.isPaused),
      };
    }
    if (currentlyPlayingSubmission) {
      return {
        deckId: 0,
        title: currentlyPlayingSubmission.title,
        artist: currentlyPlayingSubmission.artist,
        artwork: currentlyPlayingSubmission.thumbnail_url || null,
        positionSec: 0,
        durationSec: Math.max(1, (currentlyPlayingSubmission.duration_ms || 180000) / 1000),
        isPlaying: false,
        isPaused: audioContextState === 'suspended',
      };
    }
    return null;
  }, [currentDeck, currentlyPlayingSubmission, audioContextState]);

  const formatSec = (secs: number) => {
    const clean = Math.max(0, Math.floor(secs));
    const m = Math.floor(clean / 60);
    const s = clean % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => { });
    } else {
      document.exitFullscreen?.().catch(() => { });
    }
  };

  // Keep fullscreen indicator synchronized with actual browser fullscreen state (e.g., Esc exit)
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  // Automatically unlock suspended Chrome AudioContext on the very first user gesture after reload
  useEffect(() => {
    if (!isPartyLive || audioContextState === 'running') return;
    const onFirstGesture = () => {
      void resumePlaybackFromGesture();
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [isPartyLive, audioContextState, resumePlaybackFromGesture]);

  // Keyboard shortcuts: 'M' for Host Console, 'F' for Fullscreen, 'Escape' to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const isEditableTarget =
        Boolean(target) &&
        (['INPUT', 'SELECT', 'TEXTAREA'].includes(target!.tagName) || target!.isContentEditable);

      if (e.key === 'Escape') {
        setShowHostDrawer(false);
        return;
      }
      if (isEditableTarget) return;
      if (e.key === 'm' || e.key === 'M') setShowHostDrawer((prev) => !prev);
      if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Auto-cycle visual FX every 25s
  // Auto-cycle visual FX every 25s only when explicitly enabled in Host FX tab
  useEffect(() => {
    if (!autoCycleFx) return;
    const fxTimer = setInterval(() => {
      setCurrentFxIndex((idx) => (idx + 1) % 15);
      setCurrentFxIndex((idx) => (idx < 0 ? 0 : (idx + 1) % 15));
    }, 25000);
    return () => clearInterval(fxTimer);
  }, [autoCycleFx]);

  const djLevelOptions: { level: DjLevel; label: string }[] = [
    { level: 1, label: 'DJ LEVEL 1: Professional 2-Deck Mixer' },
    { level: 2, label: 'DJ LEVEL 2: Smart Mixing' },
    { level: 3, label: 'DJ LEVEL 3: Advanced Performance' },
    { level: 4, label: 'DJ LEVEL 4: Creative DJ Tools' },
  ];

  const handleSaveHelperUrl = async () => {
    setIsBusy(true);
    await setHelperUrl(helperUrlDraft);
    setIsBusy(false);
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyNameInput.trim()) return;
    setIsBusy(true);
    setRoomFeedback(null);
    try {
      await createLocalRoom(partyNameInput.trim(), selectedDjLevel, selectedMoodId);
      setRoomFeedback({
        type: 'ok',
        text: 'Private LAN party room created on your local DHUN helper. Press "Start Party" to begin automated DJ playback.',
      });
    } catch (err: any) {
      setRoomFeedback({
        type: 'err',
        text: err?.message || 'Could not create local party room. Ensure dhun-local-helper is running.',
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleStartRoom = async () => {
    setIsBusy(true);
    setRoomFeedback(null);
    try {
      await startLocalRoom();
      setRoomFeedback({
        type: 'ok',
        text: 'Local party is LIVE! Automated DJ is active and remains open until you explicitly close it.',
      });
    } catch (err: any) {
      setRoomFeedback({ type: 'err', text: err?.message || 'Failed to start local party.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleCloseRoom = async () => {
    setIsBusy(true);
    setRoomFeedback(null);
    try {
      const res = await closeLocalRoom();
      setRoomFeedback({
        type: 'ok',
        text: res
          ? `Party explicitly closed. Invalidated ${res.invalidated_guests} guest session(s) and purged ${res.purged_cache_files} temporary audio file(s).`
          : 'Party room closed.',
      });
    } catch (err: any) {
      setRoomFeedback({ type: 'err', text: err?.message || 'Failed to close local party room.' });
    } finally {
      setIsBusy(false);
    }
  };

  const handleSubmitSong = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = youtubeUrlInput.trim();
    if (!rawUrl) return;
    setIsSubmittingLink(true);
    setSubmitFeedback(null);
    try {
      const res = await submitSong(rawUrl);
      setYoutubeUrlInput('');
      setSubmitFeedback({
        type: 'ok',
        text: `Accepted "${res.title}" into persistent intake queue (${res.acquisition_status}). Metadata, authorized audio check, and analysis are running in the background — you can submit another link right away.`,
      });
    } catch (err: any) {
      setSubmitFeedback({
        type: 'err',
        text: err?.message || 'Song submission rejected. Paste a valid YouTube or YouTube Music URL.',
      });
    } finally {
      setIsSubmittingLink(false);
    }
  };

  const handleCopyGuestUrl = () => {
    if (!guestUrl) return;
    navigator.clipboard.writeText(guestUrl);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  const statusDotClass = !helperConnected
    ? 'bg-rose-400'
    : djSnapshotRef.current.isTransitioning
      ? 'bg-amber-400 animate-pulse'
      : djSnapshotRef.current.isPlaying
        ? 'bg-emerald-400 animate-pulse'
        : isPartyLive
          ? 'bg-amber-400'
          : 'bg-slate-400';

  const moodAccentHex =
    stageEnergy >= 0.85 ? '#f59e0b' : stageEnergy <= 0.55 ? '#38bdf8' : '#f59e0b';
  const activePartyDisplayName =
    activeRoom && activeRoom.status !== 'closed' && activeRoom.party_name.trim()
      ? activeRoom.party_name.trim()
      : 'DHUN LIVE PARTY';

  const ledWallNode =
    currentFxIndex < 0 ? (
      <LedTunnelShaderCanvas
        snapshotRef={djSnapshotRef}
        motionProfile={motionProfile}
      />
      ) : (
      <StageVisualFxCanvas
        bpm={stageBpm}
        energy={stageEnergy}
        isPlaying={djSnapshotRef.current.isPlaying}
        activeFxIndex={currentFxIndex}
        onFxChange={(idx) => setCurrentFxIndex(idx)}
      />
      );

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#06080d] select-none font-sans text-white flex flex-col justify-between">
      {/* ============================================================ */}
      {/* 1. TOP MINIMAL STAGE BAR (FLOATS OVER CORNER SKY ON DESKTOP)  */}
      {/* ============================================================ */}
      <header className="relative sm:absolute sm:top-0 sm:inset-x-0 z-30 px-3 pt-2.5 pb-1.5 sm:px-5 sm:pt-3.5 flex items-center justify-between gap-2 shrink-0 pointer-events-none">
        <div className="flex items-center gap-2 min-w-0 pointer-events-auto">
          <div className="px-3 py-1.5 rounded-full bg-zinc-950/75 backdrop-blur-xl border border-white/15 shadow-lg flex items-center gap-2 min-w-0">
            <span className="text-sm font-black tracking-wide text-amber-400 shrink-0">
              धुन
            </span>
            <span className="hidden sm:block h-3.5 w-px bg-white/15 shrink-0" />
            <span className="hidden sm:inline text-xs font-semibold text-white truncate max-w-[180px]">
              {activePartyDisplayName}
            </span>
            <span className="hidden lg:inline text-[11px] text-slate-300 truncate">
              • {activeMoodProfile.display_name}
            </span>
          </div>

          <div
            className="px-3 py-1.5 rounded-full bg-zinc-950/75 backdrop-blur-xl border border-white/15 shadow-lg flex items-center gap-2 shrink-0"
            title="Live DHUN DJ Activity"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
            <span className="text-[11px] font-medium text-slate-100 whitespace-nowrap">
              {djSnapshotRef.current.activityLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 pointer-events-auto">
          <button
            type="button"
            onClick={cycleMotionTier}
            title={`Stage animation mode: ${motionTierPref.toUpperCase()} (${motionProfile.tier})`}
            className="min-h-[40px] px-2.5 sm:px-3 rounded-full bg-zinc-950/75 hover:bg-zinc-900 backdrop-blur-xl border border-white/15 hover:border-white/30 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors duration-200 cursor-pointer"
          >
            <Gauge className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            <span className="hidden sm:inline capitalize">{motionTierPref === 'auto' ? 'Visuals: Auto' : motionTierPref === 'lite' ? 'Visuals: Lite' : 'Visuals: Still'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowQrModal((prev) => !prev)}
            title="Guest Song Requests QR"
            aria-label="Guest Song Requests QR"
            className="min-h-[40px] min-w-[40px] px-2.5 sm:px-3 rounded-full bg-zinc-950/75 hover:bg-zinc-900 backdrop-blur-xl border border-white/15 hover:border-amber-400/50 text-xs font-semibold text-slate-100 flex items-center justify-center gap-1.5 transition-colors duration-200 cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="hidden md:inline">Guest QR</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHostDrawer(true)}
            title="Open Host Console (M)"
            aria-label="Open Host Console"
            className="min-h-[40px] min-w-[40px] px-2.5 sm:px-3 rounded-full bg-zinc-950/75 hover:bg-zinc-900 backdrop-blur-xl border border-white/15 hover:border-white/30 text-xs font-semibold text-slate-100 flex items-center justify-center gap-1.5 transition-colors duration-200 cursor-pointer"
          >
            <Sliders className="w-4 h-4 text-slate-200 shrink-0" />
            <span className="hidden md:inline">Host</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
            aria-label="Toggle Fullscreen"
            className="hidden sm:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full bg-zinc-950/75 hover:bg-zinc-900 backdrop-blur-xl border border-white/15 hover:border-white/30 text-slate-200 transition-colors duration-200 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Optional Guest QR Popover (keeps booth & stage unobstructed) */}
      {showQrModal && (
        <div
          className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm flex items-start justify-end p-4 sm:p-6 pt-16 sm:pt-20"
          onClick={() => setShowQrModal(false)}
        >
          <div
            className="w-full max-w-xs bg-zinc-950/95 border border-white/15 rounded-2xl p-4 shadow-2xl text-center space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                <QrCode className="w-3.5 h-3.5 text-amber-400" />
                <span>Guest Song Requests</span>
              </span>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {activeRoom && activeRoom.status !== 'closed' && lanReachable && qrSvg ? (
              <>
                <div className="w-36 h-36 mx-auto bg-white p-2 rounded-xl overflow-hidden">
                  <img src={svgToSafeDataUri(qrSvg)} alt="QR code: scan to request songs" className="w-full h-full" />
                </div>
                <p className="text-xs font-semibold text-white">
                  Scan on Same Wi-Fi • Code <span className="font-mono text-amber-300">{activeRoom.room_code}</span>
                </p>
                <button
                  type="button"
                  onClick={handleCopyGuestUrl}
                  className="w-full py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="truncate">{detectedLanIp}</span>
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </>
            ) : (
              <div className="py-4 px-3 rounded-xl bg-black/50 border border-dashed border-white/15 space-y-2.5">
                <p className="text-xs text-slate-300">
                  {lanNotice || 'Start a local party room to share a Wi-Fi request QR.'}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {!helperConnected && (
                    <button
                      type="button"
                      onClick={handleLaunchHelperProtocol}
                      disabled={launchingHelper}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Power className={`w-3.5 h-3.5 ${launchingHelper ? 'animate-spin' : ''}`} />
                      <span>{launchingHelper ? 'Launching...' : 'Launch Helper'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowQrModal(false);
                      setActiveDrawerTab('party');
                      setShowHostDrawer(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-bold cursor-pointer"
                  >
                    Open Local Setup
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* 2. HERO ILLUSTRATED DJ STAGE + INDEPENDENT LED BACKDROP      */}
      {/* ============================================================ */}
      <main className="relative z-10 flex-1 min-h-0 overflow-hidden">
        <StagePerformerBoothRig
          snapshotRef={djSnapshotRef}
          sampleSnapshot={sampleDjSnapshot}
          motionProfile={motionProfile}
          partyName={activePartyDisplayName}
          backgroundLedContent={ledWallNode}
          useExternalFxCanvas={currentFxIndex >= 0}
        />
      </main>

      {/* ============================================================ */}
      {/* 3. BOTTOM PERFORMANCE DOCK (NOW PLAYING + UP NEXT)           */}
      {/* ============================================================ */}
      <footer className="relative z-30 bg-[#07060a]/95 border-t border-white/10 px-3 py-2.5 sm:px-6 sm:py-3 shrink-0">
        <div className="max-w-5xl w-full mx-auto grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3.5">
          {/* Primary Card: Now Playing + Minimal Essential Controls */}
          <div className="md:col-span-7 bg-zinc-950/85 backdrop-blur-2xl border border-white/15 rounded-2xl p-3 sm:p-4 shadow-2xl flex flex-col justify-between gap-2.5">
            {currentDisplayTrack ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  {currentDisplayTrack.artwork ? (
                    <TrackArtwork
                      src={currentDisplayTrack.artwork}
                      title={currentDisplayTrack.title}
                      artist={currentDisplayTrack.artist}
                      size="md"
                      className="w-12 h-12 rounded-xl border border-white/10 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-500/25 to-teal-500/25 border border-white/15 flex items-center justify-center shrink-0">
                      <Disc3 className={`w-6 h-6 text-amber-300 ${currentDisplayTrack.isPlaying && motionProfile.tier !== 'still' ? 'animate-[spin_5s_linear_infinite]' : ''}`} />
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-300">
                      {currentDisplayTrack.isPlaying
                        ? 'Now Playing'
                        : currentDisplayTrack.isPaused
                          ? 'Paused'
                          : 'Ready'}
                    </div>
                    <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
                      {currentDisplayTrack.title}
                    </h2>
                    <p className="text-xs text-slate-300 truncate">
                      {currentDisplayTrack.artist}
                    </p>
                  </div>

                  {/* Minimal Essential Playback Controls (44px touch targets) */}
                  <div className="flex items-center gap-2 shrink-0">
                    {isPartyLive && audioContextState !== 'running' ? (
                      <button
                        type="button"
                        onClick={() => void resumePlaybackFromGesture()}
                        className="min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-black font-black text-xs flex items-center gap-1.5 shadow-lg cursor-pointer transition-all duration-200"
                      >
                        <Volume2 className="w-4 h-4" />
                        <span>Enable Audio</span>
                      </button>
                    ) : currentDisplayTrack.isPlaying ? (
                      <button
                        type="button"
                        onClick={() => pauseDeckPlayback(currentDisplayTrack.deckId)}
                        aria-label="Pause DJ playback"
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors duration-200"
                      >
                        <Pause className="w-4 h-4" />
                      </button>
                    ) : currentDisplayTrack.isPaused ? (
                      <button
                        type="button"
                        onClick={() => resumeDeckPlayback(currentDisplayTrack.deckId)}
                        aria-label="Resume DJ playback"
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-teal-400 hover:bg-teal-300 text-black flex items-center justify-center cursor-pointer transition-colors duration-200"
                      >
                        <Play className="w-4 h-4 fill-current" />
                      </button>
                    ) : null}

                    {currentDeck && (
                      <button
                        type="button"
                        onClick={() => skipCurrentDeck(currentDisplayTrack.deckId)}
                        aria-label="Skip to next song"
                        title="Skip to next track"
                        className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors duration-200"
                      >
                        <SkipForward className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Clean Elapsed Progress Bar */}
                <div className="space-y-1">
                  <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-teal-400 to-amber-400 rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          (currentDisplayTrack.positionSec / Math.max(0.1, currentDisplayTrack.durationSec)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] font-mono text-slate-400">
                    <span>{formatSec(currentDisplayTrack.positionSec)}</span>
                    <span>{formatSec(currentDisplayTrack.durationSec)}</span>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between gap-3 py-1">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                    <Music className="w-5 h-5 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-white truncate">
                      {isPartyLive ? 'Preparing Music' : 'DJ Booth on Standby'}
                    </h2>
                    <p className="text-xs text-slate-400 truncate">
                      {autoDjStatusNote || 'Start the party or add songs to begin.'}
                    </p>
                  </div>
                </div>

                {activeRoom && activeRoom.status === 'created' ? (
                  <button
                    type="button"
                    onClick={handleStartRoom}
                    disabled={isBusy}
                    className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-teal-400 to-emerald-400 hover:from-teal-300 hover:to-emerald-300 text-black font-black text-xs flex items-center gap-1.5 shadow-lg cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Start Party</span>
                  </button>
                ) : !isPartyLive ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDrawerTab('party');
                      setShowHostDrawer(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl bg-gradient-to-r from-amber-500 to-rose-600 hover:from-amber-400 hover:to-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg cursor-pointer shrink-0"
                  >
                    <Radio className="w-4 h-4" />
                    <span>Setup Party</span>
                  </button>
                ) : null}
              </div>
            )}
          </div>

          {/* Secondary Card: Up Next & Upcoming Transition Hint */}
          <div className="md:col-span-5 bg-zinc-950/85 backdrop-blur-2xl border border-white/15 rounded-2xl p-3 sm:p-4 shadow-2xl flex items-center justify-between gap-3">
            {nextDisplayTrack ? (
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {nextDisplayTrack.artwork ? (
                  <TrackArtwork
                    src={nextDisplayTrack.artwork}
                    title={nextDisplayTrack.title}
                    artist={nextDisplayTrack.artist}
                    size="sm"
                    className="w-11 h-11 rounded-xl border border-white/10 shrink-0"
                  />
                ) : (
                  <div className="w-11 h-11 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                    <Sparkles className="w-4 h-4 text-amber-300" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                      Up Next
                    </span>
                    {djSnapshotRef.current.upcomingHint && (
                      <span className="text-[10px] text-slate-400 truncate">
                        • {djSnapshotRef.current.upcomingHint}
                      </span>
                    )}
                  </div>
                                    <h3 className="text-xs sm:text-sm font-bold text-white truncate">
                                      {nextDisplayTrack.title}
                                    </h3>
                                    <p className="text-xs text-slate-400 truncate">
                                      {nextDisplayTrack.artist}
                                    </p>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center justify-between gap-2 w-full">
                                  <div className="min-w-0">
                                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                      Up Next
                                    </div>
                                    <p className="text-xs text-slate-300 truncate">
                                      {pendingIntakeJobs > 0
                                        ? `Preparing ${pendingIntakeJobs} song(s)...`
                                        : 'Add a song or share Guest QR'}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveDrawerTab('submit');
                                      setShowHostDrawer(true);
                                    }}
                                    className="min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
                                  >
                                    <Link2 className="w-3.5 h-3.5 text-amber-400" />
                                    <span>Add Song</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </footer>

                        {/* ============================================================ */}
                        {/* HOST SLIDE-OVER CONSOLE DRAWER (HOTKEY 'M' OR CLICK STATUS)  */}
                        {/* ============================================================ */}
                        {showHostDrawer && (
                          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex justify-end transition-all">
                            <div className="w-full max-w-xl h-full bg-zinc-950 border-l border-white/15 p-6 flex flex-col shadow-2xl overflow-y-auto">
                              {/* Drawer Header */}
                              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                                <div className="flex items-center space-x-2.5">
                                  <Sliders className="w-5 h-5 text-amber-400" />
                                  <div>
                                    <h3 className="text-lg font-black text-white leading-none">DHUN Host Console</h3>
                                    <p className="text-[11px] text-slate-400 mt-1">
                                      Local Party Helper &bull; Private LAN Room &bull; Automated 4-Deck DJ
                                    </p>
                                  </div>
                                </div>
                                <button
                                  onClick={() => setShowHostDrawer(false)}
                                  className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-slate-300 hover:text-white"
                                >
                                  <X className="w-5 h-5" />
                                </button>
                              </div>

                              {/* 4 Clean Tabs (Notice: ZERO Approval Queue, ZERO Global Catalogue Browser) */}
                              <div className="flex space-x-1.5 my-4">
                                <button
                                  onClick={() => setActiveDrawerTab('party')}
                                  className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${activeDrawerTab === 'party'
                                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                                    : 'bg-zinc-900 border-white/5 text-slate-400 hover:text-white'
                                    }`}
                                >
                                  Local Party
                                </button>
                                <button
                                  onClick={() => setActiveDrawerTab('submit')}
                                  className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${activeDrawerTab === 'submit'
                                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                                    : 'bg-zinc-900 border-white/5 text-slate-400 hover:text-white'
                                    }`}
                                >
                                  Submit Song ({submissions.length})
                                </button>
                                <button
                                  onClick={() => setActiveDrawerTab('dj')}
                                  className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${activeDrawerTab === 'dj'
                                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                                    : 'bg-zinc-900 border-white/5 text-slate-400 hover:text-white'
                                    }`}
                                >
                                  Auto DJ &amp; Cache
                                </button>
                                <button
                                  onClick={() => setActiveDrawerTab('fx')}
                                  className={`flex-1 py-2 text-xs font-bold rounded-lg border transition-all ${activeDrawerTab === 'fx'
                                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                                    : 'bg-zinc-900 border-white/5 text-slate-400 hover:text-white'
                                    }`}
                                >
                                  15 Video FX
                                </button>
                              </div>

                              <div className="flex-1 overflow-y-auto space-y-4">
                                {/* TAB 1: LOCAL DHUN HELPER & PRIVATE LAN PARTY ROOM */}
                                {activeDrawerTab === 'party' && (
                                  <div className="space-y-4">
                                    <div className="bg-zinc-900/90 p-4 rounded-xl border border-white/10 space-y-2.5">
                                      <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-bold text-sky-300 uppercase flex items-center gap-1.5">
                                          <Laptop className="w-3.5 h-3.5" />
                                          <span>Host Local DHUN Helper</span>
                                        </h4>
                                        <span
                                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${helperConnected
                                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                            : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                                            }`}
                                        >
                                          {helperConnected ? `Running v${helperVersion || '2.0'}` : 'Not Detected'}
                                        </span>
                                      </div>

                                      <div className="flex gap-2">
                                        <input
                                          type="url"
                                          value={helperUrlDraft}
                                          onChange={(e) => setHelperUrlDraft(e.target.value)}
                                          placeholder="http://127.0.0.1:47821"
                                          className="flex-1 bg-black/60 border border-white/15 px-3 py-1.5 text-xs rounded-lg text-white font-mono outline-none focus:border-sky-400"
                                        />
                                        <button
                                          onClick={handleSaveHelperUrl}
                                          disabled={isBusy}
                                          className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-black font-extrabold text-xs rounded-lg flex items-center gap-1"
                                        >
                                          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                                          <span>Connect</span>
                                        </button>
                                      </div>

                                      <p className="text-[11px] text-slate-400 leading-snug">
                                        Party rooms run privately on this laptop&rsquo;s local helper — never in the cloud. Guests on the same Wi-Fi connect directly via LAN QR code.
                                      </p>

                                      {!helperConnected && (
                                        <div className="space-y-2.5 pt-1">
                                          <p className="text-[11px] text-rose-400 flex items-center gap-1.5">
                                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                            <span>
                                              {helperError || 'Local helper is not running yet.'}
                                            </span>
                                          </p>

                                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            <button
                                              type="button"
                                              onClick={handleLaunchHelperProtocol}
                                              disabled={launchingHelper}
                                              className="py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                                            >
                                              <Power className={`w-3.5 h-3.5 ${launchingHelper ? 'animate-spin' : ''}`} />
                                              <span>{launchingHelper ? 'Starting Helper…' : 'Launch Installed Helper'}</span>
                                            </button>
                                            <a
                                              href={helperInstallerUrl}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="py-2 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                                            >
                                              <Download className="w-3.5 h-3.5" />
                                              <span>Download Windows Installer</span>
                                            </a>
                                          </div>

                                          {launchNotice && (
                                            <p className="text-[11px] text-sky-300 bg-sky-500/10 border border-sky-400/30 rounded-lg px-2.5 py-1.5">
                                              {launchNotice}
                                            </p>
                                          )}

                                          <p className="text-[10px] text-slate-400 leading-snug">
                                            First time on this host laptop? Run the one-click <code className="text-slate-200">DHUN-Local-Helper-Setup.exe</code> installer once to install the helper, register <code className="text-slate-200">dhun://start</code>, and allow Private Wi-Fi QR access on port 47821.
                                          </p>
                                        </div>
                                      )}
                                    </div>

                                    {/* Private LAN Party Room Lifecycle */}
                                    <div className="bg-zinc-900/90 p-4 rounded-xl border border-white/10 space-y-3">
                                      <h4 className="text-xs font-bold text-amber-300 uppercase flex items-center gap-1.5">
                                        <Radio className="w-3.5 h-3.5" />
                                        <span>Private Local Party Room</span>
                                      </h4>

                                      {!activeRoom || activeRoom.status === 'closed' ? (
                                        <form onSubmit={handleCreateRoom} className="space-y-3">
                                          <div>
                                            <label className="text-[11px] text-slate-400 block mb-1">Party Room Name</label>
                                            <input
                                              type="text"
                                              value={partyNameInput}
                                              onChange={(e) => setPartyNameInput(e.target.value)}
                                              placeholder="e.g. Sharma Wedding Sangeet"
                                              className="w-full bg-black/60 border border-white/15 px-3 py-2 text-xs rounded-lg text-white outline-none focus:border-amber-400"
                                            />
                                          </div>
                                          <button
                                            type="submit"
                                            disabled={!helperConnected || isBusy || !partyNameInput.trim()}
                                            className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-black text-xs rounded-xl transition-all"
                                          >
                                            {isBusy ? 'Creating Private Room...' : 'Create Private Local Party Room'}
                                          </button>
                                        </form>
                                      ) : (
                                        <div className="space-y-3">
                                          <div className="p-3 rounded-lg bg-black/50 border border-white/10 space-y-1.5 text-xs">
                                            <div className="flex justify-between">
                                              <span className="text-slate-400">Party Name:</span>
                                              <span className="font-bold text-white">{activeRoom.party_name}</span>
                                            </div>
                                            <div className="flex justify-between">
                                              <span className="text-slate-400">Room Code (LAN):</span>
                                              <span className="font-mono font-bold text-amber-300">{activeRoom.room_code}</span>
                                            </div>
                                            <div className="flex justify-between">
                                              <span className="text-slate-400">Reachable LAN IP:</span>
                                              <span className="font-mono text-emerald-300">
                                                {lanReachable ? detectedLanIp : 'Not Connected to Wi-Fi/LAN'}
                                              </span>
                                            </div>
                                            <div className="flex justify-between">
                                              <span className="text-slate-400">Room Status:</span>
                                              <span className="font-bold uppercase text-emerald-400">
                                                {activeRoom.status} (Explicit Close Only)
                                              </span>
                                            </div>
                                          </div>

                                          <div className="flex gap-2">
                                            {activeRoom.status === 'created' && (
                                              <button
                                                onClick={handleStartRoom}
                                                disabled={isBusy}
                                                className="flex-1 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs rounded-xl flex items-center justify-center gap-1.5"
                                              >
                                                <Play className="w-3.5 h-3.5 fill-current" />
                                                <span>Start Automated DJ Party</span>
                                              </button>
                                            )}

                                            {activeRoom.status === 'live' && (
                                              <button
                                                onClick={handleCloseRoom}
                                                disabled={isBusy}
                                                className="flex-1 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5"
                                              >
                                                <Square className="w-3.5 h-3.5 fill-current" />
                                                <span>Explicitly Close Party &amp; Purge Cache</span>
                                              </button>
                                            )}

                                            <button
                                              onClick={clearLocalRoomSession}
                                              className="px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-slate-200 font-bold text-xs rounded-xl"
                                            >
                                              Reset UI
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {roomFeedback && (
                                        <div
                                          className={`text-xs px-3 py-2 rounded-lg border flex items-center gap-2 ${roomFeedback.type === 'ok'
                                            ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                                            : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
                                            }`}
                                        >
                                          {roomFeedback.type === 'ok' ? (
                                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                                          ) : (
                                            <AlertCircle className="w-4 h-4 shrink-0" />
                                          )}
                                          <span>{roomFeedback.text}</span>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* TAB 2: UNIFIED HOST & GUEST SONG SUBMISSION (ASYNC INTAKE QUEUE, NO APPROVAL QUEUE) */}
                                {activeDrawerTab === 'submit' && (
                                  <div className="space-y-4">
                                    <form
                                      onSubmit={handleSubmitSong}
                                      className="bg-zinc-900/90 p-4 rounded-xl border border-white/10 space-y-2.5"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <h4 className="text-xs font-bold text-amber-300 uppercase flex items-center gap-1.5">
                                          <Link2 className="w-3.5 h-3.5" />
                                          <span>Submit Song (Instant Async Intake)</span>
                                        </h4>
                                        {pendingIntakeJobs > 0 && (
                                          <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-300 text-[10px] font-mono font-bold flex items-center gap-1">
                                            <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                                            <span>{pendingIntakeJobs} processing</span>
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-slate-400">
                                        Links enter the persistent background intake queue immediately so you can submit multiple tracks back-to-back without waiting. Metadata, authorized audio checks, and Symphonia analysis run asynchronously.
                                      </p>
                                      <div className="flex gap-2">
                                        <input
                                          type="url"
                                          value={youtubeUrlInput}
                                          onChange={(e) => setYoutubeUrlInput(e.target.value)}
                                          placeholder="https://www.youtube.com/watch?v=..."
                                          disabled={!activeRoom || activeRoom.status === 'closed'}
                                          className="flex-1 bg-black/60 border border-white/15 px-3 py-1.5 text-xs rounded-lg text-white font-mono outline-none focus:border-amber-400 disabled:opacity-40"
                                        />
                                        <button
                                          type="submit"
                                          disabled={!activeRoom || activeRoom.status === 'closed' || isSubmittingLink || !youtubeUrlInput.trim()}
                                          className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black font-extrabold text-xs rounded-lg shrink-0"
                                        >
                                          {isSubmittingLink ? 'Queueing...' : 'Queue Link'}
                                        </button>
                                      </div>

                                      {submitFeedback && (
                                        <div
                                          className={`text-xs px-3 py-2 rounded-lg border flex items-center gap-2 ${submitFeedback.type === 'ok'
                                            ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                                            : 'bg-rose-950/50 border-rose-500/40 text-rose-300'
                                            }`}
                                        >
                                          {submitFeedback.type === 'ok' ? (
                                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                                          ) : (
                                            <AlertCircle className="w-4 h-4 shrink-0" />
                                          )}
                                          <span>{submitFeedback.text}</span>
                                        </div>
                                      )}
                                    </form>

                                    {/* Private Party Candidate Pool (Host View Only — Guests Cannot See This) */}
                                    <div>
                                      <div className="flex items-center justify-between mb-2">
                                        <h4 className="text-xs font-bold text-slate-400 uppercase">
                                          Private DJ Candidate Pool ({submissions.length})
                                        </h4>
                                        <div className="flex items-center gap-2">
                                          {activeRoom && activeRoom.status !== 'closed' && (
                                            <button
                                              onClick={async () => {
                                                try {
                                                  setIsBusy(true);
                                                  await seedRoomStarter(selectedMoodId, 5);
                                                  setSubmitFeedback({ type: 'ok', text: `Seeded 5 ${activeMoodProfile?.display_name || ''} catalogue essentials!` });
                                                } catch (e: any) {
                                                  setSubmitFeedback({ type: 'err', text: e?.message || 'Failed to seed starter pool' });
                                                } finally {
                                                  setIsBusy(false);
                                                }
                                              }}
                                              disabled={isBusy}
                                              className="text-[11px] font-bold text-amber-300 hover:text-amber-200 flex items-center gap-1 disabled:opacity-40"
                                            >
                                              <Sparkles className="w-3 h-3 fill-current" />
                                              <span>Seed Starter 5</span>
                                            </button>
                                          )}
                                          <button
                                            onClick={() => evaluateDjPool()}
                                            disabled={!activeRoom || activeRoom.status === 'closed'}
                                            className="text-[11px] font-bold text-teal-300 hover:text-teal-200 disabled:opacity-40"
                                          >
                                            Re-score &amp; Refresh
                                          </button>
                                        </div>
                                      </div>

                                      {submissions.length === 0 ? (
                                        <div className="p-6 text-center rounded-xl bg-zinc-900/50 border border-white/5 text-xs text-slate-500 space-y-3">
                                          <p>No songs in the private candidate pool yet. Submit a YouTube link above or auto-seed curated catalogue essentials.</p>
                                          {activeRoom && activeRoom.status !== 'closed' && (
                                            <button
                                              onClick={async () => {
                                                try {
                                                  setIsBusy(true);
                                                  await seedRoomStarter(selectedMoodId, 5);
                                                  setSubmitFeedback({ type: 'ok', text: `Seeded 5 ${activeMoodProfile?.display_name || ''} catalogue essentials!` });
                                                } catch (e: any) {
                                                  setSubmitFeedback({ type: 'err', text: e?.message || 'Failed to seed starter pool' });
                                                } finally {
                                                  setIsBusy(false);
                                                }
                                              }}
                                              disabled={isBusy}
                                              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs inline-flex items-center gap-1.5 shadow-md shadow-amber-500/20 disabled:opacity-50"
                                            >
                                              <Sparkles className="w-3.5 h-3.5 fill-current" />
                                              <span>Auto-Seed 5 {activeMoodProfile?.display_name || 'Party'} Essentials</span>
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="space-y-2">
                                          {submissions.map((sub) => {
                                            const acqBadgeClass = (() => {
                                              switch (sub.acquisition_status) {
                                                case 'cached_authorized':
                                                  return 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300';
                                                case 'received':
                                                case 'metadata_processing':
                                                case 'awaiting_authorized_audio':
                                                case 'analysing':
                                                case 'pending':
                                                  return 'bg-sky-500/20 border-sky-500/40 text-sky-300';
                                                case 'failed':
                                                  return 'bg-rose-500/20 border-rose-500/40 text-rose-300';
                                                default:
                                                  return 'bg-amber-500/15 border-amber-500/30 text-amber-300';
                                              }
                                            })();
                                            const acqLabel =
                                              sub.acquisition_status === 'cached_authorized'
                                                ? 'ready'
                                                : sub.acquisition_status === 'restricted_by_provider'
                                                  ? 'metadata_only'
                                                  : sub.acquisition_status;

                                            return (
                                              <div
                                                key={sub.id}
                                                className="flex items-center justify-between gap-3 p-2.5 bg-zinc-900/70 rounded-xl border border-white/10"
                                              >
                                                <div className="flex items-center gap-3 min-w-0">
                                                  <TrackArtwork
                                                    src={sub.thumbnail_url}
                                                    title={sub.title}
                                                    artist={sub.artist}
                                                    size="sm"
                                                    className="w-11 h-9 rounded-md shrink-0"
                                                  />
                                                  <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                      <p className="text-xs font-bold text-white truncate max-w-xs">
                                                        {sub.title}
                                                      </p>
                                                      {sub.version_tag !== 'original' && (
                                                        <span className="text-[9px] uppercase font-mono text-amber-300">[{sub.version_tag}]</span>
                                                      )}
                                                      <span
                                                        className={`text-[8px] font-mono px-1.5 py-0.2 rounded font-bold uppercase ${sub.submitted_by_type === 'guest'
                                                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                                          : 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                                          }`}
                                                      >
                                                        {sub.submitted_by_type === 'guest' ? 'GUEST REQUEST' : 'DHUN PICK'}
                                                      </span>
                                                    </div>
                                                    <p className="text-[11px] text-slate-400 truncate">
                                                      {sub.artist} &bull; via {sub.submitted_by_type === 'host' ? 'Host' : sub.submitted_by_name} &bull; Score{' '}
                                                      <span className="font-mono text-teal-300">{sub.dj_score.toFixed(1)}</span>
                                                      {sub.bpm ? ` • ${Math.round(sub.bpm)} BPM` : ''}
                                                      {sub.camelot_key ? ` • ${sub.camelot_key}` : ''}
                                                    </p>
                                                  </div>
                                                </div>

                                                <div className="flex items-center gap-1.5 shrink-0">
                                                  {sub.queue_position !== null && sub.queue_position !== undefined && (
                                                    <span
                                                      className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold flex items-center gap-1 ${sub.queue_position === 0
                                                        ? 'bg-amber-500/20 border border-amber-500/40 text-amber-300'
                                                        : sub.queue_position === 1
                                                          ? 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-300'
                                                          : sub.queue_position === 2
                                                            ? 'bg-sky-500/20 border border-sky-500/40 text-sky-300'
                                                            : 'bg-zinc-800 border border-zinc-700 text-slate-300'
                                                        }`}
                                                      title={
                                                        sub.is_protected
                                                          ? 'Protected Window: Order and track identity frozen for autonomous playback'
                                                          : `Queue Position ${sub.queue_position} (Mutable)`
                                                      }
                                                    >
                                                      {sub.is_protected && <Lock className="w-2.5 h-2.5" />}
                                                      <span>
                                                        {sub.queue_position === 0
                                                          ? 'Playing'
                                                          : sub.queue_position === 1
                                                            ? 'Next'
                                                            : sub.queue_position === 2
                                                              ? 'Following'
                                                              : `#${sub.queue_position}`}
                                                      </span>
                                                    </span>
                                                  )}
                                                  {sub.submitted_by_type === 'guest' ? (
                                                    <span
                                                      className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] font-mono font-bold text-emerald-300 flex items-center gap-1"
                                                      title="Accepted Guest Request: Immutable in playback queue"
                                                    >
                                                      <CheckCircle2 className="w-2.5 h-2.5" />
                                                      <span>Guest</span>
                                                    </span>
                                                  ) : sub.is_vetoed || sub.dj_status === 'skipped_unplayable' ? (
                                                    <span
                                                      className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-[9px] font-mono font-bold text-slate-400 flex items-center gap-1"
                                                      title="Vetoed / excluded for current party"
                                                    >
                                                      <Ban className="w-2.5 h-2.5 text-slate-500" />
                                                      <span>Vetoed</span>
                                                    </span>
                                                  ) : !sub.is_protected && sub.dj_status !== 'played' && (
                                                    <button
                                                      onClick={async () => {
                                                        const ok = await vetoRecommendation(sub.id);
                                                        if (ok) {
                                                          setSubmitFeedback({
                                                            type: 'ok',
                                                            text: `Vetoed "${sub.title}". Replaced in mutable queue.`,
                                                          });
                                                        }
                                                      }}
                                                      className="px-1.5 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 text-[9px] font-mono font-bold text-rose-300 flex items-center gap-1 transition"
                                                      title="Host Veto: Reject track for current party and re-optimise upcoming queue"
                                                    >
                                                      <Ban className="w-2.5 h-2.5" />
                                                      <span>Veto</span>
                                                    </button>
                                                  )}
                                                  <span className="px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-500/30 text-[9px] font-mono font-bold text-teal-300">
                                                    {sub.dj_status}
                                                  </span>
                                                  <span
                                                    className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${acqBadgeClass}`}
                                                    title={sub.acquisition_note || 'Pipeline intake status'}
                                                  >
                                                    {acqLabel}
                                                  </span>
                                                  <a
                                                    href={sub.source_url}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="p-1 text-slate-400 hover:text-white"
                                                    title="Open Official Source"
                                                  >
                                                    <ExternalLink className="w-3.5 h-3.5" />
                                                  </a>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* TAB 3: AUTOMATED 4-DECK DJ, SKILL PROFILE, EXPLAINABLE SUGGESTIONS & REAL TECHNIQUE LOG */}
                                {activeDrawerTab === 'dj' && (
                                  <div className="space-y-4">
                                    {/* Host-Only DJ Level & Mood Configuration */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-zinc-900/90 p-3.5 rounded-xl border border-white/10">
                                      <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                                          Host DJ Skill Level
                                        </label>
                                        <select
                                          value={selectedDjLevel}
                                          onChange={async (e) => {
                                            await setDjLevel(Number(e.target.value) as DjLevel);
                                          }}
                                          className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                        >
                                          {djLevelOptions.map((opt) => (
                                            <option key={opt.level} value={opt.level}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                      <div>
                                        <label className="text-[10px] font-bold text-slate-400 uppercase block mb-1">
                                          Party Mood Profile
                                        </label>
                                        <select
                                          value={selectedMoodId}
                                          onChange={async (e) => {
                                            await setPartyMood(e.target.value);
                                          }}
                                          className="w-full bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs text-white"
                                        >
                                          {moodProfiles.map((m) => (
                                            <option key={m.id} value={m.id}>
                                              {m.display_name}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>

                                    {/* Active DJ Level Skill Profile (Real Inherited Capabilities L1 -> L4) */}
                                    {djSkillProfile && (
                                      <div className="bg-zinc-900/90 p-3.5 rounded-xl border border-amber-400/25 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                          <h4 className="text-xs font-bold text-amber-300 uppercase">
                                            Level {djSkillProfile.level}: {djSkillProfile.name}
                                          </h4>
                                          <span className="text-[10px] font-mono text-teal-300 bg-teal-500/10 border border-teal-500/30 px-2 py-0.5 rounded-full">
                                            {djSkillProfile.exposed_decks} Decks &bull; &plusmn;{djSkillProfile.max_tempo_stretch_pct}% Pitch
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-slate-300 leading-snug">{djSkillProfile.summary}</p>
                                        <div className="flex flex-wrap gap-1 pt-0.5">
                                          {djSkillProfile.unlocked_techniques.map((tech) => (
                                            <span
                                              key={tech}
                                              className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] font-mono text-slate-300"
                                            >
                                              {tech.replace(/_/g, ' ')}
                                            </span>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {/* Stage 6: Separated 4-Dimension Diagnostics & Deck Recovery Controls */}
                                    <FourDimensionDiagnosticsPanel
                                      recommendations={recommendations}
                                      trackAnalysisDiagnostics={trackAnalysisDiagnostics}
                                      activeAdjacentPlans={activeAdjacentPlans}
                                      authoritativePlan={authoritativePlan}
                                      recentTransitionOutcomes={recentTransitionOutcomes}
                                      submissions={submissions}
                                      deckSnapshots={deckSnapshots}
                                      audioContextState={audioContextState}
                                      exposedDecks={exposedDecks}
                                      disableEvaluate={!activeRoom || activeRoom.status === 'closed'}
                                      onEvaluatePool={() => void evaluateDjPool()}
                                      onPauseDeck={pauseDeckPlayback}
                                      onResumeDeck={resumeDeckPlayback}
                                      onSeekDeck={seekDeckPlayback}
                                      onSkipDeck={skipCurrentDeck}
                                      onUnlockAudio={() => void resumePlaybackFromGesture()}
                                    />

                                    {/* Real DJ Technique Execution Log (Honest report of actual WebAudio transitions) */}
                                    <div className="bg-zinc-900/90 p-3.5 rounded-xl border border-white/10 space-y-2">
                                      <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-bold text-sky-300 uppercase">
                                          Executed Mix Technique Log ({techniqueLog.length})
                                        </h4>
                                        <span className="text-[9px] font-mono text-slate-400">Real DSP Telemetry</span>
                                      </div>
                                      {techniqueLog.length === 0 ? (
                                        <p className="text-[11px] text-slate-400">
                                          No automated transitions executed yet — techniques are logged here only when Web Audio genuinely performs a mix.
                                        </p>
                                      ) : (
                                        <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                                          {techniqueLog.slice(0, 8).map((entry) => (
                                            <div
                                              key={entry.id}
                                              className="p-2 rounded-lg bg-black/50 border border-white/10 text-[10px] space-y-0.5"
                                            >
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="font-bold text-amber-300">
                                                  L{entry.djLevel} • {entry.techniqueLabel}
                                                </span>
                                                <span className="font-mono text-slate-400">
                                                  {entry.durationSec.toFixed(1)}s &bull; &times;{entry.tempoMatchRatio.toFixed(2)} &bull;{' '}
                                                  {entry.gainMatchDb >= 0 ? `+${entry.gainMatchDb.toFixed(1)}` : entry.gainMatchDb.toFixed(1)} dB
                                                </span>
                                              </div>
                                              <p className="text-slate-200 truncate">
                                                Deck {String.fromCharCode(65 + entry.fromDeckId)} ({entry.outgoingTitle}) &rarr; Deck{' '}
                                                {String.fromCharCode(65 + entry.toDeckId)} ({entry.incomingTitle})
                                              </p>
                                              <p className="text-slate-400">
                                                {entry.fallbackUsed && (
                                                  <span className="text-amber-300 font-bold mr-1">[Safe Fallback]</span>
                                                )}
                                                {entry.reason}
                                              </p>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>

                                    {/* Local Temp Cache & Metadata-Only Sync Telemetry */}
                                    <div className="grid grid-cols-2 gap-3">
                                      <div className="bg-zinc-900/90 p-3.5 rounded-xl border border-white/10 space-y-1">
                                        <div className="text-[10px] font-bold text-amber-300 uppercase flex items-center gap-1.5">
                                          <HardDrive className="w-3.5 h-3.5" />
                                          <span>Local Temp Cache</span>
                                        </div>
                                        <div className="text-lg font-black text-white font-mono">
                                          {cacheStats.track_count} / {cacheStats.max_tracks} <span className="text-xs font-normal text-slate-400">tracks</span>
                                        </div>
                                        <p className="text-[10px] text-slate-400">
                                          {cacheStats.locked_tracks} priority-locked &bull; Auto-purged on party close
                                        </p>
                                      </div>

                                      <div className="bg-zinc-900/90 p-3.5 rounded-xl border border-white/10 space-y-1">
                                        <div className="text-[10px] font-bold text-sky-300 uppercase flex items-center gap-1.5">
                                          <CloudUpload className="w-3.5 h-3.5" />
                                          <span>Metadata-Only Sync</span>
                                        </div>
                                        <div className="text-lg font-black text-white font-mono">
                                          {syncOverview.synced_count} <span className="text-xs font-normal text-slate-400">synced</span>
                                        </div>
                                        <p className="text-[10px] text-slate-400">
                                          {syncOverview.pending_count} offline queued &bull; Zero audio uploaded
                                        </p>
                                      </div>
                                    </div>

                                    {/* 4-Deck Web Audio Mixer Strip (2 Decks for Levels 1-2, 4 Decks for Levels 3-4) */}
                                    <div className="bg-zinc-900/90 p-4 rounded-xl border border-white/10 space-y-3">
                                      <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-bold text-amber-300 uppercase">
                                          Web Audio Engine ({exposedDecks} Active / {internalDeckCapacity}-Deck Architecture)
                                        </h4>
                                        <span className="text-[10px] font-mono text-emerald-300">Auto DJ Enabled</span>
                                      </div>

                                      <div className="grid grid-cols-2 gap-3">
                                        {Array.from({ length: exposedDecks }).map((_, deckId) => (
                                          <div key={deckId} className="bg-black/50 p-3 rounded-xl border border-white/10 space-y-2">
                                            <div className="text-xs font-bold text-white flex justify-between">
                                              <span>Deck {String.fromCharCode(65 + deckId)}</span>
                                              <span className="text-[10px] font-mono text-slate-400">
                                                {deckId % 2 === 0 ? 'XF Left' : 'XF Right'}
                                              </span>
                                            </div>
                                            <div>
                                              <label className="text-[10px] text-slate-400">Low EQ ({decks[deckId].eqLow} dB)</label>
                                              <input
                                                type="range"
                                                min="-24"
                                                max="6"
                                                value={decks[deckId].eqLow}
                                                onChange={(e) =>
                                                  updateDeckEq(deckId, Number(e.target.value), decks[deckId].eqMid, decks[deckId].eqHigh)
                                                }
                                                className="w-full accent-rose-400"
                                              />
                                            </div>
                                            <div>
                                              <label className="text-[10px] text-slate-400">High EQ ({decks[deckId].eqHigh} dB)</label>
                                              <input
                                                type="range"
                                                min="-24"
                                                max="6"
                                                value={decks[deckId].eqHigh}
                                                onChange={(e) =>
                                                  updateDeckEq(deckId, decks[deckId].eqLow, decks[deckId].eqMid, Number(e.target.value))
                                                }
                                                className="w-full accent-teal-400"
                                              />
                                            </div>
                                          </div>
                                        ))}
                                      </div>

                                      <div>
                                        <label className="text-[10px] font-bold text-amber-300 uppercase block mb-1">
                                          Master Crossfader ({activeMoodProfile.transition_style})
                                        </label>
                                        <input
                                          type="range"
                                          min="-1"
                                          max="1"
                                          step="0.05"
                                          value={crossfader}
                                          onChange={(e) => setCrossfaderPos(Number(e.target.value))}
                                          className="w-full accent-amber-400"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* TAB 4: 15 VIDEO FX LOOPS */}
                                {/* TAB 4: 15 VIDEO FX LOOPS + REFERENCE BLUE LED TUNNEL */}
                                {activeDrawerTab === 'fx' && (
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between pb-2 border-b border-white/10">
                                      <h4 className="text-xs font-bold text-amber-300 uppercase">15 Pre-Saved Stage Visual FX</h4>
                                      <h4 className="text-xs font-bold text-amber-300 uppercase">Stage LED Wall Visuals</h4>
                                      <label className="flex items-center space-x-2 text-xs text-slate-300 cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={autoCycleFx}
                                          onChange={(e) => setAutoCycleFx(e.target.checked)}
                                          className="accent-amber-400"
                                        />
                                        <span>Auto-Cycle (25s)</span>
                                      </label>
                                    </div>
                                    <button
                                      onClick={() => {
                                        setCurrentFxIndex(-1);
                                        setAutoCycleFx(false);
                                      }}
                                      className={`w-full p-2.5 rounded-lg border text-left text-xs font-bold transition-all flex items-center justify-between ${currentFxIndex < 0
                                        ? 'bg-sky-500/20 border-sky-400 text-sky-200 shadow-md'
                                        : 'bg-zinc-900 border-white/5 text-slate-300 hover:text-white'
                                        }`}
                                    >
                                      <span>Signature Cobalt Blue LED Tunnel (WebGL Shader)</span>
                                      {currentFxIndex < 0 && <Sparkles className="w-3.5 h-3.5 text-sky-300 shrink-0 ml-1" />}
                                    </button>
                                    <div className="grid grid-cols-2 gap-2">
                                      {FX_NAMES.map((name, idx) => (
                                        <button
                                          key={idx}
                                          onClick={() => {
                                            setCurrentFxIndex(idx);
                                            setAutoCycleFx(false);
                                          }}
                                          className={`p-2.5 rounded-lg border text-left text-xs font-bold transition-all flex items-center justify-between ${currentFxIndex === idx
                                            ? 'bg-amber-500/20 border-amber-400 text-amber-300 shadow-md'
                                            : 'bg-zinc-900 border-white/5 text-slate-400 hover:text-white'
                                            }`}
                                        >
                                          <span className="truncate">FX {idx + 1}: {name}</span>
                                          {currentFxIndex === idx && (
                                            <Sparkles className="w-3 h-3 text-amber-400 flex-shrink-0 ml-1" />
                                          )}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Drawer Footer */}
                              <div className="pt-4 mt-4 border-t border-white/10 flex items-center justify-between">
                                <button
                                  onClick={async () => {
                                    await checkHelperHealth();
                                  }}
                                  className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 border border-white/10 rounded-xl text-xs font-bold text-slate-300 flex items-center space-x-1.5"
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                                  <span>Refresh Local Helper</span>
                                </button>

                                <div className="flex items-center gap-2">
                                  {isPartyLive && (
                                    <button
                                      onClick={handleCloseRoom}
                                      className="px-3.5 py-2 bg-red-950 hover:bg-red-900 border border-red-700 rounded-xl text-xs font-bold text-red-200 flex items-center space-x-1.5"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                                      <span>Close Party</span>
                                    </button>
                                  )}
                                  <button
                                    onClick={toggleFullscreen}
                                    className="p-2 bg-zinc-900 hover:bg-zinc-800 border border-white/10 rounded-xl text-slate-300"
                                    title="Toggle Fullscreen (F)"
                                  >
                                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                      );
};
