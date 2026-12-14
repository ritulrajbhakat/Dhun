import { logIgnored } from '../utils/log';
import { create } from 'zustand';
import {
  DjLevel,
  DjRecommendation,
  DjSkillProfile,
  DjTechniqueExecutionRecord,
  LocalPartyRoom,
  LocalRoomEvent,
  LocalRoomSubmission,
  LocalTempCacheStats,
  MoodProfile,
  PairwiseTransitionPlanRecord,
  TransitionOutcomeRecord,
  TrackAnalysisDiagnostic,
  PlayableCandidatePointer,
  RollingQueueSnapshot,
  RoomReadinessResponse,
  SyncStatusOverview,
  TransitionLifecycleOutcome,
  UnifiedSongSubmissionResponse,
} from '../types';
import { CURATED_MOODS } from '../api/ipc';
import { localHelperClient } from '../api/client';
import { localRoomWsClient } from '../api/websocket';
import {
  TransitionStyle,
  WebAudioDeckStatus,
  webAudioEngine,
} from '../audio/WebAudioEngine';

export type ScreenView =
  | 'home'
  | 'wizard'
  | 'live'
  | 'mixer'
  | 'library'
  | 'requests'
  | 'history'
  | 'settings'
  | 'diagnostics';

export type AppPrimaryScreen = 'setup' | 'prep' | 'live';

export type AutoDjPlaybackState =
  | 'standby'
  | 'awaiting_playable_audio'
  | 'preparing'
  | 'playing'
  | 'transitioning'
  | 'decode_error_recovered';

interface DeckControlState {
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  gain: number;
  filter: number;
  tempo: number;
}

interface DhunState {
  currentScreen: AppPrimaryScreen;
  setCurrentScreen: (screen: AppPrimaryScreen) => void;
  preparationStatusMessage: string;
  preparationProgress: number;
  isOpeningSetReady: boolean;
  readinessMetrics: RoomReadinessResponse | null;
  startPartyExperience: (payload: {
    party_name: string;
    dj_level: number;
    primary_mood_id: string;
    secondary_mood_id?: string;
    party_size?: string;
    attendee_count?: number;
    music_style?: string;
  }) => Promise<void>;
  pollReadinessAndTransition: () => Promise<void>;

  currentView: ScreenView;
  setCurrentView: (view: ScreenView) => void;

  // Local DHUN Helper Connection & LAN State
  helperUrl: string;
  helperConnected: boolean;
  helperVersion: string | null;
  helperError: string | null;
  wsConnected: boolean;
  lanReachable: boolean;
  detectedLanIp: string | null;
  lanNotice: string | null;

  // Private Local Party Room State (Zero Cloud Parties, Zero Approval Queue)
  activeRoom: LocalPartyRoom | null;
  djLevelName: string;
  djSkillProfile: DjSkillProfile | null;
  exposedDecks: 2 | 4;
  internalDeckCapacity: 4;
  autoDjEnabled: boolean;
  guestUrl: string | null;
  qrSvg: string | null;
  submissions: LocalRoomSubmission[];
  recommendations: DjRecommendation[];
  rollingQueue: RollingQueueSnapshot | null;
  pendingIntakeJobs: number;
  techniqueLog: DjTechniqueExecutionRecord[];
  nextPlayableCandidate: PlayableCandidatePointer | null;
  authoritativePlan: PairwiseTransitionPlanRecord | null;
  activeAdjacentPlans: PairwiseTransitionPlanRecord[];
  recentTransitionOutcomes: TransitionOutcomeRecord[];
  trackAnalysisDiagnostics: TrackAnalysisDiagnostic[];
  transitionStyle: TransitionStyle;
  cacheStats: LocalTempCacheStats;
  syncOverview: SyncStatusOverview;

  // Real Web Audio 4-Deck Playback State (Driven strictly by actual AudioContext & decoded buffers)
  deckSnapshots: WebAudioDeckStatus[];
  audioContextState: 'uninitialized' | 'suspended' | 'running' | 'closed';
  autoDjPlaybackState: AutoDjPlaybackState;
  autoDjStatusNote: string | null;

  // All 14 Curated Moods & 4-Deck Web Audio Controls
  moodProfiles: MoodProfile[];
  selectedMoodId: string;
  selectedDjLevel: DjLevel;
  masterVolume: number;
  crossfader: number;
  decks: DeckControlState[];

  // Actions
  setHelperUrl: (url: string) => Promise<void>;
  checkHelperHealth: () => Promise<boolean>;
  refreshAll: () => Promise<void>;
  refreshRoomDashboard: () => Promise<void>;
  createLocalRoom: (
    partyName: string,
    djLevel: DjLevel,
    primaryMoodId: string,
    secondaryMoodId?: string
  ) => Promise<void>;
  startLocalRoom: () => Promise<void>;
  closeLocalRoom: () => Promise<{
    invalidated_guests: number;
    purged_cache_files: number;
    deferred_locked_files: number;
  } | null>;
  clearLocalRoomSession: () => void;
  submitSong: (url: string) => Promise<UnifiedSongSubmissionResponse>;
  seedRoomStarter: (moodId?: string, count?: number) => Promise<void>;
  evaluateDjPool: () => Promise<void>;
  driveAutoDjLoop: () => Promise<void>;
  setDjLevel: (level: DjLevel) => Promise<void>;
  setPartyMood: (moodId: string) => Promise<void>;
  vetoRecommendation: (submissionId: string) => Promise<boolean>;

  // 4-Deck Web Audio Controls
  setCrossfaderPos: (pos: number) => void;
  updateDeckEq: (deckId: number, low: number, mid: number, high: number) => void;
  updateDeckGain: (deckId: number, gain: number) => void;
  updateDeckFilter: (deckId: number, filter: number) => void;
  updateDeckTempo: (deckId: number, tempo: number) => void;
  setMasterVolume: (vol: number) => void;
  emergencyFade: () => void;
  resumePlaybackFromGesture: () => Promise<void>;
  pauseDeckPlayback: (deckId: number) => void;
  resumeDeckPlayback: (deckId: number) => void;
  seekDeckPlayback: (deckId: number, positionSec: number) => void;
  skipCurrentDeck: (deckId: number) => void;
}

const defaultDeck = (): DeckControlState => ({
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  gain: 1.0,
  filter: 0.0,
  tempo: 1.0,
});

const DJ_LEVEL_NAMES: Record<DjLevel, string> = {
  1: 'Professional 2-Deck Mixer',
  2: 'Smart Mixing',
  3: 'Advanced Performance',
  4: 'Creative DJ Tools',
};

