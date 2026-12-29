import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyStylizedShaderLook } from './stylizedMaterial';
import type { StageEnvironmentRefs } from './stageEnvironmentBuilder';

export interface LayeredEnvironmentOptions {
  tier: 'full' | 'lite' | 'still';
  initialPartyName: string;
  initialCompact?: boolean;
}

const LED_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Layer 2: Physical 3D Cobalt LED Portal Shader
// Nested receding perspective frames (#020c3a -> #0c46e4 -> #38bdf8), fine LED diode matrix,
// diagonal tunnel perspective seams, seamless u_useExternalFx support, and crisp title/DHUN overlay.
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

    vec2 gridCount = vec2(floor(144.0 * max(0.85, u_aspect)), 136.0);
    vec2 cellId = floor(uv * gridCount);
    vec2 cellLocal = fract(uv * gridCount) - 0.5;
    float diodeMask = smoothstep(0.56, 0.14, max(abs(cellLocal.x), abs(cellLocal.y)));

    if (u_useExternalFx > 0.5) {
      col = texture2D(u_externalFxTex, uv).rgb;
      col *= (0.74 + 0.34 * diodeMask);
    } else {
      vec2 center = vec2(0.5, 0.45);
      vec2 p = uv - center;
      p.x *= u_aspect;

      // Receding rectangular perspective tunnel (#020c3a -> #0c46e4 -> #38bdf8)
      vec2 boxSpace = vec2(abs(p.x) / max(0.75, u_aspect * 0.62), abs(p.y) / 0.55);
      float cheb = max(boxSpace.x, boxSpace.y);
      float depth = 0.34 / (cheb + 0.055);
      float scroll = u_time * (0.38 + 0.78 * u_energy * u_playing);

      float ribWave = 0.5 + 0.5 * sin(depth * 5.8 - scroll * 2.8);
      float crispFrame = pow(ribWave, 3.8);
      float midFrame = pow(ribWave, 1.65);

      // Subtle diagonal architectural corridor lines meeting toward vanishing point
      float cornerDelta = abs(boxSpace.x - boxSpace.y);
      float cornerSeam = smoothstep(0.032, 0.004, cornerDelta) * smoothstep(0.04, 0.22, cheb);

      float twinkle = hash21(cellId + floor(u_time * (3.0 + u_beat * 3.2) * u_playing)) * 0.12;
      float coreDist = length(p * vec2(0.88, 1.0));
      float coreGlow = exp(-coreDist * (2.6 - u_beat * 0.55)) * (0.88 + u_beat * 0.48);

      vec3 deepCobalt = vec3(0.0078, 0.047, 0.227);   // #020c3a
      vec3 royalBlue = vec3(0.047, 0.275, 0.894);     // #0c46e4
      vec3 skyCyan = vec3(0.220, 0.741, 0.973);       // #38bdf8

      col = deepCobalt;
      col += royalBlue * (midFrame * (0.52 + u_energy * 0.38 + u_rms * 0.20));
      col += skyCyan * (crispFrame * (0.44 + u_beat * 0.46));
      col += skyCyan * cornerSeam * (0.28 + u_beat * 0.22);
      col += mix(royalBlue, skyCyan, 0.65) * coreGlow * 0.78;
      col *= (0.58 + 0.50 * diodeMask) * (0.94 + twinkle);

      // Fine physical cabinet seam & horizontal scanline depth
      float scan = 0.91 + 0.09 * sin(uv.y * 272.0);
      col *= scan;
    }

    // Party Title & Monumental Translucent DHUN Composite
    vec4 txt = texture2D(u_textOverlayTex, uv);
    col = mix(col, txt.rgb, txt.a);
    col += txt.rgb * txt.a * (0.14 + u_beat * 0.11);

    // Subtle recessed cabinet border vignette
    vec2 vig = abs(uv - 0.5) * 2.0;
    float cornerDark = 1.0 - smoothstep(0.64, 1.06, length(vig * vec2(0.92, 1.0))) * 0.48;
    col *= cornerDark;

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Smooth Fresnel Volumetric Light Cone Shader (zero hard geometric edges)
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
    float edgeFade = pow(abs(dot(normalize(vNormalView), normalize(vViewDir))), 1.85);
    float verticalFade = smoothstep(0.0, 0.36, vUv.y) * smoothstep(1.0, 0.06, vUv.y);
    float a = edgeFade * verticalFade * u_opacity;
    gl_FragColor = vec4(u_color, a);
  }
