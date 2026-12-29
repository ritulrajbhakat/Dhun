import React, { useState } from 'react';
import { useDhunStore } from '../../store/useDhunStore';
import { CURATED_MOODS } from '../../api/ipc';
import { HELPER_DOWNLOAD_URL } from '../../config';
import { DjLevel } from '../../types';
import {
  Disc,
  Disc3,
  Sliders,
  Users,
  Flame,
  Zap,
  Radio,
  Sparkles,
  Music2,
  CheckCircle2,
  ArrowRight,
  ShieldCheck,
  Cpu,
  Wifi,
} from 'lucide-react';

const DJ_STYLES = [
  {
    id: 'bollywood',
    name: 'Bollywood & Desi Anthems',
    desc: 'High-energy Bollywood dance hits, chart anthems & modern remixes',
    icon: Flame,
    color: 'text-amber-400',
    border: 'hover:border-amber-500/50',
    activeBg: 'bg-amber-500/10 border-amber-500 text-amber-300',
  },
  {
    id: 'punjabi',
    name: 'Punjabi Hits & Dhol Bounce',
    desc: 'Bhangra rhythm, heavy dhol percussive drops & Punjabi pop',
    icon: Disc3,
    color: 'text-orange-400',
    border: 'hover:border-orange-500/50',
    activeBg: 'bg-orange-500/10 border-orange-500 text-orange-300',
  },
  {
    id: 'edm_house',
    name: 'EDM, House & Peak Club',
    desc: 'Four-on-the-floor driving basslines, builds & festival peak drops',
    icon: Zap,
    color: 'text-cyan-400',
    border: 'hover:border-cyan-500/50',
    activeBg: 'bg-cyan-500/10 border-cyan-500 text-cyan-300',
  },
  {
    id: 'hiphop',
    name: 'Hip-Hop, Trap & Urban',
    desc: 'Heavy 808 sub-bass, syncopated rhythms & anthemic party hooks',
    icon: Radio,
    color: 'text-emerald-400',
    border: 'hover:border-emerald-500/50',
    activeBg: 'bg-emerald-500/10 border-emerald-500 text-emerald-300',
  },
  {
    id: 'retro',
    name: 'Retro Dance & 90s/00s',
    desc: 'Timeless singalong nostalgia, golden disco grooves & classics',
    icon: Sparkles,
    color: 'text-purple-400',
    border: 'hover:border-purple-500/50',
    activeBg: 'bg-purple-500/10 border-purple-500 text-purple-300',
  },
];

const SKILL_LEVELS: {
  level: DjLevel;
  code: string;
  title: string;
  description: string;
  techniques: string;
}[] = [
  {
    level: 1,
    code: 'LVL 1',
    title: 'Casual Host',
    description: 'Smooth automated flow for social gatherings and background sound.',
    techniques: '32-beat phrase crossfade • Volume leveling • Cue-point auto-trim',
  },
  {
    level: 2,
    code: 'LVL 2',
    title: 'Club Pro',
    description: 'Dynamic floor pacing with tight tempo synchronization and energy curve control.',
    techniques: 'BPM phase matching • Timed 3-band EQ bass swap • Energy curve control',
  },
  {
    level: 3,
    code: 'LVL 3',
    title: 'Festival Headliner',
    description: 'High-impact transitions, audience drop matching, and multi-deck staging.',
    techniques: 'Harmonic Camelot alignment • 4-Deck hot staging • Drop-on-one handover',
  },
  {
    level: 4,
    code: 'LVL 4',
    title: 'Technical Virtuoso',
    description: 'Uncompromising precision cutting, micro-phrase alignment, and harmonic mashups.',
    techniques: 'Sub-millisecond beatgrid lock • Rhythmic phrase cut • Full harmonic carving',
  },
];

interface PartySetupScreenProps {
  onOpenMixLab?: () => void;
}

