import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DjPerformanceSnapshot,
  ResolvedStageMotionProfile,
} from './djPerformanceSignals';

const ThreeDjStageCanvas = React.lazy(() => import('./ThreeDjStageCanvas'));

interface StagePerformerBoothRigProps {
  snapshotRef: React.MutableRefObject<DjPerformanceSnapshot>;
  sampleSnapshot?: () => DjPerformanceSnapshot;
  motionProfile: ResolvedStageMotionProfile;
  partyName: string;
  backgroundLedContent: React.ReactNode;
  useExternalFxCanvas?: boolean;
}

function lerp(current: number, target: number, alpha: number): number {
  return current + (target - current) * alpha;
}

interface MarigoldBlossom {
  x: number;
  y: number;
  r: number;
  rot: number;
  hasLeaf: boolean;
  tone: 'amber' | 'orange' | 'gold';
}

// Build a scalloped multi-petal floral path for authentic genda-phool garlands
function buildMarigoldPetalPath(r: number, lobes = 10): string {
  const pts: string[] = [];
  for (let i = 0; i < lobes; i++) {
    const a0 = (i / lobes) * Math.PI * 2;
    const aMid = ((i + 0.5) / lobes) * Math.PI * 2;
    const a1 = ((i + 1) / lobes) * Math.PI * 2;
    const rInner = r * 0.68;
    const rOuter = r * 1.12;
    const x0 = Math.cos(a0) * rInner;
    const y0 = Math.sin(a0) * rInner;
    const cx = Math.cos(aMid) * rOuter;
    const cy = Math.sin(aMid) * rOuter;
    const x1 = Math.cos(a1) * rInner;
    const y1 = Math.sin(a1) * rInner;
    if (i === 0) {
      pts.push(`M ${x0.toFixed(1)} ${y0.toFixed(1)}`);
    }
    pts.push(`Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${y1.toFixed(1)}`);
  }
  pts.push('Z');
  return pts.join(' ');
}

// Generate deterministic scalloped marigold garland loops spanning front booth fascia
function buildMarigoldLoops(): MarigoldBlossom[] {
  const blossoms: MarigoldBlossom[] = [];
  const spans: Array<{ x0: number; x1: number; yBase: number; sag: number; count: number }> = [
    { x0: -20, x1: 185, yBase: 516, sag: 34, count: 10 },
    { x0: 185, x1: 485, yBase: 516, sag: 46, count: 15 },
    { x0: 485, x1: 715, yBase: 518, sag: 52, count: 13 },
    { x0: 715, x1: 1015, yBase: 516, sag: 46, count: 15 },
    { x0: 1015, x1: 1220, yBase: 516, sag: 34, count: 10 },
  ];
  const tones: Array<'amber' | 'orange' | 'gold'> = ['orange', 'amber', 'gold'];

  spans.forEach((span, sIdx) => {
    for (let i = 0; i <= span.count; i++) {
      const t = i / span.count;
      const x = span.x0 + (span.x1 - span.x0) * t;
      const y = span.yBase + Math.sin(t * Math.PI) * span.sag;
      const r = 13.5 + ((i + sIdx) % 3) * 2.1;
      blossoms.push({
        x,
        y,
        r,
        rot: ((i * 29 + sIdx * 47) % 360),
        hasLeaf: (i + sIdx) % 3 === 0,
        tone: tones[(i + sIdx) % tones.length],
      });
    }
  });
  return blossoms;
}

const SPARK_SEEDS = Array.from({ length: 22 }, (_, i) => ({
  id: i,
  baseX: 240 + ((i * 73) % 720),
  baseY: 160 + ((i * 47) % 240),
  r: 1.4 + (i % 3) * 0.9,
  phase: i * 0.7,
  color: i % 3 === 0 ? '#fde68a' : i % 3 === 1 ? '#fb923c' : '#60a5fa',
}));