let httpFallbackTimer: ReturnType<typeof setInterval> | null = null;
let isPreparingDeck = false;

function stopHttpFallbackPolling() {
  if (httpFallbackTimer) {
    clearInterval(httpFallbackTimer);
    httpFallbackTimer = null;
  }
}

export const useDhunStore = create<DhunState>((set, get) => {
  const ensureFallbackPolling = () => {
    if (httpFallbackTimer) return;
    httpFallbackTimer = setInterval(() => {
      const { activeRoom, wsConnected, helperConnected, pendingIntakeJobs } = get();
      if (!activeRoom || activeRoom.status === 'closed') {
        stopHttpFallbackPolling();
        return;
      }
      // Poll REST when WebSocket is unavailable (e.g. Safari) OR while background intake jobs are draining
      if (helperConnected && (!wsConnected || pendingIntakeJobs > 0)) {
        void get().refreshRoomDashboard().then(() => {
          if (get().activeRoom?.status === 'live') {
            void get().driveAutoDjLoop();
          }
        });
      }
    }, 3000);
  };

  const handleLocalRoomEvent = (evt: LocalRoomEvent) => {
    const { activeRoom } = get();
    if (!activeRoom || evt.room_id !== activeRoom.room_id) return;
    if (evt.event_type === 'dj.rolling_queue_updated' && evt.payload) {
      const rq = evt.payload as RollingQueueSnapshot;
      const roomNow = get().activeRoom;
      const adjacentPlans = rq.adjacent_plans || [];
      webAudioEngine.syncAuthoritativeContext({
        queueRevision: rq.queue_revision ?? roomNow?.queue_revision ?? 1,
        djLevel: roomNow?.dj_level ?? get().selectedDjLevel,
        moodId: roomNow?.primary_mood_id ?? get().selectedMoodId,
        activePlans: adjacentPlans,
      });
      set({
        rollingQueue: rq,
        activeAdjacentPlans: adjacentPlans,
        authoritativePlan: adjacentPlans[0] ?? null,
      });
      void get().refreshRoomDashboard();
      return;
    }
    if (
      evt.event_type === 'room.status_changed' ||
      evt.event_type === 'room.config_updated' ||
      evt.event_type === 'room.closed' ||
      evt.event_type === 'dj.submission_received' ||
      evt.event_type === 'dj.submission_updated' ||
      evt.event_type === 'dj.submission_ready' ||
      evt.event_type === 'dj.evaluated' ||
      evt.event_type === 'dj.pool_seeded' ||
      evt.event_type === 'dj.playback_updated'
    ) {
      void get().refreshRoomDashboard().then(() => {
        if (get().activeRoom?.status === 'live') {
          void get().driveAutoDjLoop();
        }
      });
    }
  };

  // Wire real Web Audio engine clock callbacks to the Automated DJ controller
  webAudioEngine.setCallbacks({
    onAudioStateChange: (audioContextState) => {
      set({ audioContextState });
    },
    onSnapshot: (deckSnapshots) => {
      set({
        deckSnapshots,
        audioContextState: webAudioEngine.getAudioContextState(),
      });
    },
    onPreloadWindow: () => {
      // Preload next playable candidate onto an idle deck before current track finishes
      void get().driveAutoDjLoop();
    },
    onTechniqueExecuted: (execution) => {
      set((state) => ({
        techniqueLog: [execution, ...state.techniqueLog].slice(0, 25),
      }));
    },
    onTransitionPlanned: (plan) => {
      const { activeRoom } = get();
      if (!activeRoom) return;
      // Authoritative backend plans are already persisted in SQLite by Rust; do not overwrite them
      // from Web Audio. Only record non-authoritative emergency fallback plans.
      if (plan.authoritative) {
        return;
      }
      const beatgridConf = plan.beatgrid_confidence ?? 0.0;
      const downbeatConf = plan.downbeat_confidence ?? 0.0;
      const offsetAligned = Math.abs(plan.beat_alignment_offset_sec ?? 1.0) < 0.05;
      const beatmixSafe =
        Boolean(plan.meter_compatible) &&
        plan.bpm_relationship !== 'no_beatmatch' &&
        beatgridConf >= 0.65 &&
        (plan.confidence ?? 0.0) >= 0.6;
      const validCues =
        Number.isFinite(plan.outgoing_mix_out_sec) &&
        Number.isFinite(plan.incoming_mix_in_sec) &&
        plan.duration_sec > 0;
      const status =
        plan.status === 'rejected' || !validCues
          ? 'failed'
          : beatmixSafe
            ? 'verified'
            : 'fallback_required';

      void localHelperClient
        .savePairwiseTransitionPlan(activeRoom.room_id, {
          id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          room_id: activeRoom.room_id,
          from_submission_id: plan.outgoing_track_id,
          to_submission_id: plan.incoming_track_id,
          from_cue_out_sec: plan.outgoing_mix_out_sec,
          to_cue_in_sec: plan.incoming_mix_in_sec,
          primary_technique: plan.selected_technique,
          primary_duration_sec: plan.duration_sec,
          alternative_techniques_json: JSON.stringify(plan.rejected_alternatives || []),
          tempo_compatibility: 1.0 - Math.min(1.0, Math.abs(plan.tempo_adjustment_pct) / 100.0),
          beatgrid_confidence: beatgridConf,
          downbeat_aligned: downbeatConf >= 0.65 && plan.bpm_relationship !== 'no_beatmatch',
          beat_phase_aligned: offsetAligned && plan.bpm_relationship !== 'no_beatmatch',
          transient_aligned: downbeatConf >= 0.7 && offsetAligned && beatgridConf >= 0.7,
          phrase_compatible: Boolean(plan.meter_compatible),
          vocal_overlap_safe: plan.vocal_overlap_policy !== 'prohibit',
          energy_progression: plan.energy_progression || 'stable',
          confidence: plan.confidence ?? 0.0,
          is_safe_beatmix: beatmixSafe,
          fallback_technique: 'safe_quick_cut',
          status,
          beatmix_ready: status === 'verified',
          fallback_ready: status === 'verified' || status === 'fallback_required',
          transition_executable: status === 'verified' || status === 'fallback_required',
          created_at: Date.now(),
        })
        .catch(logIgnored);
    },
    onTransitionStarted: (_fromDeckId, _fromSubId, toDeckId, toSubId, execution) => {
      const { activeRoom } = get();
      set({
        autoDjPlaybackState: 'transitioning',
        autoDjStatusNote: `L${execution.djLevel} ${execution.techniqueLabel} → Deck ${String.fromCharCode(65 + toDeckId)} (${execution.incomingTitle})`,
      });
      if (activeRoom) {
        void localHelperClient
          .recordPlaybackEvent(activeRoom.room_id, {
            submission_id: toSubId,
            event: 'playing',
            deck_id: toDeckId,
          })
          .then(() => get().refreshRoomDashboard())
          .catch(logIgnored);
      }
    },
    onTransitionOutcome: (outcome: TransitionLifecycleOutcome) => {
      const { activeRoom } = get();
      if (!activeRoom) return;
      void localHelperClient
        .recordTransitionOutcome(activeRoom.room_id, {
          id: `tx_${outcome.status}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          room_id: activeRoom.room_id,
          from_submission_id: outcome.from_submission_id,
          to_submission_id: outcome.to_submission_id,
          planned_technique: outcome.planned_technique,
          actual_technique: outcome.actual_technique,
          planned_duration_sec: outcome.planned_duration_sec,
          actual_duration_sec: outcome.actual_duration_sec,
          planned_execution_sec: outcome.planned_execution_sec,
          actual_execution_sec: outcome.actual_execution_sec,
          timing_deviation_ms: outcome.timing_deviation_ms,
          actual_listening_sec: outcome.actual_listening_sec ?? null,
          actual_hook_exposure_sec: outcome.actual_hook_exposure_sec ?? null,
          min_listening_sec: outcome.min_listening_sec ?? 12.0,
          min_hook_exposure_sec: outcome.min_hook_exposure_sec ?? 12.0,
          target_window_sec: outcome.target_window_sec ?? 135.0,
          max_exposure_sec: outcome.max_exposure_sec ?? 180.0,
          selected_exit_reason: outcome.selected_exit_reason ?? '',
          max_exposure_enforced: Boolean(outcome.max_exposure_enforced),
          hook_verified: Boolean(outcome.hook_verified),
          beatmix_or_fallback: outcome.beatmix_or_fallback ?? 'fallback',
          beat_alignment_maintained: outcome.beat_alignment_maintained,
          vocal_phrase_cut: outcome.vocal_phrase_cut,
          interrupted: outcome.interrupted,
          interruption_reason: outcome.interruption_reason,
          host_skipped: outcome.host_skipped,
          error_detail: outcome.error_detail,
          confidence: outcome.confidence,
          feedback_score: outcome.feedback_score,
          status: outcome.status,
          created_at: Date.now(),
        })
        .catch(logIgnored);
    },
    onTransitionRecoveryNeeded: () => {
      const { activeRoom } = get();
      if (!activeRoom || activeRoom.status !== 'live') return;
      void get()
        .refreshRoomDashboard()
        .then(() => {
          if (get().activeRoom?.status === 'live') {
            void get().driveAutoDjLoop();
          }
        })
        .catch(logIgnored);
    },
    onTrackEnded: (deckId, finishedSubId, listeningSeconds, hookExposureSec) => {
      const { activeRoom } = get();
      if (!activeRoom) return;
      void localHelperClient
        .recordPlaybackEvent(activeRoom.room_id, {
          submission_id: finishedSubId,
          event: 'played',
          deck_id: deckId,
          listening_seconds: listeningSeconds,
          hook_exposure_sec: hookExposureSec,
          meaningful_exposure_sec: listeningSeconds,
        })
        .then(async (res) => {
          set({
            nextPlayableCandidate: res.next_playable_candidate,
            transitionStyle: (res.transition_style as TransitionStyle) || 'bass_swap',
          });
          await get().refreshRoomDashboard();

          // If another deck is already playing (via overlap transition), keep state 'playing'
          const activeDeck = webAudioEngine.getActivePlayingDeck();
          if (activeDeck) {
            set({ autoDjPlaybackState: 'playing', autoDjStatusNote: `Playing ${activeDeck.title}` });
            return;
          }

          // Otherwise start any prepared deck immediately or fetch next playable candidate
          const prepared = webAudioEngine.getPreparedIdleDeck();
          if (prepared && prepared.submissionId) {
            const started = webAudioEngine.startDeck(prepared.deckId, 1.0);
            if (started) {
              set({
                autoDjPlaybackState: 'playing',
                autoDjStatusNote: `Auto-advanced to ${prepared.title}`,
              });
              await localHelperClient.recordPlaybackEvent(activeRoom.room_id, {
                submission_id: prepared.submissionId,
                event: 'playing',
                deck_id: prepared.deckId,
              });
              return;
            }
          }

          await get().driveAutoDjLoop();
        })
        .catch(logIgnored);
    },
  });

  return {
    currentScreen: 'setup' as AppPrimaryScreen,
    setCurrentScreen: (screen: AppPrimaryScreen) => set({ currentScreen: screen }),
    preparationStatusMessage: 'Initializing DHUN Engine...',
    preparationProgress: 0,
    isOpeningSetReady: false,
    readinessMetrics: null,

    currentView: 'home',
    setCurrentView: (view) => set({ currentView: view }),

    helperUrl: localHelperClient.getBaseUrl(),
    helperConnected: false,
    helperVersion: null,
    helperError: null,
    wsConnected: false,
    lanReachable: false,
    detectedLanIp: null,
    lanNotice: null,

    activeRoom: null,
    djLevelName: DJ_LEVEL_NAMES[2],
    djSkillProfile: null,
    exposedDecks: 2,
    internalDeckCapacity: 4,
    autoDjEnabled: true,
    guestUrl: null,
    qrSvg: null,
    submissions: [],
    recommendations: [],
    rollingQueue: null,
    pendingIntakeJobs: 0,
    techniqueLog: [],
    nextPlayableCandidate: null,
    authoritativePlan: null,
    activeAdjacentPlans: [],
    recentTransitionOutcomes: [],
    trackAnalysisDiagnostics: [],
    transitionStyle: 'timed_bass_swap',
    cacheStats: { track_count: 0, max_tracks: 15, total_bytes: 0, locked_tracks: 0 },
    syncOverview: { pending_count: 0, in_flight_count: 0, synced_count: 0, failed_count: 0 },

    deckSnapshots: [],
    audioContextState: webAudioEngine.getAudioContextState(),
    autoDjPlaybackState: 'standby',
    autoDjStatusNote: null,

    moodProfiles: CURATED_MOODS,
    selectedMoodId: 'house_party',
    selectedDjLevel: 2,
    masterVolume: 0.85,
    crossfader: -1.0,
    decks: [defaultDeck(), defaultDeck(), defaultDeck(), defaultDeck()],

    setHelperUrl: async (url: string) => {
      localHelperClient.setBaseUrl(url);
      set({ helperUrl: localHelperClient.getBaseUrl() });
      await get().refreshAll();
    },

    checkHelperHealth: async () => {
      const res = await localHelperClient.checkHealth();
      if (res.connected && res.health) {
        set({
          helperConnected: true,
          helperVersion: res.health.version,
          helperError: null,
          lanReachable: res.health.lan_reachable,
          detectedLanIp: res.health.detected_lan_ip,
          cacheStats: res.health.cache_stats,
          syncOverview: res.health.sync_overview,
        });
        return true;
      }
      set({
        helperConnected: false,
        helperVersion: null,
        helperError: res.error || 'Local DHUN helper unreachable',
        lanReachable: false,
        detectedLanIp: null,
      });
      return false;
    },

    refreshAll: async () => {
      const ok = await get().checkHelperHealth();
      if (!ok) return;

      const savedRoomId = localHelperClient.getSavedRoomId();
      if (!savedRoomId || !localHelperClient.getHostToken()) return;

      try {
        const dash = await localHelperClient.getRoomDashboard(savedRoomId);
        const savedQr = localHelperClient.getSavedGuestQr();
        const style = (dash.transition_style as TransitionStyle) || 'timed_bass_swap';
        webAudioEngine.setDjLevel(dash.room.dj_level);
        webAudioEngine.setMoodId(dash.room.primary_mood_id);
        webAudioEngine.setTransitionStyle(style);

        set({
          activeRoom: dash.room,
          djLevelName: dash.dj_level_name,
          djSkillProfile: dash.dj_skill_profile || null,
          exposedDecks: dash.exposed_decks >= 4 ? 4 : 2,
          autoDjEnabled: dash.auto_dj_enabled,
          lanReachable: dash.lan_reachable,
          detectedLanIp: dash.detected_lan_ip,
          submissions: dash.submissions,
          recommendations: dash.recommendations || [],
          pendingIntakeJobs: dash.pending_intake_jobs ?? 0,
          nextPlayableCandidate: dash.next_playable_candidate,
          transitionStyle: style,
          cacheStats: dash.cache_stats,
          syncOverview: dash.sync_overview,
          selectedMoodId: dash.room.primary_mood_id,
          selectedDjLevel: dash.room.dj_level,
          guestUrl: dash.room.status === 'closed' ? null : savedQr.guestUrl,
          qrSvg: dash.room.status === 'closed' ? null : savedQr.qrSvg,
        });

        if (dash.room.status === 'live') {
          webAudioEngine.init();
          set({
            currentScreen: 'live',
            audioContextState: webAudioEngine.getAudioContextState(),
          });
          localRoomWsClient.connect(savedRoomId, handleLocalRoomEvent, (connected) => {
            set({ wsConnected: connected });
          });
          ensureFallbackPolling();
          void get().driveAutoDjLoop();
        } else if (dash.room.status === 'created') {
          set({ currentScreen: 'prep' });
          localRoomWsClient.connect(savedRoomId, handleLocalRoomEvent, (connected) => {
            set({ wsConnected: connected });
          });
          ensureFallbackPolling();
          void get().pollReadinessAndTransition();
        } else {
          set({ currentScreen: 'setup' });
        }
      } catch {
        localHelperClient.setSavedRoomSession(null);
        localHelperClient.setHostToken(null);
        set({
          activeRoom: null,
          currentScreen: 'setup',
          guestUrl: null,
          qrSvg: null,
          submissions: [],
          nextPlayableCandidate: null,
        });
      }
    },

    refreshRoomDashboard: async () => {
      const { activeRoom } = get();
      if (!activeRoom) return;
      try {
        const [dash, rq] = await Promise.all([
          localHelperClient.getRoomDashboard(activeRoom.room_id),
          localHelperClient.getRollingQueue(activeRoom.room_id).catch(() => null),
        ]);
        const style = (dash.transition_style as TransitionStyle) || 'timed_bass_swap';
        const activePlans =
          dash.active_adjacent_plans && dash.active_adjacent_plans.length > 0
            ? dash.active_adjacent_plans
            : (rq?.adjacent_plans ?? []);
        const authPlan = dash.authoritative_plan ?? activePlans[0] ?? null;
        webAudioEngine.setDjLevel(dash.room.dj_level);
        webAudioEngine.setMoodId(dash.room.primary_mood_id);
        webAudioEngine.setTransitionStyle(style);
        webAudioEngine.syncAuthoritativeContext({
          queueRevision: dash.room.queue_revision ?? rq?.queue_revision ?? 1,
          djLevel: dash.room.dj_level,
          moodId: dash.room.primary_mood_id,
          activePlans,
        });
        if (authPlan) {
          webAudioEngine.setAuthoritativeBackendPlan(authPlan);
        }
        set({
          activeRoom: dash.room,
          djLevelName: dash.dj_level_name,
          djSkillProfile: dash.dj_skill_profile || null,
          exposedDecks: dash.exposed_decks >= 4 ? 4 : 2,
          autoDjEnabled: dash.auto_dj_enabled,
          lanReachable: dash.lan_reachable,
          detectedLanIp: dash.detected_lan_ip,
          submissions: dash.submissions,
          recommendations: dash.recommendations || [],
          pendingIntakeJobs: dash.pending_intake_jobs ?? 0,
          nextPlayableCandidate: dash.next_playable_candidate,
          authoritativePlan: authPlan,
          activeAdjacentPlans: activePlans,
          recentTransitionOutcomes: dash.recent_transition_outcomes || [],
          trackAnalysisDiagnostics: dash.track_analysis_diagnostics || [],
          transitionStyle: style,
          cacheStats: dash.cache_stats,
          syncOverview: dash.sync_overview,
          selectedMoodId: dash.room.primary_mood_id,
          selectedDjLevel: dash.room.dj_level,
          ...(rq ? { rollingQueue: rq } : {}),
        });
      } catch (err) {
        console.error('Failed refreshing local party room dashboard:', err);
      }
    },

    vetoRecommendation: async (submissionId: string) => {
      const { activeRoom } = get();
      if (!activeRoom) return false;
      try {
        const res = await localHelperClient.vetoRecommendation(activeRoom.room_id, submissionId);
        if (res.rolling_queue) {
          set({ rollingQueue: res.rolling_queue });
        }
        await get().refreshRoomDashboard();
        return true;
      } catch (err) {
        console.warn('Veto rejected:', err);
        return false;
      }
    },

    startPartyExperience: async (payload: {
      party_name: string;
      dj_level: number;
      primary_mood_id: string;
      secondary_mood_id?: string;
      party_size?: string;
      attendee_count?: number;
      music_style?: string;
    }) => {
      // Unlock Chrome Web Audio synchronously inside user click gesture
      void webAudioEngine.ensureRunning(100);
      set({
        currentScreen: 'prep',
        preparationStatusMessage: 'Connecting to Local Engine & Initializing Party...',
        preparationProgress: 15,
        isOpeningSetReady: false,
        selectedMoodId: payload.primary_mood_id,
        selectedDjLevel: payload.dj_level as DjLevel,
        audioContextState: webAudioEngine.getAudioContextState(),
      });

      try {
        const res = await localHelperClient.createLocalRoom({
          party_name: payload.party_name,
          dj_level: payload.dj_level,
          primary_mood_id: payload.primary_mood_id,
          secondary_mood_id: payload.secondary_mood_id,
          party_size: payload.party_size,
          attendee_count: payload.attendee_count,
          music_style: payload.music_style,
          auto_seed: true,
        });

        const style = 'timed_bass_swap';
        webAudioEngine.setDjLevel(res.room.dj_level);
        webAudioEngine.setMoodId(res.room.primary_mood_id);
        webAudioEngine.setTransitionStyle(style);

        set({
          activeRoom: res.room,
          selectedDjLevel: res.room.dj_level,
          selectedMoodId: res.room.primary_mood_id,
          djLevelName: DJ_LEVEL_NAMES[res.room.dj_level] || DJ_LEVEL_NAMES[2],
          exposedDecks: res.room.dj_level >= 3 ? 4 : 2,
          guestUrl: res.guest_url,
          qrSvg: res.qr_svg,
          lanReachable: res.lan_reachable,
          detectedLanIp: res.detected_lan_ip,
          lanNotice: res.lan_notice,
          preparationStatusMessage: 'Scanning 615 Catalogue Tracks & Verifying Audio Buffers...',
          preparationProgress: 45,
          helperConnected: true,
          helperError: null,
        });

        localRoomWsClient.connect(res.room.room_id, handleLocalRoomEvent, (connected) => {
          set({ wsConnected: connected });
        });
        ensureFallbackPolling();

        await get().pollReadinessAndTransition();
      } catch (err: any) {
        set({
          preparationStatusMessage: `Party initialization failed: ${err?.message || 'Unknown error'}`,
          helperError: err?.message,
        });
      }
    },

    pollReadinessAndTransition: async () => {
      const { activeRoom } = get();
      if (!activeRoom) return;

      const startTime = Date.now();
      const slowWarningMs = 45000;
      let isTransitioning = false;

      const checkReadinessOnce = async () => {
        if (get().currentScreen !== 'prep') {
          clearInterval(checkInterval);
          return;
        }
        try {
          const readiness = await localHelperClient.getRoomReadiness(activeRoom.room_id);
          const elapsed = Date.now() - startTime;
          const realPct = readiness.real_progress_pct !== undefined
            ? readiness.real_progress_pct
            : readiness.opening_set_ready
              ? 100
              : 30;

          const baseStageMsg = readiness.real_stage_label || (
            readiness.opening_set_ready
              ? `Opening set ready! (${Math.round(readiness.opening_duration_sec || 300)}s planned content) Preparing Deck A ("${readiness.first_playable_candidate?.title || 'Starter Track'}")`
              : readiness.cached_count > 0
                ? `Acquired ${readiness.cached_count} tracks. Verifying opening playback buffers...`
                : `Scanning catalogue tracks & acquiring audio... (${readiness.pending_acquisition_count} pending)`
          );

          const stageMsg = !readiness.opening_set_ready && elapsed > slowWarningMs
            ? `${baseStageMsg} (Still acquiring audio — you can wait or click Skip to Stage once cached)`
            : baseStageMsg;

          set({
            preparationProgress: realPct,
            preparationStatusMessage: stageMsg,
            readinessMetrics: readiness,
          });

          if (readiness.opening_set_ready && !isTransitioning) {
            isTransitioning = true;
            clearInterval(checkInterval);
            set({ isOpeningSetReady: true });

            await webAudioEngine.ensureRunning(150);
            await localHelperClient.startLocalRoom(activeRoom.room_id);
            await get().refreshRoomDashboard();
            await get().driveAutoDjLoop();

            setTimeout(() => {
              set({ currentScreen: 'live' });
            }, 500);
          }
        } catch {
          // Retry next tick
        }
      };

      const checkInterval = setInterval(() => {
        void checkReadinessOnce();
      }, 500);
      void checkReadinessOnce();
    },

    createLocalRoom: async (partyName, djLevel, primaryMoodId, secondaryMoodId) => {
      const res = await localHelperClient.createLocalRoom({
        party_name: partyName,
        dj_level: djLevel,
        primary_mood_id: primaryMoodId,
        secondary_mood_id: secondaryMoodId,
      });

      set({
        activeRoom: res.room,
        selectedDjLevel: res.room.dj_level,
        selectedMoodId: res.room.primary_mood_id,
        djLevelName: DJ_LEVEL_NAMES[res.room.dj_level] || DJ_LEVEL_NAMES[2],
        exposedDecks: res.room.dj_level >= 3 ? 4 : 2,
        lanReachable: res.lan_reachable,
        detectedLanIp: res.detected_lan_ip,
        guestUrl: res.guest_url,
        qrSvg: res.qr_svg,
        lanNotice: res.lan_notice,
        submissions: [],
        nextPlayableCandidate: null,
        autoDjPlaybackState: 'standby',
        autoDjStatusNote: null,
        helperConnected: true,
        helperError: null,
      });

      localRoomWsClient.connect(res.room.room_id, handleLocalRoomEvent, (connected) => {
        set({ wsConnected: connected });
      });
      ensureFallbackPolling();

      // Automatically auto-seed 5 matching starter tracks from the catalogue so the room NEVER starts blank
      try {
        await get().seedRoomStarter(primaryMoodId, 5);
      } catch (seedErr) {
        console.warn('Auto-seed starter tracks skipped:', seedErr);
      }
    },

    startLocalRoom: async () => {
      const { activeRoom } = get();
      if (!activeRoom) throw new Error('Create a local party room first.');
      await webAudioEngine.ensureRunning();
      const updated = await localHelperClient.startLocalRoom(activeRoom.room_id);
      set({ activeRoom: updated });
      await get().refreshRoomDashboard();
      await get().driveAutoDjLoop();
    },

    closeLocalRoom: async () => {
      const { activeRoom } = get();
      if (!activeRoom) return null;
      stopHttpFallbackPolling();
      // Gracefully fade out & stop all Web Audio decks BEFORE purging room cache files
      await webAudioEngine.emergencyFadeAndStop(250);
      const res = await localHelperClient.closeLocalRoom(activeRoom.room_id, true);
      localRoomWsClient.disconnect();
      set((state) => ({
        activeRoom: state.activeRoom
          ? { ...state.activeRoom, status: 'closed', closed_at: res.closed_at }
          : null,
        currentScreen: 'setup',
        guestUrl: null,
        qrSvg: null,
        wsConnected: false,
        nextPlayableCandidate: null,
      authoritativePlan: null,
      activeAdjacentPlans: [],
      recentTransitionOutcomes: [],
      trackAnalysisDiagnostics: [],
        autoDjPlaybackState: 'standby',
        autoDjStatusNote: null,
        deckSnapshots: webAudioEngine.getDeckSnapshots(),
      }));
      await get().checkHelperHealth();
      return {
        invalidated_guests: res.invalidated_guests,
        purged_cache_files: res.purged_cache_files,
        deferred_locked_files: res.deferred_locked_files,
      };
    },

    clearLocalRoomSession: () => {
      stopHttpFallbackPolling();
      localRoomWsClient.disconnect();
      localHelperClient.setSavedRoomSession(null);
      localHelperClient.setHostToken(null);
      set({
        activeRoom: null,
        currentScreen: 'setup',
        guestUrl: null,
        qrSvg: null,
        lanNotice: null,
        submissions: [],
        nextPlayableCandidate: null,
      authoritativePlan: null,
      activeAdjacentPlans: [],
      recentTransitionOutcomes: [],
      trackAnalysisDiagnostics: [],
        autoDjPlaybackState: 'standby',
        autoDjStatusNote: null,
        wsConnected: false,
      });
    },

    submitSong: async (url: string) => {
      const { activeRoom } = get();
      if (!activeRoom) {
        throw new Error('Create a local party room before submitting a song.');
      }
      const res = await localHelperClient.submitSong(activeRoom.room_id, url);
      await get().refreshRoomDashboard();
      if (get().activeRoom?.status === 'live') {
        await get().driveAutoDjLoop();
      }
      return res;
    },

    seedRoomStarter: async (moodId?: string, count: number = 5) => {
      const { activeRoom, selectedMoodId } = get();
      if (!activeRoom) {
        throw new Error('Create a local party room before seeding tracks.');
      }
      const targetMood = moodId || selectedMoodId || activeRoom.primary_mood_id;
      const res = await localHelperClient.seedRoomPool(activeRoom.room_id, targetMood, count);
      const style = (res.transition_style as TransitionStyle) || 'timed_bass_swap';
      webAudioEngine.setTransitionStyle(style);
      set({
        submissions: res.submissions,
        recommendations: res.recommendations || [],
        nextPlayableCandidate: res.next_playable_candidate,
        transitionStyle: style,
      });
      await get().refreshRoomDashboard();
      if (get().activeRoom?.status === 'live') {
        await get().driveAutoDjLoop();
      }
    },

    evaluateDjPool: async () => {
      const { activeRoom } = get();
      if (!activeRoom) return;
      const evalRes = await localHelperClient.evaluateDjPool(activeRoom.room_id);
      const style = (evalRes.transition_style as TransitionStyle) || 'bass_swap';
      webAudioEngine.setTransitionStyle(style);
      set({
        nextPlayableCandidate: evalRes.next_playable_candidate,
        transitionStyle: style,
      });
      await get().refreshRoomDashboard();
      if (get().activeRoom?.status === 'live') {
        await get().driveAutoDjLoop();
      }
    },

    /**
     * Core Automated DJ Playback Controller:
     * Fetches authorized cached audio from `GET /api/local/rooms/:room_id/cache/:cache_id/stream`,
     * prepares an idle Web Audio deck via `prepareAuthorizedDeckBuffer()`, starts playback if idle
     * or stages it for automatic transition without interrupting the currently playing track.
     */
    driveAutoDjLoop: async () => {
      if (isPreparingDeck) return;
      const { activeRoom, nextPlayableCandidate, exposedDecks, submissions } = get();
      if (!activeRoom || activeRoom.status !== 'live') return;

      const playingDeck = webAudioEngine.getActivePlayingDeck();
      const preparedDecks = webAudioEngine.getPreparedIdleDecks();
      const preparedDeck = preparedDecks[0] || null;
      const loadedIds = new Set(
        webAudioEngine
          .getDeckSnapshots()
          .map((d) => d.submissionId)
          .filter((id): id is string => Boolean(id))
      );

      // Level 3–4: if we already have a playing deck + 1 prepared deck, optionally stage a 3rd groove-layer deck
      if (playingDeck && preparedDeck) {
        if (exposedDecks >= 4 && preparedDecks.length < 2) {
          const layerSub = submissions.find(
            (s) =>
              s.acquisition_status === 'cached_authorized' &&
              Boolean(s.cache_id) &&
              s.dj_status === 'queued_for_dj' &&
              !loadedIds.has(s.id)
          );
          const layerDeckId = layerSub ? webAudioEngine.findIdleDeck(exposedDecks) : null;
          if (layerSub && layerSub.cache_id && layerDeckId !== null) {
            isPreparingDeck = true;
            try {
              const layerBytes = await localHelperClient.fetchAuthorizedCachedAudio(
                activeRoom.room_id,
                layerSub.cache_id
              );
              await webAudioEngine.prepareAuthorizedDeckBuffer(layerDeckId, layerBytes, {
                submissionId: layerSub.id,
                cacheId: layerSub.cache_id,
                title: layerSub.title,
                artist: layerSub.artist,
                bpm: layerSub.bpm,
                camelotKey: layerSub.camelot_key,
                overallEnergy: layerSub.overall_energy,
              });
            } catch {
              // Optional 3rd-deck layer preload failure must never disrupt playing audio
            } finally {
              isPreparingDeck = false;
            }
          }
        }
        webAudioEngine.syncAuthoritativeContext({
          queueRevision: activeRoom.queue_revision ?? get().rollingQueue?.queue_revision ?? 1,
          djLevel: activeRoom.dj_level,
          moodId: activeRoom.primary_mood_id,
          activePlans: get().activeAdjacentPlans,
        });
        webAudioEngine.schedulePlannedTransition(playingDeck.deckId, preparedDeck.deckId);
        set({ autoDjPlaybackState: 'playing' });
        return;
      }

      let candidate = nextPlayableCandidate;
      if (!playingDeck && !preparedDeck) {
        // After a browser reload, recover the currently playing SQLite track first if cached
        const activeSub = submissions.find(
          (s) => s.dj_status === 'playing' && s.acquisition_status === 'cached_authorized' && Boolean(s.cache_id)
        );
        if (activeSub && activeSub.cache_id) {
          candidate = {
            submission_id: activeSub.id,
            cache_id: activeSub.cache_id,
            stream_url: `/api/local/rooms/${activeRoom.room_id}/cache/${activeSub.cache_id}/stream`,
            title: activeSub.title,
            artist: activeSub.artist,
            bpm: activeSub.bpm,
            camelot_key: activeSub.camelot_key,
            overall_energy: activeSub.overall_energy,
          };
        }
      }
      if (!candidate || candidate.submission_id === playingDeck?.submissionId) {
        try {
          const fresh = await localHelperClient.evaluateDjPool(activeRoom.room_id);
          if (fresh.next_playable_candidate) {
            candidate = fresh.next_playable_candidate;
            set({ nextPlayableCandidate: candidate });
          }
        } catch { }
      }

      if (!candidate) {
        const fallbackSub = get().submissions.find(
          (s) =>
            s.acquisition_status === 'cached_authorized' &&
            Boolean(s.cache_id) &&
            s.dj_status !== 'played' &&
            s.dj_status !== 'skipped_unplayable' &&
            !s.is_vetoed &&
            s.id !== playingDeck?.submissionId &&
            s.id !== preparedDeck?.submissionId
        );
        if (fallbackSub && fallbackSub.cache_id) {
          candidate = {
            submission_id: fallbackSub.id,
            cache_id: fallbackSub.cache_id,
            stream_url: `/api/local/rooms/${activeRoom.room_id}/cache/${fallbackSub.cache_id}/stream`,
            title: fallbackSub.title,
            artist: fallbackSub.artist,
            bpm: fallbackSub.bpm,
            camelot_key: fallbackSub.camelot_key,
            overall_energy: fallbackSub.overall_energy,
          };
        }
      }

      // No playable cached candidate exists right now
      if (!candidate) {
        if (!playingDeck) {
          const hasRestricted = submissions.some((s) => s.acquisition_status === 'restricted_by_provider');
          set({
            autoDjPlaybackState: 'awaiting_playable_audio',
            autoDjStatusNote: hasRestricted
              ? 'Queued YouTube links are metadata-only (restricted_by_provider). Playable playback requires an authorised audio source.'
              : 'Waiting for a playable authorised cached track to enter the DJ pool.',
          });
        }
        return;
      }

      // Avoid re-loading a candidate already active or preloaded on a deck
      if (
        playingDeck?.submissionId === candidate.submission_id ||
        preparedDeck?.submissionId === candidate.submission_id
      ) {
        return;
      }

      const idleDeckId = webAudioEngine.findIdleDeck(exposedDecks);
      if (idleDeckId === null) return;

      isPreparingDeck = true;
      if (!playingDeck) {
        set({
          autoDjPlaybackState: 'preparing',
          autoDjStatusNote: `Preparing "${candidate.title}" on Deck ${String.fromCharCode(65 + idleDeckId)}...`,
        });
      }

      try {
        const audioBytes = await localHelperClient.fetchAuthorizedCachedAudio(
          activeRoom.room_id,
          candidate.cache_id
        );

        const ok = await webAudioEngine.prepareAuthorizedDeckBuffer(idleDeckId, audioBytes, {
          submissionId: candidate.submission_id,
          cacheId: candidate.cache_id,
          title: candidate.title,
          artist: candidate.artist,
          bpm: candidate.bpm,
          camelotKey: candidate.camelot_key,
          overallEnergy: candidate.overall_energy,
          genreTags: candidate.genre_tags,
          sections: candidate.sections,
          timingProfile: candidate.timing_profile ?? null,
          audioFingerprint: candidate.audio_fingerprint ?? undefined,
          analysisVersion: candidate.analysis_version ?? undefined,
        });

        if (!ok) {
          return;
        }

        if (!webAudioEngine.getActivePlayingDeck()) {
          if (webAudioEngine.isAudioSuspended()) {
            set({
              audioContextState: webAudioEngine.getAudioContextState(),
              autoDjPlaybackState: 'standby',
              autoDjStatusNote: `Loaded "${candidate.title}" on Deck ${String.fromCharCode(65 + idleDeckId)} — click anywhere or tap Resume Audio to start.`,
            });
            return;
          }
          const started = webAudioEngine.startDeck(idleDeckId, 1.0);
          if (started) {
            set({
              audioContextState: webAudioEngine.getAudioContextState(),
              autoDjPlaybackState: 'playing',
              autoDjStatusNote: `Playing "${candidate.title}" on Deck ${String.fromCharCode(65 + idleDeckId)}`,
            });
            const evRes = await localHelperClient.recordPlaybackEvent(activeRoom.room_id, {
              submission_id: candidate.submission_id,
              event: 'playing',
              deck_id: idleDeckId,
            });
            set({ nextPlayableCandidate: evRes.next_playable_candidate });
            // Immediately kick off background preload on the next idle deck!
            void get().driveAutoDjLoop();
          }
        } else {
          // Track preloaded onto idle deck: bind latest authoritative backend context and schedule transition!
          if (playingDeck) {
            webAudioEngine.syncAuthoritativeContext({
              queueRevision: activeRoom.queue_revision ?? get().rollingQueue?.queue_revision ?? 1,
              djLevel: activeRoom.dj_level,
              moodId: activeRoom.primary_mood_id,
              activePlans: get().activeAdjacentPlans,
            });
            webAudioEngine.schedulePlannedTransition(playingDeck.deckId, idleDeckId);
          }
          await localHelperClient.recordPlaybackEvent(activeRoom.room_id, {
            submission_id: candidate.submission_id,
            event: 'prepared',
            deck_id: idleDeckId,
          });
          set({
            autoDjPlaybackState: 'playing',
            autoDjStatusNote: `Preloaded "${candidate.title}" on Deck ${String.fromCharCode(65 + idleDeckId)} for transition`,
          });
        }
      } catch (err: any) {
        // Failed preload/decode MUST NOT interrupt currently playing audio! Cancel any stale plan cleanly.
        const errMsg = err?.message || 'Audio decode or cache stream failure';
        webAudioEngine.cancelPendingTransition(`Incoming track preload failed: ${errMsg}`);
        await localHelperClient
          .recordPlaybackEvent(activeRoom.room_id, {
            submission_id: candidate.submission_id,
            event: 'decode_failed',
            deck_id: idleDeckId,
            error_detail: errMsg,
          })
          .then((res) => {
            set({
              nextPlayableCandidate: res.next_playable_candidate,
              autoDjPlaybackState: webAudioEngine.getActivePlayingDeck()
                ? 'playing'
                : 'decode_error_recovered',
              autoDjStatusNote: `Skipped unplayable/corrupt cache entry (${errMsg}) without interrupting playback.`,
            });
          })
          .catch(logIgnored);
      } finally {
        isPreparingDeck = false;
      }
    },

    setDjLevel: async (level: DjLevel) => {
      webAudioEngine.setDjLevel(level);
      webAudioEngine.cancelPendingTransition('DJ level changed — replanning for new skill level');
      set({
        selectedDjLevel: level,
        djLevelName: DJ_LEVEL_NAMES[level],
        exposedDecks: level >= 3 ? 4 : 2,
      });
      const { activeRoom } = get();
      if (activeRoom && activeRoom.status !== 'closed') {
        const updated = await localHelperClient.updateRoomConfig(activeRoom.room_id, {
          dj_level: level,
        });
        set({ activeRoom: updated });
        await get().evaluateDjPool().catch(logIgnored);
        await get().refreshRoomDashboard().catch(logIgnored);
        if (get().activeRoom?.status === 'live') {
          void get().driveAutoDjLoop();
        }
      }
    },

    setPartyMood: async (moodId: string) => {
      webAudioEngine.setMoodId(moodId);
      const moodObj = get().moodProfiles.find((m) => m.id === moodId);
      if (moodObj) {
        webAudioEngine.setTargetEnergy(moodObj.target_energy);
      }
      webAudioEngine.cancelPendingTransition('Party mood updated — replanning transition for new mood');
      set({ selectedMoodId: moodId });
      const { activeRoom } = get();
      if (activeRoom && activeRoom.status !== 'closed') {
        const updated = await localHelperClient.updateRoomConfig(activeRoom.room_id, {
          primary_mood_id: moodId,
        });
        set({ activeRoom: updated });
        await get().evaluateDjPool().catch(logIgnored);
        await get().refreshRoomDashboard().catch(logIgnored);
        if (get().activeRoom?.status === 'live') {
          void get().driveAutoDjLoop();
        }
      }
    },

    setCrossfaderPos: (pos) => {
      set({ crossfader: pos });
      webAudioEngine.setCrossfader(pos);
    },

    updateDeckEq: (deckId, low, mid, high) => {
      set((state) => {
        const decks = [...state.decks];
        decks[deckId] = { ...decks[deckId], eqLow: low, eqMid: mid, eqHigh: high };
        return { decks };
      });
      webAudioEngine.setDeckEq(deckId, low, mid, high);
    },

    updateDeckGain: (deckId, gain) => {
      set((state) => {
        const decks = [...state.decks];
        decks[deckId] = { ...decks[deckId], gain };
        return { decks };
      });
      webAudioEngine.setDeckGain(deckId, gain);
    },

    updateDeckFilter: (deckId, filter) => {
      set((state) => {
        const decks = [...state.decks];
        decks[deckId] = { ...decks[deckId], filter };
        return { decks };
      });
      webAudioEngine.setDeckFilter(deckId, filter);
    },

    updateDeckTempo: (deckId, tempo) => {
      set((state) => {
        const decks = [...state.decks];
        decks[deckId] = { ...decks[deckId], tempo };
        return { decks };
      });
      webAudioEngine.setDeckTempo(deckId, tempo);
    },

    setMasterVolume: (vol) => {
      set({ masterVolume: vol });
      webAudioEngine.setMasterVolume(vol);
    },

    emergencyFade: () => {
      webAudioEngine.emergencyFade(300);
    },

    pauseDeckPlayback: (deckId: number) => {
      webAudioEngine.pauseDeck(deckId);
      set({ deckSnapshots: webAudioEngine.getDeckSnapshots() });
    },

    resumeDeckPlayback: (deckId: number) => {
      webAudioEngine.resumeDeck(deckId);
      set({ deckSnapshots: webAudioEngine.getDeckSnapshots() });
      if (get().activeRoom?.status === 'live') {
        void get().driveAutoDjLoop();
      }
    },

    seekDeckPlayback: (deckId: number, positionSec: number) => {
      webAudioEngine.seekDeck(deckId, positionSec);
      set({ deckSnapshots: webAudioEngine.getDeckSnapshots() });
      if (get().activeRoom?.status === 'live') {
        void get().driveAutoDjLoop();
      }
    },

    skipCurrentDeck: (deckId: number) => {
      webAudioEngine.skipDeck(deckId);
      set({ deckSnapshots: webAudioEngine.getDeckSnapshots() });
      if (get().activeRoom?.status === 'live') {
        void get().driveAutoDjLoop();
      }
    },

    resumePlaybackFromGesture: async () => {
      const running = await webAudioEngine.resumeFromGesture();
      set({ audioContextState: webAudioEngine.getAudioContextState() });
      if (!running) return;

      const { activeRoom } = get();
      if (!activeRoom || activeRoom.status !== 'live') return;

      const active = webAudioEngine.getActivePlayingDeck();
      if (active) return;

      const prepared = webAudioEngine.getPreparedIdleDeck();
      if (prepared && prepared.submissionId) {
        const started = webAudioEngine.startDeck(prepared.deckId, 1.0);
        if (started) {
          set({
            autoDjPlaybackState: 'playing',
            autoDjStatusNote: `Playing "${prepared.title}" on Deck ${String.fromCharCode(65 + prepared.deckId)}`,
          });
          await localHelperClient
            .recordPlaybackEvent(activeRoom.room_id, {
              submission_id: prepared.submissionId,
              event: 'playing',
              deck_id: prepared.deckId,
            })
            .catch(logIgnored);
          void get().driveAutoDjLoop();
          return;
        }
      }

      await get().driveAutoDjLoop();
    },
  };
});