export const PartySetupScreen: React.FC<PartySetupScreenProps> = ({ onOpenMixLab }) => {
  const {
    startPartyExperience,
    helperConnected,
    helperVersion,
    detectedLanIp,
    activeRoom,
    setCurrentScreen,
  } = useDhunStore();

  const [partyName, setPartyName] = useState('Weekend Prime Session');
  const [attendeeCount, setAttendeeCount] = useState<number>(12);
  const [selectedStyle, setSelectedStyle] = useState<string>('bollywood');
  const [selectedLevel, setSelectedLevel] = useState<DjLevel>(2);
  const [selectedMood, setSelectedMood] = useState<string>('baraat');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Compute party size tier and capacity limits
  const getPartySizeTier = (count: number) => {
    if (count <= 5) return { tier: '1-5', recs: 10, reserve: 15, total: 25, label: 'Intimate Gathering' };
    if (count <= 25) return { tier: '6-25', recs: 20, reserve: 15, total: 35, label: 'House / Lounge Party' };
    return { tier: '26-50', recs: 30, reserve: 15, total: 45, label: 'Full Venue Event' };
  };

  const { tier, recs, reserve, total, label: sizeLabel } = getPartySizeTier(attendeeCount);

  const handleStartDj = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partyName.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await startPartyExperience({
        party_name: partyName.trim(),
        dj_level: selectedLevel,
        primary_mood_id: selectedMood,
        party_size: tier,
        attendee_count: attendeeCount,
        music_style: selectedStyle,
      });
    } catch (err) {
      console.error('Failed to engage DHUN DJ system:', err);
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative h-screen w-screen overflow-y-auto bg-[#07090E] text-slate-200 flex flex-col font-sans select-none custom-scrollbar">
      {/* Precision Hardware Top Bar */}
      <header className="sticky top-0 z-30 w-full px-6 py-3.5 bg-[#0C0F17]/90 backdrop-blur-md border-b border-[#1E2536] flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#1C2436] to-[#0F1420] border border-cyan-500/40 flex items-center justify-center shadow-md">
            <Disc className="w-4 h-4 text-cyan-400 animate-spin-slow" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-base font-black tracking-widest text-white uppercase font-mono">
                DHUN <span className="text-cyan-400 font-sans font-light">PRO</span>
              </span>
              <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-cyan-950/80 text-cyan-400 border border-cyan-800/60 font-semibold">
                Autonomous DJ Hardware
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono tracking-tight">
              Zero Cloud Upload • 100% Offline-First • Local Audio Engine
            </p>
          </div>
        </div>

        {/* Status Telemetry */}
        <div className="flex items-center gap-3">
          {onOpenMixLab && (
            <button
              type="button"
              onClick={onOpenMixLab}
              className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/50 text-cyan-300 text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Mix Lab</span>
            </button>
          )}
          {activeRoom && activeRoom.status === 'live' && (
            <button
              onClick={() => setCurrentScreen('live')}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25 transition-all flex items-center gap-2 shadow-sm"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Resume Active Session: {activeRoom.party_name}
            </button>
          )}

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111622] border border-[#21293D] text-[11px] font-mono text-slate-300">
            <span
              className={`w-2 h-2 rounded-full ${
                helperConnected ? 'bg-cyan-400 shadow-[0_0_8px_#22d3ee]' : 'bg-amber-400 animate-pulse'
              }`}
            />
            <span>{helperConnected ? `Helper v${helperVersion || '2.1.0'}` : 'Helper not detected'}</span>
            {detectedLanIp && (
              <>
                <span className="text-slate-600">|</span>
                <span className="text-slate-400 flex items-center gap-1">
                  <Wifi className="w-3 h-3 text-cyan-500" />
                  {detectedLanIp}:47821
                </span>
              </>
            )}
          </div>
        </div>
      </header>

      {!helperConnected && (
        <div role="status" className="mx-6 mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          <p className="font-semibold">DHUN needs its free Local Helper running on this laptop.</p>
          <p className="mt-1 text-amber-100/80">
            It fetches and analyses songs and hosts the guest QR page on your Wi-Fi. Install it once,
            then start it from here with <code className="font-mono">dhun://start</code>.{' '}
            <a className="underline font-semibold" href={HELPER_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
              Download the helper
            </a>
          </p>
        </div>
      )}

      {/* Main Console Workstation */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-6 flex flex-col gap-6">
        <form onSubmit={handleStartDj} className="space-y-6">
          {/* Section 1: Session & Venue Capacity Deck */}
          <div className="p-5 rounded-xl bg-[#0D111A] border border-[#1C2333] shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-[#1A2234] pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  1. Session Identity & Venue Scope
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Auto-seeding Opening 3 Songs • Reserve Target: {reserve} Tracks
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* Party Name */}
              <div className="md:col-span-2 space-y-1.5">
                <label className="text-[11px] font-mono uppercase tracking-wider font-semibold text-slate-400">
                  Party / Session Title
                </label>
                <input
                  type="text"
                  value={partyName}
                  onChange={(e) => setPartyName(e.target.value)}
                  placeholder="e.g. Saturday Rooftop Jam"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#070A10] border border-[#222C40] focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500 text-white placeholder-slate-600 text-sm font-medium outline-none transition-all font-sans"
                  required
                />
                <p className="text-[10px] text-slate-500 font-mono">
                  Displayed on the host console and guest Wi-Fi portal.
                </p>
              </div>

              {/* Attendee Count Stepper */}
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-[11px] font-mono uppercase tracking-wider font-semibold text-slate-400">
                    Attendees ({sizeLabel})
                  </label>
                  <span className="text-xs font-mono font-bold text-cyan-400">{attendeeCount} guests</span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="1"
                    max="50"
                    value={attendeeCount}
                    onChange={(e) => setAttendeeCount(parseInt(e.target.value) || 1)}
                    className="w-full accent-cyan-400 h-2 bg-[#070A10] rounded-lg cursor-pointer"
                  />
                </div>
                <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                  <span>Intimate (1-5)</span>
                  <span>Gathering (6-25)</span>
                  <span>Venue (26-50+)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Musical Style Selector */}
          <div className="p-5 rounded-xl bg-[#0D111A] border border-[#1C2333] shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-[#1A2234] pb-3">
              <div className="flex items-center gap-2">
                <Music2 className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  2. Primary Musical Style
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Shapes algorithmic track selection & transition pacing
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {DJ_STYLES.map((style) => {
                const Icon = style.icon;
                const isSelected = selectedStyle === style.id;
                return (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => setSelectedStyle(style.id)}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between h-28 ${
                      isSelected
                        ? style.activeBg
                        : 'bg-[#090C13] border-[#1C2333] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <Icon className={`w-4 h-4 ${isSelected ? 'text-white' : style.color}`} />
                      {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-white" />}
                    </div>
                    <div>
                      <h4 className="text-xs font-bold leading-tight text-white mb-0.5">{style.name}</h4>
                      <p className="text-[10px] text-slate-400 line-clamp-2 leading-relaxed">
                        {style.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 3: Professional DJ Skill Engine */}
          <div className="p-5 rounded-xl bg-[#0D111A] border border-[#1C2333] shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-[#1A2234] pb-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  3. Automated DJ Mixing Intelligence
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                DSP & Beat-Matching Intelligence Level
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {SKILL_LEVELS.map((lvl) => {
                const isSelected = selectedLevel === lvl.level;
                return (
                  <button
                    key={lvl.level}
                    type="button"
                    onClick={() => setSelectedLevel(lvl.level)}
                    className={`p-3.5 rounded-xl border text-left transition-all flex flex-col justify-between h-32 ${
                      isSelected
                        ? 'bg-cyan-950/40 border-cyan-400 text-white shadow-[0_0_12px_rgba(34,211,238,0.15)]'
                        : 'bg-[#090C13] border-[#1C2333] text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-mono font-black text-cyan-400 tracking-wider">
                          {lvl.code}
                        </span>
                        {isSelected && <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />}
                      </div>
                      <h4 className="text-xs font-bold text-white mb-1">{lvl.title}</h4>
                      <p className="text-[10px] text-slate-400 leading-snug line-clamp-2">
                        {lvl.description}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-white/5">
                      <p className="text-[9px] font-mono text-cyan-300/80 truncate">
                        {lvl.techniques}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 4: Curated Party Vibe & Mood Selection */}
          <div className="p-5 rounded-xl bg-[#0D111A] border border-[#1C2333] shadow-lg space-y-4">
            <div className="flex items-center justify-between border-b border-[#1A2234] pb-3">
              <div className="flex items-center gap-2">
                <Disc className="w-4 h-4 text-cyan-400" />
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300 font-mono">
                  4. Curated Mood & Energy Profile
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                Selects opening set starter tracks & Camelot key targets
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {CURATED_MOODS.map((m) => {
                const isSelected = selectedMood === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMood(m.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                      isSelected
                        ? 'bg-amber-950/30 border-amber-400/80 text-white shadow-[0_0_12px_rgba(245,158,11,0.15)]'
                        : 'bg-[#090C13] border-[#1C2333] text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full mb-1">
                      <span className="text-xs font-bold text-white">{m.display_name}</span>
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-amber-300">
                        {m.min_bpm}-{m.max_bpm} BPM
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 line-clamp-2 leading-relaxed mb-2">
                      {m.description}
                    </p>
                    <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 pt-1 border-t border-white/5">
                      <span>Energy: {Math.round(m.target_energy * 100)}%</span>
                      <span className="capitalize">{m.transition_style.replace(/_/g, ' ')}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 5: Master Engage Console */}
          <div className="p-5 rounded-xl bg-gradient-to-r from-[#0C101A] via-[#101624] to-[#0C101A] border border-cyan-500/30 shadow-xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider font-mono">
                  Automatic Opening Preparation Ready
                </span>
              </div>
              <p className="text-xs text-slate-400 max-w-md">
                DHUN will select 3 opening tracks, acquire physical buffers, verify beatgrids, calculate pairwise transitions, and begin mixing seamlessly.
              </p>
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !partyName.trim()}
              className="w-full sm:w-auto px-8 py-4 rounded-xl bg-gradient-to-r from-cyan-500 via-indigo-600 to-cyan-500 hover:from-cyan-400 hover:to-cyan-400 text-white font-black tracking-wider uppercase text-sm flex items-center justify-center gap-3 shadow-[0_0_24px_rgba(6,182,212,0.35)] active:scale-[0.98] transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Disc3 className="w-5 h-5 animate-spin" />
                  <span>Engaging DJ System...</span>
                </>
              ) : (
                <>
                  <span>START DJ SESSION</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
};
