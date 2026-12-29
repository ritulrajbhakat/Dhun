import * as THREE from 'three';
import { applyStylizedShaderLook } from './stylizedMaterial';

export interface StageEnvironmentRefs {
  group: THREE.Group;
  setPartyName: (partyName: string) => void;
  setCompactLayout: (isCompact: boolean) => void;
  setExternalFxCanvas: (fxCanvas: HTMLCanvasElement | null) => void;
  update: (params: {
    timeSec: number;
    beatPulse: number;
    energy: number;
    masterRms: number;
    isPlaying: boolean;
    isStill: boolean;
  }) => void;
  dispose: () => void;
}

const LED_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 3D Physical LED Wall Shader: Nested Cobalt Tunnel + Fine LED Matrix + Replaceable FX + Party Overlay
const LED_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float u_time;
  uniform float u_beat;
  uniform float u_energy;
  uniform float u_rms;
  uniform float u_playing;
  uniform float u_aspect;
  uniform float u_useExternalFx;
  uniform sampler2D u_textOverlayTex;
  uniform sampler2D u_externalFxTex;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec2 uv = vUv;
    vec3 col;

    vec2 gridCount = vec2(floor(136.0 * max(0.85, u_aspect)), 132.0);

    if (u_useExternalFx > 0.5) {
      col = texture2D(u_externalFxTex, uv).rgb;
      vec2 cell = fract(uv * gridCount) - 0.5;
      float diode = smoothstep(0.60, 0.18, length(cell));
      col *= (0.76 + 0.32 * diode);
    } else {
      vec2 p = uv - vec2(0.5, 0.44);
      p.x *= u_aspect;

      // Crisp concentric nested cobalt-blue LED tunnel squares (matching concept backdrop)
      float cheb = max(abs(p.x), abs(p.y));
      float depth = 0.28 / (cheb + 0.065);
      float scroll = u_time * (0.42 + 0.85 * u_energy * u_playing);

      vec2 cellId = floor(uv * gridCount);
      vec2 cellLocal = fract(uv * gridCount) - 0.5;
      float diodeMask = smoothstep(0.58, 0.12, max(abs(cellLocal.x), abs(cellLocal.y)));

      float ribWave = 0.5 + 0.5 * sin(depth * 5.2 - scroll * 3.0);
      float crispFrame = pow(ribWave, 3.2);
      float softGlow = pow(ribWave, 1.4);

      float twinkle = hash21(cellId + floor(u_time * (3.2 + u_beat * 3.5) * u_playing)) * 0.14;
      float coreDist = length(p * vec2(0.85, 1.0));
      float coreGlow = exp(-coreDist * (2.9 - u_beat * 0.6)) * (0.85 + u_beat * 0.5);

      vec3 deepCobalt = vec3(0.010, 0.042, 0.22);
      vec3 midRoyal = vec3(0.045, 0.28, 0.94);
      vec3 brightCyan = vec3(0.38, 0.84, 1.0);

      col = deepCobalt;
      col += midRoyal * (softGlow * (0.46 + u_energy * 0.42 + u_rms * 0.24));
      col += brightCyan * (crispFrame * (0.42 + u_beat * 0.45));
      col += brightCyan * coreGlow * 0.82;
      col *= (0.62 + 0.48 * diodeMask) * (0.94 + twinkle);

      // Fine horizontal scanline depth
      float scan = 0.92 + 0.08 * sin(uv.y * 260.0);
      col *= scan;
    }

    // Crisp Dynamic Party Name + Monumental Translucent DHUN Backdrop
    vec4 txt = texture2D(u_textOverlayTex, uv);
    col = mix(col, txt.rgb, txt.a);
    col += txt.rgb * txt.a * (0.16 + u_beat * 0.12);

    // Subtle recessed cabinet edge vignette
    vec2 vig = abs(uv - 0.5) * 2.0;
    float cornerDark = 1.0 - smoothstep(0.62, 1.05, length(vig * vec2(0.90, 1.0))) * 0.46;
    col *= cornerDark;

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Volumetric Beam Smooth Fresnel Fade Shader (sweeping spotlights, zero hard cone edges!)
const BEAM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BEAM_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  uniform vec3 u_color;
  uniform float u_opacity;
  void main() {
    float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.75);
    float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.08, vUv.y);
    float a = edgeFade * verticalFade * u_opacity;
    gl_FragColor = vec4(u_color, a);
  }
