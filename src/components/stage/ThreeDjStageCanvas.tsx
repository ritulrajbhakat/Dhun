import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { DjPerformanceSnapshot, ResolvedStageMotionProfile } from './djPerformanceSignals';
import { createDjPbrTextures } from './three/pbrTextures';
import { buildProceduralDjBooth } from './three/boothBuilder';
import type { StageEnvironmentRefs } from './three/stageEnvironmentBuilder';
import { buildLayeredEnvironmentKit } from './three/environmentAssets';
import { loadStylizedDjCharacter, LoadedGlbDjController } from './three/glbDjLoader';
import { createIllustratedDjCharacter } from './three/illustratedDjAsset';
import {
  createConcertEnvironmentTexture,
  createStageRenderPipeline,
} from './three/stagePostPipeline';

export interface ThreeDjStageCanvasProps {
  snapshotRef: React.MutableRefObject<DjPerformanceSnapshot>;
  sampleSnapshot?: () => DjPerformanceSnapshot;
  motionProfile: ResolvedStageMotionProfile;
  partyName: string;
  fxCanvasSourceRef?: React.RefObject<HTMLDivElement | null>;
  onContextUnavailable?: () => void;
}

const ThreeDjStageCanvas: React.FC<ThreeDjStageCanvasProps> = ({
  snapshotRef,
  sampleSnapshot,
  motionProfile,
  partyName,
  fxCanvasSourceRef,
  onContextUnavailable,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const envRef = useRef<StageEnvironmentRefs | null>(null);
  const partyNameRef = useRef(partyName);
  partyNameRef.current = partyName;

  useEffect(() => {
    envRef.current?.setPartyName(partyName);
  }, [partyName]);

  useEffect(() => {
    const container = hostRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onContextUnavailable?.();
      return;
    }

    const isStill = motionProfile.tier === 'still';
    const isLite = motionProfile.tier === 'lite';
    const maxDpr = isStill ? 1.0 : isLite ? 1.25 : 1.5;

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = motionProfile.tier === 'full';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0a1220');

    // Bake lightweight stylized concert IBL cubemap once so metals, chrome & brass gleam accurately
    const concertEnv = createConcertEnvironmentTexture(renderer);
    scene.environment = concertEnv.texture;

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.15, 25);
    const camTarget = new THREE.Vector3(0, 1.08, -0.04);
    const renderPipeline = createStageRenderPipeline(renderer, scene, camera, {
      // Single-pass ACES + PMREM IBL preserves razor-crisp illustrated ink contrast & ~40+ fps without bloom glare
      enableBloom: false,
    });
    const camDirector = {
      posX: 0,
      posY: 1.46,
      posZ: 2.66,
      aimX: 0,
      aimY: 1.08,
      aimZ: -0.04,
      fov: 39,
    };

    // ---- 1. Cinematic High-Contrast Stage Lighting Rig ----
    const hemi = new THREE.HemisphereLight('#5c8ad6', '#160f0d', 0.42);
    scene.add(hemi);

    // Warm Key Spot (primary hero illumination across face, torso & mixer with crisp shadows)
    const keySpot = new THREE.SpotLight('#ffe2ba', 28, 10, 0.68, 0.60, 1.32);
    keySpot.position.set(1.08, 2.85, 2.38);
    keySpot.target.position.set(0, 1.05, -0.04);
    scene.add(keySpot, keySpot.target);

    if (motionProfile.tier === 'full') {
      keySpot.castShadow = true;
      keySpot.shadow.mapSize.set(1024, 1024);
      keySpot.shadow.camera.near = 1.0;
      keySpot.shadow.camera.far = 7.0;
      keySpot.shadow.bias = -0.0004;
    }

    // Controlled Cool Fill Light (retains rich cheek/hardware shadows instead of washing flat)
    const softFill = new THREE.DirectionalLight('#bfd8ff', 0.38);
    softFill.position.set(-1.6, 1.85, 2.2);
    scene.add(softFill);

    // Warm Amber Side Rim Light (separates right hair & brushed steel edge)
    const warmRim = new THREE.DirectionalLight('#f59e0b', 1.48);
    warmRim.position.set(1.75, 2.05, -1.55);
    scene.add(warmRim);

    // Electric Cobalt Stage Backlight (emanating from 3D LED Screen behind DJ)
    const blueStageRim = new THREE.DirectionalLight('#2563eb', 1.75);
    blueStageRim.position.set(-0.6, 1.85, -2.5);
    scene.add(blueStageRim);

    // Focused Console Bounce (warm uplight across mixer controls, marigolds & sculpted brass DHUN plaque)
    const consoleBounce = new THREE.PointLight('#ffd2a6', 0.78, 2.2, 1.5);
    consoleBounce.position.set(0, 0.88, 0.64);
    scene.add(consoleBounce);

    // ---- 2. Unified 7-Layer 3D Scene Construction ----
    let viewW = Math.max(300, container.clientWidth);
    let viewH = Math.max(240, container.clientHeight);
    let isCompact = viewW < 640 || viewH > viewW * 1.05;

    const stageEnv = buildLayeredEnvironmentKit({
      tier: motionProfile.tier,
      initialPartyName: partyNameRef.current,
      initialCompact: isCompact,
    });
    envRef.current = stageEnv;
    scene.add(stageEnv.group);

    const textures = createDjPbrTextures();
    const booth = buildProceduralDjBooth(textures, {
      enableAnisotropy: motionProfile.tier === 'full',
    });
    scene.add(booth.group);

    // Layer 4: Multi-layer normal-mapped illustrated DJ hero (or optional external ?djGlb= override)
    let djController: LoadedGlbDjController | null = null;
    let disposed = false;
    const explicitGlbOverride =
      typeof window !== 'undefined' && window.location?.search
        ? new URLSearchParams(window.location.search).get('djGlb')
        : null;
    const useExplicitGlb =
      Boolean(explicitGlbOverride && explicitGlbOverride.startsWith('/assets/') && explicitGlbOverride.endsWith('.glb'));

    if (useExplicitGlb) {
      loadStylizedDjCharacter()
        .then((ctrl) => {
          if (disposed) {
            ctrl.dispose();
            return;
          }
          djController = ctrl;
          scene.add(ctrl.root);
        })
        .catch((err) => {
          console.error('Failed to load rigged DJ GLB:', err);
          if (!disposed) onContextUnavailable?.();
        });
    } else {
      djController = createIllustratedDjCharacter();
      scene.add(djController.root);
    }

    // ---- 3. Responsive Camera Composition (Decks & Booth Dominant, Mobile Portrait Tall Portal) ----
    const updateSize = () => {
      if (!renderer) return;
      viewW = Math.max(300, container.clientWidth);
      viewH = Math.max(240, container.clientHeight);
      isCompact = viewW < 640 || viewH > viewW * 1.05;
      stageEnv.setCompactLayout(isCompact);

      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      renderPipeline.setSize(viewW, viewH, dpr);

      camera.aspect = viewW / viewH;
      camera.fov = isCompact ? 53 : 39;
      camera.updateProjectionMatrix();
    };
    updateSize();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    ro?.observe(container);
    window.addEventListener('resize', updateSize, { passive: true });

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      onContextUnavailable?.();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    // ---- 4. Render Loop ----
    let platterARad = 0.6;
    let platterBRad = 2.1;
    let timeAcc = 0;
    let lastNow = performance.now();
    let lastDraw = 0;
    let rafId = 0;
    const minFrameMs = motionProfile.targetFps <= 30 ? 32 : 0;

    const renderTick = (now: number) => {
      if (!renderer || contextLost || document.hidden) {
        if (!isStill && !contextLost) {
          rafId = requestAnimationFrame(renderTick);
        }
        return;
      }
      if (!isStill && minFrameMs > 0 && now - lastDraw < minFrameMs) {
        rafId = requestAnimationFrame(renderTick);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      lastDraw = now;
      timeAcc += dt;

      const snap = (sampleSnapshot ? sampleSnapshot() : null) || snapshotRef.current;

      // Sync replaceable offscreen FX canvas onto Layer 2 3D LED Wall if user selected a 15-FX preset
      const fxHost = fxCanvasSourceRef?.current;
      const fxCanvas = fxHost ? fxHost.querySelector('canvas') : null;
      stageEnv.setExternalFxCanvas(fxCanvas);
      stageEnv.setPartyName(partyNameRef.current);

      const spinRateRad = ((snap.bpm || 124) / 120) * 1.65;
      if (snap.isPlaying && !isStill) {
        if (snap.deckASpinning) platterARad += spinRateRad * dt;
        if (snap.deckBSpinning) platterBRad += spinRateRad * dt;
      }

      const faderA = Math.min(1, snap.deckAGain);
      const faderB = Math.min(1, snap.deckBGain);
      const cfWorldX = (snap.crossfaderNorm - 0.5) * 0.15;
      booth.targets.crossfaderOrigin.set(cfWorldX, 0.996, 0.345);

      booth.updatePlayback({
        platterARad,
        platterBRad,
        tonearmAOpen: snap.deckASpinning,
        tonearmBOpen: snap.deckBSpinning,
        crossfaderNorm: snap.crossfaderNorm,
        faderA,
        faderB,
        vuLevelA: snap.deckASpinning ? Math.min(1, snap.masterRms * 1.25 + snap.beatPulse * 0.25) : 0.08,
        vuLevelB: snap.deckBSpinning ? Math.min(1, snap.masterRms * 1.25 + (1 - snap.beatPulse) * 0.25) : 0.08,
        beatPulse: snap.beatPulse,
        isPlaying: snap.isPlaying,
      });

      stageEnv.update({
        timeSec: timeAcc,
        beatPulse: snap.beatPulse,
        energy: snap.energy,
        masterRms: snap.masterRms,
        isPlaying: snap.isPlaying,
        isStill,
      });

      let activeState = 'loading';
      if (djController) {
        const res = djController.update({
          dt,
          timeSec: timeAcc,
          snap,
          crossfaderPos: booth.targets.crossfaderOrigin,
          deckATouch: booth.targets.deckAJogTouch,
          deckBTouch: booth.targets.deckBJogTouch,
          isStill,
        });
        activeState = res.state;
      }

      blueStageRim.intensity = 1.65 + (snap.isPlaying ? snap.beatPulse * 0.85 : 0);
      consoleBounce.intensity = 0.88 + (snap.isPlaying ? snap.energy * 0.28 : 0);

      // SkillDB Camera Animation Rig: separate Dolly (pos) + Aim (target) + narrative Lens FOV
      const swayX = isStill || isLite ? 0 : Math.sin(timeAcc * 0.4) * 0.032;
      const swayY = isStill || isLite ? 0 : Math.cos(timeAcc * 0.3) * 0.015;
      const camLerp = isStill ? 1 : 1 - Math.exp(-dt * 2.6);

      if (isCompact) {
        camera.position.set(swayX * 0.35, 1.48 + swayY, 2.94);
        camTarget.set(0, 1.18, -0.05);
      } else {
        let goalZ = 2.66;
        let goalY = 1.46;
        let goalAimX = 0;
        let goalAimY = 1.08;
        let goalFov = 39.0;

        if (activeState === 'deckInteraction' || activeState === 'mixerInteraction') {
          const deckShift = (snap.crossfaderNorm - 0.5) * 0.09;
          goalAimX = deckShift;
          goalAimY = 1.05;
          goalZ = 2.58;
          goalFov = 38.0;
        } else if (snap.mode === 'buildup') {
          goalZ = 2.54;
          goalY = 1.48;
          goalAimY = 1.12;
          goalFov = 37.4;
        } else if (activeState === 'celebration') {
          goalZ = 2.68 - (isStill || isLite ? 0 : snap.beatPulse * 0.025);
          goalAimY = 1.10;
          goalFov = 40.2;
        }

        camDirector.posX += (swayX - camDirector.posX) * camLerp;
        camDirector.posY += (goalY + swayY - camDirector.posY) * camLerp;
        camDirector.posZ += (goalZ - camDirector.posZ) * camLerp;
        camDirector.aimX += (goalAimX - camDirector.aimX) * camLerp;
        camDirector.aimY += (goalAimY - camDirector.aimY) * camLerp;
        camDirector.fov += (goalFov - camDirector.fov) * camLerp;

        camera.position.set(camDirector.posX, camDirector.posY, camDirector.posZ);
        camTarget.set(camDirector.aimX, camDirector.aimY, camDirector.aimZ);
        if (!isLite && Math.abs(camera.fov - camDirector.fov) > 0.02) {
          camera.fov = camDirector.fov;
          camera.updateProjectionMatrix();
        }
      }
      camera.lookAt(camTarget);

      renderPipeline.render(snap.beatPulse, snap.energy);

      canvas.dataset.drawCalls = String(renderer.info.render.calls);
      canvas.dataset.triangles = String(renderer.info.render.triangles);
      canvas.dataset.djState = activeState;
      canvas.dataset.glbLoaded = djController ? 'true' : 'false';

      if (!isStill) {
        rafId = requestAnimationFrame(renderTick);
      }
    };

    if (isStill) {
      renderTick(performance.now());
    } else {
      rafId = requestAnimationFrame(renderTick);
    }

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', updateSize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      envRef.current = null;
      djController?.dispose();
      booth.dispose();
      stageEnv.dispose();
      renderPipeline.dispose();
      concertEnv.dispose();
      textures.disposeAll();
      renderer?.dispose();
    };
  }, [motionProfile, snapshotRef, sampleSnapshot, fxCanvasSourceRef, onContextUnavailable]);

  return (
    <div ref={hostRef} className="relative w-full h-full pointer-events-none">
      <canvas
        ref={canvasRef}
        className="w-full h-full block pointer-events-none"
        aria-label="DHUN 3D physical DJ booth and animated performer"
      />
    </div>
  );
};

export default ThreeDjStageCanvas;
