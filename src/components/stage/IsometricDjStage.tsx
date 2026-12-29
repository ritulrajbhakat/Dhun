import React, { useEffect, useRef } from 'react';
import {
  DjPerformanceSnapshot,
  ResolvedStageMotionProfile,
} from './djPerformanceSignals';

interface IsometricDjStageProps {
  snapshotRef: React.MutableRefObject<DjPerformanceSnapshot>;
  sampleSnapshot?: () => DjPerformanceSnapshot;
  motionProfile: ResolvedStageMotionProfile;
  moodColorHex?: string;
}

function lerp(current: number, target: number, alpha: number): number {
  return current + (target - current) * alpha;
}

export const IsometricDjStage: React.FC<IsometricDjStageProps> = ({
  snapshotRef,
  sampleSnapshot,
  motionProfile,
  moodColorHex = '#f59e0b',
}) => {
  // SVG element refs updated directly inside rAF so zero React re-renders occur per animation frame
  const torsoGroupRef = useRef<SVGGElement | null>(null);
  const armsFollowTorsoRef = useRef<SVGGElement | null>(null);
  const headGroupRef = useRef<SVGGElement | null>(null);
  const leftArmGroupRef = useRef<SVGGElement | null>(null);
  const rightArmGroupRef = useRef<SVGGElement | null>(null);
  const platterASpinRef = useRef<SVGGElement | null>(null);
  const platterBSpinRef = useRef<SVGGElement | null>(null);
  const tonearmARef = useRef<SVGGElement | null>(null);
  const tonearmBRef = useRef<SVGGElement | null>(null);
  const crossfaderKnobRef = useRef<SVGGElement | null>(null);
  const faderARef = useRef<SVGGElement | null>(null);
  const faderBRef = useRef<SVGGElement | null>(null);
  const wooferLeftRef = useRef<SVGGElement | null>(null);
  const wooferRightRef = useRef<SVGGElement | null>(null);
  const beamLeftRef = useRef<SVGPathElement | null>(null);
  const beamRightRef = useRef<SVGPathElement | null>(null);
  const vuARefs = useRef<(SVGRectElement | null)[]>([]);
  const vuBRefs = useRef<(SVGRectElement | null)[]>([]);

  const applyFrameState = (
    state: {
      torsoY: number;
      torsoLean: number;
      headY: number;
      headTilt: number;
      leftArmRot: number;
      leftForearmRot: number;
      rightArmRot: number;
      rightForearmRot: number;
      platterADeg: number;
      platterBDeg: number;
      tonearmADeg: number;
      tonearmBDeg: number;
      crossfaderPos: number;
      faderAVal: number;
      faderBVal: number;
      wooferScale: number;
      beamShiftDeg: number;
      beamOpacity: number;
    },
    snap: DjPerformanceSnapshot
  ) => {
    torsoGroupRef.current?.setAttribute(
      'transform',
      `translate(0, ${state.torsoY.toFixed(2)}) rotate(${state.torsoLean.toFixed(2)} 400 285)`
    );
    armsFollowTorsoRef.current?.setAttribute(
      'transform',
      `translate(0, ${state.torsoY.toFixed(2)}) rotate(${state.torsoLean.toFixed(2)} 400 285)`
    );
    headGroupRef.current?.setAttribute(
      'transform',
      `translate(0, ${state.headY.toFixed(2)}) rotate(${state.headTilt.toFixed(2)} 400 132)`
    );
    // Left arm (screen-left shoulder anchor at 346, 196)
    leftArmGroupRef.current?.setAttribute(
      'transform',
      `rotate(${state.leftArmRot.toFixed(2)} 346 196)`
    );
    // Right arm (screen-right shoulder anchor at 454, 196)
    rightArmGroupRef.current?.setAttribute(
      'transform',
      `rotate(${state.rightArmRot.toFixed(2)} 454 196)`
    );

    platterASpinRef.current?.setAttribute(
      'transform',
      `rotate(${state.platterADeg.toFixed(1)} 0 0)`
    );
    platterBSpinRef.current?.setAttribute(
      'transform',
      `rotate(${state.platterBDeg.toFixed(1)} 0 0)`
    );

    tonearmARef.current?.setAttribute(
      'transform',
      `rotate(${state.tonearmADeg.toFixed(1)} 204 288)`
    );
    tonearmBRef.current?.setAttribute(
      'transform',
      `rotate(${state.tonearmBDeg.toFixed(1)} 596 288)`
    );

    // Crossfader travels along mixer isometric X/Y baseline (center 400, 344) -> +/-18px
    const cfOffset = (state.crossfaderPos - 0.5) * 34;
    crossfaderKnobRef.current?.setAttribute(
      'transform',
      `translate(${cfOffset.toFixed(2)}, 0)`
    );

    // Channel faders (left track x=374, right track x=426) travel +/-12px along Y
    const fAY = (1 - state.faderAVal) * 16;
    const fBY = (1 - state.faderBVal) * 16;
    faderARef.current?.setAttribute('transform', `translate(0, ${fAY.toFixed(2)})`);
    faderBRef.current?.setAttribute('transform', `translate(0, ${fBY.toFixed(2)})`);

    wooferLeftRef.current?.setAttribute(
      'transform',
      `translate(106, 250) scale(${state.wooferScale.toFixed(3)}) translate(-106, -250)`
    );
    wooferRightRef.current?.setAttribute(
      'transform',
      `translate(694, 250) scale(${state.wooferScale.toFixed(3)}) translate(-694, -250)`
    );

    if (beamLeftRef.current) {
      beamLeftRef.current.setAttribute(
        'transform',
        `rotate(${state.beamShiftDeg.toFixed(2)} 190 20)`
      );
      beamLeftRef.current.setAttribute('opacity', state.beamOpacity.toFixed(3));
    }
    if (beamRightRef.current) {
      beamRightRef.current.setAttribute(
        'transform',
        `rotate(${(-state.beamShiftDeg).toFixed(2)} 610 20)`
      );
      beamRightRef.current.setAttribute('opacity', state.beamOpacity.toFixed(3));
    }

    // Channel LED ladders driven by real deck crossfadeGain + masterRms
    const levelA = snap.deckASpinning
      ? Math.max(0.25, Math.min(1, snap.deckAGain * (0.45 + snap.masterRms * 1.4)))
      : 0;
    const levelB = snap.deckBSpinning
      ? Math.max(0.25, Math.min(1, snap.deckBGain * (0.45 + snap.masterRms * 1.4)))
      : 0;

    vuARefs.current.forEach((rect, i) => {
      if (!rect) return;
      const threshold = (5 - i) / 5;
      rect.setAttribute('opacity', levelA >= threshold ? '0.95' : '0.18');
    });
    vuBRefs.current.forEach((rect, i) => {
      if (!rect) return;
      const threshold = (5 - i) / 5;
      rect.setAttribute('opacity', levelB >= threshold ? '0.95' : '0.18');
    });
  };

  useEffect(() => {
    const sim = {
      torsoY: 0,
      torsoLean: 0,
      headY: 0,
      headTilt: 0,
      leftArmRot: 0,
      leftForearmRot: 0,
      rightArmRot: 0,
      rightForearmRot: 0,
      platterADeg: 0,
      platterBDeg: 0,
      tonearmADeg: 0,
      tonearmBDeg: 0,
      crossfaderPos: 0,
      faderAVal: 1,
      faderBVal: 0,
      wooferScale: 1,
      beamShiftDeg: 0,
      beamOpacity: 0.14,
    };

    if (motionProfile.tier === 'still') {
      const snap = sampleSnapshot ? sampleSnapshot() : snapshotRef.current;
      snapshotRef.current = snap;
      sim.crossfaderPos = snap.crossfaderNorm;
      sim.faderAVal = snap.deckAGain;
      sim.faderBVal = snap.deckBGain;
      sim.tonearmADeg = snap.deckASpinning ? 3 : -14;
      sim.tonearmBDeg = snap.deckBSpinning ? -3 : 14;
      sim.beamOpacity = snap.isPlaying ? 0.22 : 0.08;
      applyFrameState(sim, snap);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    const minFrameMs = motionProfile.targetFps <= 30 ? 32 : 0;
    let lastDrawTime = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (minFrameMs > 0 && now - lastDrawTime < minFrameMs) {
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      lastDrawTime = now;

      const snap = sampleSnapshot ? sampleSnapshot() : snapshotRef.current;
      snapshotRef.current = snap;
      const smooth = 1 - Math.exp(-dt * 11);
      const waveSin = Math.sin(snap.beatPhase * Math.PI * 2);

      // Derive genuine state-driven posture targets
      let targetTorsoY = 0;
      let targetTorsoLean = 0;
      let targetHeadY = 0;
      let targetHeadTilt = 0;
      let targetLeftArm = 4; // resting pose
      let targetRightArm = -4;

      if (snap.mode === 'paused' || snap.mode === 'idle') {
        // Calm idle standing pose (tiny breathing settle only on live clock, no fake head-bobbing)
        targetTorsoY = 0;
        targetTorsoLean = 0;
        targetHeadY = 0;
        targetHeadTilt = 0;
        targetLeftArm = 2;
        targetRightArm = -2;
      } else if (snap.mode === 'transition') {
        // Hand reaches deliberately toward central mixer crossfader while cueing incoming deck
        targetTorsoY = snap.beatPulse * 3.5;
        targetTorsoLean = snap.crossfaderNorm >= 0.5 ? 2.2 : -2.2;
        targetHeadY = snap.beatPulse * 4.2;
        targetHeadTilt = (snap.crossfaderNorm - 0.5) * 6;
        // Left arm clockwise (+deg) lifts outward/up cleanly; slight negative reaches inward over mixer/headphone
        targetLeftArm = snap.activeDeckSide === 'left' ? 12 : -6;
        targetRightArm = 18 - snap.crossfaderNorm * 10;
      } else if (snap.mode === 'buildup') {
        // Leaning forward over mixer in anticipation with faster beat tension pulse
        targetTorsoY = snap.beatPulse * 4.8;
        targetTorsoLean = waveSin * 1.8;
        targetHeadY = 3 + snap.beatPulse * 5.0;
        targetHeadTilt = -3.2 + waveSin * 1.8;
        // Left hand lifts to monitor headphone cup (+92 deg outward->up), right hand holds tension knob
        targetLeftArm = 92;
        targetRightArm = 14 + waveSin * 4;
      } else if (snap.mode === 'drop') {
        // Peak / Chorus drop: energetic groove bounce + left arm raised outward in celebration (+118 deg)
        targetTorsoY = snap.beatPulse * 7.2;
        targetTorsoLean = waveSin * 3.0;
        targetHeadY = snap.beatPulse * 8.2;
        targetHeadTilt = waveSin * 4.2;
        targetLeftArm = 114 + snap.beatPulse * 14;
        targetRightArm = 10 + waveSin * 5;
      } else {
        // Normal active groove synced to real beat phase
        const amp = 0.65 + snap.energy * 0.45;
        targetTorsoY = snap.beatPulse * 4.5 * amp;
        targetTorsoLean = waveSin * 1.8 * amp;
        targetHeadY = snap.beatPulse * 5.2 * amp;
        targetHeadTilt = waveSin * 2.5 * amp;
        targetLeftArm = snap.activeDeckSide === 'left' ? 14 + waveSin * 5 : 4;
        targetRightArm = snap.activeDeckSide === 'right' ? -10 + waveSin * 5 : 10 + waveSin * 3;
      }

      sim.torsoY = lerp(sim.torsoY, targetTorsoY, smooth);
      sim.torsoLean = lerp(sim.torsoLean, targetTorsoLean, smooth);
      sim.headY = lerp(sim.headY, targetHeadY, smooth);
      sim.headTilt = lerp(sim.headTilt, targetHeadTilt, smooth);
      sim.leftArmRot = lerp(sim.leftArmRot, targetLeftArm, smooth);
      sim.rightArmRot = lerp(sim.rightArmRot, targetRightArm, smooth);

      // Platters rotate strictly when their real Web Audio deck is actively playing (33 1/3 RPM feel ~200 deg/sec)
      if (snap.deckASpinning) {
        sim.platterADeg = (sim.platterADeg + dt * 195) % 360;
      }
      if (snap.deckBSpinning) {
        sim.platterBDeg = (sim.platterBDeg + dt * 195) % 360;
      }

      sim.tonearmADeg = lerp(sim.tonearmADeg, snap.deckASpinning ? 3 : -14, smooth * 0.7);
      sim.tonearmBDeg = lerp(sim.tonearmBDeg, snap.deckBSpinning ? -3 : 14, smooth * 0.7);
      sim.crossfaderPos = lerp(sim.crossfaderPos, snap.crossfaderNorm, smooth);
      sim.faderAVal = lerp(sim.faderAVal, snap.deckAGain, smooth);
      sim.faderBVal = lerp(sim.faderBVal, snap.deckBGain, smooth);

      const bassKick = snap.isPlaying ? Math.min(0.08, snap.masterRms * 0.16 + snap.beatPulse * 0.03) : 0;
      sim.wooferScale = lerp(sim.wooferScale, 1 + bassKick, smooth * 1.4);

      const targetBeamOpacity =
        !motionProfile.enableHeavyGlow
          ? 0.1
          : snap.mode === 'drop'
            ? 0.34 + snap.beatPulse * 0.16
            : snap.mode === 'buildup'
              ? 0.28 + snap.beatPulse * 0.1
              : snap.isPlaying
                ? 0.2 + snap.beatPulse * 0.08
                : 0.08;
      const targetBeamShift = snap.isPlaying ? waveSin * 7.5 : 0;
      sim.beamOpacity = lerp(sim.beamOpacity, targetBeamOpacity, smooth * 0.6);
      sim.beamShiftDeg = lerp(sim.beamShiftDeg, targetBeamShift, smooth * 0.5);

      applyFrameState(sim, snap);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [motionProfile, snapshotRef, sampleSnapshot]);

  return (
    <svg
      viewBox="0 0 800 520"
      className="w-full h-full max-h-[82vh] select-none pointer-events-none"
      role="img"
      aria-label="DHUN autonomous DJ performing behind dual turntables and club mixer"
    >
      <defs>
        <radialGradient id="dhunStageHalo" cx="50%" cy="48%" r="50%">
          <stop offset="0%" stopColor={moodColorHex} stopOpacity="0.26" />
          <stop offset="55%" stopColor="#14b8a6" stopOpacity="0.09" />
          <stop offset="100%" stopColor="#05070c" stopOpacity="0" />
        </radialGradient>

        <linearGradient id="beamAmberGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={moodColorHex} stopOpacity="0.65" />
          <stop offset="100%" stopColor={moodColorHex} stopOpacity="0" />
        </linearGradient>

        <linearGradient id="beamTealGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0" />
        </linearGradient>

        <linearGradient id="boothTopMetal" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#263149" />
          <stop offset="50%" stopColor="#1b2336" />
          <stop offset="100%" stopColor="#121826" />
        </linearGradient>

        <linearGradient id="boothFrontShade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#151b29" />
          <stop offset="100%" stopColor="#0a0e17" />
        </linearGradient>

        <linearGradient id="jacketBodyGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#25314d" />
          <stop offset="100%" stopColor="#131929" />
        </linearGradient>

        <radialGradient id="vinylSheen" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#11151f" />
          <stop offset="68%" stopColor="#0a0d14" />
          <stop offset="100%" stopColor="#1e273a" />
        </radialGradient>

        {/* Clip DJ lower torso cleanly at the back rim of the isometric booth */}
        <clipPath id="behindBoothClip">
          <rect x="200" y="20" width="400" height="256" />
        </clipPath>
      </defs>

      {/* ================================================================= */}
      {/* 1. ATMOSPHERIC STAGE HALO & LIGHTING CONES (LOW CONTRAST)         */}
      {/* ================================================================= */}
      <ellipse cx="400" cy="240" rx="285" ry="185" fill="url(#dhunStageHalo)" />

      <path
        ref={beamLeftRef}
        d="M 190 20 L 315 390 L 455 390 Z"
        fill="url(#beamAmberGrad)"
        opacity="0.16"
      />
      <path
        ref={beamRightRef}
        d="M 610 20 L 345 390 L 485 390 Z"
        fill="url(#beamTealGrad)"
        opacity="0.16"
      />

      {/* ================================================================= */}
      {/* 2. ISOMETRIC CLUB MONITOR SPEAKER STACKS (LEFT & RIGHT BACK)      */}
      {/* ================================================================= */}
      {/* Left Speaker Stack */}
      <g id="speaker-left">
        {/* Cabinet shadow */}
        <polygon points="48,386 156,386 184,368 82,368" fill="#03050a" opacity="0.65" />
        {/* Inner side face (tone lo) */}
        <polygon points="156,192 174,176 174,368 156,386" fill="#0e1320" stroke="#334155" strokeWidth="0.9" />
        {/* Top bevel (tone hi) */}
        <polygon points="56,192 74,176 174,176 156,192" fill="#232d42" stroke="#475569" strokeWidth="0.9" />
        {/* Front baffle (tone mid) */}
        <rect x="56" y="192" width="100" height="194" rx="5" fill="#141b2a" stroke="#384764" strokeWidth="1" />
        <rect x="64" y="200" width="84" height="178" rx="3" fill="#0c111b" stroke="#263147" strokeWidth="0.8" />
        {/* Horn Tweeter */}
        <rect x="82" y="208" width="48" height="22" rx="4" fill="#1b2436" stroke="#384764" strokeWidth="0.8" />
        <ellipse cx="106" cy="219" rx="11" ry="6" fill="#080b12" stroke="#475569" strokeWidth="0.7" />
        {/* Woofer Driver (reacts to bass RMS) */}
        <g ref={wooferLeftRef}>
          <circle cx="106" cy="250" r="24" fill="#090c14" stroke="#2dd4bf" strokeWidth="1" strokeOpacity="0.55" />
          <circle cx="106" cy="250" r="17" fill="#151e30" stroke="#334155" strokeWidth="0.8" />
          <circle cx="106" cy="250" r="7.5" fill="#24314a" stroke="#64748b" strokeWidth="0.7" />
        </g>
        {/* Lower Sub Driver */}
        <circle cx="106" cy="328" r="28" fill="#090c14" stroke={moodColorHex} strokeWidth="1" strokeOpacity="0.5" />
        <circle cx="106" cy="328" r="19" fill="#141c2d" stroke="#334155" strokeWidth="0.8" />
        <circle cx="106" cy="328" r="8" fill="#232f48" stroke="#64748b" strokeWidth="0.7" />
      </g>

      {/* Right Speaker Stack */}
      <g id="speaker-right">
        <polygon points="616,368 718,368 752,386 644,386" fill="#03050a" opacity="0.65" />
        <polygon points="626,176 644,192 644,386 626,368" fill="#0e1320" stroke="#334155" strokeWidth="0.9" />
        <polygon points="626,176 726,176 744,192 644,192" fill="#232d42" stroke="#475569" strokeWidth="0.9" />
        <rect x="644" y="192" width="100" height="194" rx="5" fill="#141b2a" stroke="#384764" strokeWidth="1" />
        <rect x="652" y="200" width="84" height="178" rx="3" fill="#0c111b" stroke="#263147" strokeWidth="0.8" />
        <rect x="670" y="208" width="48" height="22" rx="4" fill="#1b2436" stroke="#384764" strokeWidth="0.8" />
        <ellipse cx="694" cy="219" rx="11" ry="6" fill="#080b12" stroke="#475569" strokeWidth="0.7" />
        <g ref={wooferRightRef}>
          <circle cx="694" cy="250" r="24" fill="#090c14" stroke={moodColorHex} strokeWidth="1" strokeOpacity="0.55" />
          <circle cx="694" cy="250" r="17" fill="#151e30" stroke="#334155" strokeWidth="0.8" />
          <circle cx="694" cy="250" r="7.5" fill="#24314a" stroke="#64748b" strokeWidth="0.7" />
        </g>
        <circle cx="694" cy="328" r="28" fill="#090c14" stroke="#2dd4bf" strokeWidth="1" strokeOpacity="0.5" />
        <circle cx="694" cy="328" r="19" fill="#141c2d" stroke="#334155" strokeWidth="0.8" />
        <circle cx="694" cy="328" r="8" fill="#232f48" stroke="#64748b" strokeWidth="0.7" />
      </g>

      {/* ================================================================= */}
      {/* 3. ARTICULATED RESIDENT DJ CHARACTER (PAINTER'S ORDER: BACK-MID)  */}
      {/* ================================================================= */}
      <g clipPath="url(#behindBoothClip)">
        <g ref={torsoGroupRef}>
          {/* Torso & Layered Bomber Jacket */}
          <path
            d="M 338 292 L 346 196 C 350 180 370 172 400 172 C 430 172 450 180 454 196 L 462 292 Z"
            fill="url(#jacketBodyGrad)"
            stroke="#475569"
            strokeWidth="1"
          />
          {/* Inner T-shirt collar & warm marigold jacket trim */}
          <path d="M 380 173 L 400 202 L 420 173 Z" fill="#0b0f19" stroke="#334155" strokeWidth="0.8" />
          <path d="M 374 176 L 386 286" stroke={moodColorHex} strokeWidth="2.2" strokeOpacity="0.75" />
          <path d="M 426 176 L 414 286" stroke={moodColorHex} strokeWidth="2.2" strokeOpacity="0.75" />
          {/* Jacket pocket & chest zipper detail */}
          <line x1="400" y1="202" x2="400" y2="288" stroke="#64748b" strokeWidth="1" />
          <line x1="418" y1="224" x2="438" y2="224" stroke="#2dd4bf" strokeWidth="1.2" strokeOpacity="0.7" />

          {/* Neck */}
          <rect x="389" y="152" width="22" height="24" rx="8" fill="#8b5a3c" stroke="#5c3823" strokeWidth="0.8" />

          {/* Head, Expressive Hair, Sunglasses & Over-Ear Headphones */}
          <g ref={headGroupRef}>
            {/* Headphone Band Arc (behind ears, over hair) */}
            <path
              d="M 366 130 C 366 84 434 84 434 130"
              fill="none"
              stroke="#334155"
              strokeWidth="6"
              strokeLinecap="round"
            />
            <path
              d="M 370 124 C 372 88 428 88 430 124"
              fill="none"
              stroke="#94a3b8"
              strokeWidth="1.2"
              strokeLinecap="round"
            />

            {/* Face / Jawline */}
            <path
              d="M 374 114 C 374 96 426 96 426 114 L 424 142 C 422 156 412 164 400 164 C 388 164 378 156 376 142 Z"
              fill="#a36b49"
              stroke="#5c3823"
              strokeWidth="0.9"
            />

            {/* Styled Hair Silhouette */}
            <path
              d="M 372 120 C 370 96 384 85 403 86 C 422 87 431 99 428 119 C 422 108 408 106 392 108 C 382 110 376 114 372 120 Z"
              fill="#111520"
              stroke="#2d3748"
              strokeWidth="0.9"
            />

            {/* Signature Studio Shades with subtle amber/teal rim */}
            <rect x="379" y="122" width="18" height="10" rx="3" fill="#090d16" stroke={moodColorHex} strokeWidth="1" />
            <rect x="403" y="122" width="18" height="10" rx="3" fill="#090d16" stroke="#2dd4bf" strokeWidth="1" />
            <line x1="397" y1="126" x2="403" y2="126" stroke="#94a3b8" strokeWidth="1.2" />
            {/* Visor glint */}
            <line x1="382" y1="124" x2="391" y2="124" stroke="#fde68a" strokeWidth="0.9" strokeOpacity="0.65" />
            <line x1="406" y1="124" x2="415" y2="124" stroke="#99f6e4" strokeWidth="0.9" strokeOpacity="0.65" />

            {/* Subtle smile */}
            <path d="M 394 147 Q 400 151 406 147" fill="none" stroke="#5c3823" strokeWidth="1.4" strokeLinecap="round" />

            {/* Left & Right Headphone Ear Cups */}
            <rect x="361" y="118" width="13" height="26" rx="6" fill="#1e293b" stroke="#64748b" strokeWidth="0.9" />
            <rect x="363" y="124" width="4" height="14" rx="2" fill="#2dd4bf" opacity="0.85" />
            <rect x="426" y="118" width="13" height="26" rx="6" fill="#1e293b" stroke="#64748b" strokeWidth="0.9" />
            <rect x="433" y="124" width="4" height="14" rx="2" fill={moodColorHex} opacity="0.85" />
          </g>
        </g>
      </g>

      {/* ================================================================= */}
      {/* 4. ISOMETRIC PRO DJ BOOTH, DUAL DECKS & MIXER (FOREGROUND LAYER)  */}
      {/* ================================================================= */}
      <g id="dj-booth">
        {/* Booth Floor Shadow */}
        <polygon points="150,435 650,435 695,468 105,468" fill="#020308" opacity="0.8" />

        {/* Booth Front Apron & Side Bevel Walls */}
        <polygon points="154,368 646,368 634,442 166,442" fill="url(#boothFrontShade)" stroke="#334155" strokeWidth="1" />
        {/* Illuminated front trim rail */}
        <line x1="162" y1="374" x2="638" y2="374" stroke={moodColorHex} strokeWidth="1.5" strokeOpacity="0.65" />
        <line x1="168" y1="436" x2="632" y2="436" stroke="#2dd4bf" strokeWidth="1" strokeOpacity="0.4" />

        {/* Centered DHUN Booth Monogram Emblem */}
        <rect x="348" y="388" width="104" height="32" rx="6" fill="#090d16" stroke="#334155" strokeWidth="0.9" />
        <text
          x="400"
          y="409"
          textAnchor="middle"
          fill={moodColorHex}
          fontSize="13"
          fontWeight="800"
          letterSpacing="3"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          DHUN
        </text>

        {/* Isometric Booth Top Deck Slab (Trapezoid perspective matching 30-deg stage camera) */}
        <polygon
          points="186,272 614,272 646,368 154,368"
          fill="url(#boothTopMetal)"
          stroke="#475569"
          strokeWidth="1.1"
        />
        {/* Crisp top inner edge highlight */}
        <line x1="188" y1="274" x2="612" y2="274" stroke="#64748b" strokeWidth="0.8" />

        {/* Headphone coiled cable connecting DJ left ear down to mixer cue jack */}
        <path
          d="M 366 144 C 350 185 352 245 362 288 C 365 298 372 308 372 318"
          fill="none"
          stroke="#1e293b"
          strokeWidth="2.2"
          strokeDasharray="3 1.5"
        />

        {/* ---------------------- LEFT TURNTABLE: DECK A ---------------------- */}
        <g id="deck-left">
          {/* Chassis plinth */}
          <polygon
            points="196,280 342,280 330,356 172,356"
            fill="#121724"
            stroke="#334155"
            strokeWidth="0.9"
          />
          {/* Pitch fader track & Start/Stop button */}
          <rect x="322" y="294" width="4" height="34" rx="1.5" fill="#090c14" stroke="#334155" strokeWidth="0.6" />
          <rect x="319" y="307" width="10" height="4" rx="1" fill="#2dd4bf" opacity="0.85" />
          <rect x="184" y="338" width="14" height="9" rx="2" fill="#0d9488" stroke="#2dd4bf" strokeWidth="0.8" />

          {/* Platter ellipse projection (2:1 isometric circle) */}
          <g transform="translate(254, 316)">
            <ellipse cx="0" cy="3" rx="54" ry="30" fill="#070a10" stroke="#334155" strokeWidth="0.9" />
            <ellipse cx="0" cy="0" rx="52" ry="29" fill="url(#vinylSheen)" stroke="#2dd4bf" strokeWidth="1" strokeOpacity="0.6" />
            {/* Rotating vinyl group */}
            <g transform="scale(1, 0.55)">
              <g ref={platterASpinRef}>
                <circle cx="0" cy="0" r="46" fill="none" stroke="#334155" strokeWidth="0.7" strokeDasharray="3 4" />
                <circle cx="0" cy="0" r="34" fill="none" stroke="#1e293b" strokeWidth="0.8" />
                {/* Specular groove highlight arcs so real vinyl rotation is unmistakably visible */}
                <path d="M -38 -14 A 40 40 0 0 1 12 -39" fill="none" stroke="#2dd4bf" strokeWidth="1.8" strokeOpacity="0.55" strokeLinecap="round" />
                <path d="M 38 14 A 40 40 0 0 1 -12 39" fill="none" stroke="#94a3b8" strokeWidth="1.2" strokeOpacity="0.45" strokeLinecap="round" />
                <circle cx="0" cy="0" r="16" fill="#0f766e" stroke="#5eead4" strokeWidth="0.8" />
                <circle cx="0" cy="0" r="3.5" fill="#e2e8f0" />
              </g>
            </g>
          </g>
          {/* Tonearm pivoting over Deck A */}
          <g ref={tonearmARef}>
            <circle cx="204" cy="288" r="6" fill="#334155" stroke="#94a3b8" strokeWidth="0.8" />
            <path d="M 204 288 L 210 315 L 222 325" fill="none" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="219" y="323" width="7" height="4" rx="1" fill="#2dd4bf" />
          </g>
        </g>

        {/* ---------------------- RIGHT TURNTABLE: DECK B --------------------- */}
        <g id="deck-right">
          <polygon
            points="458,280 604,280 628,356 470,356"
            fill="#121724"
            stroke="#334155"
            strokeWidth="0.9"
          />
          <rect x="474" y="294" width="4" height="34" rx="1.5" fill="#090c14" stroke="#334155" strokeWidth="0.6" />
          <rect x="471" y="307" width="10" height="4" rx="1" fill={moodColorHex} opacity="0.85" />
          <rect x="602" y="338" width="14" height="9" rx="2" fill="#b45309" stroke={moodColorHex} strokeWidth="0.8" />

          <g transform="translate(546, 316)">
            <ellipse cx="0" cy="3" rx="54" ry="30" fill="#070a10" stroke="#334155" strokeWidth="0.9" />
            <ellipse cx="0" cy="0" rx="52" ry="29" fill="url(#vinylSheen)" stroke={moodColorHex} strokeWidth="1" strokeOpacity="0.6" />
            <g transform="scale(1, 0.55)">
              <g ref={platterBSpinRef}>
                <circle cx="0" cy="0" r="46" fill="none" stroke="#334155" strokeWidth="0.7" strokeDasharray="3 4" />
                <circle cx="0" cy="0" r="34" fill="none" stroke="#1e293b" strokeWidth="0.8" />
                <path d="M -38 -14 A 40 40 0 0 1 12 -39" fill="none" stroke={moodColorHex} strokeWidth="1.8" strokeOpacity="0.55" strokeLinecap="round" />
                <path d="M 38 14 A 40 40 0 0 1 -12 39" fill="none" stroke="#94a3b8" strokeWidth="1.2" strokeOpacity="0.45" strokeLinecap="round" />
                <circle cx="0" cy="0" r="16" fill="#92400e" stroke="#fcd34d" strokeWidth="0.8" />
                <circle cx="0" cy="0" r="3.5" fill="#e2e8f0" />
              </g>
            </g>
          </g>
          <g ref={tonearmBRef}>
            <circle cx="596" cy="288" r="6" fill="#334155" stroke="#94a3b8" strokeWidth="0.8" />
            <path d="M 596 288 L 590 315 L 578 325" fill="none" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="574" y="323" width="7" height="4" rx="1" fill={moodColorHex} />
          </g>
        </g>

        {/* ------------------------- CENTER CLUB MIXER ------------------------ */}
        <g id="mixer-center">
          <polygon
            points="350,280 450,280 462,356 338,356"
            fill="#0e131e"
            stroke="#475569"
            strokeWidth="1"
          />

          {/* Tactile EQ rotary pots (Left Ch / Right Ch) - hardware aesthetic only, non-interactive */}
          {[291, 304, 317].map((cy, idx) => (
            <g key={`knobs_${idx}`}>
              <circle cx="368" cy={cy} r="4.2" fill="#1e293b" stroke="#64748b" strokeWidth="0.7" />
              <line x1="368" y1={cy} x2="368" y2={cy - 3} stroke="#2dd4bf" strokeWidth="1" />
              <circle cx="432" cy={cy} r="4.2" fill="#1e293b" stroke="#64748b" strokeWidth="0.7" />
              <line x1="432" y1={cy} x2="432" y2={cy - 3} stroke={moodColorHex} strokeWidth="1" />
            </g>
          ))}

          {/* Dual Channel VU Meter LED Ladders */}
          {[0, 1, 2, 3, 4].map((idx) => {
            const y = 290 + idx * 7;
            const colorA = idx === 0 ? '#f43f5e' : idx <= 2 ? '#2dd4bf' : '#10b981';
            const colorB = idx === 0 ? '#f43f5e' : idx <= 2 ? moodColorHex : '#10b981';
            return (
              <g key={`vu_${idx}`}>
                <rect
                  ref={(el) => {
                    vuARefs.current[idx] = el;
                  }}
                  x="392"
                  y={y}
                  width="5.5"
                  height="4.5"
                  rx="1"
                  fill={colorA}
                  opacity="0.18"
                />
                <rect
                  ref={(el) => {
                    vuBRefs.current[idx] = el;
                  }}
                  x="402.5"
                  y={y}
                  width="5.5"
                  height="4.5"
                  rx="1"
                  fill={colorB}
                  opacity="0.18"
                />
              </g>
            );
          })}

          {/* Channel Vertical Faders */}
          <line x1="378" y1="326" x2="378" y2="345" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" />
          <g ref={faderARef}>
            <rect x="371" y="326" width="14" height="5" rx="1.2" fill="#cbd5e1" stroke="#0f172a" strokeWidth="0.6" />
          </g>

          <line x1="422" y1="326" x2="422" y2="345" stroke="#334155" strokeWidth="2.4" strokeLinecap="round" />
          <g ref={faderBRef}>
            <rect x="415" y="326" width="14" height="5" rx="1.2" fill="#cbd5e1" stroke="#0f172a" strokeWidth="0.6" />
          </g>

          {/* Horizontal Crossfader Carriage Track */}
          <line x1="380" y1="348" x2="420" y2="348" stroke="#334155" strokeWidth="3" strokeLinecap="round" />
          <g ref={crossfaderKnobRef}>
            <rect x="395" y="342" width="10" height="12" rx="2" fill={moodColorHex} stroke="#090d16" strokeWidth="0.8" />
            <line x1="400" y1="344" x2="400" y2="352" stroke="#090d16" strokeWidth="1.2" />
          </g>
        </g>
      </g>

      {/* ================================================================= */}
      {/* 5. DJ FOREGROUND ARMS & HANDS REACHING OVER DECKS & MIXER         */}
      {/* ================================================================= */}
      <g ref={armsFollowTorsoRef}>
        <g ref={leftArmGroupRef}>
          <path
            d="M 346 196 C 328 222 315 248 318 278 L 336 280 C 334 256 344 232 356 208 Z"
            fill="#1e293b"
            stroke="#475569"
            strokeWidth="0.9"
          />
          <circle cx="326" cy="285" r="8.5" fill="#9c6343" stroke="#5c3823" strokeWidth="0.8" />
        </g>

        <g ref={rightArmGroupRef}>
          <path
            d="M 454 196 C 470 222 474 250 448 286 L 432 282 C 446 254 448 230 442 208 Z"
            fill="#1e293b"
            stroke="#475569"
            strokeWidth="0.9"
          />
          <circle cx="438" cy="290" r="8.5" fill="#9c6343" stroke="#5c3823" strokeWidth="0.8" />
        </g>
      </g>
    </svg>
  );
};