`;

function renderPartyOverlayCanvas(
  canvas: HTMLCanvasElement,
  partyName: string,
  isCompact = false
) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const clean = (partyName || 'DHUN LIVE PARTY').trim().toUpperCase() || 'DHUN LIVE PARTY';

  // Monumental Translucent DHUN Backdrop stacked cleanly behind DJ torso/shoulders
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = isCompact
    ? '900 280px Impact, "Arial Black", sans-serif'
    : '900 245px Impact, "Arial Black", sans-serif';
  ctx.fillStyle = isCompact ? 'rgba(220, 240, 255, 0.42)' : 'rgba(210, 236, 255, 0.34)';
  ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
  ctx.shadowBlur = 26;
  ctx.fillText('DHUN', w * 0.5, isCompact ? h * 0.165 : h * 0.21);

  // Subtle horizontal LED scanlines over lettering
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 2);
  }
  ctx.restore();

  // Dynamic Party Name Header cleanly inside top corridor of 3D LED wall
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let fontSize = isCompact ? 82 : 70;
  ctx.font = `900 ${fontSize}px Impact, "Arial Narrow", "Arial Black", sans-serif`;
  while (ctx.measureText(clean).width > w * 0.86 && fontSize > 30) {
    fontSize -= 4;
    ctx.font = `900 ${fontSize}px Impact, "Arial Narrow", "Arial Black", sans-serif`;
  }
  ctx.shadowColor = 'rgba(37, 99, 235, 0.92)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(248, 250, 252, 0.98)';
  ctx.fillText(clean, w * 0.5, isCompact ? h * 0.055 : h * 0.06);
  ctx.restore();
}

export function buildUnifiedStageEnvironment(options: {
  tier: 'full' | 'lite' | 'still';
  initialPartyName: string;
  initialCompact?: boolean;
}): StageEnvironmentRefs {
  const disposables: Array<{ dispose: () => void }> = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const root = new THREE.Group();
  root.name = 'StageEnvironmentAndEffects';

  // =====================================================================
  // LAYER 1 — ENVIRONMENT (z = -3.4m twilight dusk sky & Indian rooftop horizon)
  // =====================================================================
  const skyC = document.createElement('canvas');
  skyC.width = 64;
  skyC.height = 256;
  const sCtx = skyC.getContext('2d')!;
  const sg = sCtx.createLinearGradient(0, 0, 0, 256);
  sg.addColorStop(0.0, '#0b1426');
  sg.addColorStop(0.38, '#1d3354');
  sg.addColorStop(0.68, '#7c4539');
  sg.addColorStop(0.84, '#412529');
  sg.addColorStop(1.0, '#100c16');
  sCtx.fillStyle = sg;
  sCtx.fillRect(0, 0, 64, 256);
  const skyTex = new THREE.CanvasTexture(skyC);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(skyTex);

  const skyPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(14.0, 8.2)),
    trackMat(new THREE.MeshBasicMaterial({ map: skyTex, depthWrite: false }))
  );
  skyPlane.position.set(0, 2.05, -3.4);
  root.add(skyPlane);

  // Stylized Multi-Tier Twilight Rooftop Skyline Silhouettes + Warm Amber Windows
  const parapetMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#1b1622', roughness: 0.9, metalness: 0.05 }),
      { shadowTintHex: '#0d1028', shadowTintStrength: 0.14, rimColorHex: '#fb923c', rimStrength: 0.2 }
    )
  );
  // Warm distant rooftop windows tucked tightly into twilight towers
  const windowMat = trackMat(
    new THREE.MeshBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.38 })
  );

  // Wide & Compact skyline pairs so rooftops visibly frame BOTH desktop wide & mobile portrait edges
  const buildSkylinePair = (specs: Array<[number, number, number, number, number]>) => {
    const g = new THREE.Group();
    const winPositions: Array<[number, number, number]> = [];
    specs.forEach(([rx, ry, rz, rw, rh]) => {
      const b = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(rw, rh, 0.34)), parapetMat);
      b.position.set(rx, ry, rz);
      g.add(b);
      const cornice = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(rw + 0.05, 0.05, 0.38)),
        parapetMat
      );
      cornice.position.set(rx, ry + rh * 0.5, rz);
      g.add(cornice);
      winPositions.push([rx - rw * 0.14, ry + rh * 0.22, rz + 0.18]);
      winPositions.push([rx + rw * 0.12, ry + rh * 0.12, rz + 0.18]);
    });
    const winGeo = trackGeo(new THREE.PlaneGeometry(0.032, 0.048));
    const winInst = new THREE.InstancedMesh(winGeo, windowMat, winPositions.length);
    const wDummy = new THREE.Object3D();
    winPositions.forEach(([wx, wy, wz], i) => {
      wDummy.position.set(wx, wy, wz);
      wDummy.updateMatrix();
      winInst.setMatrixAt(i, wDummy.matrix);
    });
    winInst.instanceMatrix.needsUpdate = true;
    g.add(winInst);
    root.add(g);
    return g;
  };

  const skylineWideGroup = buildSkylinePair([
    [-2.82, 0.78, -2.38, 1.32, 1.56],
    [-2.20, 0.62, -2.16, 0.74, 1.24],
    [2.20, 0.66, -2.16, 0.74, 1.32],
    [2.82, 0.82, -2.38, 1.32, 1.64],
  ]);
  const skylineCompactGroup = buildSkylinePair([
    [-1.42, 0.92, -2.18, 0.72, 1.84],
    [-1.12, 0.74, -2.02, 0.42, 1.48],
    [1.12, 0.78, -2.02, 0.42, 1.56],
    [1.42, 0.96, -2.18, 0.72, 1.92],
  ]);

  // =====================================================================
  // LAYER 2 — MAIN 3D VISUAL SCREEN (Responsive wide vs portrait LED portal)
  // =====================================================================
  let compactMode = Boolean(options.initialCompact);
  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = 1024;
  overlayCanvas.height = 768;
  renderPartyOverlayCanvas(overlayCanvas, options.initialPartyName, compactMode);
  const overlayTex = new THREE.CanvasTexture(overlayCanvas);
  overlayTex.colorSpace = THREE.SRGBColorSpace;
  overlayTex.needsUpdate = true;
  disposables.push(overlayTex);

  const fallbackFxCanvas = document.createElement('canvas');
  fallbackFxCanvas.width = 2;
  fallbackFxCanvas.height = 2;
  const fallbackFxTex = new THREE.CanvasTexture(fallbackFxCanvas);
  disposables.push(fallbackFxTex);

  let activeExternalFxCanvas: HTMLCanvasElement | null = null;
  let externalFxTex: THREE.CanvasTexture | null = null;

  const ledUniforms = {
    u_time: { value: 0 },
    u_beat: { value: 0.25 },
    u_energy: { value: 0.45 },
    u_rms: { value: 0.35 },
    u_playing: { value: 0.0 },
    u_aspect: { value: compactMode ? 1.1 : 2.2 },
    u_useExternalFx: { value: 0.0 },
    u_textOverlayTex: { value: overlayTex },
    u_externalFxTex: { value: fallbackFxTex as THREE.Texture },
  };

  // Architectural dark metallic LED Cabinet Bezel Frame (normalized 1x1 scaled per layout)
  const bezelMat = trackMat(new THREE.MeshStandardMaterial({ color: '#14171f', roughness: 0.46, metalness: 0.78 }));
  const ledCabinet = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 1, 0.14)), bezelMat);
  root.add(ledCabinet);

  const ledScreenMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: LED_VERTEX_SHADER,
      fragmentShader: LED_FRAGMENT_SHADER,
      uniforms: ledUniforms,
    })
  );
  const ledScreenMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1, 1)), ledScreenMat);
  root.add(ledScreenMesh);

  // Dark stage rear curtain skirt cleanly filling space below LED cabinet behind booth (z = -1.36)
  const lowerCurtainMat = trackMat(new THREE.MeshStandardMaterial({ color: '#090b10', roughness: 0.94 }));
  const lowerCurtain = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 0.90, 0.1)), lowerCurtainMat);
  lowerCurtain.position.set(0, 0.44, -1.36);
  root.add(lowerCurtain);

  // =====================================================================
  // LAYER 3 — REAR STAGE ELEMENTS (Overhead Industrial Truss, Festoon Cables & Bulbs, Volumetric Beams)
  // =====================================================================
  const trussMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#222a38', metalness: 0.80, roughness: 0.40 }),
      { shadowTintHex: '#0f1834', shadowTintStrength: 0.14, rimColorHex: '#60a5fa', rimStrength: 0.18 }
    )
  );
  const leftTrussCol = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.10, 2.78, 0.10)), trussMat);
  const rightTrussCol = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.10, 2.78, 0.10)), trussMat);
  const topTrussLower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.0, 0.07, 0.09)), trussMat);
  const topTrussUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.0, 0.07, 0.09)), trussMat);
  root.add(leftTrussCol, rightTrussCol, topTrussLower, topTrussUpper);

  // Batched diagonal industrial truss X-struts
  const strutCount = 12;
  const strutGeo = trackGeo(new THREE.BoxGeometry(0.025, 0.22, 0.025));
  const strutInst = new THREE.InstancedMesh(strutGeo, trussMat, strutCount);
  root.add(strutInst);

  // Overhead Festoon String Lights (catenary wire + warm golden bulbs + glow halos)
  const wireMat = trackMat(new THREE.MeshBasicMaterial({ color: '#171923' }));
  const bulbGeo = trackGeo(new THREE.SphereGeometry(0.036, 10, 8));
  const bulbMat = trackMat(new THREE.MeshBasicMaterial({ color: '#fef08a' }));
  const haloGeo = trackGeo(new THREE.SphereGeometry(0.078, 10, 8));
  const haloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );

  const bulbCount = 14;
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
  const haloInst = new THREE.InstancedMesh(haloGeo, haloMat, bulbCount);
  const dummy = new THREE.Object3D();
  root.add(bulbInst, haloInst);

  let festoonWireL: THREE.Mesh | null = null;
  let festoonWireR: THREE.Mesh | null = null;

  // Dynamic Volumetric Stage Light Beams + Spotlight Housing Cans
  const canGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.075, 0.14, 14));
  const spotCanL = new THREE.Mesh(canGeo, trussMat);
  const spotCanR = new THREE.Mesh(canGeo, trussMat);
  root.add(spotCanL, spotCanR);

  const coneGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.78, 3.0, 20, 1, true));
  const beamMatL = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX_SHADER,
      fragmentShader: BEAM_FRAGMENT_SHADER,
      uniforms: {
        u_color: { value: new THREE.Color('#38bdf8') },
        u_opacity: { value: options.tier === 'full' ? 0.30 : 0.22 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const beamMatR = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX_SHADER,
      fragmentShader: BEAM_FRAGMENT_SHADER,
      uniforms: {
        u_color: { value: new THREE.Color('#fbbf24') },
        u_opacity: { value: options.tier === 'full' ? 0.26 : 0.18 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );

  const beamLeft = new THREE.Mesh(coneGeo, beamMatL);
  const beamRight = new THREE.Mesh(coneGeo, beamMatR);
  root.add(beamLeft, beamRight);

  const applyLayoutGeometry = (isCompact: boolean) => {
    compactMode = isCompact;
    skylineWideGroup.visible = !isCompact;
    skylineCompactGroup.visible = isCompact;

    // LED Portal Dimensions & Aspect (keeps NAINA KI SUHAGRAAT comfortably below top HUD bar & festoons!)
    const screenW = isCompact ? 1.88 : 3.36;
    const screenH = isCompact ? 1.78 : 1.44;
    const screenY = isCompact ? 1.66 : 1.48;
    ledCabinet.scale.set(screenW + 0.16, screenH + 0.14, 1);
    ledCabinet.position.set(0, screenY, -1.42);
    ledScreenMesh.scale.set(screenW, screenH, 1);
    ledScreenMesh.position.set(0, screenY, -1.345);
    ledUniforms.u_aspect.value = screenW / screenH;

    // Industrial Truss Framing
    const colX = isCompact ? 1.04 : 1.80;
    const topY = isCompact ? 2.74 : 2.34;
    leftTrussCol.position.set(-colX, topY * 0.5, -1.18);
    rightTrussCol.position.set(colX, topY * 0.5, -1.18);
    topTrussLower.position.set(0, topY - 0.08, -1.18);
    topTrussUpper.position.set(0, topY + 0.06, -1.18);

    const strutSpan = isCompact ? 2.4 : 3.6;
    for (let i = 0; i < strutCount; i++) {
      const t = (i + 0.5) / strutCount - 0.5;
      dummy.position.set(t * strutSpan, topY - 0.01, -1.18);
      dummy.rotation.set(0, 0, i % 2 === 0 ? 0.58 : -0.58);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      strutInst.setMatrixAt(i, dummy.matrix);
    }
    strutInst.instanceMatrix.needsUpdate = true;

    // Overhead Festoon Drapes (cleanly above party title in both mobile & desktop views!)
    const fStart = isCompact ? 0.08 : 1.16;
    const fEnd = isCompact ? 1.24 : 2.34;
    const fBaseY = isCompact ? 2.78 : 2.34;
    const fSag = isCompact ? 0.15 : 0.18;
    const fZ = isCompact ? -0.96 : -0.98;
    const leftCurvePts: THREE.Vector3[] = [];
    const rightCurvePts: THREE.Vector3[] = [];

    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const xR = fStart + (fEnd - fStart) * t;
      const y = fBaseY - Math.sin(t * Math.PI) * fSag;
      const z = fZ + t * 0.24;
      rightCurvePts.push(new THREE.Vector3(xR, y, z));
      leftCurvePts.push(new THREE.Vector3(-xR, y, z));

      // Bulb + warm amber glow
      dummy.position.set(-xR, y - 0.032, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
      haloInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(xR, y - 0.032, z);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(7 + i, dummy.matrix);
      haloInst.setMatrixAt(7 + i, dummy.matrix);
    }
    bulbInst.instanceMatrix.needsUpdate = true;
    haloInst.instanceMatrix.needsUpdate = true;

    if (festoonWireL) root.remove(festoonWireL);
    if (festoonWireR) root.remove(festoonWireR);
    festoonWireL = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(leftCurvePts), 16, 0.008, 6, false)),
      wireMat
    );
    festoonWireR = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rightCurvePts), 16, 0.008, 6, false)),
      wireMat
    );
    root.add(festoonWireL, festoonWireR);

    // Spotlight Cans & Beams framing top corners of LED screen
    const beamX = isCompact ? 0.96 : 1.38;
    const beamY = isCompact ? 2.15 : 1.98;
    spotCanL.position.set(-beamX - 0.14, topY - 0.16, -0.92);
    spotCanL.rotation.z = -0.52;
    spotCanR.position.set(beamX + 0.14, topY - 0.16, -0.92);
    spotCanR.rotation.z = 0.52;
    beamLeft.position.set(-beamX, beamY, -0.82);
    beamRight.position.set(beamX, beamY, -0.82);
  };
  applyLayoutGeometry(compactMode);

  // =====================================================================
  // LAYER 7 — FOREGROUND STAGE SPARKS & ATMOSPHERIC PARTICLES (z = +0.44m..+0.90m)
  // =====================================================================
  const moteCount = options.tier === 'full' ? 28 : options.tier === 'lite' ? 12 : 0;
  const moteSeeds = Array.from({ length: moteCount }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    return {
      x: side * (0.44 + ((i * 0.25) % 0.95)),
      y: 0.62 + ((i * 0.31) % 1.45),
      z: 0.42 + ((i * 0.17) % 0.42),
      phase: i * 0.68,
      size: 0.0055 + (i % 3) * 0.0025,
    };
  });
  let moteInst: THREE.InstancedMesh | null = null;
  if (moteCount > 0) {
    const moteGeo = trackGeo(new THREE.SphereGeometry(1, 6, 5));
    const moteMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fcd34d',
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    moteInst = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    root.add(moteInst);
  }

  let lastPartyName = options.initialPartyName;

  return {
    group: root,
    setPartyName: (partyName: string) => {
      if (partyName === lastPartyName) return;
      lastPartyName = partyName;
      renderPartyOverlayCanvas(overlayCanvas, partyName, compactMode);
      overlayTex.needsUpdate = true;
    },
    setCompactLayout: (isCompact: boolean) => {
      if (isCompact === compactMode) return;
      applyLayoutGeometry(isCompact);
      renderPartyOverlayCanvas(overlayCanvas, lastPartyName, isCompact);
      overlayTex.needsUpdate = true;
    },
    setExternalFxCanvas: (fxCanvas: HTMLCanvasElement | null) => {
      if (!fxCanvas) {
        activeExternalFxCanvas = null;
        ledUniforms.u_useExternalFx.value = 0.0;
        return;
      }
      if (fxCanvas !== activeExternalFxCanvas) {
        externalFxTex?.dispose();
        externalFxTex = new THREE.CanvasTexture(fxCanvas);
        externalFxTex.colorSpace = THREE.SRGBColorSpace;
        disposables.push(externalFxTex);
        activeExternalFxCanvas = fxCanvas;
        ledUniforms.u_externalFxTex.value = externalFxTex;
      }
      ledUniforms.u_useExternalFx.value = 1.0;
    },
    update: ({ timeSec, beatPulse, energy, masterRms, isPlaying, isStill }) => {
      ledUniforms.u_time.value = isStill ? 1.2 : timeSec;
      ledUniforms.u_beat.value = isPlaying ? beatPulse : 0.15;
      ledUniforms.u_energy.value = energy;
      ledUniforms.u_rms.value = masterRms;
      ledUniforms.u_playing.value = isPlaying ? 1.0 : 0.0;

      if (activeExternalFxCanvas && externalFxTex) {
        externalFxTex.needsUpdate = true;
      }

      const sweep = isStill ? 0 : Math.sin(timeSec * (0.55 + energy * 0.45)) * 0.14;
      beamLeft.rotation.z = -0.44 + sweep;
      beamLeft.rotation.x = 0.22;
      beamRight.rotation.z = 0.44 - sweep;
      beamRight.rotation.x = 0.22;
      beamMatL.uniforms.u_opacity.value = (options.tier === 'full' ? 0.28 : 0.20) + (isPlaying ? beatPulse * 0.16 : 0);
      beamMatR.uniforms.u_opacity.value = (options.tier === 'full' ? 0.24 : 0.16) + (isPlaying ? beatPulse * 0.14 : 0);

      if (moteInst) {
        for (let i = 0; i < moteSeeds.length; i++) {
          const s = moteSeeds[i];
          const py = s.y + ((timeSec * 0.08 + s.phase) % 0.55);
          const px = s.x + Math.sin(timeSec * 0.9 + s.phase) * 0.06;
          dummy.position.set(px, py, s.z);
          dummy.scale.setScalar(s.size * (0.75 + 0.45 * Math.sin(timeSec * 2.4 + s.phase)));
          dummy.updateMatrix();
          moteInst.setMatrixAt(i, dummy.matrix);
        }
        moteInst.instanceMatrix.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