export const StagePerformerBoothRig: React.FC<StagePerformerBoothRigProps> = ({
  snapshotRef,
  sampleSnapshot,
  motionProfile,
  partyName,
  backgroundLedContent,
  useExternalFxCanvas = false,
}) => {
  const fxCanvasSourceRef = useRef<HTMLDivElement | null>(null);
  const marigoldBlossoms = useMemo(() => buildMarigoldLoops(), []);
  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const [isCompactStage, setIsCompactStage] = useState(false);
  const [webGlStageOk, setWebGlStageOk] = useState(true);
  const handleWebGlUnavailable = useCallback(() => setWebGlStageOk(false), []);

  useEffect(() => {
    const el = stageRootRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setIsCompactStage(rect.width < 640 || rect.height > rect.width * 1.05);
    };
    updateSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateSize, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Articulated rig DOM refs driven inside single rAF loop (zero per-frame React re-renders)
  const cameraGroupRef = useRef<SVGGElement | null>(null);
  const torsoGroupRef = useRef<SVGGElement | null>(null);
  const headGroupRef = useRef<SVGGElement | null>(null);
  const collarHeadphonesRef = useRef<SVGGElement | null>(null);
  const rightArmGroupRef = useRef<SVGGElement | null>(null); // Viewer's left arm reaching over mixer
  const leftArmGroupRef = useRef<SVGGElement | null>(null); // Viewer's right arm raised in celebration
  const leftHandShadowRef = useRef<SVGEllipseElement | null>(null);
  const platterASpinRef = useRef<SVGGElement | null>(null);
  const platterBSpinRef = useRef<SVGGElement | null>(null);
  const tonearmARef = useRef<SVGGElement | null>(null);
  const tonearmBRef = useRef<SVGGElement | null>(null);
  const crossfaderKnobRef = useRef<SVGGElement | null>(null);
  const faderACapRef = useRef<SVGGElement | null>(null);
  const faderBCapRef = useRef<SVGGElement | null>(null);
  const rimGlowLayerRef = useRef<SVGGElement | null>(null);
  const stageBeamsRef = useRef<SVGGElement | null>(null);
  const vuARefs = useRef<(SVGRectElement | null)[]>([]);
  const vuBRefs = useRef<(SVGRectElement | null)[]>([]);
  const sparkRefs = useRef<(SVGCircleElement | null)[]>([]);

  useEffect(() => {
    const sim = {
      camScale: 1,
      torsoY: 0,
      torsoRot: 0,
      headY: 0,
      headRot: 0,
      phoneY: 0,
      rightArmRot: 0,
      rightHandShiftX: 0,
      leftArmRot: 0,
      platterADeg: 0,
      platterBDeg: 0,
      tonearmADeg: -14,
      tonearmBDeg: 14,
      cfPos: 0,
      faderA: 1,
      faderB: 0,
      rimOpacity: 0.55,
      beamRot: 0,
      beamOpacity: 0.22,
    };

    const applyTransforms = (snap: DjPerformanceSnapshot, timeSec: number) => {
      cameraGroupRef.current?.setAttribute(
        'transform',
        `translate(600, 340) scale(${sim.camScale.toFixed(4)}) translate(-600, -340)`
      );
      torsoGroupRef.current?.setAttribute(
        'transform',
        `translate(0, ${sim.torsoY.toFixed(2)}) rotate(${sim.torsoRot.toFixed(2)} 600 415)`
      );
      headGroupRef.current?.setAttribute(
        'transform',
        `translate(0, ${sim.headY.toFixed(2)}) rotate(${sim.headRot.toFixed(2)} 600 250)`
      );
      collarHeadphonesRef.current?.setAttribute(
        'transform',
        `translate(0, ${sim.phoneY.toFixed(2)})`
      );
      // Mixing arm on viewer's left-center shoulder (anchor 532, 326)
      rightArmGroupRef.current?.setAttribute(
        'transform',
        `translate(${sim.rightHandShiftX.toFixed(2)}, 0) rotate(${sim.rightArmRot.toFixed(2)} 532 326)`
      );
      leftHandShadowRef.current?.setAttribute(
        'transform',
        `translate(${sim.rightHandShiftX.toFixed(2)}, 0)`
      );
      // Expressive raised arm on viewer's right shoulder (anchor 668, 326)
      leftArmGroupRef.current?.setAttribute(
        'transform',
        `rotate(${sim.leftArmRot.toFixed(2)} 668 326)`
      );

      platterASpinRef.current?.setAttribute(
        'transform',
        `rotate(${sim.platterADeg.toFixed(1)} 0 0)`
      );
      platterBSpinRef.current?.setAttribute(
        'transform',
        `rotate(${sim.platterBDeg.toFixed(1)} 0 0)`
      );
      tonearmARef.current?.setAttribute(
        'transform',
        `rotate(${sim.tonearmADeg.toFixed(1)} 304 422)`
      );
      tonearmBRef.current?.setAttribute(
        'transform',
        `rotate(${sim.tonearmBDeg.toFixed(1)} 896 422)`
      );

      const cfShift = (sim.cfPos - 0.5) * 44;
      crossfaderKnobRef.current?.setAttribute(
        'transform',
        `translate(${cfShift.toFixed(2)}, 0)`
      );
      faderACapRef.current?.setAttribute(
        'transform',
        `translate(0, ${((1 - sim.faderA) * 18).toFixed(2)})`
      );
      faderBCapRef.current?.setAttribute(
        'transform',
        `translate(0, ${((1 - sim.faderB) * 18).toFixed(2)})`
      );

      rimGlowLayerRef.current?.setAttribute('opacity', sim.rimOpacity.toFixed(3));
      if (stageBeamsRef.current) {
        stageBeamsRef.current.setAttribute(
          'transform',
          `rotate(${sim.beamRot.toFixed(2)} 600 90)`
        );
        stageBeamsRef.current.setAttribute('opacity', sim.beamOpacity.toFixed(3));
      }

      const levelA = snap.deckASpinning
        ? Math.max(0.25, Math.min(1, snap.deckAGain * (0.45 + snap.masterRms * 1.4)))
        : 0;
      const levelB = snap.deckBSpinning
        ? Math.max(0.25, Math.min(1, snap.deckBGain * (0.45 + snap.masterRms * 1.4)))
        : 0;
      vuARefs.current.forEach((el, idx) => {
        if (!el) return;
        const threshold = (5 - idx) / 5;
        el.setAttribute('opacity', levelA >= threshold ? '0.96' : '0.2');
      });
      vuBRefs.current.forEach((el, idx) => {
        if (!el) return;
        const threshold = (5 - idx) / 5;
        el.setAttribute('opacity', levelB >= threshold ? '0.96' : '0.2');
      });

      if (motionProfile.tier === 'full') {
        sparkRefs.current.forEach((el, idx) => {
          if (!el) return;
          const seed = SPARK_SEEDS[idx];
          if (!seed) return;
          const active = snap.isPlaying ? 1 : 0.25;
          const driftY = ((timeSec * (18 + (idx % 4) * 6) * active + seed.phase * 40) % 240);
          const swayX = Math.sin(timeSec * 1.5 + seed.phase) * 14;
          const alpha = snap.isPlaying
            ? (0.28 + 0.55 * Math.sin((driftY / 240) * Math.PI)) * (0.65 + snap.beatPulse * 0.35)
            : 0.14;
          el.setAttribute('cx', (seed.baseX + swayX).toFixed(1));
          el.setAttribute('cy', (405 - driftY).toFixed(1));
          el.setAttribute('opacity', alpha.toFixed(2));
        });
      }
    };

    if (motionProfile.tier === 'still') {
      const snap = sampleSnapshot ? sampleSnapshot() : snapshotRef.current;
      snapshotRef.current = snap;
      sim.cfPos = snap.crossfaderNorm;
      sim.faderA = snap.deckAGain;
      sim.faderB = snap.deckBGain;
      sim.tonearmADeg = snap.deckASpinning ? 3 : -14;
      sim.tonearmBDeg = snap.deckBSpinning ? -3 : 14;
      // Default confident pose matching Reference Image 2 when live, relaxed rest when paused
      sim.leftArmRot = snap.isPlaying ? 0 : 94;
      sim.rightArmRot = snap.isPlaying ? 0 : -14;
      sim.rimOpacity = snap.isPlaying ? 0.72 : 0.35;
      sim.beamOpacity = snap.isPlaying ? 0.22 : 0.1;
      applyTransforms(snap, 0);
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();
    let lastDraw = 0;
    let elapsed = 0;
    const minFrameMs = motionProfile.targetFps <= 30 ? 32 : 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) return;
      if (minFrameMs > 0 && now - lastDraw < minFrameMs) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      lastDraw = now;
      elapsed += dt;

      const snap = sampleSnapshot ? sampleSnapshot() : snapshotRef.current;
      snapshotRef.current = snap;
      const smooth = 1 - Math.exp(-dt * 10);
      const wave = Math.sin(snap.beatPhase * Math.PI * 2);

      let targetTorsoY = 0;
      let targetTorsoRot = 0;
      let targetHeadY = 0;
      let targetHeadRot = 0;
      let targetPhoneY = 0;
      let targetRightArmRot = 0;
      let targetRightShiftX = 0;
      let targetLeftArmRot = 0; // 0 = Reference Image 2 iconic raised arm posture!
      let targetCamScale = 1;

      if (snap.mode === 'paused' || snap.mode === 'idle') {
        // Restful idle pose: raised left arm lowers smoothly beside right deck
        targetLeftArmRot = 96;
        targetRightArmRot = -12;
        targetTorsoY = 0;
        targetHeadY = 0;
      } else if (snap.mode === 'transition') {
        // Focused mixing posture: right hand glides proportionally across mixer crossfader/faders,
        // left arm lowers closer to mid-chest / deck cue
        targetTorsoY = snap.beatPulse * 4.2;
        targetTorsoRot = (snap.crossfaderNorm - 0.5) * 3.0;
        targetHeadY = snap.beatPulse * 5.2;
        targetHeadRot = (snap.crossfaderNorm - 0.5) * 4.5;
        targetPhoneY = snap.beatPulse * 3.2;
        targetRightShiftX = (snap.crossfaderNorm - 0.5) * 26;
        targetRightArmRot = (snap.crossfaderNorm - 0.5) * 14;
        targetLeftArmRot = 36 + wave * 6;
      } else if (snap.mode === 'buildup') {
        // Anticipation crouch leaning forward over central mixer before the drop
        targetTorsoY = 5 + snap.beatPulse * 5.5;
        targetTorsoRot = wave * 2.2;
        targetHeadY = 7 + snap.beatPulse * 6.2;
        targetHeadRot = -2.5 + wave * 2.0;
        targetPhoneY = 4 + snap.beatPulse * 4.0;
        targetRightArmRot = -4 + wave * 5;
        targetLeftArmRot = 18 + Math.sin(elapsed * 5.5) * 8;
      } else if (snap.mode === 'drop') {
        // Peak / Drop energy matching Reference Image 2: raised left hand pumping cleanly to beats + subtle camera punch
        targetTorsoY = snap.beatPulse * 7.8;
        targetTorsoRot = wave * 2.6;
        targetHeadY = snap.beatPulse * 9.5;
        targetHeadRot = wave * 3.8;
        targetPhoneY = snap.beatPulse * 6.4;
        targetRightArmRot = wave * 6;
        targetLeftArmRot = -snap.beatPulse * 9 + wave * 4;
        targetCamScale = motionProfile.tier === 'full' ? 1 + snap.beatPulse * 0.012 : 1;
      } else {
        // Active Groove: natural rhythmic shoulder sway & beat nod, raised left arm grooves mid-air
        const amp = 0.65 + snap.energy * 0.45;
        targetTorsoY = snap.beatPulse * 4.6 * amp;
        targetTorsoRot = wave * 2.0 * amp;
        targetHeadY = snap.beatPulse * 6.0 * amp;
        targetHeadRot = wave * 2.8 * amp;
        targetPhoneY = snap.beatPulse * 4.0 * amp;
        targetRightArmRot = wave * 4.5;
        targetLeftArmRot = 12 + wave * 6;
      }

      sim.camScale = lerp(sim.camScale, targetCamScale, smooth * 0.9);
      sim.torsoY = lerp(sim.torsoY, targetTorsoY, smooth);
      sim.torsoRot = lerp(sim.torsoRot, targetTorsoRot, smooth);
      sim.headY = lerp(sim.headY, targetHeadY, smooth * 0.85);
      sim.headRot = lerp(sim.headRot, targetHeadRot, smooth * 0.85);
      sim.phoneY = lerp(sim.phoneY, targetPhoneY, smooth * 0.78);
      sim.rightArmRot = lerp(sim.rightArmRot, targetRightArmRot, smooth);
      sim.rightHandShiftX = lerp(sim.rightHandShiftX, targetRightShiftX, smooth);
      sim.leftArmRot = lerp(sim.leftArmRot, targetLeftArmRot, smooth);

      if (snap.deckASpinning) sim.platterADeg = (sim.platterADeg + dt * 205) % 360;
      if (snap.deckBSpinning) sim.platterBDeg = (sim.platterBDeg + dt * 205) % 360;

      sim.tonearmADeg = lerp(sim.tonearmADeg, snap.deckASpinning ? 3 : -14, smooth * 0.7);
      sim.tonearmBDeg = lerp(sim.tonearmBDeg, snap.deckBSpinning ? -3 : 14, smooth * 0.7);
      sim.cfPos = lerp(sim.cfPos, snap.crossfaderNorm, smooth);
      sim.faderA = lerp(sim.faderA, snap.deckAGain, smooth);
      sim.faderB = lerp(sim.faderB, snap.deckBGain, smooth);

      const targetRim = snap.isPlaying ? 0.58 + snap.beatPulse * 0.36 + snap.masterRms * 0.25 : 0.32;
      sim.rimOpacity = lerp(sim.rimOpacity, Math.min(1, targetRim), smooth);

      const targetBeamOp =
        !motionProfile.enableHeavyGlow
          ? 0.1
          : snap.mode === 'drop'
            ? 0.3 + snap.beatPulse * 0.15
            : snap.isPlaying
              ? 0.2 + snap.beatPulse * 0.08
              : 0.09;
      sim.beamOpacity = lerp(sim.beamOpacity, targetBeamOp, smooth * 0.6);
      sim.beamRot = lerp(sim.beamRot, snap.isPlaying ? wave * 5.5 : 0, smooth * 0.45);

      applyTransforms(snap, elapsed);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [motionProfile, snapshotRef, sampleSnapshot]);

  const cleanPartyName = (partyName || 'DHUN LIVE PARTY').trim() || 'DHUN LIVE PARTY';
  const useGrainFilter = motionProfile.tier === 'full';

  return (
    <div ref={stageRootRef} className="relative w-full h-full overflow-hidden bg-[#0a131c]">
      {webGlStageOk ? (
        <>
          {/* Offscreen source for 15 replaceable StageVisualFxCanvas presets when selected */}
          {useExternalFxCanvas && (
            <div
              ref={fxCanvasSourceRef}
              aria-hidden="true"
              className="fixed -left-[9999px] top-0 w-[512px] h-[256px] pointer-events-none opacity-0"
            >
              {backgroundLedContent}
            </div>
          )}
          <div className="relative z-10 w-full h-full pointer-events-none select-none">
            <Suspense fallback={null}>
              <ThreeDjStageCanvas
                snapshotRef={snapshotRef}
                sampleSnapshot={sampleSnapshot}
                motionProfile={motionProfile}
                partyName={cleanPartyName}
                fxCanvasSourceRef={fxCanvasSourceRef}
                onContextUnavailable={handleWebGlUnavailable}
              />
            </Suspense>
          </div>
        </>
      ) : (
        <>
      {/* ================================================================= */}
      {/* FALLBACK 2D SVG STAGE (Used cleanly if WebGL context unavailable) */}
      {/* ================================================================= */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, #1b3847 0%, #2a333c 38%, #473225 66%, #130d12 100%)',
        }}
      />

      {/* Warm rooftop silhouette wings & string bulb canopy */}
      <svg
        viewBox="0 0 1200 620"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="bulbWarmHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fef08a" stopOpacity="1" />
            <stop offset="35%" stopColor="#f59e0b" stopOpacity="0.65" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="crowdShade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1e2433" />
            <stop offset="100%" stopColor="#0b080b" />
          </linearGradient>
        </defs>

        {/* Left distant terracotta rooftop parapet */}
        <polygon points="0,355 110,335 125,460 0,460" fill="#2c221f" opacity="0.88" />
        {/* Right distant rooftop terrace silhouette */}
        <polygon points="1075,335 1200,315 1200,460 1075,460" fill="#2d211d" opacity="0.88" />

        {/* Overhead curved warm festoon string lights (Right + Left wings) */}
        <path d="M 1030 62 Q 1120 112 1210 92" fill="none" stroke="#1e293b" strokeWidth="1.6" />
        <path d="M 1030 126 Q 1125 180 1210 156" fill="none" stroke="#1e293b" strokeWidth="1.4" />
        <path d="M -10 88 Q 70 130 150 96" fill="none" stroke="#1e293b" strokeWidth="1.5" />
        {[
          [1068, 84], [1114, 96], [1162, 98], [1196, 94],
          [1076, 150], [1124, 164], [1174, 164],
          [26, 104], [74, 114], [118, 108],
        ].map(([bx, by], idx) => (
          <g key={`bulb_${idx}`}>
            <circle cx={bx} cy={by} r="18" fill="url(#bulbWarmHalo)" opacity="0.72" />
            <circle cx={bx} cy={by} r="4.2" fill="#fef3c7" stroke="#f59e0b" strokeWidth="1" />
          </g>
        ))}

        {/* Crowd guest silhouettes left & right catching subtle LED blue rim */}
        <path
          d="M 18 465 C 24 410 42 360 66 355 C 88 350 98 375 94 398 C 118 390 134 404 136 465 Z"
          fill="url(#crowdShade)"
          stroke="#3b82f6"
          strokeWidth="1"
          strokeOpacity="0.35"
        />
        <path
          d="M 998 465 C 1004 398 1020 385 1042 396 C 1054 362 1084 352 1106 376 C 1126 396 1138 430 1142 465 Z"
          fill="url(#crowdShade)"
          stroke="#3b82f6"
          strokeWidth="1"
          strokeOpacity="0.35"
        />
      </svg>

      {/* ================================================================= */}
      {/* LAYER 2: INDEPENDENT FRAMED LED STAGE SCREEN + DYNAMIC PARTY TEXT */}
      {/* ================================================================= */}
      <div
        className={`absolute rounded-lg overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.95)] border-[#1f1d20] ring-1 ring-amber-400/20 ${
          isCompactStage
            ? 'top-[10%] left-[3%] right-[3%] bottom-[29%] border-[5px]'
            : 'top-[2.6%] left-[8.5%] right-[8.5%] bottom-[30%] border-[10px]'
        }`}
        style={{ backgroundColor: '#030829' }}
      >
        {/* Replaceable visual screen layer (WebGL2 Deep Blue LED Tunnel OR any of 15 Video FX) */}
        <div className="absolute inset-0">
          {backgroundLedContent}
        </div>

        {/* Dynamic Party Name + Monumental DHUN Backdrop Wordmark inside LED Screen */}
        <div
          className={`absolute inset-x-0 flex flex-col items-center text-center px-4 pointer-events-none select-none ${
            isCompactStage ? 'top-[7%]' : 'top-[5%]'
          }`}
          style={{
            WebkitMaskImage:
              'repeating-linear-gradient(180deg, rgba(0,0,0,1) 0px, rgba(0,0,0,1) 2px, rgba(0,0,0,0.82) 2px, rgba(0,0,0,0.82) 4px)',
            maskImage:
              'repeating-linear-gradient(180deg, rgba(0,0,0,1) 0px, rgba(0,0,0,1) 2px, rgba(0,0,0,0.82) 2px, rgba(0,0,0,0.82) 4px)',
          }}
        >
          <h1
            className="max-w-full truncate font-black uppercase tracking-tight text-slate-100 leading-none"
            style={{
              fontFamily: "'Impact', 'Oswald', 'Anton', 'Arial Narrow', sans-serif",
              fontSize: isCompactStage ? 'clamp(1.35rem, 6.4vw, 2.2rem)' : 'clamp(1.4rem, 3.8vw, 3.1rem)',
              textShadow:
                '0 2px 14px rgba(59, 130, 246, 0.85), 0 0 28px rgba(37, 99, 235, 0.65)',
            }}
          >
            {cleanPartyName}
          </h1>
          <div
            className="font-black uppercase tracking-[0.04em] leading-[0.82] mt-0.5 text-sky-100/32"
            style={{
              fontFamily: "'Impact', 'Oswald', 'Anton', 'Arial Narrow', sans-serif",
              fontSize: isCompactStage ? 'clamp(4.4rem, 23vw, 7.6rem)' : 'clamp(4.5rem, 15.5vw, 12.2rem)',
              textShadow: '0 0 40px rgba(56, 189, 248, 0.28)',
            }}
          >
            DHUN
          </div>
        </div>

        {/* Recessed LED inner bezel vignette */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            boxShadow: 'inset 0 0 28px rgba(2, 6, 23, 0.85)',
          }}
        />
      </div>

        <svg
          viewBox={isCompactStage ? '245 108 710 486' : '120 85 960 510'}
          preserveAspectRatio="xMidYMax meet"
          className="relative z-10 w-full h-full overflow-visible pointer-events-none select-none"
          role="img"
          aria-label="DHUN illustrated DJ performing live behind dual decks and mixer"
        >
        <defs>
          {useGrainFilter && (
            <filter id="surfaceGrain" x="0%" y="0%" width="100%" height="100%">
              <feTurbulence
                type="fractalNoise"
                baseFrequency="0.78"
                numOctaves="2"
                seed="7"
                result="noise"
              />
              <feColorMatrix type="saturate" values="0" in="noise" result="mono" />
              <feComponentTransfer in="mono" result="faintNoise">
                <feFuncA type="linear" slope="0.06" />
              </feComponentTransfer>
              <feComposite in="SourceGraphic" in2="faintNoise" operator="over" />
            </filter>
          )}

          {/* Soft volumetric stage beam cones */}
          <linearGradient id="beamCoolCone" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="beamAmberCone" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
          </linearGradient>

          {/* Character skin lighting: warm key + terracotta SSS shadow wrap */}
          <linearGradient id="djSkinLit" x1="0.2" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor="#dca076" />
            <stop offset="52%" stopColor="#be7952" />
            <stop offset="86%" stopColor="#944a32" />
            <stop offset="100%" stopColor="#693022" />
          </linearGradient>
          <linearGradient id="djHairGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#26252c" />
            <stop offset="100%" stopColor="#0f0e13" />
          </linearGradient>
          <linearGradient id="shirtBaseGrad" x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0%" stopColor="#e36434" />
            <stop offset="55%" stopColor="#c44225" />
            <stop offset="100%" stopColor="#7a251a" />
          </linearGradient>

          {/* Brushed aluminum & dark gunmetal deck surfaces */}
          <linearGradient id="deckChassisTop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#323b4a" />
            <stop offset="45%" stopColor="#1e2531" />
            <stop offset="100%" stopColor="#111620" />
          </linearGradient>
          <linearGradient id="mixerFaceGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2a3140" />
            <stop offset="55%" stopColor="#1a1f29" />
            <stop offset="100%" stopColor="#0e121a" />
          </linearGradient>
          <linearGradient id="boothFasciaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#27313f" />
            <stop offset="40%" stopColor="#1a222d" />
            <stop offset="100%" stopColor="#0e1219" />
          </linearGradient>
          <radialGradient id="platterAmberVinyl" cx="50%" cy="46%" r="54%">
            <stop offset="0%" stopColor="#232834" />
            <stop offset="68%" stopColor="#0c0e14" />
            <stop offset="92%" stopColor="#1e2430" />
            <stop offset="100%" stopColor="#f59e0b" />
          </radialGradient>

          {/* Clip torso cleanly behind front hardware console rim */}
          <clipPath id="djBehindBoothClip">
            <rect x="300" y="70" width="600" height="342" />
          </clipPath>
          {/* Clip festive camp shirt motif cleanly to shirt silhouette */}
          <clipPath id="shirtPatternClip">
            <path d="M 526 322 C 542 302 572 296 600 296 C 628 296 658 302 674 322 L 690 416 L 510 416 Z" />
          </clipPath>
        </defs>

        {/* Volumetric spotlight beams + drifting stage dust motes behind DJ */}
        <g ref={cameraGroupRef}>
        <g ref={stageBeamsRef} opacity="0.22">
          <polygon points="360,95 510,418 670,418" fill="url(#beamCoolCone)" />
          <polygon points="840,95 530,418 690,418" fill="url(#beamAmberCone)" />
        </g>

        {motionProfile.tier === 'full' && (
          <g id="stage-sparks">
            {SPARK_SEEDS.map((s, idx) => (
              <circle
                key={s.id}
                ref={(el) => {
                  sparkRefs.current[idx] = el;
                }}
                cx={s.baseX}
                cy={s.baseY}
                r={s.r}
                fill={s.color}
                opacity="0.35"
              />
            ))}
          </g>
        )}

        {/* =============================================================== */}
        {/* 3A. EXPRESSIVE ILLUSTRATED DJ CHARACTER                         */}
        {/* =============================================================== */}
        <g clipPath="url(#djBehindBoothClip)">
          <g ref={torsoGroupRef}>
            {/* Subtle cobalt backlight aura behind DJ shoulders & hair */}
            <ellipse cx="600" cy="310" rx="115" ry="120" fill="#1d4ed8" opacity="0.16" />

            {/* Shirt Torso Base */}
            <path
              d="M 526 322 C 542 302 572 296 600 296 C 628 296 658 302 674 322 L 690 416 L 510 416 Z"
              fill="url(#shirtBaseGrad)"
              filter={useGrainFilter ? 'url(#surfaceGrain)' : undefined}
              stroke="#1e1314"
              strokeWidth="1.4"
            />

            {/* Illustrated Festive Patterned Camp Shirt Motifs (Teal, Gold, Coral) */}
            <g clipPath="url(#shirtPatternClip)" opacity="0.9">
              <polygon points="520,340 555,322 570,368 532,386" fill="#0d9488" />
              <polygon points="622,334 662,318 678,364 636,382" fill="#0f766e" />
              <polygon points="552,365 588,350 595,416 544,416" fill="#f59e0b" opacity="0.88" />
              <polygon points="614,370 656,356 670,416 618,416" fill="#fbbf24" opacity="0.72" />
              <path d="M 538 352 L 560 344 L 552 372 Z" fill="#fef08a" opacity="0.75" />
              <path d="M 636 346 L 664 338 L 654 366 Z" fill="#f97316" />
              {/* Shirt fabric creases & warm key highlights */}
              <path d="M 556 342 Q 574 374 568 412" fill="none" stroke="#571b13" strokeWidth="2.4" opacity="0.5" />
              <path d="M 642 340 Q 624 376 628 412" fill="none" stroke="#571b13" strokeWidth="2.4" opacity="0.5" />
              {/* Open collar V-placket */}
              <polygon points="576,298 600,346 624,298" fill="#8b4f39" stroke="#451a14" strokeWidth="1.2" />
              {/* Left & Right Folded Camp Lapels */}
              <polygon points="562,300 578,302 598,348 574,338" fill="#ea580c" stroke="#451a14" strokeWidth="1.1" />
              <polygon points="638,300 622,302 602,348 626,338" fill="#0d9488" stroke="#134e4a" strokeWidth="1.1" />
              <line x1="600" y1="346" x2="600" y2="416" stroke="#451a14" strokeWidth="1.4" />
            </g>

            {/* Cobalt Blue LED Rim Glow along shoulders */}
            <g ref={rimGlowLayerRef} opacity="0.68">
              <path
                d="M 526 322 C 542 302 572 296 600 296 C 628 296 658 302 674 322"
                fill="none"
                stroke="#60a5fa"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </g>

            {/* Neck & Collar Ambient Occlusion Shadow */}
            <path d="M 582 278 L 618 278 L 620 318 C 608 328 592 328 580 318 Z" fill="url(#djSkinLit)" />
            <ellipse cx="600" cy="306" rx="28" ry="11" fill="#181214" opacity="0.35" />

            {/* Matte Black Padded DJ Headphones resting around neck/collar */}
            <g ref={collarHeadphonesRef}>
              <path
                d="M 572 288 C 570 318 630 318 628 288"
                fill="none"
                stroke="#181b22"
                strokeWidth="8"
                strokeLinecap="round"
              />
              <path
                d="M 574 289 C 572 316 628 316 626 289"
                fill="none"
                stroke="#475569"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
              {/* Left & Right Ear Cups resting forward */}
              <g transform="rotate(24 574 316)">
                <rect x="562" y="302" width="22" height="28" rx="9" fill="#14171f" stroke="#475569" strokeWidth="1.2" />
                <ellipse cx="573" cy="316" rx="6" ry="9" fill="#272d3a" stroke="#64748b" strokeWidth="0.7" />
              </g>
              <g transform="rotate(-24 626 316)">
                <rect x="616" y="302" width="22" height="28" rx="9" fill="#14171f" stroke="#475569" strokeWidth="1.2" />
                <ellipse cx="627" cy="316" rx="6" ry="9" fill="#272d3a" stroke="#64748b" strokeWidth="0.7" />
              </g>
            </g>

            {/* Expressive Head (Joyful Indian DJ with styled hair, tilak, and bright laugh) */}
            <g ref={headGroupRef}>
              {/* Ears catching warm side SSS rim */}
              <ellipse cx="566" cy="248" rx="6.5" ry="11" fill="#a85e40" stroke="#451a14" strokeWidth="1" />
              <ellipse cx="634" cy="248" rx="6.5" ry="11" fill="#a85e40" stroke="#451a14" strokeWidth="1" />

              {/* Face Contour */}
              <path
                d="M 568 226 C 568 196 632 196 632 226 L 629 258 C 626 278 614 288 600 288 C 586 288 574 278 571 258 Z"
                fill="url(#djSkinLit)"
                stroke="#451a14"
                strokeWidth="1.2"
              />

              {/* Nose bridge highlight + shadow */}
              <path d="M 600 236 L 602 252 L 596 254" fill="none" stroke="#7c3a25" strokeWidth="1.4" strokeLinecap="round" />
              <path d="M 599 235 L 599 249" stroke="#f0b68c" strokeWidth="1.2" strokeOpacity="0.6" strokeLinecap="round" />

              {/* Subtle Tilak between eyebrows */}
              <path d="M 599 224 L 601 224 L 600.5 231 L 599.5 231 Z" fill="#dc2626" />

              {/* Expressive dark brows & crinkled happy eyes */}
              <path d="M 577 232 Q 586 226 594 232" fill="none" stroke="#181214" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M 606 232 Q 614 226 623 232" fill="none" stroke="#181214" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M 579 241 Q 586 236 593 241" fill="none" stroke="#2c1610" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M 607 241 Q 614 236 621 241" fill="none" stroke="#2c1610" strokeWidth="2.2" strokeLinecap="round" />

              {/* Joyful open laugh + upper smile */}
              <path
                d="M 584 261 Q 600 264 616 261 C 614 275 586 275 584 261 Z"
                fill="#4a1614"
                stroke="#2c1610"
                strokeWidth="1.1"
              />
              <path d="M 587 262 Q 600 265 613 262 L 611 266 Q 600 267 589 266 Z" fill="#f8fafc" />
              <path d="M 594 271 Q 600 268 606 271 Q 600 274 594 271 Z" fill="#e11d48" opacity="0.7" />
              {/* Beard/chin sculpted stubble contour */}
              <path d="M 578 268 Q 600 288 622 268" fill="none" stroke="#2c1c18" strokeWidth="1.8" strokeOpacity="0.45" />

              {/* Tousled Dark Hair with vivid cobalt-blue LED crest highlight */}
              <path
                d="M 566 236 C 562 208 574 184 600 182 C 626 180 638 202 634 236 C 630 220 622 212 610 214 C 594 217 580 216 566 236 Z"
                fill="url(#djHairGrad)"
                stroke="#0b0b10"
                strokeWidth="1.2"
              />
              {/* Hair strand highlights & blue rim */}
              <path
                d="M 571 206 C 584 185 616 184 630 206"
                fill="none"
                stroke="#60a5fa"
                strokeWidth="2.1"
                strokeOpacity="0.82"
                strokeLinecap="round"
              />
              <path d="M 582 198 Q 600 192 616 202" fill="none" stroke="#fbbf24" strokeWidth="1.1" strokeOpacity="0.45" />
            </g>
          </g>
        </g>

        {/* =============================================================== */}
        {/* 3B. FOREGROUND FULL-WIDTH DJ HARDWARE BOOTH, CABLES & MARIGOLDS */}
        {/* =============================================================== */}
        <g id="dj-hardware-booth">
          {/* Booth Outer Ambient Shadow onto stage front */}
          <rect x="-240" y="512" width="1680" height="90" fill="#070507" opacity="0.82" />

          {/* Booth Decorative Front Apron Fascia (extends edge-to-edge for desktop & ultrawide!) */}
          <rect
            x="-260"
            y="494"
            width="1720"
            height="105"
            fill="url(#boothFasciaGrad)"
            filter={useGrainFilter ? 'url(#surfaceGrain)' : undefined}
            stroke="#334155"
            strokeWidth="1.2"
          />

          {/* Painted Geometric Party Border Pattern along Booth Front */}
          <g opacity="0.72">
            {Array.from({ length: 28 }, (_, i) => {
              const x = -220 + i * 58;
              return (
                <g key={`trim_${i}`}>
                  <polygon points={`${x},540 ${x + 29},572 ${x + 58},540`} fill="#0f766e" opacity="0.55" />
                  <polygon points={`${x + 10},546 ${x + 29},566 ${x + 48},546`} fill="#d97706" opacity="0.75" />
                </g>
              );
            })}
          </g>

          {/* Booth Top Beveled Edge Highlight */}
          <line x1="-260" y1="494" x2="1460" y2="494" stroke="#f59e0b" strokeWidth="2.2" strokeOpacity="0.55" />

          {/* Front Console Metallic Deck Base Plate (perspective trapezoid spanning full stage width) */}
          <polygon
            points="-200,406 1400,406 1460,494 -260,494"
            fill="url(#deckChassisTop)"
            filter={useGrainFilter ? 'url(#surfaceGrain)' : undefined}
            stroke="#475569"
            strokeWidth="1.4"
          />
          <line x1="-200" y1="408" x2="1400" y2="408" stroke="#60a5fa" strokeWidth="1.4" strokeOpacity="0.48" />

          {/* Auxiliary Outer Side Hardware Wings (visible on desktop/ultrawide screens, naturally off-edge on 390px phone) */}
          {[-45, 1020].map((wx, idx) => (
            <g key={`wing_${idx}`}>
              <polygon
                points={`${wx},414 ${wx + 210},414 ${wx + 225},484 ${wx - 15},484`}
                fill="#151b24"
                stroke="#334155"
                strokeWidth="1.1"
              />
              {[0, 1, 2, 3].map((k) => (
                <g key={`wk_${k}`}>
                  <circle cx={wx + 32 + k * 42} cy="432" r="7" fill="#0b0e14" stroke="#475569" strokeWidth="0.9" />
                  <line x1={wx + 32 + k * 42} y1="432" x2={wx + 32 + k * 42} y2="426" stroke="#f59e0b" strokeWidth="1.2" />
                  <rect x={wx + 28 + k * 42} y="448" width="8" height="24" rx="2" fill="#090c12" stroke="#334155" strokeWidth="0.7" />
                  <rect x={wx + 24 + k * 42} y="454" width="16" height="6" rx="1.5" fill="#94a3b8" />
                </g>
              ))}
            </g>
          ))}

          {/* --------------------- LEFT PRO TURNTABLE (DECK A) --------------------- */}
          <g id="deck-left">
            <polygon
              points="210,412 454,412 446,488 184,488"
              fill="#171d27"
              stroke="#3b475c"
              strokeWidth="1.2"
            />
            {/* Contact shadow under platter */}
            <ellipse cx="336" cy="451" rx="76" ry="32" fill="#04060a" opacity="0.88" />
            {/* Platter assembly */}
            <g transform="translate(336, 446)">
              <ellipse cx="0" cy="0" rx="74" ry="30" fill="url(#platterAmberVinyl)" stroke="#f59e0b" strokeWidth="1.5" strokeOpacity="0.82" />
              <g transform="scale(1, 0.41)">
                <g ref={platterASpinRef}>
                  <circle cx="0" cy="0" r="64" fill="none" stroke="#334155" strokeWidth="1.1" strokeDasharray="4 5" />
                  <circle cx="0" cy="0" r="46" fill="none" stroke="#1e293b" strokeWidth="1.2" />
                  {/* Glossy vinyl reflection arcs rotating with real Deck A playback */}
                  <path d="M -52 -18 A 56 56 0 0 1 18 -53" fill="none" stroke="#fbbf24" strokeWidth="2.8" strokeOpacity="0.72" strokeLinecap="round" />
                  <path d="M 52 18 A 56 56 0 0 1 -18 53" fill="none" stroke="#60a5fa" strokeWidth="2" strokeOpacity="0.55" strokeLinecap="round" />
                  <circle cx="0" cy="0" r="22" fill="#0f766e" stroke="#5eead4" strokeWidth="1.2" />
                  <circle cx="0" cy="0" r="5" fill="#e2e8f0" />
                </g>
              </g>
            </g>
            {/* Start/Stop cue pad + pitch fader */}
            <rect x="206" y="466" width="22" height="12" rx="2.5" fill="#0d9488" stroke="#5eead4" strokeWidth="0.9" />
            <rect x="424" y="424" width="6" height="44" rx="2" fill="#070a10" stroke="#334155" strokeWidth="0.8" />
            <rect x="419" y="440" width="16" height="6" rx="1.5" fill="#2dd4bf" />
            {/* S-Shaped Tonearm */}
            <g ref={tonearmARef}>
              <circle cx="304" cy="422" r="7" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
              <path d="M 304 422 L 312 444 L 326 452" fill="none" stroke="#e2e8f0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="322" y="449" width="9" height="4.5" rx="1" fill="#2dd4bf" />
            </g>
          </g>

          {/* --------------------- RIGHT PRO TURNTABLE (DECK B) -------------------- */}
          <g id="deck-right">
            <polygon
              points="746,412 990,412 1016,488 754,488"
              fill="#171d27"
              stroke="#3b475c"
              strokeWidth="1.2"
            />
            <ellipse cx="864" cy="451" rx="76" ry="32" fill="#04060a" opacity="0.88" />
            <g transform="translate(864, 446)">
              <ellipse cx="0" cy="0" rx="74" ry="30" fill="url(#platterAmberVinyl)" stroke="#f59e0b" strokeWidth="1.5" strokeOpacity="0.82" />
              <g transform="scale(1, 0.41)">
                <g ref={platterBSpinRef}>
                  <circle cx="0" cy="0" r="64" fill="none" stroke="#334155" strokeWidth="1.1" strokeDasharray="4 5" />
                  <circle cx="0" cy="0" r="46" fill="none" stroke="#1e293b" strokeWidth="1.2" />
                  <path d="M -52 -18 A 56 56 0 0 1 18 -53" fill="none" stroke="#fbbf24" strokeWidth="2.8" strokeOpacity="0.72" strokeLinecap="round" />
                  <path d="M 52 18 A 56 56 0 0 1 -18 53" fill="none" stroke="#60a5fa" strokeWidth="2" strokeOpacity="0.55" strokeLinecap="round" />
                  <circle cx="0" cy="0" r="22" fill="#b45309" stroke="#fcd34d" strokeWidth="1.2" />
                  <circle cx="0" cy="0" r="5" fill="#e2e8f0" />
                </g>
              </g>
            </g>
            <rect x="972" y="466" width="22" height="12" rx="2.5" fill="#b45309" stroke="#fcd34d" strokeWidth="0.9" />
            <rect x="770" y="424" width="6" height="44" rx="2" fill="#070a10" stroke="#334155" strokeWidth="0.8" />
            <rect x="765" y="440" width="16" height="6" rx="1.5" fill="#f59e0b" />
            <g ref={tonearmBRef}>
              <circle cx="896" cy="422" r="7" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
              <path d="M 896 422 L 888 444 L 874 452" fill="none" stroke="#e2e8f0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="869" y="449" width="9" height="4.5" rx="1" fill="#f59e0b" />
            </g>
          </g>

          {/* --------------------- CENTRAL 4-CHANNEL CLUB MIXER -------------------- */}
          <g id="mixer-center">
            {/* Mixer Top Surface */}
            <polygon
              points="466,412 734,412 744,488 456,488"
              fill="url(#mixerFaceGrad)"
              stroke="#475569"
              strokeWidth="1.3"
            />
            {/* Front vertical mixer I/O face with glowing ports & jacks */}
            <rect x="456" y="488" width="288" height="28" rx="3" fill="#0f131b" stroke="#334155" strokeWidth="1" />
            {[482, 502, 522, 658, 678, 698].map((jx, idx) => (
              <g key={`io_${idx}`}>
                <circle cx={jx} cy="502" r="4.5" fill="#05070b" stroke="#64748b" strokeWidth="1" />
                <circle cx={jx} cy="502" r="1.8" fill={idx < 3 ? '#f59e0b' : '#38bdf8'} />
              </g>
            ))}

            {/* 4-Channel Rotary EQ & Filter Pots with contact shadow wells */}
            {[494, 536, 664, 706].map((kx, cIdx) => (
              <g key={`col_${cIdx}`}>
                {[422, 435, 448].map((ky, rIdx) => (
                  <g key={`pot_${cIdx}_${rIdx}`}>
                    <circle cx={kx} cy={ky + 1.5} r="5.2" fill="#040609" opacity="0.85" />
                    <circle cx={kx} cy={ky} r="4.6" fill="#202736" stroke="#64748b" strokeWidth="0.8" />
                    <line
                      x1={kx}
                      y1={ky}
                      x2={kx}
                      y2={ky - 3.6}
                      stroke={cIdx < 2 ? '#2dd4bf' : '#f59e0b'}
                      strokeWidth="1.2"
                    />
                  </g>
                ))}
              </g>
            ))}

            {/* Center Channel Dual Reactive LED VU Ladders */}
            {[0, 1, 2, 3, 4].map((idx) => {
              const y = 420 + idx * 8;
              const colA = idx === 0 ? '#f43f5e' : idx <= 2 ? '#2dd4bf' : '#10b981';
              const colB = idx === 0 ? '#f43f5e' : idx <= 2 ? '#f59e0b' : '#10b981';
              return (
                <g key={`vu_${idx}`}>
                  <rect
                    ref={(el) => {
                      vuARefs.current[idx] = el;
                    }}
                    x="590"
                    y={y}
                    width="7"
                    height="5"
                    rx="1"
                    fill={colA}
                    opacity="0.2"
                  />
                  <rect
                    ref={(el) => {
                      vuBRefs.current[idx] = el;
                    }}
                    x="603"
                    y={y}
                    width="7"
                    height="5"
                    rx="1"
                    fill={colB}
                    opacity="0.2"
                  />
                </g>
              );
            })}

            {/* Channel Vertical Faders */}
            <line x1="564" y1="448" x2="564" y2="472" stroke="#090c12" strokeWidth="3.5" strokeLinecap="round" />
            <g ref={faderACapRef}>
              <rect x="556" y="448" width="16" height="6" rx="1.5" fill="#e2e8f0" stroke="#0f172a" strokeWidth="0.7" />
            </g>
            <line x1="636" y1="448" x2="636" y2="472" stroke="#090c12" strokeWidth="3.5" strokeLinecap="round" />
            <g ref={faderBCapRef}>
              <rect x="628" y="448" width="16" height="6" rx="1.5" fill="#e2e8f0" stroke="#0f172a" strokeWidth="0.7" />
            </g>

            {/* Horizontal Sliding Crossfader */}
            <line x1="572" y1="478" x2="628" y2="478" stroke="#090c12" strokeWidth="4" strokeLinecap="round" />
            <g ref={crossfaderKnobRef}>
              <rect x="594" y="471" width="12" height="14" rx="2" fill="#f59e0b" stroke="#090c12" strokeWidth="0.9" />
              <line x1="600" y1="473" x2="600" y2="483" stroke="#090c12" strokeWidth="1.2" />
            </g>

            {/* Illuminated DHUN Front Booth Badge centered below mixer */}
            <rect
              x="546"
              y="526"
              width="108"
              height="30"
              rx="6"
              fill="#0a0e17"
              stroke="#f59e0b"
              strokeWidth="1.1"
              strokeOpacity="0.75"
            />
            <text
              x="600"
              y="546"
              textAnchor="middle"
              fill="#fbbf24"
              fontSize="13.5"
              fontWeight="900"
              letterSpacing="4"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              DHUN
            </text>
          </g>

          {/* --------------------- DRAPED FRONT PATCH CABLES ----------------------- */}
          <g id="patch-cables" fill="none" strokeLinecap="round">
            <path d="M 482 504 C 460 546 410 562 372 586" stroke="#090c12" strokeWidth="5.2" />
            <path d="M 482 504 C 460 546 410 562 372 586" stroke="#334155" strokeWidth="1.1" />
            <path d="M 502 504 C 504 548 480 572 452 590" stroke="#090c12" strokeWidth="4.6" />
            <path d="M 678 504 C 708 548 756 560 792 588" stroke="#991b1b" strokeWidth="4.6" />
            <path d="M 678 504 C 708 548 756 560 792 588" stroke="#f87171" strokeWidth="0.9" strokeOpacity="0.55" />
            <path d="M 698 504 C 742 542 798 552 848 588" stroke="#090c12" strokeWidth="4.8" />
          </g>

          {/* --------------------- MARIGOLD GARLAND LOOPS (GENDA PHOOL) ------------ */}
          <g id="marigold-garlands">
            {/* Soft contact shadow beneath garlands */}
            <path
              d="M 185 524 Q 335 574 485 524 Q 600 582 715 524 Q 865 574 1015 524"
              fill="none"
              stroke="#050304"
              strokeWidth="16"
              opacity="0.55"
            />
            {marigoldBlossoms.map((b, idx) => {
              const fillDark =
                b.tone === 'orange' ? '#9a3412' : b.tone === 'amber' ? '#b45309' : '#ca8a04';
              const fillMain =
                b.tone === 'orange' ? '#ea580c' : b.tone === 'amber' ? '#f59e0b' : '#eab308';
              const fillHi =
                b.tone === 'orange' ? '#fb923c' : b.tone === 'amber' ? '#fcd34d' : '#fef08a';
              const outerPath = buildMarigoldPetalPath(b.r, 11);
              const innerPath = buildMarigoldPetalPath(b.r * 0.68, 9);
              return (
                <g key={`m_${idx}`} transform={`translate(${b.x.toFixed(1)}, ${b.y.toFixed(1)})`}>
                  {b.hasLeaf && (
                    <ellipse
                      cx={b.r * 0.72}
                      cy={b.r * 0.52}
                      rx={b.r * 0.65}
                      ry={b.r * 0.28}
                      transform={`rotate(${idx % 2 === 0 ? 32 : -32})`}
                      fill="#14532d"
                      stroke="#052e16"
                      strokeWidth="0.7"
                    />
                  )}
                  <g transform={`translate(0, 2) rotate(${b.rot})`}>
                    <path d={outerPath} fill="#431407" opacity="0.7" />
                  </g>
                  <g transform={`rotate(${b.rot})`}>
                    <path d={outerPath} fill={fillMain} stroke={fillDark} strokeWidth="0.9" />
                    <path d={innerPath} fill={fillHi} stroke={fillMain} strokeWidth="0.6" />
                  </g>
                  <circle cx={-b.r * 0.14} cy={-b.r * 0.16} r={b.r * 0.26} fill="#fef9c3" opacity="0.68" />
                  <circle cx={0} cy={0} r={b.r * 0.16} fill="#7c2d12" opacity="0.75" />
                </g>
              );
            })}
          </g>
        </g>

        {/* =============================================================== */}
        {/* 3C. DJ FOREGROUND ARMS & EXPRESSIVE HANDS OVER MIXER / AIR      */}
        {/* =============================================================== */}
        {/* Mixer Contact Shadow right under mixing right hand */}
        <ellipse
          ref={leftHandShadowRef}
          cx="584"
          cy="446"
          rx="20"
          ry="8"
          fill="#030509"
          opacity="0.65"
        />

        {/* Viewer's Left (DJ's Right Arm): reaching down onto central mixer faders */}
        <g ref={rightArmGroupRef}>
          {/* Shirt Sleeve */}
          <path
            d="M 526 322 C 504 342 496 368 504 388 L 538 380 C 534 360 538 340 546 326 Z"
            fill="#c44225"
            stroke="#451a14"
            strokeWidth="1.2"
          />
          <polygon points="505,360 536,356 538,374 506,380" fill="#0d9488" opacity="0.85" />
          {/* Forearm bent smoothly toward mixer */}
          <path
            d="M 508 384 C 504 416 532 434 568 436 L 574 420 C 546 416 532 402 534 380 Z"
            fill="url(#djSkinLit)"
            stroke="#451a14"
            strokeWidth="1.1"
          />
          {/* Braided wristlets */}
          <rect x="549" y="416" width="5" height="19" rx="2" fill="#dc2626" transform="rotate(14 551 425)" />
          <rect x="556" y="416" width="4" height="19" rx="2" fill="#2dd4bf" transform="rotate(14 558 425)" />
          {/* Detailed 5-finger mixing hand poised cleanly on faders/pots */}
          <path
            d="M 566 420 C 580 416 594 422 602 435 L 596 446 L 586 445 L 584 436 L 578 446 L 568 443 L 572 435 L 562 437 Z"
            fill="url(#djSkinLit)"
            stroke="#451a14"
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </g>

        {/* Viewer's Right (DJ's Left Arm): raised expressively in joyful salute */}
        <g ref={leftArmGroupRef}>
          {/* Shirt Sleeve */}
          <path
            d="M 672 322 C 696 326 714 336 726 352 L 704 374 C 694 358 682 346 664 340 Z"
            fill="#d9532b"
            stroke="#451a14"
            strokeWidth="1.2"
          />
          <polygon points="682,332 710,342 702,358 676,348" fill="#f59e0b" opacity="0.82" />
          {/* Raised Forearm */}
          <path
            d="M 708 368 C 728 348 738 302 732 252 L 714 254 C 716 298 708 334 696 352 Z"
            fill="url(#djSkinLit)"
            stroke="#451a14"
            strokeWidth="1.1"
          />
          {/* Blue LED backlight edge catch along outer raised forearm */}
          <path
            d="M 730 350 C 742 320 742 282 733 252"
            fill="none"
            stroke="#60a5fa"
            strokeWidth="2"
            strokeOpacity="0.8"
            strokeLinecap="round"
          />
          {/* Watch strap */}
          <rect x="713" y="266" width="21" height="8" rx="2.5" fill="#181b22" stroke="#64748b" strokeWidth="0.9" />
            {/* Expressive Raised Open Hand */}
            <path
              d="M 714 254 C 708 242 700 234 696 226 C 699 222 706 226 712 235 L 712 212 C 714 206 720 206 721 213 L 722 234 L 727 216 C 730 212 735 214 734 220 L 730 237 L 737 226 C 741 224 744 228 740 234 L 732 254 Z"
              fill="url(#djSkinLit)"
              stroke="#451a14"
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
        </g>
        </svg>
        </>
      )}
    </div>
  );
};