`;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function renderPartyOverlayCanvas(
  canvas: HTMLCanvasElement,
  partyName: string,
  isCompact = false
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const clean = (partyName || 'DHUN LIVE PARTY').trim().toUpperCase() || 'DHUN LIVE PARTY';

  // Monumental Translucent DHUN Backdrop behind DJ torso/head
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = isCompact
    ? '900 286px Impact, "Arial Black", sans-serif'
    : '900 248px Impact, "Arial Black", sans-serif';
  ctx.fillStyle = isCompact ? 'rgba(226, 244, 255, 0.44)' : 'rgba(214, 238, 255, 0.35)';
  ctx.shadowColor = 'rgba(56, 189, 248, 0.62)';
  ctx.shadowBlur = 28;
  ctx.fillText('DHUN', w * 0.5, isCompact ? h * 0.145 : h * 0.168);

  // Fine horizontal LED scanline texture over translucent DHUN lettering
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
  for (let y = 0; y < h; y += 6) {
    ctx.fillRect(0, y, w, 2);
  }
  ctx.restore();

  // Crisp Dynamic Party Title cleanly inside top corridor (strictly below truss & festoons)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let fontSize = isCompact ? 80 : 68;
  ctx.font = `900 ${fontSize}px Impact, "Arial Narrow", "Arial Black", sans-serif`;
  while (ctx.measureText(clean).width > w * 0.86 && fontSize > 30) {
    fontSize -= 4;
    ctx.font = `900 ${fontSize}px Impact, "Arial Narrow", "Arial Black", sans-serif`;
  }
  const titleY = isCompact ? h * 0.048 : h * 0.045;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(2, 12, 58, 0.85)';
  ctx.strokeText(clean, w * 0.5, titleY);
  ctx.shadowColor = 'rgba(56, 189, 248, 0.90)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(248, 250, 252, 0.98)';
  ctx.fillText(clean, w * 0.5, titleY);
  ctx.restore();
}

function paintTwilightSkyTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  const rand = mulberry32(882026);

  // Rich plum-indigo zenith -> magenta-violet -> sunset-amber horizon -> deep twilight base
  const sg = ctx.createLinearGradient(0, 0, 0, 512);
  sg.addColorStop(0.0, '#070b20');
  sg.addColorStop(0.22, '#141740');
  sg.addColorStop(0.45, '#3a1b4f');
  sg.addColorStop(0.64, '#7d2f46');
  sg.addColorStop(0.76, '#cc5f34');
  sg.addColorStop(0.87, '#4c222d');
  sg.addColorStop(1.0, '#0c0814');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, 512, 512);

  // Painterly dusk cloud wisps (SkillDB stylized brushwork)
  for (let i = 0; i < 18; i++) {
    const cx = rand() * 512;
    const cy = 180 + rand() * 210;
    const rx = 58 + rand() * 110;
    const ry = 8 + rand() * 18;
    const warm = cy > 300;
    const cg = ctx.createRadialGradient(cx, cy, 2, cx, cy, rx);
    cg.addColorStop(0, warm ? 'rgba(251, 146, 60, 0.16)' : 'rgba(91, 43, 108, 0.22)');
    cg.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Subtle zenith stars
  for (let i = 0; i < 34; i++) {
    const sx = rand() * 512;
    const sy = rand() * 155;
    const r = 0.6 + rand() * 1.1;
    ctx.fillStyle = `rgba(226, 232, 240, ${(0.22 + rand() * 0.48).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintFarIndianSkylineTextures(): {
  albedo: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 384;
  const [albedoC, aCtx] = makeCanvas(w, h);
  const [emissiveC, eCtx] = makeCanvas(w, h);
  const rand = mulberry32(41902);

  aCtx.clearRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // Build 18 varied Indian terrace blocks across horizon
  let cursorX = 0;
  while (cursorX < w) {
    const bw = 42 + Math.floor(rand() * 54);
    const bh = 95 + Math.floor(rand() * 155);
    const bx = cursorX;
    const by = h - bh;

    const grad = aCtx.createLinearGradient(0, by, 0, h);
    grad.addColorStop(0, '#271935');
    grad.addColorStop(0.55, '#191326');
    grad.addColorStop(1, '#0e0a16');
    aCtx.fillStyle = grad;
    aCtx.fillRect(bx, by, bw + 2, bh);

    // Stepped parapet rim + warm sunset lip
    aCtx.fillStyle = '#362141';
    aCtx.fillRect(bx - 2, by - 5, bw + 6, 7);
    aCtx.fillStyle = 'rgba(251, 146, 60, 0.36)';
    aCtx.fillRect(bx - 2, by - 5, bw + 6, 2);

    // Occasional distant rooftop stairwell shed or overhead water tank on stilts
    if (rand() > 0.35) {
      const tw = 16 + Math.floor(rand() * 14);
      const th = 14 + Math.floor(rand() * 14);
      const tx = bx + 6 + Math.floor(rand() * Math.max(4, bw - tw - 10));
      aCtx.fillStyle = '#1f152c';
      aCtx.fillRect(tx + 2, by - th - 5, 3, th);
      aCtx.fillRect(tx + tw - 5, by - th - 5, 3, th);
      aCtx.fillRect(tx, by - th - 14, tw, 11);
      aCtx.fillStyle = 'rgba(249, 115, 22, 0.32)';
      aCtx.fillRect(tx, by - th - 14, tw, 2);
    }

    // Antenna mast
    if (rand() > 0.58) {
      const ax = bx + Math.floor(bw * (0.25 + rand() * 0.5));
      aCtx.strokeStyle = '#2d1e3d';
      aCtx.lineWidth = 2;
      aCtx.beginPath();
      aCtx.moveTo(ax, by - 5);
      aCtx.lineTo(ax, by - 32);
      aCtx.moveTo(ax - 7, by - 24);
      aCtx.lineTo(ax + 7, by - 22);
      aCtx.stroke();
    }

    // Warm distant lit apartment window clusters (subtle cozy dusk accents)
    const cols = Math.max(1, Math.floor((bw - 14) / 14));
    const rows = Math.max(1, Math.floor((bh - 34) / 22));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() > 0.28) continue;
        const wx = bx + 8 + c * 14;
        const wy = by + 16 + r * 22;
        const warmColor = rand() > 0.45 ? '#d97706' : '#b45309';
        aCtx.fillStyle = warmColor;
        aCtx.fillRect(wx, wy, 4, 6);
        eCtx.fillStyle = warmColor;
        eCtx.fillRect(wx, wy, 4, 6);
      }
    }

    cursorX += bw - 3;
  }

  const albedo = new THREE.CanvasTexture(albedoC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.needsUpdate = true;

  const emissive = new THREE.CanvasTexture(emissiveC);
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.needsUpdate = true;

  return { albedo, emissive };
}

function buildNormalTextureFromHeightMap(
  heightData: Float32Array,
  w: number,
  h: number,
  strength: number
): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const dx = (heightData[y * w + xp] - heightData[y * w + xm]) * strength;
      const dy = (heightData[yp * w + x] - heightData[ym * w + x]) * strength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * w + x) * 4;
      img.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintMidgroundRooftopWingTextures(side: 'left' | 'right'): {
  albedo: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const [albedoC, aCtx] = makeCanvas(w, h);
  const [emissiveC, eCtx] = makeCanvas(w, h);
  const [heightC, hCtx] = makeCanvas(w, h);

  aCtx.clearRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#000000';
  hCtx.fillRect(0, 0, w, h);

  // Paint in canonical "left wing extending inward toward right" orientation, or mirror cleanly for right
  const drawInward = (ctx: CanvasRenderingContext2D, fn: () => void) => {
    ctx.save();
    if (side === 'right') {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    fn();
    ctx.restore();
  };

  // 1. Main Stepped Indian Terrace Building Silhouette + Parapets + Pergola + Water Tank
  drawInward(aCtx, () => {
    const bodyGrad = aCtx.createLinearGradient(0, 120, 0, h);
    bodyGrad.addColorStop(0, '#2d1c38');
    bodyGrad.addColorStop(0.5, '#1d1429');
    bodyGrad.addColorStop(1, '#0e0916');

    // Outer taller apartment wing (x: 0..240, y: 175..512)
    aCtx.fillStyle = bodyGrad;
    aCtx.fillRect(0, 175, 240, 337);

    // Lower stepped terrace annex toward center stage (x: 225..445, y: 270..512)
    aCtx.fillRect(225, 270, 220, 242);

    // Architectural concrete coping & stepped parapets
    aCtx.fillStyle = '#382242';
    aCtx.fillRect(0, 165, 248, 13);
    aCtx.fillRect(225, 260, 228, 12);

    // Parapet railing / jaali balusters atop lower terrace (x: 245..440, y: 232..260)
    aCtx.fillStyle = '#2b1a36';
    aCtx.fillRect(240, 232, 206, 6);
    for (let rx = 250; rx <= 434; rx += 20) {
      aCtx.fillRect(rx, 238, 6, 22);
    }

    // Rooftop Pergola Frame on upper terrace (x: 20..215, y: 108..165)
    aCtx.fillStyle = '#261731';
    aCtx.fillRect(26, 114, 9, 52);
    aCtx.fillRect(112, 114, 9, 52);
    aCtx.fillRect(198, 114, 9, 52);
    aCtx.fillRect(14, 108, 212, 9);
    for (let px = 22; px <= 212; px += 24) {
      aCtx.fillRect(px, 101, 10, 8);
    }

    // Iconic Indian Overhead Water Tank Tower (stilts + ribbed Sintex-style tank)
    if (side === 'left') {
      // Concrete stilt water tank on far edge
      aCtx.fillStyle = '#21152c';
      aCtx.fillRect(46, 56, 7, 52);
      aCtx.fillRect(104, 56, 7, 52);
      aCtx.fillRect(42, 78, 72, 6);
      aCtx.fillStyle = '#2f1f3c';
      aCtx.fillRect(36, 26, 84, 34);
      aCtx.fillRect(44, 19, 68, 8);
      // Ribbed cylindrical water tank beside it
      aCtx.fillStyle = '#1b1428';
      aCtx.fillRect(138, 64, 42, 44);
      aCtx.fillStyle = '#2b1e3a';
      for (let ry = 70; ry < 104; ry += 8) {
        aCtx.fillRect(137, ry, 44, 2);
      }
      aCtx.fillRect(146, 59, 26, 6);
    } else {
      // Twin ribbed water tanks + mumty room + rooftop antenna
      aCtx.fillStyle = '#241730';
      aCtx.fillRect(34, 62, 68, 46);
      aCtx.fillStyle = '#1a1226';
      aCtx.fillRect(122, 56, 44, 52);
      aCtx.fillRect(174, 60, 40, 48);
      aCtx.fillStyle = '#332242';
      for (let ry = 64; ry < 104; ry += 9) {
        aCtx.fillRect(121, ry, 46, 2);
        aCtx.fillRect(173, ry, 42, 2);
      }
      // Slender TV/dish antenna
      aCtx.strokeStyle = '#2e1e3d';
      aCtx.lineWidth = 3;
      aCtx.beginPath();
      aCtx.moveTo(64, 62);
      aCtx.lineTo(64, 16);
      aCtx.moveTo(46, 30);
      aCtx.lineTo(82, 26);
      aCtx.stroke();
    }

    // Crisp Dark Ink Contour + Warm Sunset Rim Highlights along top/inward architectural edges
    aCtx.strokeStyle = 'rgba(10, 7, 18, 0.92)';
    aCtx.lineWidth = 3;
    aCtx.strokeRect(1, 165, 246, 347);
    aCtx.strokeRect(225, 260, 228, 252);

    // Warm sunset amber edge glow along terrace coping & pergola top
    aCtx.fillStyle = 'rgba(251, 146, 60, 0.58)';
    aCtx.fillRect(14, 101, 212, 3);
    aCtx.fillRect(0, 165, 248, 3);
    aCtx.fillRect(240, 232, 206, 2.5);
    aCtx.fillRect(225, 260, 228, 3);

    // Subtle cool cobalt bounce along lower stage-facing edge
    const stageRim = aCtx.createLinearGradient(410, 260, 455, 260);
    stageRim.addColorStop(0, 'rgba(56, 189, 248, 0)');
    stageRim.addColorStop(1, 'rgba(56, 189, 248, 0.36)');
    aCtx.fillStyle = stageRim;
    aCtx.fillRect(410, 260, 44, 252);
  });

  // 2. Warm Glowing Terrace Window Clusters + Pergola String Bulbs (Albedo + Emissive)
  const paintLights = (ctx: CanvasRenderingContext2D, isEmissive: boolean) => {
    drawInward(ctx, () => {
      // Pergola hanging fairy-light bulbs
      for (let i = 0; i < 6; i++) {
        const bx = 36 + i * 33;
        const by = 123 + Math.sin((i / 5) * Math.PI) * 9;
        const glow = ctx.createRadialGradient(bx, by, 1, bx, by, isEmissive ? 13 : 9);
        glow.addColorStop(0, '#fef08a');
        glow.addColorStop(0.4, 'rgba(251, 191, 36, 0.72)');
        glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(bx, by, isEmissive ? 13 : 9, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle warm evening apartment windows (recessed size & warm dusk amber so focus stays on DJ & LED portal)
      const windows: Array<[number, number, number, number, string]> = [
        [44, 214, 15, 21, '#b45309'],
        [156, 214, 16, 22, '#d97706'],
        [44, 286, 14, 20, '#9a3412'],
        [278, 304, 15, 22, '#b45309'],
        [378, 310, 18, 28, '#d97706'],
        [326, 376, 14, 20, '#9a3412'],
      ];
      windows.forEach(([wx, wy, ww, wh, col]) => {
        ctx.fillStyle = isEmissive ? col : '#451a03';
        ctx.fillRect(wx, wy, ww, wh);
        ctx.fillStyle = '#140c1c';
        ctx.fillRect(wx + ww * 0.46, wy, 2, wh);
        ctx.fillRect(wx, wy + wh * 0.48, ww, 2);
      });

      // Soft warm terrace edge glow strips in emissive
      if (isEmissive) {
        ctx.fillStyle = 'rgba(251, 146, 60, 0.35)';
        ctx.fillRect(0, 165, 248, 3);
        ctx.fillRect(225, 260, 228, 3);
      }
    });
  };

  paintLights(aCtx, false);
  paintLights(eCtx, true);

  // 3. Height field for crisp architectural normal map
  drawInward(hCtx, () => {
    hCtx.fillStyle = '#606060';
    hCtx.fillRect(0, 175, 240, 337);
    hCtx.fillStyle = '#787878';
    hCtx.fillRect(225, 270, 220, 242);
    hCtx.fillStyle = '#d0d0d0';
    hCtx.fillRect(0, 165, 248, 13);
    hCtx.fillRect(225, 260, 228, 12);
    hCtx.fillRect(14, 108, 212, 9);
    // Subtle masonry courses
    hCtx.fillStyle = '#4f4f4f';
    for (let y = 185; y < 512; y += 18) {
      hCtx.fillRect(0, y, 445, 2);
    }
  });

  const hPixels = hCtx.getImageData(0, 0, w, h).data;
  const heights = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    heights[i] = hPixels[i * 4] / 255;
  }

  const albedo = new THREE.CanvasTexture(albedoC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.needsUpdate = true;

  const emissive = new THREE.CanvasTexture(emissiveC);
  emissive.colorSpace = THREE.SRGBColorSpace;
  emissive.needsUpdate = true;

  const normal = buildNormalTextureFromHeightMap(heights, w, h, 2.2);

  return { albedo, emissive, normal };
}

function drawCrowdPerson(
  ctx: CanvasRenderingContext2D,
  opts: {
    cx: number;
    shoulderY: number;
    headR: number;
    shoulderW: number;
    bodyFill: string | CanvasGradient;
    rimLeft: string;
    rimRight: string;
    leftArmAngle: number;
    rightArmAngle: number;
    openLeftHand?: boolean;
    openRightHand?: boolean;
    hairStyle: 'wavy' | 'bun' | 'short' | 'parted';
  }
): void {
  const {
    cx,
    shoulderY,
    headR,
    shoulderW,
    bodyFill,
    rimLeft,
    rimRight,
    leftArmAngle,
    rightArmAngle,
    openLeftHand,
    openRightHand,
    hairStyle,
  } = opts;

  const drawLimbsAndBody = (offsetX: number, offsetY: number, fillStyle: string | CanvasGradient) => {
    ctx.save();
    ctx.fillStyle = fillStyle;

    // Torso / shoulders (organic curved kurta/shirt silhouette)
    ctx.beginPath();
    ctx.moveTo(cx - shoulderW * 0.56 + offsetX, 512);
    ctx.quadraticCurveTo(
      cx - shoulderW * 0.58 + offsetX,
      shoulderY + 22 + offsetY,
      cx - shoulderW * 0.48 + offsetX,
      shoulderY + offsetY
    );
    ctx.quadraticCurveTo(cx + offsetX, shoulderY - 18 + offsetY, cx + shoulderW * 0.48 + offsetX, shoulderY + offsetY);
    ctx.quadraticCurveTo(
      cx + shoulderW * 0.58 + offsetX,
      shoulderY + 22 + offsetY,
      cx + shoulderW * 0.56 + offsetX,
      512
    );
    ctx.closePath();
    ctx.fill();

    // Neck
    ctx.beginPath();
    ctx.rect(cx - headR * 0.34 + offsetX, shoulderY - headR * 0.95 + offsetY, headR * 0.68, headR * 1.1);
    ctx.fill();

    // Head + Ears
    const headY = shoulderY - headR * 1.55 + offsetY;
    ctx.beginPath();
    ctx.ellipse(cx + offsetX, headY, headR * 0.88, headR * 1.04, 0, 0, Math.PI * 2);
    ctx.fill();

    // Hair silhouettes
    ctx.beginPath();
    if (hairStyle === 'bun') {
      ctx.arc(cx + offsetX, headY - headR * 0.28, headR * 0.96, Math.PI, Math.PI * 2);
      ctx.arc(cx - headR * 0.42 + offsetX, headY - headR * 1.12, headR * 0.42, 0, Math.PI * 2);
    } else if (hairStyle === 'wavy') {
      ctx.ellipse(cx + offsetX, headY - headR * 0.1, headR * 1.08, headR * 1.25, 0, Math.PI * 0.75, Math.PI * 2.25);
    } else if (hairStyle === 'parted') {
      ctx.ellipse(cx + headR * 0.08 + offsetX, headY - headR * 0.42, headR * 1.02, headR * 0.78, -0.14, 0, Math.PI * 2);
    } else {
      ctx.ellipse(cx + offsetX, headY - headR * 0.38, headR * 0.96, headR * 0.74, 0, 0, Math.PI * 2);
    }
    ctx.fill();

    // Helper for organic cheering arms + splayed open 5-finger hands
    const drawArm = (sideSign: -1 | 1, angle: number, openHand?: boolean) => {
      const sx = cx + sideSign * shoulderW * 0.44 + offsetX;
      const sy = shoulderY + 6 + offsetY;
      const elbowX = sx + Math.sin(angle) * 54 * sideSign;
      const elbowY = sy - Math.cos(angle) * 52;
      const wristX = elbowX + Math.sin(angle * 0.7) * 42 * sideSign;
      const wristY = elbowY - Math.cos(angle * 0.7) * 56;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = fillStyle;
      ctx.lineWidth = headR * 0.56;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(elbowX, elbowY, wristX, wristY);
      ctx.stroke();

      // Palm
      ctx.beginPath();
      ctx.ellipse(wristX, wristY - 6, headR * 0.28, headR * 0.34, angle * 0.25 * sideSign, 0, Math.PI * 2);
      ctx.fill();

      if (openHand) {
        // 5 readable fingers fanned in joyful celebration
        ctx.lineWidth = Math.max(3, headR * 0.13);
        const fingerAngles = [-0.62, -0.28, 0.0, 0.28, 0.58];
        const fingerLengths = [11, 16, 18, 16, 13];
        fingerAngles.forEach((fa, idx) => {
          const a = angle * 0.35 * sideSign + fa;
          const len = fingerLengths[idx] * (headR / 26);
          ctx.beginPath();
          ctx.moveTo(wristX + Math.sin(fa) * 4, wristY - 8);
          ctx.lineTo(wristX + Math.sin(a) * len, wristY - 8 - Math.cos(a) * len);
          ctx.stroke();
        });
      }
    };

    drawArm(-1, leftArmAngle, openLeftHand);
    drawArm(1, rightArmAngle, openRightHand);
    ctx.restore();
  };

  // Subtle dual-color rim outlines (amber on outer/sunset side, cobalt on LED/stage side)
  drawLimbsAndBody(-3.2, -1.2, rimLeft);
  drawLimbsAndBody(3.2, -1.2, rimRight);
  drawLimbsAndBody(0, 0, bodyFill);
}

function paintCrowdSilhouetteTexture(side: 'left' | 'right'): THREE.CanvasTexture {
  const w = 640;
  const h = 512;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  const stageSideIsRight = side === 'left';
  const rimOuter = 'rgba(251, 146, 60, 0.58)'; // Warm sunset/spotlight amber
  const rimStage = 'rgba(56, 189, 248, 0.52)'; // Electric cobalt LED glow
  const rimLeft = stageSideIsRight ? rimOuter : rimStage;
  const rimRight = stageSideIsRight ? rimStage : rimOuter;

  const backGrad = ctx.createLinearGradient(0, 140, 0, h);
  backGrad.addColorStop(0, '#1e152c');
  backGrad.addColorStop(1, '#0b0813');

  const frontGrad = ctx.createLinearGradient(0, 140, 0, h);
  frontGrad.addColorStop(0, '#140f20');
  frontGrad.addColorStop(1, '#07050c');

  // 2 rear silhouettes + 3 foreground silhouettes per wing, asymmetrically composed
  if (side === 'left') {
    drawCrowdPerson(ctx, {
      cx: 135,
      shoulderY: 295,
      headR: 28,
      shoulderW: 112,
      bodyFill: backGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.48,
      rightArmAngle: 0.25,
      openLeftHand: true,
      hairStyle: 'wavy',
    });
    drawCrowdPerson(ctx, {
      cx: 390,
      shoulderY: 306,
      headR: 26,
      shoulderW: 104,
      bodyFill: backGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.30,
      rightArmAngle: 0.52,
      openRightHand: true,
      hairStyle: 'parted',
    });
    drawCrowdPerson(ctx, {
      cx: 255,
      shoulderY: 325,
      headR: 31,
      shoulderW: 124,
      bodyFill: frontGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.36,
      rightArmAngle: 0.44,
      openLeftHand: true,
      openRightHand: true,
      hairStyle: 'bun',
    });
    drawCrowdPerson(ctx, {
      cx: 505,
      shoulderY: 342,
      headR: 29,
      shoulderW: 114,
      bodyFill: frontGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.22,
      rightArmAngle: 0.54,
      openRightHand: true,
      hairStyle: 'short',
    });
  } else {
    drawCrowdPerson(ctx, {
      cx: 245,
      shoulderY: 304,
      headR: 26,
      shoulderW: 106,
      bodyFill: backGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.50,
      rightArmAngle: 0.28,
      openLeftHand: true,
      hairStyle: 'short',
    });
    drawCrowdPerson(ctx, {
      cx: 495,
      shoulderY: 292,
      headR: 28,
      shoulderW: 112,
      bodyFill: backGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.25,
      rightArmAngle: 0.46,
      openRightHand: true,
      hairStyle: 'wavy',
    });
    drawCrowdPerson(ctx, {
      cx: 130,
      shoulderY: 340,
      headR: 29,
      shoulderW: 114,
      bodyFill: frontGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.52,
      rightArmAngle: 0.24,
      openLeftHand: true,
      hairStyle: 'parted',
    });
    drawCrowdPerson(ctx, {
      cx: 382,
      shoulderY: 324,
      headR: 31,
      shoulderW: 124,
      bodyFill: frontGrad,
      rimLeft,
      rimRight,
      leftArmAngle: 0.42,
      rightArmAngle: 0.34,
      openLeftHand: true,
      openRightHand: true,
      hairStyle: 'bun',
    });
  }

  // Softly fade base into stage darkness so crowd planes blend seamlessly
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const fade = ctx.createLinearGradient(0, h * 0.78, 0, h);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,0.85)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, h * 0.78, w, h * 0.22);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paintLowerHazeTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.clearRect(0, 0, 512, 256);

  // Warm amber atmospheric glow strictly at bottom-left & bottom-right outer corners (zero center face obstruction)
  const drawCornerGlow = (cx: number, cy: number, r: number, innerCol: string) => {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, innerCol);
    g.addColorStop(0.55, 'rgba(245, 158, 11, 0.08)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
  };

  drawCornerGlow(42, 224, 195, 'rgba(251, 146, 60, 0.24)');
  drawCornerGlow(470, 224, 195, 'rgba(251, 146, 60, 0.24)');

  // Gentle warm lower floor mist well below waist/console height
  const bottomMist = ctx.createLinearGradient(0, 175, 0, 256);
  bottomMist.addColorStop(0, 'rgba(251, 146, 60, 0)');
  bottomMist.addColorStop(1, 'rgba(245, 158, 11, 0.14)');
  ctx.fillStyle = bottomMist;
  ctx.fillRect(0, 175, 512, 81);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildMergedTubeGeometry(curves: THREE.CatmullRomCurve3[], radius: number): THREE.BufferGeometry {
  const parts = curves.map((curve) => new THREE.TubeGeometry(curve, 14, radius, 6, false));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) {
    return new THREE.BufferGeometry();
  }
  return merged;
}

/**
 * Builds the complete stylized 7-layer 3D DJ stage environment kit matching DHUN's
 * illustrated Bollywood twilight rooftop concert aesthetic (both 16:9 desktop & 9:16 mobile).
 */
export function buildLayeredEnvironmentKit(
  options: LayeredEnvironmentOptions
): StageEnvironmentRefs {
  const disposables: Array<{ dispose: () => void }> = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposables.push(t);
    return t;
  };

  const root = new THREE.Group();
  root.name = 'LayeredEnvironmentKit';

  // =====================================================================
  // LAYER 1 — TWILIGHT DUSK SKY & ARCHITECTURAL INDIAN ROOFTOPS
  // =====================================================================
  const skyTex = trackTex(paintTwilightSkyTexture());
  const skyPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(16.0, 9.6)),
    trackMat(new THREE.MeshBasicMaterial({ map: skyTex, depthWrite: false }))
  );
  skyPlane.position.set(0, 2.05, -3.45);
  root.add(skyPlane);

  // Far rooftop skyline horizon (multi-tier apartments, water tanks, warm window clusters)
  const farSkylineMaps = paintFarIndianSkylineTextures();
  trackTex(farSkylineMaps.albedo);
  trackTex(farSkylineMaps.emissive);
  const farRooftopMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: farSkylineMaps.albedo,
        emissive: '#ffffff',
        emissiveMap: farSkylineMaps.emissive,
        emissiveIntensity: 0.92,
        transparent: true,
        alphaTest: 0.08,
        roughness: 0.9,
        metalness: 0.04,
      }),
      { shadowTintHex: '#0d0c24', shadowTintStrength: 0.18, rimColorHex: '#fb923c', rimStrength: 0.14 }
    )
  );
  const farRooftopMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(8.2, 3.0)), farRooftopMat);
  farRooftopMesh.position.set(0, 1.32, -2.72);
  root.add(farRooftopMesh);

  // Midground left & right Indian terrace wings (parapets, water tanks, pergola, glowing windows)
  const leftRoofMaps = paintMidgroundRooftopWingTextures('left');
  const rightRoofMaps = paintMidgroundRooftopWingTextures('right');
  [
    leftRoofMaps.albedo,
    leftRoofMaps.emissive,
    leftRoofMaps.normal,
    rightRoofMaps.albedo,
    rightRoofMaps.emissive,
    rightRoofMaps.normal,
  ].forEach(trackTex);

  const buildRooftopWingMat = (maps: {
    albedo: THREE.CanvasTexture;
    emissive: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
  }) =>
    trackMat(
      applyStylizedShaderLook(
        new THREE.MeshStandardMaterial({
          map: maps.albedo,
          emissive: '#ffffff',
          emissiveMap: maps.emissive,
          emissiveIntensity: 0.95,
          normalMap: maps.normal,
          normalScale: new THREE.Vector2(0.75, 0.75),
          transparent: true,
          alphaTest: 0.06,
          roughness: 0.86,
          metalness: 0.06,
        }),
        { shadowTintHex: '#0f0d28', shadowTintStrength: 0.2, rimColorHex: '#fb923c', rimStrength: 0.18 }
      )
    );

  const rooftopLeftMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.1, 2.25)),
    buildRooftopWingMat(leftRoofMaps)
  );
  const rooftopRightMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.1, 2.25)),
    buildRooftopWingMat(rightRoofMaps)
  );
  root.add(rooftopLeftMesh, rooftopRightMesh);

  // =====================================================================
  // LAYER 2 — COBALT LED PORTAL (Nested Perspective Squares + Matrix + FX + Overlay)
  // =====================================================================
  let compactMode = Boolean(options.initialCompact);
  const overlayCanvas = document.createElement('canvas');
  overlayCanvas.width = 1024;
  overlayCanvas.height = 768;
  renderPartyOverlayCanvas(overlayCanvas, options.initialPartyName, compactMode);
  const overlayTex = trackTex(new THREE.CanvasTexture(overlayCanvas));
  overlayTex.colorSpace = THREE.SRGBColorSpace;
  overlayTex.needsUpdate = true;

  const fallbackFxCanvas = document.createElement('canvas');
  fallbackFxCanvas.width = 2;
  fallbackFxCanvas.height = 2;
  const fallbackFxTex = trackTex(new THREE.CanvasTexture(fallbackFxCanvas));

  let activeExternalFxCanvas: HTMLCanvasElement | null = null;
  let externalFxTex: THREE.CanvasTexture | null = null;

  const ledUniforms = {
    u_time: { value: 0 },
    u_beat: { value: 0.25 },
    u_energy: { value: 0.45 },
    u_rms: { value: 0.35 },
    u_playing: { value: 0.0 },
    u_aspect: { value: compactMode ? 1.06 : 2.38 },
    u_useExternalFx: { value: 0.0 },
    u_textOverlayTex: { value: overlayTex },
    u_externalFxTex: { value: fallbackFxTex as THREE.Texture },
  };

  const bezelMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#141722', roughness: 0.44, metalness: 0.78 }),
      { shadowTintHex: '#0a1026', shadowTintStrength: 0.16, rimColorHex: '#38bdf8', rimStrength: 0.14 }
    )
  );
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

  const lowerCurtainMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#090b12', roughness: 0.94, metalness: 0.04 })
  );
  const lowerCurtain = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 0.92, 0.12)), lowerCurtainMat);
  lowerCurtain.position.set(0, 0.44, -1.42);
  root.add(lowerCurtain);

  // =====================================================================
  // LAYER 3 — OVERHEAD TRUSS, DOUBLE FESTOONS, CROWD SILHOUETTES & SPOTLIGHTS
  // =====================================================================
  const trussMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#242c3c', metalness: 0.8, roughness: 0.38 }),
      { shadowTintHex: '#0f1834', shadowTintStrength: 0.16, rimColorHex: '#60a5fa', rimStrength: 0.2 }
    )
  );

  // Industrial dual-chord truss + left/right columns + 22 batched diagonal X-bracing struts
  const leftTrussCol = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 2.86, 0.1)), trussMat);
  const rightTrussCol = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 2.86, 0.1)), trussMat);
  const topTrussLower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 0.055, 0.085)), trussMat);
  const topTrussUpper = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1, 0.055, 0.085)), trussMat);
  root.add(leftTrussCol, rightTrussCol, topTrussLower, topTrussUpper);

  const topStrutCount = 14;
  const sideStrutPairs = 4; // 4 per side = 8
  const strutCount = topStrutCount + sideStrutPairs * 2;
  const strutGeo = trackGeo(new THREE.BoxGeometry(0.022, 0.19, 0.022));
  const strutInst = new THREE.InstancedMesh(strutGeo, trussMat, strutCount);
  root.add(strutInst);

  // Double catenary festoon cables + warm amber bulbs + soft additive halos
  const wireMat = trackMat(new THREE.MeshBasicMaterial({ color: '#151822' }));
  const bulbGeo = trackGeo(new THREE.SphereGeometry(0.032, 10, 8));
  const bulbMat = trackMat(new THREE.MeshBasicMaterial({ color: '#fef08a' }));
  const haloGeo = trackGeo(new THREE.SphereGeometry(0.072, 10, 8));
  const haloMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );

  const bulbCount = 24;
  const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbCount);
  const haloInst = new THREE.InstancedMesh(haloGeo, haloMat, bulbCount);
  root.add(bulbInst, haloInst);

  let festoonCablePrimary: THREE.Mesh | null = null;
  let festoonCableSecondary: THREE.Mesh | null = null;

  // Silhouetted Cheering/Swaying Indian Party Crowd (left & right midground flanking booth)
  const leftCrowdTex = trackTex(paintCrowdSilhouetteTexture('left'));
  const rightCrowdTex = trackTex(paintCrowdSilhouetteTexture('right'));
  const crowdGeo = trackGeo(new THREE.PlaneGeometry(1.45, 1.2));

  const buildCrowdMat = (tex: THREE.CanvasTexture) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissive: '#ffffff',
        emissiveMap: tex,
        emissiveIntensity: 0.42,
        transparent: true,
        alphaTest: 0.02,
        depthWrite: false,
        roughness: 0.88,
        metalness: 0.04,
      })
    );

  const leftCrowdMesh = new THREE.Mesh(crowdGeo, buildCrowdMat(leftCrowdTex));
  const rightCrowdMesh = new THREE.Mesh(crowdGeo, buildCrowdMat(rightCrowdTex));
  root.add(leftCrowdMesh, rightCrowdMesh);

  // Left cyan/cobalt & Right warm-amber spotlight cans + smooth Fresnel volumetric cones
  const canGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.078, 0.15, 14));
  const spotCanL = new THREE.Mesh(canGeo, trussMat);
  const spotCanR = new THREE.Mesh(canGeo, trussMat);
  root.add(spotCanL, spotCanR);

  const coneGeo = trackGeo(new THREE.CylinderGeometry(0.058, 0.8, 3.05, 20, 1, true));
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

  // =====================================================================
  // LAYER 7 — FOREGROUND WARM EDGE HAZE & FRAMED GOLDEN SPARKS
  // =====================================================================
  const lowerHazeTex = trackTex(paintLowerHazeTexture());
  const lowerHazeMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: lowerHazeTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: options.tier === 'full' ? 0.85 : 0.65,
    })
  );
  const lowerHazePlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.8, 1.85)), lowerHazeMat);
  lowerHazePlane.position.set(0, 0.78, 0.56);
  root.add(lowerHazePlane);

  const moteCount = options.tier === 'full' ? 30 : options.tier === 'lite' ? 14 : 0;
  const moteSeeds = Array.from({ length: moteCount }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    // Strictly framed at outer edges & lower periphery so center DJ face stays crystal clear
    return {
      side,
      offsetX: 0.72 + ((i * 0.21) % 0.96),
      baseY: 0.45 + ((i * 0.29) % 1.48),
      z: 0.44 + ((i * 0.13) % 0.36),
      phase: i * 0.73,
      size: 0.0055 + (i % 3) * 0.0028,
    };
  });
  let moteInst: THREE.InstancedMesh | null = null;
  if (moteCount > 0) {
    const moteGeo = trackGeo(new THREE.SphereGeometry(1, 6, 5));
    const moteMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#fcd34d',
        transparent: true,
        opacity: 0.52,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    moteInst = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
    root.add(moteInst);
  }

  // Track base crowd layout positions for beat-reactive sway in update()
  let crowdBaseY = 0.66;
  let crowdBaseLeftX = -1.96;
  let crowdBaseRightX = 1.96;
  const dummy = new THREE.Object3D();

  const applyLayoutGeometry = (isCompact: boolean) => {
    compactMode = isCompact;

    // 1. Layer 1 Rooftop Framing (wide desktop flanks vs compact portrait wings)
    farRooftopMesh.scale.set(isCompact ? 0.52 : 1.0, isCompact ? 1.15 : 1.0, 1);
    farRooftopMesh.position.set(0, isCompact ? 1.65 : 1.32, -2.72);

    if (isCompact) {
      rooftopLeftMesh.position.set(-1.30, 1.36, -2.14);
      rooftopRightMesh.position.set(1.30, 1.36, -2.14);
      rooftopLeftMesh.scale.set(0.68, 0.94, 1);
      rooftopRightMesh.scale.set(0.68, 0.94, 1);
    } else {
      rooftopLeftMesh.position.set(-2.34, 1.12, -2.14);
      rooftopRightMesh.position.set(2.34, 1.12, -2.14);
      rooftopLeftMesh.scale.set(1.0, 1.0, 1);
      rooftopRightMesh.scale.set(1.0, 1.0, 1);
    }

    // 2. Layer 2 Cobalt LED Portal (cleanly leaves overhead room for dual-chord truss + festoons)
    const screenW = isCompact ? 1.82 : 3.24;
    const screenH = isCompact ? 1.72 : 1.36;
    const screenY = isCompact ? 1.62 : 1.38;
    ledCabinet.scale.set(screenW + 0.16, screenH + 0.14, 1);
    ledCabinet.position.set(0, screenY, -1.42);
    ledScreenMesh.scale.set(screenW, screenH, 1);
    ledScreenMesh.position.set(0, screenY, -1.345);
    lowerCurtain.scale.set(screenW + 0.14, 1, 1);
    ledUniforms.u_aspect.value = screenW / screenH;

    // 3. Layer 3 Industrial Dual-Chord Truss & Diagonal X-Bracing (strictly ABOVE title in both modes)
    const colX = isCompact ? 1.02 : 1.76;
    const trussLowerY = isCompact ? 2.66 : 2.135;
    const trussUpperY = isCompact ? 2.78 : 2.22;
    const trussMidY = (trussLowerY + trussUpperY) * 0.5;
    const trussSpan = isCompact ? 2.55 : 4.25;

    leftTrussCol.position.set(-colX, trussMidY * 0.5, -1.18);
    rightTrussCol.position.set(colX, trussMidY * 0.5, -1.18);
    leftTrussCol.scale.set(1, trussMidY / 2.86, 1);
    rightTrussCol.scale.set(1, trussMidY / 2.86, 1);

    topTrussLower.scale.set(trussSpan, 1, 1);
    topTrussUpper.scale.set(trussSpan, 1, 1);
    topTrussLower.position.set(0, trussLowerY, -1.18);
    topTrussUpper.position.set(0, trussUpperY, -1.18);

    // Top horizontal X-bracing struts
    for (let i = 0; i < topStrutCount; i++) {
      const t = (i + 0.5) / topStrutCount - 0.5;
      dummy.position.set(t * (trussSpan * 0.94), trussMidY, -1.18);
      dummy.rotation.set(0, 0, i % 2 === 0 ? 0.62 : -0.62);
      dummy.scale.set(1, isCompact ? 0.86 : 0.65, 1);
      dummy.updateMatrix();
      strutInst.setMatrixAt(i, dummy.matrix);
    }
    // Vertical column bracing struts
    for (let j = 0; j < sideStrutPairs; j++) {
      const yPos = trussLowerY - 0.25 - j * 0.38;
      dummy.position.set(-colX, yPos, -1.18);
      dummy.rotation.set(0, 0, j % 2 === 0 ? 0.55 : -0.55);
      dummy.scale.set(0.85, 0.72, 0.85);
      dummy.updateMatrix();
      strutInst.setMatrixAt(topStrutCount + j, dummy.matrix);

      dummy.position.set(colX, yPos, -1.18);
      dummy.rotation.set(0, 0, j % 2 === 0 ? -0.55 : 0.55);
      dummy.updateMatrix();
      strutInst.setMatrixAt(topStrutCount + sideStrutPairs + j, dummy.matrix);
    }
    strutInst.instanceMatrix.needsUpdate = true;

    // 4. Double Catenary Festoon Cables + 24 Bulbs + Halos (strictly clear ABOVE party title!)
    const primaryCurves: THREE.CatmullRomCurve3[] = [];
    const secondaryCurves: THREE.CatmullRomCurve3[] = [];
    const bulbPositions: THREE.Vector3[] = [];

    const sampleCatenary = (
      x0: number,
      x1: number,
      yEdge: number,
      sag: number,
      z0: number,
      z1: number,
      numPts: number,
      targetCurves: THREE.CatmullRomCurve3[],
      recordBulbs: number
    ) => {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < numPts; k++) {
        const t = k / (numPts - 1);
        pts.push(
          new THREE.Vector3(
            x0 + (x1 - x0) * t,
            yEdge - Math.sin(t * Math.PI) * sag,
            z0 + (z1 - z0) * t
          )
        );
      }
      targetCurves.push(new THREE.CatmullRomCurve3(pts));
      for (let b = 0; b < recordBulbs; b++) {
        const t = (b + 0.5) / recordBulbs;
        bulbPositions.push(
          new THREE.Vector3(
            x0 + (x1 - x0) * t,
            yEdge - Math.sin(t * Math.PI) * sag - 0.032,
            z0 + (z1 - z0) * t
          )
        );
      }
    };

    if (isCompact) {
      // Mobile Portrait: lush double catenary drapes spanning top truss cleanly above bezel (y > 2.57)
      sampleCatenary(-1.38, 1.38, 2.75, 0.09, -0.96, -0.96, 9, primaryCurves, 12);
      sampleCatenary(-1.38, 1.38, 2.67, 0.11, -0.92, -0.92, 9, secondaryCurves, 12);
    } else {
      // Desktop Wide: upper center overhead festoon above screen top + double side terrace catenaries
      sampleCatenary(-1.55, 1.55, 2.18, 0.055, -0.96, -0.96, 7, primaryCurves, 6);
      sampleCatenary(-2.55, -1.52, 2.19, 0.12, -0.82, -0.96, 6, primaryCurves, 5);
      sampleCatenary(1.52, 2.55, 2.19, 0.12, -0.96, -0.82, 6, primaryCurves, 5);
      sampleCatenary(-2.55, -1.48, 2.09, 0.21, -0.78, -0.94, 6, secondaryCurves, 4);
      sampleCatenary(1.48, 2.55, 2.09, 0.21, -0.94, -0.78, 6, secondaryCurves, 4);
    }

    if (festoonCablePrimary) {
      root.remove(festoonCablePrimary);
      festoonCablePrimary.geometry.dispose();
    }
    if (festoonCableSecondary) {
      root.remove(festoonCableSecondary);
      festoonCableSecondary.geometry.dispose();
    }
    festoonCablePrimary = new THREE.Mesh(buildMergedTubeGeometry(primaryCurves, 0.0075), wireMat);
    festoonCableSecondary = new THREE.Mesh(buildMergedTubeGeometry(secondaryCurves, 0.0065), wireMat);
    root.add(festoonCablePrimary, festoonCableSecondary);

    for (let i = 0; i < bulbCount; i++) {
      const bp = bulbPositions[i % bulbPositions.length];
      dummy.position.copy(bp);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
      haloInst.setMatrixAt(i, dummy.matrix);
    }
    bulbInst.instanceMatrix.needsUpdate = true;
    haloInst.instanceMatrix.needsUpdate = true;

    // 5. Silhouetted Cheering/Swaying Party Crowd Flanking Booth & Rooftops
    if (isCompact) {
      crowdBaseLeftX = -1.06;
      crowdBaseRightX = 1.06;
      crowdBaseY = 0.78;
      leftCrowdMesh.scale.set(0.66, 0.66, 1);
      rightCrowdMesh.scale.set(0.66, 0.66, 1);
      leftCrowdMesh.position.set(crowdBaseLeftX, crowdBaseY, -0.94);
      rightCrowdMesh.position.set(crowdBaseRightX, crowdBaseY, -0.94);
    } else {
      crowdBaseLeftX = -1.96;
      crowdBaseRightX = 1.96;
      crowdBaseY = 0.66;
      leftCrowdMesh.scale.set(1.0, 1.0, 1);
      rightCrowdMesh.scale.set(1.0, 1.0, 1);
      leftCrowdMesh.position.set(crowdBaseLeftX, crowdBaseY, -0.78);
      rightCrowdMesh.position.set(crowdBaseRightX, crowdBaseY, -0.78);
    }

    // 6. Left Cyan/Cobalt & Right Warm-Amber Spotlights + Volumetric Cones
    const beamX = isCompact ? 0.96 : 1.46;
    const beamY = isCompact ? 2.16 : 1.88;
    const canY = isCompact ? trussLowerY - 0.12 : trussLowerY - 0.08;
    spotCanL.position.set(-beamX - 0.12, canY, -0.92);
    spotCanL.rotation.z = -0.52;
    spotCanR.position.set(beamX + 0.12, canY, -0.92);
    spotCanR.rotation.z = 0.52;
    beamLeft.position.set(-beamX, beamY, -0.82);
    beamRight.position.set(beamX, beamY, -0.82);

    // 7. Foreground Haze Framing
    lowerHazePlane.scale.set(isCompact ? 0.64 : 1.0, isCompact ? 0.9 : 1.0, 1);
    lowerHazePlane.position.set(0, isCompact ? 0.62 : 0.78, 0.56);
  };

  applyLayoutGeometry(compactMode);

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
        activeExternalFxCanvas = fxCanvas;
        ledUniforms.u_externalFxTex.value = externalFxTex;
      }
      ledUniforms.u_useExternalFx.value = 1.0;
    },
    update: ({ timeSec, beatPulse, energy, masterRms, isPlaying, isStill }) => {
      const animBeat = isPlaying ? beatPulse : 0.14;
      const animEnergy = isPlaying ? energy : 0.18;

      ledUniforms.u_time.value = isStill ? 1.2 : timeSec;
      ledUniforms.u_beat.value = animBeat;
      ledUniforms.u_energy.value = energy;
      ledUniforms.u_rms.value = masterRms;
      ledUniforms.u_playing.value = isPlaying ? 1.0 : 0.0;

      if (activeExternalFxCanvas && externalFxTex) {
        externalFxTex.needsUpdate = true;
      }

      // Sweeping left cyan/cobalt & right warm-amber spotlight beams
      const sweep = isStill ? 0 : Math.sin(timeSec * (0.55 + energy * 0.45)) * 0.15;
      beamLeft.rotation.z = -0.44 + sweep;
      beamLeft.rotation.x = 0.22;
      beamRight.rotation.z = 0.44 - sweep;
      beamRight.rotation.x = 0.22;
      beamMatL.uniforms.u_opacity.value =
        (options.tier === 'full' ? 0.28 : 0.2) + (isPlaying ? beatPulse * 0.16 : 0);
      beamMatR.uniforms.u_opacity.value =
        (options.tier === 'full' ? 0.24 : 0.16) + (isPlaying ? beatPulse * 0.14 : 0);

      // Gentle beat-reactive crowd sway (left & right slightly out of phase)
      if (!isStill && isPlaying) {
        const bounceL =
          Math.sin(timeSec * 4.4) * 0.012 * (0.35 + animEnergy * 0.75) + beatPulse * 0.016;
        const bounceR =
          Math.sin(timeSec * 4.4 + 0.9) * 0.012 * (0.35 + animEnergy * 0.75) + beatPulse * 0.016;
        const swayL = Math.sin(timeSec * 2.1) * (0.024 + animEnergy * 0.028);
        const swayR = Math.sin(timeSec * 2.1 + 1.3) * (0.024 + animEnergy * 0.028);
        leftCrowdMesh.position.y = crowdBaseY + bounceL;
        rightCrowdMesh.position.y = crowdBaseY + bounceR;
        leftCrowdMesh.rotation.z = swayL;
        rightCrowdMesh.rotation.z = swayR;
      } else {
        leftCrowdMesh.position.y = crowdBaseY;
        rightCrowdMesh.position.y = crowdBaseY;
        leftCrowdMesh.rotation.z = 0;
        rightCrowdMesh.rotation.z = 0;
      }

      // Subtle warm lower haze breath
      lowerHazeMat.opacity =
        (options.tier === 'full' ? 0.78 : 0.58) + (isPlaying ? beatPulse * 0.14 : 0);

      // Framed outer golden bokeh embers
      if (moteInst) {
        const xScale = compactMode ? 0.62 : 1.0;
        for (let i = 0; i < moteSeeds.length; i++) {
          const s = moteSeeds[i];
          const py = s.baseY + ((timeSec * 0.085 + s.phase) % 0.52);
          const px = s.side * s.offsetX * xScale + Math.sin(timeSec * 0.95 + s.phase) * 0.055;
          dummy.position.set(px, py, s.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(
            s.size *
              (0.75 + 0.45 * Math.sin(timeSec * 2.5 + s.phase)) *
              (1 + (isPlaying ? beatPulse * 0.25 : 0))
          );
          dummy.updateMatrix();
          moteInst.setMatrixAt(i, dummy.matrix);
        }
        moteInst.instanceMatrix.needsUpdate = true;
      }
    },
    dispose: () => {
      festoonCablePrimary?.geometry.dispose();
      festoonCableSecondary?.geometry.dispose();
      externalFxTex?.dispose();
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
