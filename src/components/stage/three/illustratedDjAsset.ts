import * as THREE from 'three';
import type { DjPerformanceSnapshot } from '../djPerformanceSignals';
import type { DjActionState, LoadedGlbDjController } from './glbDjLoader';
import { applyStylizedShaderLook } from './stylizedMaterial';

// ============================================================================
// DHUN — Multi-Layer Normal-Mapped Illustrated 3D/2.5D DJ Character Rig
// Matches CHARACTER REFERENCE SHEET: DJ DHUN & Stage Concept Art
// ============================================================================

const PALETTE = {
  ink: '#221614',
  inkSoft: '#3b241d',
  skinBase: '#bd724a',
  skinLit: '#d38a62',
  skinBlush: '#c96548',
  skinShadow: '#85452d',
  skinDeepShadow: '#5e2c1d',
  hairBase: '#18100f',
  hairMid: '#261916',
  hairHighlight: '#472d22',
  hairWarmStroke: '#664232',
  tilakRed: '#dc2626',
  tilakBright: '#f87171',
  sclera: '#eee2d4',
  iris: '#3b1c0c',
  irisLight: '#5e3017',
  lips: '#ab5e48',
  lipHighlight: '#d1836b',
  teeth: '#f1e8da',
  mouthDark: '#471818',
  teal: '#0d9488',
  tealLit: '#14b8a6',
  tealDark: '#0c5c57',
  orange: '#ea580c',
  orangeLit: '#f97316',
  orangeDark: '#9a3412',
  crimson: '#b91c1c',
  crimsonLit: '#dc2626',
  crimsonDark: '#7f1d1d',
  saffron: '#fbbf24',
  saffronLit: '#fde047',
  saffronDark: '#d97706',
  cream: '#f3dfb8',
  headphoneBody: '#272a32',
  headphonePad: '#1d1f26',
  headphoneMetal: '#5b6472',
  trackerDark: '#1c1f26',
  trackerScreen: '#2d3340',
} as const;

interface DualPaintSurface {
  albedoCanvas: HTMLCanvasElement;
  heightCanvas: HTMLCanvasElement;
  roughnessCanvas: HTMLCanvasElement;
  aCtx: CanvasRenderingContext2D;
  hCtx: CanvasRenderingContext2D;
  rCtx: CanvasRenderingContext2D;
  w: number;
  h: number;
}

function createDualPaintSurface(
  w: number,
  h: number,
  defaultRoughness = 0.65
): DualPaintSurface {
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const aCtx = albedoCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = w;
  heightCanvas.height = h;
  const hCtx = heightCanvas.getContext('2d')!;
  // Neutral mid-height avoids sharp alpha-border cliff artifacts during Sobel conversion
  hCtx.fillStyle = 'rgb(128,128,128)';
  hCtx.fillRect(0, 0, w, h);

  const roughnessCanvas = document.createElement('canvas');
  roughnessCanvas.width = w;
  roughnessCanvas.height = h;
  const rCtx = roughnessCanvas.getContext('2d')!;
  const rByte = Math.round(Math.max(0.08, Math.min(0.98, defaultRoughness)) * 255);
  rCtx.fillStyle = `rgb(${rByte},${rByte},${rByte})`;
  rCtx.fillRect(0, 0, w, h);

  return { albedoCanvas, heightCanvas, roughnessCanvas, aCtx, hCtx, rCtx, w, h };
}

function makeCanvasTexture(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  anisotropy = 4
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a tangent-space OpenGL normal map from the sculpted grayscale height buffer.
 * Uses +dy_canvas for N.y so upward-facing bevels catch overhead keylight accurately.
 */
function buildNormalMapFromHeightCanvas(
  heightCanvas: HTMLCanvasElement,
  strength: number
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  const getH = (x: number, y: number): number => {
    const cx = x < 0 ? 0 : x >= w ? w - 1 : x;
    const cy = y < 0 ? 0 : y >= h ? h - 1 : y;
    return srcData[(cy * w + cx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 3x3 Sobel kernel for clean, low-noise painterly surface gradients
      const tl = getH(x - 1, y - 1);
      const t = getH(x, y - 1);
      const tr = getH(x + 1, y - 1);
      const l = getH(x - 1, y);
      const r = getH(x + 1, y);
      const bl = getH(x - 1, y + 1);
      const b = getH(x, y + 1);
      const br = getH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * 0.25 * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * 0.25 * strength;

      const nx = -dx;
      const ny = dy;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      const idx = (y * w + x) * 4;
      out[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return makeCanvasTexture(outCanvas, false);
}

/**
 * Creates a subdivided plane whose vertices bow outward in Z like an anatomical relief,
 * preventing paper-flat specular sheen and allowing smooth 3D rim lighting.
 */
function createCamberedPlaneGeometry(
  width: number,
  height: number,
  segX: number,
  segY: number,
  options: {
    pivotY?: number; // 0 = center, 0.5 = top edge, -0.5 = bottom edge
    camberX?: number;
    camberY?: number;
    uvRect?: [number, number, number, number]; // [u0, v0, u1, v1]
  } = {}
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pivotY = options.pivotY ?? 0;
  if (pivotY !== 0) {
    geo.translate(0, -pivotY * height, 0);
  }

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const camberX = options.camberX ?? 0;
  const camberY = options.camberY ?? 0;
  const [u0, v0, u1, v1] = options.uvRect ?? [0, 0, 1, 1];

  for (let i = 0; i < pos.count; i++) {
    const rawU = uv.getX(i);
    const rawV = uv.getY(i);
    const nx = rawU * 2 - 1;
    const ny = rawV * 2 - 1;

    const zCurve =
      camberX * Math.max(0, Math.cos(nx * Math.PI * 0.48)) +
      camberY * Math.max(0, Math.cos(ny * Math.PI * 0.48));
    pos.setZ(i, pos.getZ(i) + zCurve);

    uv.setXY(i, u0 + rawU * (u1 - u0), v0 + rawV * (v1 - v0));
  }

  geo.computeVertexNormals();
  return geo;
}

function fillHeightGray(ctx: CanvasRenderingContext2D, val01: number, alpha = 1): void {
  const b = Math.round(Math.max(0, Math.min(1, val01)) * 255);
  ctx.fillStyle = alpha < 1 ? `rgba(${b},${b},${b},${alpha})` : `rgb(${b},${b},${b})`;
}

function fillRoughGray(ctx: CanvasRenderingContext2D, val01: number): void {
  const b = Math.round(Math.max(0.08, Math.min(0.98, val01)) * 255);
  ctx.fillStyle = `rgb(${b},${b},${b})`;
}

function strokeInk(
  ctx: CanvasRenderingContext2D,
  width: number,
  color: string = PALETTE.ink
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function drawRadialSoftBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  innerColor: string,
  outerColor: string
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / Math.max(1, rx));
  const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
  g.addColorStop(0, innerColor);
  g.addColorStop(1, outerColor);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ============================================================================
// BOLLYWOOD GEOMETRIC CAMP-COLLAR PATTERN PAINTER
// ============================================================================

function paintBollywoodShirtPattern(
  aCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scale = 1
): void {
  // Base warm crimson-terracotta woven fabric
  aCtx.fillStyle = PALETTE.crimson;
  aCtx.fillRect(0, 0, w, h);

  const cell = 112 * scale;
  const cols = Math.ceil(w / cell) + 2;
  const rows = Math.ceil(h / cell) + 2;

  for (let row = -1; row < rows; row++) {
    for (let col = -1; col < cols; col++) {
      const cx = col * cell + (row % 2 === 0 ? 0 : cell * 0.5);
      const cy = row * cell;
      const mode = Math.abs(col + row * 2) % 4;

      // Outer geometric diamond
      aCtx.beginPath();
      aCtx.moveTo(cx, cy - cell * 0.46);
      aCtx.lineTo(cx + cell * 0.46, cy);
      aCtx.lineTo(cx, cy + cell * 0.46);
      aCtx.lineTo(cx - cell * 0.46, cy);
      aCtx.closePath();
      aCtx.fillStyle =
        mode === 0
          ? PALETTE.teal
          : mode === 1
            ? PALETTE.orange
            : mode === 2
              ? PALETTE.tealDark
              : PALETTE.crimsonLit;
      aCtx.fill();
      aCtx.lineWidth = 3 * scale;
      aCtx.strokeStyle = PALETTE.saffron;
      aCtx.stroke();

      // Inner nested motif (diamond or bold chevron triangles)
      aCtx.beginPath();
      if (mode % 2 === 0) {
        aCtx.moveTo(cx, cy - cell * 0.24);
        aCtx.lineTo(cx + cell * 0.24, cy);
        aCtx.lineTo(cx, cy + cell * 0.24);
        aCtx.lineTo(cx - cell * 0.24, cy);
        aCtx.closePath();
        aCtx.fillStyle = mode === 0 ? PALETTE.orangeLit : PALETTE.saffron;
        aCtx.fill();

        aCtx.beginPath();
        aCtx.arc(cx, cy, cell * 0.08, 0, Math.PI * 2);
        aCtx.fillStyle = PALETTE.cream;
        aCtx.fill();
      } else {
        // Stylized chevron stripes inside diamond
        aCtx.moveTo(cx - cell * 0.24, cy + cell * 0.06);
        aCtx.lineTo(cx, cy - cell * 0.18);
        aCtx.lineTo(cx + cell * 0.24, cy + cell * 0.06);
        aCtx.lineWidth = 8 * scale;
        aCtx.strokeStyle = mode === 1 ? PALETTE.teal : PALETTE.saffronLit;
        aCtx.stroke();

        aCtx.beginPath();
        aCtx.moveTo(cx - cell * 0.15, cy + cell * 0.20);
        aCtx.lineTo(cx, cy + cell * 0.04);
        aCtx.lineTo(cx + cell * 0.15, cy + cell * 0.20);
        aCtx.lineWidth = 5 * scale;
        aCtx.strokeStyle = PALETTE.cream;
        aCtx.stroke();
      }
    }
  }

  // Subtle cotton weave texture in both albedo and height
  aCtx.save();
  aCtx.strokeStyle = 'rgba(34, 22, 20, 0.06)';
  aCtx.lineWidth = 1;
  hCtx.save();
  hCtx.strokeStyle = 'rgba(180, 180, 180, 0.08)';
  hCtx.lineWidth = 1;
  const step = Math.max(4, Math.round(6 * scale));
  for (let i = 0; i < w; i += step) {
    aCtx.beginPath();
    aCtx.moveTo(i, 0);
    aCtx.lineTo(i, h);
    aCtx.stroke();
    hCtx.beginPath();
    hCtx.moveTo(i, 0);
    hCtx.lineTo(i, h);
    hCtx.stroke();
  }
  for (let j = 0; j < h; j += step) {
    aCtx.beginPath();
    aCtx.moveTo(0, j);
    aCtx.lineTo(w, j);
    aCtx.stroke();
    hCtx.beginPath();
    hCtx.moveTo(0, j);
    hCtx.lineTo(w, j);
    hCtx.stroke();
  }
  hCtx.restore();
  aCtx.restore();
}

// ============================================================================
// 1. TORSO LAYER (1024x1024) — Camp-Collar Bollywood Shirt + Neck/Collarbone
// ============================================================================

function paintTorsoLayer(): DualPaintSurface {
  const S = 1024;
  const surf = createDualPaintSurface(S, S, 0.80);
  const { aCtx, hCtx, rCtx } = surf;

  // Torso silhouette path (top shoulders -> tapered waist tucked behind booth)
  const traceTorso = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(392, 76); // right neck base
    ctx.quadraticCurveTo(300, 108, 174, 174); // right trap -> shoulder
    ctx.quadraticCurveTo(132, 206, 134, 290); // right outer shoulder cap
    ctx.quadraticCurveTo(154, 420, 198, 534); // right ribcage
    ctx.quadraticCurveTo(212, 740, 214, 984); // right waist tucked behind booth
    ctx.lineTo(810, 984); // bottom tucked hem
    ctx.quadraticCurveTo(812, 740, 826, 534); // left waist
    ctx.quadraticCurveTo(870, 420, 890, 290); // left outer shoulder cap
    ctx.quadraticCurveTo(892, 206, 850, 174); // left shoulder -> trap
    ctx.quadraticCurveTo(724, 108, 632, 76); // left neck base
    ctx.quadraticCurveTo(512, 108, 392, 76);
    ctx.closePath();
  };

  // Sculpted torso height base (rounded shoulders, pectorals, rib taper)
  hCtx.save();
  traceTorso(hCtx);
  hCtx.clip();
  fillHeightGray(hCtx, 0.56);
  hCtx.fillRect(0, 0, S, S);
  // Pectoral & shoulder volume
  drawRadialSoftBlob(hCtx, 360, 365, 195, 155, 'rgba(225,225,225,0.65)', 'rgba(128,128,128,0)');
  drawRadialSoftBlob(hCtx, 664, 365, 195, 155, 'rgba(225,225,225,0.65)', 'rgba(128,128,128,0)');
  drawRadialSoftBlob(hCtx, 512, 560, 240, 340, 'rgba(205,205,205,0.45)', 'rgba(128,128,128,0)');
  // Soft inner bevel along outer torso perimeter
  traceTorso(hCtx);
  hCtx.strokeStyle = 'rgba(72,72,72,0.55)';
  hCtx.lineWidth = 24;
  hCtx.stroke();
  hCtx.restore();

  // Clip shirt albedo inside torso silhouette
  aCtx.save();
  traceTorso(aCtx);
  aCtx.clip();

  paintBollywoodShirtPattern(aCtx, hCtx, S, S, 1.0);

  // Subtle fabric fold shading across chest & waist
  const shadeGrad = aCtx.createLinearGradient(140, 0, 884, 0);
  shadeGrad.addColorStop(0.0, 'rgba(28, 12, 16, 0.44)');
  shadeGrad.addColorStop(0.18, 'rgba(28, 12, 16, 0.08)');
  shadeGrad.addColorStop(0.55, 'rgba(255, 224, 175, 0.14)');
  shadeGrad.addColorStop(0.84, 'rgba(28, 12, 16, 0.06)');
  shadeGrad.addColorStop(1.0, 'rgba(28, 12, 16, 0.36)');
  aCtx.fillStyle = shadeGrad;
  aCtx.fillRect(0, 0, S, S);

  // Lower booth-contact AO vignette (fades gently where shirt tucks behind console)
  const bottomAo = aCtx.createLinearGradient(0, 740, 0, 990);
  bottomAo.addColorStop(0, 'rgba(18, 10, 14, 0)');
  bottomAo.addColorStop(1, 'rgba(18, 10, 14, 0.42)');
  aCtx.fillStyle = bottomAo;
  aCtx.fillRect(0, 740, S, 260);

  // Vertical Bollywood geometric center placket + saffron/teal trim borders
  const plackW = 64;
  const plackX = 512 - plackW * 0.5;
  aCtx.fillStyle = PALETTE.orangeDark;
  aCtx.fillRect(plackX - 10, 310, plackW + 20, 680);
  aCtx.fillStyle = PALETTE.teal;
  aCtx.fillRect(plackX, 310, plackW, 680);

  // Saffron zig-zag trim down placket
  aCtx.beginPath();
  for (let y = 320; y < 980; y += 28) {
    aCtx.moveTo(plackX + 6, y);
    aCtx.lineTo(512, y + 14);
    aCtx.lineTo(plackX + plackW - 6, y);
  }
  aCtx.strokeStyle = PALETTE.saffron;
  aCtx.lineWidth = 4;
  aCtx.stroke();

  // Placket raised height & stitching lines
  fillHeightGray(hCtx, 0.72);
  hCtx.fillRect(plackX, 310, plackW, 680);
  aCtx.strokeStyle = PALETTE.ink;
  aCtx.lineWidth = 3.5;
  aCtx.strokeRect(plackX, 310, plackW, 680);

  // Shirt buttons along vertical center placket
  for (let by = 372; by <= 892; by += 128) {
    aCtx.beginPath();
    aCtx.arc(512, by + 2, 11, 0, Math.PI * 2);
    aCtx.fillStyle = 'rgba(20, 10, 10, 0.45)';
    aCtx.fill();

    aCtx.beginPath();
    aCtx.arc(512, by, 10, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.cream;
    aCtx.fill();
    strokeInk(aCtx, 2.5);

    fillHeightGray(hCtx, 0.88);
    hCtx.beginPath();
    hCtx.arc(512, by, 10, 0, Math.PI * 2);
    hCtx.fill();
  }

  // Open V-neck skin reveal (warm medium-brown neck & collarbone)
  const traceVNeck = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(390, 74);
    ctx.lineTo(634, 74);
    ctx.lineTo(604, 178);
    ctx.quadraticCurveTo(552, 294, 512, 336);
    ctx.quadraticCurveTo(472, 294, 420, 178);
    ctx.closePath();
  };

  aCtx.save();
  traceVNeck(aCtx);
  aCtx.clip();

  const neckSkinGrad = aCtx.createLinearGradient(390, 80, 630, 320);
  neckSkinGrad.addColorStop(0, PALETTE.skinShadow);
  neckSkinGrad.addColorStop(0.45, PALETTE.skinBase);
  neckSkinGrad.addColorStop(0.75, PALETTE.skinLit);
  neckSkinGrad.addColorStop(1, PALETTE.skinBase);
  aCtx.fillStyle = neckSkinGrad;
  aCtx.fillRect(370, 60, 290, 290);

  // Warm chin shadow + sternocleidomastoid tendons + collarbone highlights
  drawRadialSoftBlob(aCtx, 512, 105, 110, 55, 'rgba(90, 42, 28, 0.52)', 'rgba(90,42,28,0)');
  drawRadialSoftBlob(aCtx, 512, 228, 56, 36, 'rgba(130, 65, 44, 0.35)', 'rgba(130,65,44,0)');

  // Collarbone linework & highlights
  aCtx.beginPath();
  aCtx.moveTo(418, 198);
  aCtx.quadraticCurveTo(466, 224, 502, 226);
  aCtx.moveTo(606, 198);
  aCtx.quadraticCurveTo(558, 224, 522, 226);
  strokeInk(aCtx, 3.2, PALETTE.skinDeepShadow);

  aCtx.beginPath();
  aCtx.moveTo(426, 191);
  aCtx.quadraticCurveTo(466, 214, 496, 218);
  aCtx.moveTo(598, 191);
  aCtx.quadraticCurveTo(558, 214, 528, 218);
  aCtx.strokeStyle = 'rgba(246, 196, 160, 0.55)';
  aCtx.lineWidth = 4;
  aCtx.stroke();
  aCtx.restore();

  // Skin height & roughness inside V-neck
  hCtx.save();
  traceVNeck(hCtx);
  hCtx.clip();
  fillHeightGray(hCtx, 0.44);
  hCtx.fillRect(370, 60, 290, 290);
  drawRadialSoftBlob(hCtx, 512, 125, 65, 95, 'rgba(190,190,190,0.65)', 'rgba(110,110,110,0)');
  // Recessed jugular notch
  drawRadialSoftBlob(hCtx, 512, 228, 24, 20, 'rgba(72,72,72,0.7)', 'rgba(128,128,128,0)');
  hCtx.restore();

  rCtx.save();
  traceVNeck(rCtx);
  rCtx.clip();
  fillRoughGray(rCtx, 0.52);
  rCtx.fillRect(370, 60, 290, 290);
  rCtx.restore();

  // Folded camp-collar lapels framing the V-neck
  const drawLapel = (side: -1 | 1) => {
    const cx = 512;
    const traceLapel = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(cx + side * 124, 78);
      ctx.quadraticCurveTo(cx + side * 158, 142, cx + side * 172, 214);
      ctx.lineTo(cx + side * 96, 266);
      ctx.lineTo(cx + side * 108, 290);
      ctx.lineTo(cx + side * 20, 336);
      ctx.quadraticCurveTo(cx + side * 74, 264, cx + side * 96, 172);
      ctx.closePath();
    };

    // Soft cast shadow under lapel onto shirt
    aCtx.save();
    aCtx.translate(side * 6, 8);
    traceLapel(aCtx);
    aCtx.fillStyle = 'rgba(22, 10, 12, 0.36)';
    aCtx.fill();
    aCtx.restore();

    aCtx.save();
    traceLapel(aCtx);
    aCtx.clip();
    paintBollywoodShirtPattern(aCtx, hCtx, S, S, 0.78);
    const lGrad = aCtx.createLinearGradient(cx, 80, cx + side * 175, 320);
    lGrad.addColorStop(0, 'rgba(255, 224, 175, 0.24)');
    lGrad.addColorStop(1, 'rgba(28, 12, 14, 0.14)');
    aCtx.fillStyle = lGrad;
    aCtx.fillRect(0, 0, S, S);
    aCtx.restore();

    traceLapel(aCtx);
    strokeInk(aCtx, 4.5);

    // Raised height on folded lapel
    hCtx.save();
    traceLapel(hCtx);
    fillHeightGray(hCtx, 0.80);
    hCtx.fill();
    hCtx.restore();
  };
  drawLapel(-1);
  drawLapel(1);

  // Subtle fabric fold wrinkles radiating from chest & waist
  aCtx.save();
  aCtx.strokeStyle = 'rgba(34, 22, 20, 0.32)';
  aCtx.lineWidth = 3.2;
  aCtx.lineCap = 'round';
  const folds: Array<[number, number, number, number, number, number]> = [
    [224, 410, 290, 445, 355, 456],
    [800, 410, 734, 445, 669, 456],
    [245, 620, 340, 646, 420, 640],
    [779, 620, 684, 646, 604, 640],
    [250, 780, 345, 804, 435, 796],
    [774, 780, 679, 804, 589, 796],
  ];
  for (const [x0, y0, x1, y1, x2, y2] of folds) {
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.quadraticCurveTo(x1, y1, x2, y2);
    aCtx.stroke();

    hCtx.beginPath();
    hCtx.moveTo(x0, y0);
    hCtx.quadraticCurveTo(x1, y1, x2, y2);
    hCtx.strokeStyle = 'rgba(72,72,72,0.45)';
    hCtx.lineWidth = 8;
    hCtx.stroke();
  }
  aCtx.restore();

  aCtx.restore(); // end torso clip

  // Bold espresso outer ink contour around entire torso
  traceTorso(aCtx);
  strokeInk(aCtx, 6.5);

  return surf;
}

// ============================================================================
// 2. COLLAR HEADPHONES LAYER (512x512) — Cushioned Studio Cans + Chest Cable
// ============================================================================

function paintCollarHeadphonesLayer(): DualPaintSurface {
  const S = 512;
  const surf = createDualPaintSurface(S, S, 0.42);
  const { aCtx, hCtx, rCtx } = surf;

  // Rear padded headband curving low behind neck collar (never overlaps jawline!)
  aCtx.beginPath();
  aCtx.moveTo(136, 152);
  aCtx.quadraticCurveTo(132, 76, 256, 72);
  aCtx.quadraticCurveTo(380, 76, 376, 152);
  aCtx.strokeStyle = PALETTE.ink;
  aCtx.lineWidth = 30;
  aCtx.lineCap = 'round';
  aCtx.stroke();

  aCtx.beginPath();
  aCtx.moveTo(136, 152);
  aCtx.quadraticCurveTo(132, 76, 256, 72);
  aCtx.quadraticCurveTo(380, 76, 376, 152);
  aCtx.strokeStyle = PALETTE.headphoneBody;
  aCtx.lineWidth = 22;
  aCtx.stroke();

  hCtx.beginPath();
  hCtx.moveTo(136, 152);
  hCtx.quadraticCurveTo(132, 76, 256, 72);
  hCtx.quadraticCurveTo(380, 76, 376, 152);
  hCtx.strokeStyle = 'rgb(195,195,195)';
  hCtx.lineWidth = 24;
  hCtx.lineCap = 'round';
  hCtx.stroke();

  // Draped Left Chest Audio Cable (hanging cleanly from Left earcup down left chest)
  const traceCable = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(350, 278);
    ctx.bezierCurveTo(354, 355, 316, 408, 304, 492);
  };
  traceCable(aCtx);
  aCtx.strokeStyle = PALETTE.ink;
  aCtx.lineWidth = 10.5;
  aCtx.lineCap = 'round';
  aCtx.stroke();

  traceCable(aCtx);
  aCtx.strokeStyle = '#292d36';
  aCtx.lineWidth = 6;
  aCtx.stroke();

  traceCable(aCtx);
  aCtx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  aCtx.lineWidth = 2;
  aCtx.stroke();

  traceCable(hCtx);
  hCtx.strokeStyle = 'rgb(185,185,185)';
  hCtx.lineWidth = 8;
  hCtx.lineCap = 'round';
  hCtx.stroke();

  // Helper to paint each angled studio earcup + metallic yoke + thick leather cushion
  const drawEarcup = (side: -1 | 1) => {
    const cx = 256 + side * 98;
    const cy = 208;
    const rot = side * 0.24;

    aCtx.save();
    aCtx.translate(cx, cy);
    aCtx.rotate(rot);

    // Gunmetal articulated slider yoke
    aCtx.beginPath();
    aCtx.roundRect(-14, -108, 28, 56, 8);
    aCtx.fillStyle = PALETTE.headphoneMetal;
    aCtx.fill();
    strokeInk(aCtx, 4);

    // Inner thick leather earpad ring (facing slightly inward toward collar)
    aCtx.beginPath();
    aCtx.ellipse(-side * 16, 4, 44, 68, 0, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.headphonePad;
    aCtx.fill();
    strokeInk(aCtx, 5);

    // Outer matte charcoal earcup dome
    const cupGrad = aCtx.createLinearGradient(-40, -64, 44, 64);
    cupGrad.addColorStop(0, '#3a3f4b');
    cupGrad.addColorStop(0.55, PALETTE.headphoneBody);
    cupGrad.addColorStop(1, '#181a20');
    aCtx.beginPath();
    aCtx.ellipse(side * 6, 0, 42, 66, 0, 0, Math.PI * 2);
    aCtx.fillStyle = cupGrad;
    aCtx.fill();
    strokeInk(aCtx, 5);

    // Metallic studio trim ring & center cap
    aCtx.beginPath();
    aCtx.ellipse(side * 10, 0, 26, 44, 0, 0, Math.PI * 2);
    aCtx.strokeStyle = '#64748b';
    aCtx.lineWidth = 3.5;
    aCtx.stroke();

    aCtx.beginPath();
    aCtx.ellipse(side * 12, 0, 14, 24, 0, 0, Math.PI * 2);
    aCtx.fillStyle = '#333844';
    aCtx.fill();
    aCtx.strokeStyle = PALETTE.ink;
    aCtx.lineWidth = 2.5;
    aCtx.stroke();

    // Crisp rim highlight on outer plastic shell
    aCtx.beginPath();
    aCtx.ellipse(side * 14, -18, 12, 22, 0, -Math.PI * 0.6, Math.PI * 0.2);
    aCtx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    aCtx.lineWidth = 3;
    aCtx.stroke();
    aCtx.restore();

    // Sculpted earcup height & glossy leather roughness
    hCtx.save();
    hCtx.translate(cx, cy);
    hCtx.rotate(rot);
    drawRadialSoftBlob(hCtx, -side * 10, 4, 48, 70, 'rgb(225,225,225)', 'rgb(128,128,128)');
    drawRadialSoftBlob(hCtx, side * 8, 0, 42, 64, 'rgb(245,245,245)', 'rgb(155,155,155)');
    hCtx.restore();

    rCtx.save();
    rCtx.translate(cx, cy);
    rCtx.rotate(rot);
    fillRoughGray(rCtx, 0.34);
    rCtx.beginPath();
    rCtx.ellipse(0, 0, 52, 74, 0, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.restore();
  };

  drawEarcup(-1);
  drawEarcup(1);

  return surf;
}

// ============================================================================
// 3. HEAD & POMPADOUR LAYER (1024x1024) + EXPRESSION OVERLAYS
// ============================================================================

function paintHeadBaseLayer(): DualPaintSurface {
  const S = 1024;
  const surf = createDualPaintSurface(S, S, 0.52);
  const { aCtx, hCtx, rCtx } = surf;

  // Ears (painted slightly behind jawline edge)
  const drawEar = (side: -1 | 1) => {
    const ex = 512 + side * 204;
    const ey = 612;
    aCtx.save();
    aCtx.translate(ex, ey);
    aCtx.rotate(side * -0.10);

    aCtx.beginPath();
    aCtx.ellipse(0, 0, 34, 62, 0, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.skinBlush;
    aCtx.fill();
    strokeInk(aCtx, 5.5);

    // Inner ear concha folds
    aCtx.beginPath();
    aCtx.arc(side * -4, -6, 18, side > 0 ? -1.4 : 1.7, side > 0 ? 1.5 : 4.6);
    strokeInk(aCtx, 3.2, PALETTE.skinDeepShadow);
    aCtx.restore();

    hCtx.save();
    hCtx.translate(ex, ey);
    hCtx.rotate(side * -0.10);
    drawRadialSoftBlob(hCtx, 0, 0, 36, 62, 'rgb(195,195,195)', 'rgb(128,128,128)');
    drawRadialSoftBlob(hCtx, side * -6, 4, 14, 24, 'rgb(92,92,92)', 'rgb(165,165,165)');
    hCtx.restore();
  };
  drawEar(-1);
  drawEar(1);

  // Smooth tapered neck extending all the way down behind V-neck shirt collar (no cyan cutout gap!)
  aCtx.beginPath();
  aCtx.moveTo(410, 780);
  aCtx.lineTo(384, 1022);
  aCtx.lineTo(640, 1022);
  aCtx.lineTo(614, 780);
  aCtx.closePath();
  aCtx.fillStyle = PALETTE.skinShadow;
  aCtx.fill();
  // Stroke ONLY upper side edges of neck cleanly
  aCtx.beginPath();
  aCtx.moveTo(410, 780);
  aCtx.lineTo(388, 990);
  aCtx.moveTo(614, 780);
  aCtx.lineTo(636, 990);
  strokeInk(aCtx, 4.6);

  fillHeightGray(hCtx, 0.44);
  hCtx.beginPath();
  hCtx.moveTo(410, 780);
  hCtx.lineTo(384, 1022);
  hCtx.lineTo(640, 1022);
  hCtx.lineTo(614, 780);
  hCtx.closePath();
  hCtx.fill();

  // Broader natural Indian oval face silhouette (cheekbone-to-jaw proportions matching DJ DHUN sheet)
  const traceFace = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(298, 524);
    ctx.quadraticCurveTo(296, 356, 512, 348); // forehead crown
    ctx.quadraticCurveTo(728, 356, 726, 524); // temples
    ctx.quadraticCurveTo(726, 676, 676, 766); // broad cheek -> jaw corner
    ctx.quadraticCurveTo(604, 876, 512, 884); // balanced rounded chin
    ctx.quadraticCurveTo(420, 876, 348, 766);
    ctx.quadraticCurveTo(298, 676, 298, 524);
    ctx.closePath();
  };

  // Sculpted face volume in height buffer
  hCtx.save();
  traceFace(hCtx);
  hCtx.clip();
  fillHeightGray(hCtx, 0.62);
  hCtx.fillRect(0, 0, S, S);
  // Cranial oval dome + cheekbones + brow ridge + chin
  drawRadialSoftBlob(hCtx, 512, 580, 200, 265, 'rgb(208,208,208)', 'rgb(138,138,138)');
  drawRadialSoftBlob(hCtx, 405, 635, 76, 56, 'rgb(228,228,228)', 'rgba(190,190,190,0)');
  drawRadialSoftBlob(hCtx, 619, 635, 76, 56, 'rgb(228,228,228)', 'rgba(190,190,190,0)');
  drawRadialSoftBlob(hCtx, 512, 818, 62, 54, 'rgb(224,224,224)', 'rgba(180,180,180,0)');
  // Recessed eye sockets
  drawRadialSoftBlob(hCtx, 434, 574, 52, 34, 'rgb(122,122,122)', 'rgba(180,180,180,0)');
  drawRadialSoftBlob(hCtx, 590, 574, 52, 34, 'rgb(122,122,122)', 'rgba(180,180,180,0)');
  // Prominent sculpted nose bridge & tip
  drawRadialSoftBlob(hCtx, 512, 608, 22, 76, 'rgb(245,245,245)', 'rgba(190,190,190,0)');
  drawRadialSoftBlob(hCtx, 512, 666, 30, 24, 'rgb(252,252,252)', 'rgba(195,195,195,0)');
  // Soft inner contour bevel
  traceFace(hCtx);
  hCtx.strokeStyle = 'rgba(84,84,84,0.6)';
  hCtx.lineWidth = 22;
  hCtx.stroke();
  hCtx.restore();

  // Painted skin inside face
  aCtx.save();
  traceFace(aCtx);
  aCtx.clip();

  const faceGrad = aCtx.createRadialGradient(485, 530, 40, 512, 600, 320);
  faceGrad.addColorStop(0, PALETTE.skinLit);
  faceGrad.addColorStop(0.62, PALETTE.skinBase);
  faceGrad.addColorStop(1, PALETTE.skinShadow);
  aCtx.fillStyle = faceGrad;
  aCtx.fillRect(280, 320, 470, 580);

  // Warm cheekbone & nose-tip subsurface glow
  drawRadialSoftBlob(aCtx, 404, 646, 68, 44, 'rgba(214, 102, 72, 0.34)', 'rgba(214,102,72,0)');
  drawRadialSoftBlob(aCtx, 620, 646, 68, 44, 'rgba(214, 102, 72, 0.34)', 'rgba(214,102,72,0)');
  drawRadialSoftBlob(aCtx, 512, 666, 26, 20, 'rgba(220, 112, 82, 0.32)', 'rgba(220,112,82,0)');

  // Under-jawline ambient occlusion & side temple shading
  drawRadialSoftBlob(aCtx, 336, 680, 54, 140, 'rgba(98, 48, 32, 0.36)', 'rgba(98,48,32,0)');
  drawRadialSoftBlob(aCtx, 688, 680, 54, 140, 'rgba(98, 48, 32, 0.36)', 'rgba(98,48,32,0)');

  // Trimmed Jawline & Chin Stubble (matching reference sheet)
  const stubbleGrad = aCtx.createLinearGradient(0, 720, 0, 880);
  stubbleGrad.addColorStop(0, 'rgba(42, 26, 21, 0.0)');
  stubbleGrad.addColorStop(0.42, 'rgba(42, 26, 21, 0.24)');
  stubbleGrad.addColorStop(1, 'rgba(34, 20, 16, 0.42)');
  aCtx.fillStyle = stubbleGrad;
  aCtx.beginPath();
  aCtx.moveTo(348, 680);
  aCtx.quadraticCurveTo(372, 868, 512, 876);
  aCtx.quadraticCurveTo(652, 868, 676, 680);
  aCtx.quadraticCurveTo(632, 770, 512, 780);
  aCtx.quadraticCurveTo(392, 770, 348, 680);
  aCtx.fill();

  // Fine stubble micro-stipple along jaw & chin
  aCtx.fillStyle = 'rgba(35, 22, 18, 0.35)';
  for (let i = 0; i < 190; i++) {
    const t = ((i * 73) % 190) / 190;
    const jx = 370 + t * 284;
    const curveY = 860 - Math.pow((jx - 512) / 155, 2) * 115;
    const jy = curveY - ((i * 37) % 38);
    aCtx.fillRect(jx, jy, 2.2, 2.2);
  }

  // Expressive Open Almond Chestnut-Brown Eyes with crisp sclera catchlights
  const drawEye = (side: -1 | 1) => {
    const ex = 512 + side * 78;
    const ey = 574;

    // Soft upper eyelid crease
    aCtx.beginPath();
    aCtx.moveTo(ex - 42, ey - 17);
    aCtx.quadraticCurveTo(ex, ey - 35, ex + 42, ey - 15);
    strokeInk(aCtx, 2.3, PALETTE.skinDeepShadow);

    // Warm open sclera almond (stays bright and readable even during downward mixer head-tilt)
    aCtx.beginPath();
    aCtx.moveTo(ex - 38, ey + 2);
    aCtx.quadraticCurveTo(ex, ey - 25, ex + 38, ey + 2);
    aCtx.quadraticCurveTo(ex, ey + 20, ex - 38, ey + 2);
    aCtx.closePath();
    aCtx.fillStyle = PALETTE.sclera;
    aCtx.fill();

    // Rich chestnut-brown iris & large dark pupil for warm expressive eyes
    aCtx.save();
    aCtx.clip();
    aCtx.beginPath();
    aCtx.arc(ex + side * -1, ey + 1, 22, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.iris;
    aCtx.fill();

    aCtx.beginPath();
    aCtx.arc(ex + side * -1, ey + 4, 15.5, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.irisLight;
    aCtx.fill();

    aCtx.beginPath();
    aCtx.arc(ex + side * -1, ey + 1, 12, 0, Math.PI * 2);
    aCtx.fillStyle = PALETTE.ink;
    aCtx.fill();

    // Crisp bright sclera/cornea catchlights (keySpot upper-right)
    aCtx.beginPath();
    aCtx.arc(ex + 6, ey - 5, 5.0, 0, Math.PI * 2);
    aCtx.fillStyle = '#fffaf2';
    aCtx.fill();
    aCtx.beginPath();
    aCtx.arc(ex - 7, ey + 5, 2.5, 0, Math.PI * 2);
    aCtx.fill();
    aCtx.restore();

    // Bold upper lash line & soft lower lid contour
    aCtx.beginPath();
    aCtx.moveTo(ex - 41, ey + 3);
    aCtx.quadraticCurveTo(ex, ey - 28, ex + 41, ey + 3);
    strokeInk(aCtx, 6.4);

    aCtx.beginPath();
    aCtx.moveTo(ex - 28, ey + 11);
    aCtx.quadraticCurveTo(ex, ey + 21, ex + 28, ey + 11);
    strokeInk(aCtx, 2.2, PALETTE.skinDeepShadow);
  };
  drawEye(-1);
  drawEye(1);

  // Sculpted Nose (bridge highlight, subtle side shadow, tip, nostrils)
  aCtx.beginPath();
  aCtx.moveTo(506, 578);
  aCtx.quadraticCurveTo(498, 636, 492, 666);
  aCtx.strokeStyle = 'rgba(248, 200, 165, 0.55)';
  aCtx.lineWidth = 7;
  aCtx.lineCap = 'round';
  aCtx.stroke();

  // Nose shadow & under-tip contour
  aCtx.beginPath();
  aCtx.moveTo(528, 586);
  aCtx.quadraticCurveTo(540, 646, 534, 672);
  aCtx.strokeStyle = 'rgba(122, 58, 38, 0.35)';
  aCtx.lineWidth = 6;
  aCtx.stroke();

  aCtx.beginPath();
  aCtx.moveTo(474, 674);
  aCtx.quadraticCurveTo(486, 686, 512, 686);
  aCtx.quadraticCurveTo(538, 686, 550, 674);
  strokeInk(aCtx, 3.6, PALETTE.skinDeepShadow);

  // Nostril wings & nostrils
  aCtx.beginPath();
  aCtx.ellipse(492, 678, 7.5, 4.2, -0.25, 0, Math.PI * 2);
  aCtx.ellipse(532, 678, 7.5, 4.2, 0.25, 0, Math.PI * 2);
  aCtx.fillStyle = PALETTE.skinDeepShadow;
  aCtx.fill();

  // Crimson Forehead Tilak (centered cleanly between brows)
  aCtx.beginPath();
  aCtx.moveTo(512, 466);
  aCtx.quadraticCurveTo(524, 494, 518, 520);
  aCtx.quadraticCurveTo(512, 532, 506, 520);
  aCtx.quadraticCurveTo(500, 494, 512, 466);
  aCtx.closePath();
  aCtx.fillStyle = PALETTE.tilakRed;
  aCtx.fill();
  strokeInk(aCtx, 2.0, PALETTE.crimsonDark);

  aCtx.beginPath();
  aCtx.arc(512, 510, 3.5, 0, Math.PI * 2);
  aCtx.fillStyle = PALETTE.tilakBright;
  aCtx.fill();

  // Slight neat mustache (sits cleanly above mouth overlay zone)
  aCtx.beginPath();
  aCtx.moveTo(512, 712);
  aCtx.quadraticCurveTo(472, 704, 444, 728);
  aCtx.quadraticCurveTo(448, 738, 468, 732);
  aCtx.quadraticCurveTo(494, 722, 512, 724);
  aCtx.quadraticCurveTo(530, 722, 556, 732);
  aCtx.quadraticCurveTo(576, 738, 580, 728);
  aCtx.quadraticCurveTo(552, 704, 512, 712);
  aCtx.closePath();
  aCtx.fillStyle = PALETTE.hairBase;
  aCtx.fill();

  // Subtle tapered sideburns blending into hair
  aCtx.fillStyle = PALETTE.hairBase;
  aCtx.beginPath();
  aCtx.moveTo(314, 490);
  aCtx.lineTo(342, 520);
  aCtx.lineTo(334, 622);
  aCtx.lineTo(314, 608);
  aCtx.closePath();
  aCtx.fill();

  aCtx.beginPath();
  aCtx.moveTo(710, 490);
  aCtx.lineTo(682, 520);
  aCtx.lineTo(690, 622);
  aCtx.lineTo(710, 608);
  aCtx.closePath();
  aCtx.fill();

  aCtx.restore(); // end face clip

  traceFace(aCtx);
  strokeInk(aCtx, 5.5);

  // Voluminous Swept Pompadour Hair (wide textured silhouette matching reference sheet — not a narrow cylinder!)
  const tracePompadour = (ctx: CanvasRenderingContext2D) => {
    ctx.beginPath();
    ctx.moveTo(296, 524); // right temple
    ctx.quadraticCurveTo(260, 424, 286, 326);
    ctx.quadraticCurveTo(332, 204, 484, 186);
    ctx.quadraticCurveTo(618, 168, 704, 224); // natural wide swept crest
    ctx.quadraticCurveTo(772, 276, 756, 378);
    ctx.quadraticCurveTo(748, 456, 726, 524); // left temple
    ctx.quadraticCurveTo(706, 434, 654, 404); // hairline right-side sweep
    ctx.quadraticCurveTo(560, 368, 470, 396); // soft organic pompadour hairline
    ctx.quadraticCurveTo(372, 418, 322, 466);
    ctx.closePath();
  };

  aCtx.save();
  tracePompadour(aCtx);
  aCtx.clip();

  const hairGrad = aCtx.createLinearGradient(290, 180, 740, 480);
  hairGrad.addColorStop(0, PALETTE.hairBase);
  hairGrad.addColorStop(0.55, PALETTE.hairMid);
  hairGrad.addColorStop(1, PALETTE.hairBase);
  aCtx.fillStyle = hairGrad;
  aCtx.fillRect(240, 150, 560, 400);

  // Painted soft espresso/chestnut directional hair lock highlights
  const lockStrokes: Array<[number, number, number, number, number, number, number]> = [
    [336, 438, 370, 314, 492, 240, 10],
    [392, 414, 442, 290, 584, 218, 11],
    [464, 396, 522, 282, 658, 238, 10],
    [540, 394, 602, 296, 714, 274, 8.5],
    [614, 408, 668, 330, 738, 322, 7.5],
  ];
  aCtx.save();
  aCtx.globalAlpha = 0.68;
  for (const [x0, y0, cx, cy, x1, y1, lw] of lockStrokes) {
    aCtx.beginPath();
    aCtx.moveTo(x0, y0);
    aCtx.quadraticCurveTo(cx, cy, x1, y1);
    aCtx.strokeStyle = '#3a231c';
    aCtx.lineWidth = lw;
    aCtx.lineCap = 'round';
    aCtx.stroke();

    aCtx.beginPath();
    aCtx.moveTo(x0 + 8, y0 - 8);
    aCtx.quadraticCurveTo(cx + 6, cy - 6, x1 - 6, y1 + 4);
    aCtx.strokeStyle = '#543528';
    aCtx.lineWidth = lw * 0.34;
    aCtx.stroke();
  }
  aCtx.restore();
  aCtx.restore();

  tracePompadour(aCtx);
  strokeInk(aCtx, 5.5);

  // Sculpted hair ridge height + sleek hair roughness
  hCtx.save();
  tracePompadour(hCtx);
  hCtx.clip();
  fillHeightGray(hCtx, 0.72);
  hCtx.fillRect(260, 90, 520, 450);
  drawRadialSoftBlob(hCtx, 535, 250, 180, 130, 'rgb(242,242,242)', 'rgba(170,170,170,0)');
  for (const [x0, y0, cx, cy, x1, y1, lw] of lockStrokes) {
    hCtx.beginPath();
    hCtx.moveTo(x0, y0);
    hCtx.quadraticCurveTo(cx, cy, x1, y1);
    hCtx.strokeStyle = 'rgb(246,246,246)';
    hCtx.lineWidth = lw * 1.1;
    hCtx.lineCap = 'round';
    hCtx.stroke();
  }
  hCtx.restore();

  rCtx.save();
  tracePompadour(rCtx);
  rCtx.clip();
  fillRoughGray(rCtx, 0.36);
  rCtx.fillRect(260, 90, 520, 450);
  rCtx.restore();

  return surf;
}

function paintBrowsOverlay(): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const drawBrow = (side: -1 | 1) => {
    const cx = 256 + side * 93;
    ctx.beginPath();
    ctx.moveTo(cx - side * 56, 90);
    ctx.quadraticCurveTo(cx + side * 4, 52, cx + side * 58, 86);
    ctx.quadraticCurveTo(cx + side * 4, 72, cx - side * 54, 104);
    ctx.closePath();
    ctx.fillStyle = PALETTE.hairBase;
    ctx.fill();
    strokeInk(ctx, 2.2, PALETTE.ink);
  };
  drawBrow(-1);
  drawBrow(1);

  return makeCanvasTexture(c, true);
}

function paintEyelidBlinkOverlay(): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const drawLid = (side: -1 | 1) => {
    const cx = 256 + side * 93;
    ctx.beginPath();
    ctx.moveTo(cx - 48, 76);
    ctx.quadraticCurveTo(cx, 38, cx + 48, 76);
    ctx.quadraticCurveTo(cx, 102, cx - 48, 76);
    ctx.closePath();
    ctx.fillStyle = PALETTE.skinBase;
    ctx.fill();

    // Closed curved lash line
    ctx.beginPath();
    ctx.moveTo(cx - 46, 78);
    ctx.quadraticCurveTo(cx, 100, cx + 46, 78);
    strokeInk(ctx, 5.2);
  };
  drawLid(-1);
  drawLid(1);

  return makeCanvasTexture(c, true);
}

function paintMouthOverlay(variant: 'groove' | 'laugh'): THREE.CanvasTexture {
  const w = 256;
  const h = 160;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Smile dimple / nasolabial fold hints
  ctx.beginPath();
  ctx.moveTo(46, 48);
  ctx.quadraticCurveTo(32, 82, 46, 108);
  ctx.moveTo(210, 48);
  ctx.quadraticCurveTo(224, 82, 210, 108);
  strokeInk(ctx, 2.4, 'rgba(100, 50, 34, 0.45)');

  if (variant === 'groove') {
    // Clean, unmistakable warm upturned closed-smile grin (never washes out as white smudge at distance)
    ctx.beginPath();
    ctx.moveTo(64, 58);
    ctx.quadraticCurveTo(96, 86, 128, 86);
    ctx.quadraticCurveTo(160, 86, 192, 58);
    strokeInk(ctx, 5.2, '#3d1612');

    // Soft warm closed-lip shade above/below smile line
    ctx.beginPath();
    ctx.moveTo(84, 68);
    ctx.quadraticCurveTo(128, 80, 172, 68);
    ctx.quadraticCurveTo(156, 102, 128, 104);
    ctx.quadraticCurveTo(100, 102, 84, 68);
    ctx.closePath();
    ctx.fillStyle = PALETTE.lips;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(104, 94);
    ctx.quadraticCurveTo(128, 101, 152, 94);
    ctx.strokeStyle = PALETTE.lipHighlight;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  } else {
    // Beaming open celebration laugh (matching stage concept art)
    ctx.beginPath();
    ctx.moveTo(52, 52);
    ctx.quadraticCurveTo(128, 66, 204, 52);
    ctx.quadraticCurveTo(188, 134, 128, 136);
    ctx.quadraticCurveTo(68, 134, 52, 52);
    ctx.closePath();
    ctx.fillStyle = PALETTE.mouthDark;
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Upper teeth band
    ctx.beginPath();
    ctx.moveTo(56, 52);
    ctx.quadraticCurveTo(128, 66, 200, 52);
    ctx.lineTo(196, 84);
    ctx.quadraticCurveTo(128, 92, 60, 84);
    ctx.closePath();
    ctx.fillStyle = PALETTE.teeth;
    ctx.fill();
    // Warm tongue/lower teeth hint
    ctx.beginPath();
    ctx.ellipse(128, 124, 38, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#8d3b3b';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.moveTo(52, 52);
    ctx.quadraticCurveTo(128, 66, 204, 52);
    ctx.quadraticCurveTo(188, 134, 128, 136);
    ctx.quadraticCurveTo(68, 134, 52, 52);
    ctx.closePath();
    strokeInk(ctx, 4.5);

    ctx.beginPath();
    ctx.moveTo(86, 136);
    ctx.quadraticCurveTo(128, 146, 170, 136);
    ctx.strokeStyle = PALETTE.lipHighlight;
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  return makeCanvasTexture(c, true);
}

// ============================================================================
// 4. LIMB ATLAS (1024x1024) — UpperArms (with Bollywood Sleeves) + Forearms + Wristbands
// Quadrants: TL=Upper_R, TR=Forearm_R (festival band), BL=Upper_L, BR=Forearm_L (fitness tracker)
// ============================================================================
// 4. MULTI-POSE 5-FINGER HAND ATLAS (1024x680 -> 1024x1024, 3 cols x 2 rows)
// Cols: 0=Celebrate (open 5-finger salute), 1=Mixer (poised over faders), 2=Deck (jog platter)
// Rows: Top=Right Hand, Bottom=Left Hand (mirrored pre-normal-bake for valid tangent space!)
// ============================================================================

type HandPoseVariant = 'celebrate' | 'mixer' | 'deck';

function paintFingerCapsule(
  aCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  pts: Array<[number, number]>,
  radius: number,
  shadeDark = false
): void {
  const drawStroke = (ctx: CanvasRenderingContext2D, w: number, col: string) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  };

  // Outer ink contour
  drawStroke(aCtx, radius * 2 + 8, PALETTE.ink);
  // Warm skin body
  drawStroke(aCtx, radius * 2, shadeDark ? PALETTE.skinShadow : PALETTE.skinBase);
  // Lit top ridge + warm fingertip subsurface blush
  drawStroke(aCtx, radius * 1.15, shadeDark ? PALETTE.skinBase : PALETTE.skinLit);
  const tip = pts[pts.length - 1];
  drawRadialSoftBlob(aCtx, tip[0], tip[1], radius * 0.9, radius * 0.9, 'rgba(216,105,74,0.45)', 'rgba(216,105,74,0)');

  // Sculpted cylindrical height along finger
  drawStroke(hCtx, radius * 1.9, 'rgb(200,200,200)');
  drawStroke(hCtx, radius * 0.95, 'rgb(240,240,240)');
}

function paintSingleHandPose(
  aCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  cellW: number,
  cellH: number,
  pose: HandPoseVariant
): void {
  // Drawn in canonical RIGHT-hand orientation (thumb on viewer's right/inner toward center!)
  // Wait: let's check DJ's RIGHT hand (viewer's LEFT):
  // When facing the audience:
  // - Right hand raised palm-forward: thumb is on the INNER/RIGHT side (viewer's +X)!
  // - Right hand on mixer (top/back of hand facing camera, fingers pointing forward-down): thumb is on the INNER/RIGHT side (viewer's +X)!
  // So canonical RIGHT hand ALWAYS has the thumb on the RIGHT (+X) side of the cell,
  // and mirroring horizontally (`ctx.scale(-1, 1)`) gives DJ's LEFT hand with thumb on the LEFT (-X, inner) side!

  if (pose === 'celebrate') {
    // Wrist base centered at (170, 424), fingers spread upward toward y = 60..220
    // Thumb spread joyfully to inner-right; index/middle extended; ring/pinky gracefully curled
    // Back fingers first, palm, then front thumb for natural overlap
    paintFingerCapsule(aCtx, hCtx, [[104, 290], [82, 224], [74, 168]], 13.5, true); // Pinky
    paintFingerCapsule(aCtx, hCtx, [[134, 272], [116, 186], [110, 114]], 15.0); // Ring
    paintFingerCapsule(aCtx, hCtx, [[168, 260], [164, 158], [166, 74]], 16.0); // Middle
    paintFingerCapsule(aCtx, hCtx, [[202, 272], [216, 174], [228, 96]], 15.5); // Index

    // Palm body
    const tracePalm = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(132, 424);
      ctx.quadraticCurveTo(100, 356, 98, 290);
      ctx.quadraticCurveTo(156, 250, 224, 274);
      ctx.quadraticCurveTo(242, 344, 206, 424);
      ctx.closePath();
    };
    tracePalm(aCtx);
    aCtx.fillStyle = PALETTE.skinBase;
    aCtx.fill();
    drawRadialSoftBlob(aCtx, 170, 340, 46, 56, 'rgba(222,135,100,0.45)', 'rgba(222,135,100,0)');
    tracePalm(aCtx);
    strokeInk(aCtx, 5.0);

    hCtx.save();
    tracePalm(hCtx);
    fillHeightGray(hCtx, 0.74);
    hCtx.fill();
    drawRadialSoftBlob(hCtx, 170, 344, 48, 56, 'rgb(232,232,232)', 'rgba(170,170,170,0)');
    hCtx.restore();

    // Palm creases
    aCtx.beginPath();
    aCtx.moveTo(124, 326);
    aCtx.quadraticCurveTo(170, 316, 212, 336);
    aCtx.moveTo(148, 366);
    aCtx.quadraticCurveTo(184, 350, 210, 316);
    strokeInk(aCtx, 2.4, 'rgba(110,56,36,0.45)');

    // Spread expressive Thumb on inner side
    paintFingerCapsule(aCtx, hCtx, [[202, 384], [250, 330], [278, 266]], 17.0);
  } else if (pose === 'mixer') {
    // Relaxed DJ hand poised over mixer faders/knobs: wrist at top (170, 102), fingers downward!
    // Matches dj_dhun_mobile_stage_3d_concept_1798226335641.jpg Right Hand!
    paintFingerCapsule(aCtx, hCtx, [[102, 232], [86, 304], [94, 364]], 13.0, true); // Pinky
    paintFingerCapsule(aCtx, hCtx, [[132, 248], [122, 336], [130, 404]], 14.5); // Ring
    paintFingerCapsule(aCtx, hCtx, [[168, 256], [168, 354], [174, 434]], 15.5); // Middle
    paintFingerCapsule(aCtx, hCtx, [[204, 246], [216, 342], [220, 418]], 15.0); // Index

    // Back of hand (wrist top -> knuckle ridge)
    const traceBackHand = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(132, 92);
      ctx.quadraticCurveTo(208, 92, 208, 92);
      ctx.quadraticCurveTo(234, 174, 224, 248);
      ctx.quadraticCurveTo(166, 272, 98, 240);
      ctx.quadraticCurveTo(106, 166, 132, 92);
      ctx.closePath();
    };
    traceBackHand(aCtx);
    const bhGrad = aCtx.createLinearGradient(100, 96, 228, 260);
    bhGrad.addColorStop(0, PALETTE.skinLit);
    bhGrad.addColorStop(0.6, PALETTE.skinBase);
    bhGrad.addColorStop(1, PALETTE.skinBlush);
    aCtx.fillStyle = bhGrad;
    aCtx.fill();
    strokeInk(aCtx, 5.0);

    hCtx.save();
    traceBackHand(hCtx);
    fillHeightGray(hCtx, 0.78);
    hCtx.fill();
    drawRadialSoftBlob(hCtx, 166, 195, 52, 56, 'rgb(240,240,240)', 'rgba(170,170,170,0)');
    hCtx.restore();

    // Knuckle accents
    aCtx.beginPath();
    aCtx.arc(128, 240, 6, 0, Math.PI);
    aCtx.arc(166, 246, 6, 0, Math.PI);
    aCtx.arc(204, 238, 6, 0, Math.PI);
    strokeInk(aCtx, 2.2, 'rgba(125,62,40,0.45)');

    // Thumb poised naturally inward-down
    paintFingerCapsule(aCtx, hCtx, [[216, 176], [254, 232], [262, 294]], 16.0);
  } else {
    // 'deck' — Wide fanned DJ platter-touch / scratch hand (wrist at top 170, 102)
    paintFingerCapsule(aCtx, hCtx, [[98, 226], [68, 296], [64, 358]], 13.0, true); // Pinky wide
    paintFingerCapsule(aCtx, hCtx, [[132, 244], [110, 332], [108, 404]], 14.5); // Ring
    paintFingerCapsule(aCtx, hCtx, [[168, 252], [164, 348], [166, 428]], 15.5); // Middle
    paintFingerCapsule(aCtx, hCtx, [[204, 242], [220, 334], [226, 406]], 15.0); // Index

    const traceDeckHand = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(130, 92);
      ctx.lineTo(210, 92);
      ctx.quadraticCurveTo(238, 172, 226, 246);
      ctx.quadraticCurveTo(164, 268, 94, 236);
      ctx.quadraticCurveTo(104, 166, 130, 92);
      ctx.closePath();
    };
    traceDeckHand(aCtx);
    aCtx.fillStyle = PALETTE.skinBase;
    aCtx.fill();
    drawRadialSoftBlob(aCtx, 166, 180, 48, 52, 'rgba(230,158,120,0.5)', 'rgba(230,158,120,0)');
    traceDeckHand(aCtx);
    strokeInk(aCtx, 5.0);

    hCtx.save();
    traceDeckHand(hCtx);
    fillHeightGray(hCtx, 0.78);
    hCtx.fill();
    hCtx.restore();

    // Wide thumb gripping outer vinyl rim
    paintFingerCapsule(aCtx, hCtx, [[216, 166], [268, 220], [288, 286]], 16.5);
  }

  void cellW;
  void cellH;
}

function paintHandAtlas(): DualPaintSurface {
  const W = 1024;
  const H = 1024;
  const cellW = Math.floor(W / 3); // 341
  const cellH = 512;
  const surf = createDualPaintSurface(W, H, 0.52);
  const { aCtx, hCtx } = surf;

  const poses: HandPoseVariant[] = ['celebrate', 'mixer', 'deck'];
  poses.forEach((pose, col) => {
    const ox = col * cellW;

    // Top row: RIGHT hand (canonical)
    aCtx.save();
    aCtx.translate(ox, 0);
    hCtx.save();
    hCtx.translate(ox, 0);
    paintSingleHandPose(aCtx, hCtx, cellW, cellH, pose);
    hCtx.restore();
    aCtx.restore();

    // Bottom row: LEFT hand (horizontally mirrored BEFORE normal map generation!)
    aCtx.save();
    aCtx.translate(ox + cellW, cellH);
    aCtx.scale(-1, 1);
    hCtx.save();
    hCtx.translate(ox + cellW, cellH);
    hCtx.scale(-1, 1);
    paintSingleHandPose(aCtx, hCtx, cellW, cellH, pose);
    hCtx.restore();
    aCtx.restore();
  });

  return surf;
}

// ============================================================================
// 2-BONE ANALYTICAL IK + CAMERA-FACING LIMB ORIENTATION
// ============================================================================

const _vDir = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vTmp = new THREE.Vector3();
const _vToCam = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _mBasis = new THREE.Matrix4();
const _qWorld = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();

const _vShoulderR = new THREE.Vector3();
const _vShoulderL = new THREE.Vector3();
const _vElbowR = new THREE.Vector3();
const _vElbowL = new THREE.Vector3();
const _vWristR = new THREE.Vector3();
const _vWristL = new THREE.Vector3();
const _vPoleR = new THREE.Vector3();
const _vPoleL = new THREE.Vector3();

function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  len1: number,
  len2: number,
  poleHint: THREE.Vector3,
  outMid: THREE.Vector3,
  outEnd: THREE.Vector3
): void {
  _vDir.subVectors(target, root);
  const rawDist = _vDir.length();
  const minDist = Math.abs(len1 - len2) + 0.04;
  const maxDist = (len1 + len2) * 0.965;
  const dist = Math.max(minDist, Math.min(maxDist, rawDist));

  if (rawDist > 1e-5) _vDir.multiplyScalar(1 / rawDist);
  else _vDir.set(0, -1, 0);

  outEnd.copy(root).addScaledVector(_vDir, dist);

  const cosAngle = Math.max(
    -0.985,
    Math.min(0.985, (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist))
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  _vPole.copy(poleHint);
  const proj = _vPole.dot(_vDir);
  _vPole.addScaledVector(_vDir, -proj);
  if (_vPole.lengthSq() < 1e-5) _vPole.set(0, 0, -1);
  else _vPole.normalize();

  outMid
    .copy(root)
    .addScaledVector(_vDir, len1 * cosAngle)
    .addScaledVector(_vPole, len1 * sinAngle);
}

/**
 * Orients a 2.5D cambered limb segment from startWorld to endWorld (-Y local)
 * while keeping its broad illustrated face (+Z local) angled toward the stage camera.
 */
function orientIllustratedLimbSegment(
  mesh: THREE.Object3D,
  parent: THREE.Object3D,
  startWorld: THREE.Vector3,
  endWorld: THREE.Vector3,
  camZOffset = 0
): void {
  _vDir.subVectors(endWorld, startWorld);
  if (_vDir.lengthSq() < 1e-6) return;
  _vDir.normalize();
  _by.copy(_vDir).negate(); // Mesh extends along -Y from joint pivot

  _vToCam.set(0, 0.72, 0.69).normalize();
  _bx.crossVectors(_by, _vToCam);
  if (_bx.lengthSq() < 1e-4) {
    _bx.crossVectors(_by, _vTmp.set(0, 1, 0));
  }
  _bx.normalize();
  _bz.crossVectors(_bx, _by).normalize();
  // Ensure illustrated surface front normal never dips downward away from keySpot light!
  if (_bz.y < 0.15) {
    _bz.lerp(_vTmp.set(0, 0.42, 0.90), 0.55).normalize();
    _bx.crossVectors(_by, _bz).normalize();
    _bz.crossVectors(_bx, _by).normalize();
  }

  _mBasis.makeBasis(_bx, _by, _bz);
  _qWorld.setFromRotationMatrix(_mBasis);

  parent.getWorldQuaternion(_qParentInv).invert();
  mesh.quaternion.copy(_qParentInv).multiply(_qWorld);

  mesh.position.copy(startWorld);
  if (camZOffset !== 0) {
    mesh.position.addScaledVector(_bz, camZOffset);
  }
  parent.worldToLocal(mesh.position);
}

// ============================================================================
// PUBLIC CONTROLLER FACTORY
// ============================================================================

export function createIllustratedDjCharacter(): LoadedGlbDjController {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const buildStandardIllustratedMat = (
    surf: DualPaintSurface,
    normalStrength: number,
    opts: {
      isSkin?: boolean;
      alphaTest?: number;
      transparent?: boolean;
      depthWrite?: boolean;
      polygonOffset?: boolean;
      rimColor?: string;
      rimStrength?: number;
    } = {}
  ): THREE.MeshStandardMaterial => {
    const map = track(makeCanvasTexture(surf.albedoCanvas, true));
    const normalMap = track(buildNormalMapFromHeightCanvas(surf.heightCanvas, normalStrength));
    const roughnessMap = track(makeCanvasTexture(surf.roughnessCanvas, false));

    const mat = new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      alphaTest: opts.alphaTest ?? 0.42,
      transparent: opts.transparent ?? false,
      depthWrite: opts.depthWrite ?? true,
      polygonOffset: opts.polygonOffset ?? false,
      polygonOffsetFactor: opts.polygonOffset ? -2 : 0,
      polygonOffsetUnits: opts.polygonOffset ? -2 : 0,
    });

    applyStylizedShaderLook(mat, {
      shadowTintHex: opts.isSkin ? '#2c1522' : '#162044',
      shadowTintStrength: opts.isSkin ? 0.16 : 0.22,
      rimColorHex: opts.rimColor ?? (opts.isSkin ? '#fed7aa' : '#60a5fa'),
      rimStrength: opts.rimStrength ?? (opts.isSkin ? 0.22 : 0.28),
      rimMin: 0.70,
      rimMax: 0.98,
      skinWrapStrength: opts.isSkin ? 0.85 : 0.0,
    });

    return track(mat);
  };

  const root = new THREE.Group();
  root.name = 'IllustratedDjDhunRig';

  // Spine anchored cleanly behind booth tabletop (y = 0.88, z = -0.18)
  const spineBasePos = new THREE.Vector3(0, 0.88, -0.18);
  const spine = new THREE.Group();
  spine.name = 'Spine';
  spine.position.copy(spineBasePos);
  root.add(spine);

  const chest = new THREE.Group();
  chest.name = 'Chest';
  chest.position.set(0, 0.12, 0);
  spine.add(chest);

  // ---- 1. Torso Layer (y = 0.76..1.32 world) ----
  const torsoSurf = paintTorsoLayer();
  const torsoMat = buildStandardIllustratedMat(torsoSurf, 2.8, {
    isSkin: false,
    rimColor: '#60a5fa',
    rimStrength: 0.26,
  });
  const torsoGeo = track(
    createCamberedPlaneGeometry(0.56, 0.56, 16, 16, {
      camberX: 0.055,
      camberY: 0.015,
    })
  );
  const torsoMesh = new THREE.Mesh(torsoGeo, torsoMat);
  torsoMesh.name = 'TorsoMesh';
  torsoMesh.position.set(0, 0.06, 0); // spans local y = -0.22..+0.34 -> world y = 0.78..1.34
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  chest.add(torsoMesh);

  // ---- 2. Collar Headphones Layer (sits around shirt collar, no clipping!) ----
  const headphonesSurf = paintCollarHeadphonesLayer();
  const headphonesMat = buildStandardIllustratedMat(headphonesSurf, 3.2, {
    isSkin: false,
    rimColor: '#93c5fd',
    rimStrength: 0.24,
  });
  const headphonesGeo = track(
    createCamberedPlaneGeometry(0.32, 0.32, 10, 10, {
      camberX: 0.042,
      camberY: 0.012,
    })
  );
  const headphonesMesh = new THREE.Mesh(headphonesGeo, headphonesMat);
  headphonesMesh.name = 'CollarHeadphonesMesh';
  headphonesMesh.position.set(0, 0.102, 0.062);
  headphonesMesh.receiveShadow = true;
  chest.add(headphonesMesh);

  // ---- 3. Head + Pompadour + Expression Overlays ----
  const headPivot = new THREE.Group();
  headPivot.name = 'Head';
  headPivot.position.set(0, 0.298, 0.018); // nestled cleanly down into shirt collar (zero cyan neck gap)
  chest.add(headPivot);

  const headSurf = paintHeadBaseLayer();
  const headMat = buildStandardIllustratedMat(headSurf, 2.4, {
    isSkin: true,
    rimColor: '#fed7aa',
    rimStrength: 0.20,
  });
  const headGeo = track(
    createCamberedPlaneGeometry(0.43, 0.39, 16, 18, {
      pivotY: -0.35, // pivot near upper neck / jaw base
      camberX: 0.058,
      camberY: 0.020,
    })
  );
  const headMesh = new THREE.Mesh(headGeo, headMat);
  headMesh.name = 'HeadBaseMesh';
  headMesh.position.set(0, 0.01, 0);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headPivot.add(headMesh);

  // Expression overlay materials (crisp inked decals with tight alpha cutoff — no rectangular shader haze)
  const makeExprOverlay = (
    tex: THREE.CanvasTexture,
    w: number,
    h: number,
    zOffset: number,
    yOffset: number
  ): { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial } => {
    const mat = track(
      new THREE.MeshStandardMaterial({
        map: track(tex),
        roughness: 0.58,
        metalness: 0.0,
        envMapIntensity: 0.18,
        transparent: true,
        alphaTest: 0.18,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
    );
    const geo = track(createCamberedPlaneGeometry(w, h, 8, 4, { camberX: 0.016 }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, yOffset, zOffset);
    headPivot.add(mesh);
    return { mesh, mat };
  };

  // Exact canvas-to-headPivot mapping (height=0.39m, pivotY=-0.35, headMesh.y=0.01):
  // headPivotY = 0.3415 - (canvasY / 1024) * 0.39
  const browBaseY = 0.144;
  const browsExpr = makeExprOverlay(paintBrowsOverlay(), 0.175, 0.048, 0.068, browBaseY);
  const blinkExpr = makeExprOverlay(paintEyelidBlinkOverlay(), 0.175, 0.048, 0.069, 0.123);
  blinkExpr.mesh.visible = false;
  const mouthGrooveExpr = makeExprOverlay(paintMouthOverlay('groove'), 0.100, 0.052, 0.067, 0.052);
  const mouthLaughExpr = makeExprOverlay(paintMouthOverlay('laugh'), 0.100, 0.052, 0.068, 0.052);
  mouthLaughExpr.mat.opacity = 0;
  mouthLaughExpr.mesh.visible = false;

  // ---- 4. Articulated 2-Bone 3D Rounded Arms & 5-Finger Swappable Hands ----
  // 3D cylindrical/tapered capsules avoid 2D edge-on ribbon foreshortening when arms reach forward!
  const upperLen = 0.265;
  const forearmLen = 0.255;

  const sleeveSurf = createDualPaintSurface(512, 512, 0.78);
  paintBollywoodShirtPattern(sleeveSurf.aCtx, sleeveSurf.hCtx, 512, 512, 0.85);
  const sleeve3dMat = buildStandardIllustratedMat(sleeveSurf, 2.0, {
    isSkin: false,
    alphaTest: 0.01,
    rimColor: '#60a5fa',
    rimStrength: 0.22,
  });

  const armSkin3dMat = track(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: PALETTE.skinBase,
        roughness: 0.62,
        metalness: 0.0,
      }),
      {
        shadowTintHex: '#2c1522',
        shadowTintStrength: 0.16,
        rimColorHex: '#fed7aa',
        rimStrength: 0.20,
        rimMin: 0.72,
        rimMax: 0.98,
        skinWrapStrength: 0.85,
      }
    )
  );

  const wristbandMat = track(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: PALETTE.crimson, roughness: 0.72, metalness: 0.0 }),
      { shadowTintHex: '#2c1522', shadowTintStrength: 0.14, rimColorHex: '#fbbf24', rimStrength: 0.2 }
    )
  );
  const trackerBandMat = track(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: PALETTE.trackerDark, roughness: 0.32, metalness: 0.15 }),
      { shadowTintHex: '#101428', shadowTintStrength: 0.14, rimColorHex: '#93c5fd', rimStrength: 0.22 }
    )
  );

  const sleeveConeGeo = track(new THREE.CylinderGeometry(0.046, 0.058, 0.136, 16));
  sleeveConeGeo.translate(0, -0.064, 0);
  const shoulderCapGeo = track(new THREE.SphereGeometry(0.036, 14, 10));
  const bicepGeo = track(new THREE.CylinderGeometry(0.044, 0.038, upperLen - 0.072, 14));
  bicepGeo.translate(0, -0.072 - (upperLen - 0.072) * 0.5, 0);
  const elbowCapGeo = track(new THREE.SphereGeometry(0.038, 12, 10));
  elbowCapGeo.translate(0, -upperLen, 0);

  const forearmTubeGeo = track(new THREE.CylinderGeometry(0.037, 0.029, forearmLen, 14));
  forearmTubeGeo.translate(0, -forearmLen * 0.5, 0);

  const bandRingGeo = track(new THREE.CylinderGeometry(0.033, 0.032, 0.038, 14));
  const trackerPodGeo = track(new THREE.BoxGeometry(0.026, 0.034, 0.016));

  const make3dUpperArm = (name: string): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    const sCap = new THREE.Mesh(shoulderCapGeo, sleeve3dMat);
    const sCone = new THREE.Mesh(sleeveConeGeo, sleeve3dMat);
    const bicep = new THREE.Mesh(bicepGeo, armSkin3dMat);
    const eCap = new THREE.Mesh(elbowCapGeo, armSkin3dMat);
    [sCap, sCone, bicep, eCap].forEach((m) => {
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    });
    root.add(g);
    return g;
  };

  const make3dForearm = (name: string, side: 'R' | 'L'): THREE.Group => {
    const g = new THREE.Group();
    g.name = name;
    const tube = new THREE.Mesh(forearmTubeGeo, armSkin3dMat);
    tube.castShadow = true;
    tube.receiveShadow = true;
    g.add(tube);

    const band = new THREE.Mesh(bandRingGeo, side === 'R' ? wristbandMat : trackerBandMat);
    band.position.set(0, -forearmLen + 0.026, 0);
    g.add(band);

    if (side === 'L') {
      const pod = new THREE.Mesh(trackerPodGeo, trackerBandMat);
      pod.position.set(0, -forearmLen + 0.026, 0.028);
      g.add(pod);
    }
    root.add(g);
    return g;
  };

  const upperArmRMesh = make3dUpperArm('UpperArm_R');
  const forearmRMesh = make3dForearm('Forearm_R', 'R');
  const upperArmLMesh = make3dUpperArm('UpperArm_L');
  const forearmLMesh = make3dForearm('Forearm_L', 'L');

  // Hand Atlas (3 cols x 2 rows)
  const handAtlas = paintHandAtlas();
  const handMat = buildStandardIllustratedMat(handAtlas, 2.7, {
    isSkin: true,
    rimColor: '#fed7aa',
    rimStrength: 0.22,
  });

  const handGroupR = new THREE.Group();
  handGroupR.name = 'HandGroup_R';
  root.add(handGroupR);

  const handGroupL = new THREE.Group();
  handGroupL.name = 'HandGroup_L';
  root.add(handGroupL);

  const makeHandVariantSet = (
    parent: THREE.Group,
    isRight: boolean
  ): Record<HandPoseVariant, THREE.Mesh> => {
    const v0 = isRight ? 0.5 : 0.0;
    const v1 = isRight ? 1.0 : 0.5;
    const cw = 1 / 3;

    const buildHand = (pose: HandPoseVariant, col: number, pivotY: number): THREE.Mesh => {
      const geo = track(
        createCamberedPlaneGeometry(0.145, 0.215, 6, 8, {
          pivotY,
          camberX: 0.016,
          uvRect: [col * cw, v0, (col + 1) * cw, v1],
        })
      );
      const m = new THREE.Mesh(geo, handMat);
      m.name = `Hand_${isRight ? 'R' : 'L'}_${pose}`;
      m.visible = false;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    return {
      // 'celebrate' has wrist at bottom (y=424/512 -> pivotY = -0.328, fingers extend UPWARD)
      celebrate: buildHand('celebrate', 0, -0.328),
      // 'mixer' & 'deck' have wrist at top (y=92/512 -> pivotY = +0.320, fingers extend FORWARD-DOWNWARD)
      mixer: buildHand('mixer', 1, 0.320),
      deck: buildHand('deck', 2, 0.320),
    };
  };

  const handsR = makeHandVariantSet(handGroupR, true);
  const handsL = makeHandVariantSet(handGroupL, false);

  // Anatomical shoulder sockets nested tightly BEHIND torso shirt corners (zero protruding cap bumps!)
  const shoulderAnchorR = new THREE.Object3D();
  shoulderAnchorR.position.set(-0.178, 0.194, -0.054);
  chest.add(shoulderAnchorR);

  const shoulderAnchorL = new THREE.Object3D();
  shoulderAnchorL.position.set(0.178, 0.194, -0.054);
  chest.add(shoulderAnchorL);

  const desiredHandR = new THREE.Vector3();
  const desiredHandL = new THREE.Vector3();
  const handOffsetTmp = new THREE.Vector3();
  const handLookEuler = new THREE.Euler();

  const stateMem = {
    weightX: 0,
    bounceY: 0,
    torsoLean: 0.06,
    torsoTwist: 0,
    chestLean: 0.04,
    headPitch: 0.04,
    headYaw: 0,
    headRoll: 0,
    handTargetR: new THREE.Vector3(-0.08, 1.09, 0.22),
    handTargetL: new THREE.Vector3(0.24, 1.12, 0.08),
    blinkTimer: 2.4,
    blinkVal: 0,
    smileBlend: 0.35,
    laughBlend: 0.0,
    browLift: 0.15,
  };

  const setActiveHandPose = (
    set: Record<HandPoseVariant, THREE.Mesh>,
    active: HandPoseVariant
  ) => {
    set.celebrate.visible = active === 'celebrate';
    set.mixer.visible = active === 'mixer';
    set.deck.visible = active === 'deck';
  };

  return {
    root,
    update: ({ dt, timeSec, snap, crossfaderPos, deckATouch, deckBTouch, isStill }) => {
      // 1. Real Audio/Deck State Machine
      let actionState: DjActionState = 'idle';
      if (!snap.isPlaying) {
        actionState = 'idle';
      } else if (snap.mode === 'drop') {
        actionState = 'celebration';
      } else if (snap.mode === 'transition') {
        actionState = 'mixerInteraction';
      } else if (snap.mode === 'buildup' || Math.sin(timeSec * 0.42) > 0.42) {
        actionState = 'deckInteraction';
      } else {
        actionState = 'beatResponse';
      }

      const k = isStill ? 1 : 1 - Math.exp(-dt * 9.0);
      const kSlow = isStill ? 1 : 1 - Math.exp(-dt * 4.8);

      const phase = isStill ? 0.35 : snap.beatPhase * Math.PI * 2;
      const sway = snap.isPlaying ? Math.sin(phase * 0.5) : Math.sin(timeSec * 0.7) * 0.18;
      const pulse = snap.isPlaying ? snap.beatPulse * 0.024 : Math.sin(timeSec * 1.2) * 0.003;

      // 2. Torso Sway, Groove Bounce & Lean
      const deckLeftActive = snap.activeDeckSide
        ? snap.activeDeckSide === 'left'
        : Math.sin(timeSec * 0.38) >= 0;

      let targetWeight = sway * 0.026;
      let targetLean = snap.isPlaying ? 0.10 + snap.energy * 0.05 : 0.04;
      let targetTwist = -sway * 0.07;

      if (actionState === 'celebration') {
        targetWeight = -0.035;
        targetLean = 0.05;
        targetTwist = -0.12;
      } else if (actionState === 'deckInteraction') {
        targetWeight = deckLeftActive ? -0.045 : 0.045;
        targetLean = 0.18;
        targetTwist = deckLeftActive ? -0.22 : 0.22;
      } else if (actionState === 'mixerInteraction') {
        targetWeight = (snap.crossfaderNorm - 0.5) * 0.04;
        targetLean = 0.16;
        targetTwist = 0.04;
      }

      stateMem.weightX += (targetWeight - stateMem.weightX) * kSlow;
      stateMem.bounceY += (pulse - stateMem.bounceY) * k;
      stateMem.torsoLean += (targetLean - stateMem.torsoLean) * kSlow;
      stateMem.torsoTwist += (targetTwist - stateMem.torsoTwist) * kSlow;
      stateMem.chestLean += (targetLean * 0.5 - stateMem.chestLean) * kSlow;

      spine.position.set(
        spineBasePos.x + stateMem.weightX,
        spineBasePos.y - stateMem.bounceY,
        spineBasePos.z
      );
      spine.rotation.set(stateMem.torsoLean * 0.42, stateMem.torsoTwist * 0.42, -stateMem.weightX * 0.45);

      const breath = isStill ? 0 : Math.sin(timeSec * 1.9) * 0.01;
      chest.rotation.set(stateMem.chestLean + breath, stateMem.torsoTwist * 0.55, -stateMem.weightX * 0.25);

      // 3. Rhythmic Head Bob & Gaze Tracking
      const headBob = snap.isPlaying ? Math.sin(phase - 0.5) * 0.068 * (0.45 + snap.energy * 0.55) : 0;
      const targetYaw =
        actionState === 'deckInteraction'
          ? (deckLeftActive ? -0.20 : 0.20)
          : actionState === 'mixerInteraction'
            ? (snap.crossfaderNorm - 0.5) * 0.16
            : Math.sin(timeSec * 0.55) * 0.08;
      const targetPitch =
        actionState === 'mixerInteraction' || actionState === 'deckInteraction'
          ? 0.075 + headBob
          : actionState === 'celebration'
            ? 0.015 + headBob
            : 0.03 + headBob;

      stateMem.headPitch += (targetPitch - stateMem.headPitch) * k;
      stateMem.headYaw += (targetYaw - stateMem.headYaw) * kSlow;
      stateMem.headRoll += (-stateMem.weightX * 0.75 - stateMem.headRoll) * kSlow;
      headPivot.rotation.set(stateMem.headPitch, stateMem.headYaw, stateMem.headRoll);

      root.updateMatrixWorld(true);

      // 4. Arm Wrist Targets & Swappable 5-Finger Hand Variants
      let poseR: HandPoseVariant = 'mixer';
      let poseL: HandPoseVariant = 'mixer';

      if (actionState === 'mixerInteraction') {
        desiredHandR.copy(crossfaderPos).add(handOffsetTmp.set(-0.02, 0.095, -0.105));
        desiredHandL.set(0.15, 1.11 + pulse * 0.4, 0.15);
        poseR = 'mixer';
        poseL = 'mixer';
      } else if (actionState === 'deckInteraction') {
        const scratchX = isStill ? 0 : Math.sin(timeSec * 5.2) * 0.030;
        const scratchZ = isStill ? 0 : Math.cos(timeSec * 5.2) * 0.018;
        if (deckLeftActive) {
          desiredHandR.copy(deckATouch).add(handOffsetTmp.set(0.08 + scratchX, 0.095, -0.075 + scratchZ));
          desiredHandL.set(0.13, 1.105, 0.16);
          poseR = 'deck';
          poseL = 'mixer';
        } else {
          desiredHandR.copy(crossfaderPos).add(handOffsetTmp.set(-0.01, 0.095, -0.10));
          desiredHandL.copy(deckBTouch).add(handOffsetTmp.set(-0.08 + scratchX, 0.095, -0.075 + scratchZ));
          poseR = 'mixer';
          poseL = 'deck';
        }
      } else if (actionState === 'celebration') {
        // Classic iconic DHUN pose: Right hand on mixer, Left 5-finger hand raised cheering!
        desiredHandR.copy(crossfaderPos).add(handOffsetTmp.set(-0.03, 0.092, -0.11));
        desiredHandL.set(0.36, 1.44 + (isStill ? 0 : Math.sin(phase) * 0.026), -0.01);
        poseR = 'mixer';
        poseL = 'celebrate';
      } else if (actionState === 'beatResponse') {
        desiredHandR.set(-0.06 + sway * 0.025, 1.095 + pulse * 0.45, 0.19);
        if (snap.energy > 0.62) {
          desiredHandL.set(0.32 + sway * 0.02, 1.33 + pulse * 0.7, 0.01);
          poseL = 'celebrate';
        } else {
          desiredHandL.set(0.22 + sway * 0.02, 1.13 + pulse * 0.6, 0.10);
          poseL = 'mixer';
        }
        poseR = 'mixer';
      } else {
        desiredHandR.set(-0.18, 1.065 + pulse * 0.25, 0.08);
        desiredHandL.set(0.22, 1.065 + pulse * 0.25, 0.06);
        poseR = 'mixer';
        poseL = 'mixer';
      }

      stateMem.handTargetR.lerp(desiredHandR, kSlow);
      stateMem.handTargetL.lerp(desiredHandL, kSlow);

      shoulderAnchorR.getWorldPosition(_vShoulderR);
      shoulderAnchorL.getWorldPosition(_vShoulderL);

      _vPoleR.set(-0.68, -0.58, -0.34);
      _vPoleL.set(
        poseL === 'celebrate' ? 0.78 : 0.68,
        poseL === 'celebrate' ? -0.62 : -0.58,
        poseL === 'celebrate' ? -0.10 : -0.34
      );

      solveTwoBoneIK(_vShoulderR, stateMem.handTargetR, upperLen, forearmLen, _vPoleR, _vElbowR, _vWristR);
      solveTwoBoneIK(_vShoulderL, stateMem.handTargetL, upperLen, forearmLen, _vPoleL, _vElbowL, _vWristL);

      // Slight forward Z layering at elbow/wrist keeps joint caps overlapped cleanly
      orientIllustratedLimbSegment(upperArmRMesh, root, _vShoulderR, _vElbowR, 0.0);
      orientIllustratedLimbSegment(forearmRMesh, root, _vElbowR, _vWristR, 0.005);
      orientIllustratedLimbSegment(upperArmLMesh, root, _vShoulderL, _vElbowL, 0.0);
      orientIllustratedLimbSegment(forearmLMesh, root, _vElbowL, _vWristL, 0.005);

      // Position and orient swappable 5-finger hands right inside wrist cuff
      setActiveHandPose(handsR, poseR);
      setActiveHandPose(handsL, poseL);

      const positionHand = (
        group: THREE.Group,
        wristWorld: THREE.Vector3,
        elbowWorld: THREE.Vector3,
        pose: HandPoseVariant,
        isRight: boolean
      ) => {
        group.position.copy(wristWorld);
        root.worldToLocal(group.position);
        // Center wrist inside 3D cuff ring without forward/back seam notch
        group.position.z += pose === 'celebrate' ? 0.001 : -0.002;

        if (pose === 'celebrate') {
          const dx = wristWorld.x - elbowWorld.x;
          const dy = Math.max(0.08, wristWorld.y - elbowWorld.y);
          const tiltZ = -Math.atan2(dx, dy) * 0.45 + (isRight ? -0.06 : 0.06);
          group.rotation.set(0.06, isRight ? 0.10 : -0.10, tiltZ);
        } else {
          // Angled downward-forward over mixer faders or jog platter
          const pitchX = pose === 'deck' ? -0.96 : -0.82;
          const yawY = isRight ? 0.18 : -0.18;
          const rollZ = isRight ? -0.10 : 0.10;
          handLookEuler.set(pitchX, yawY, rollZ, 'YXZ');
          group.quaternion.setFromEuler(handLookEuler);
        }
      };

      positionHand(handGroupR, _vWristR, _vElbowR, poseR, true);
      positionHand(handGroupL, _vWristL, _vElbowL, poseL, false);

      // 5. Real Blinking & Joyful Smile/Laugh Facial Expressions (ZERO fake lip-sync)
      if (!isStill) {
        stateMem.blinkTimer -= dt;
        if (stateMem.blinkTimer <= 0) {
          stateMem.blinkVal = 1.0;
          stateMem.blinkTimer = 2.7 + (Math.sin(timeSec * 5.7) + 1.0) * 1.1;
        }
        stateMem.blinkVal = Math.max(0, stateMem.blinkVal - dt * 7.5);
      } else {
        stateMem.blinkVal = 0;
      }

      if (stateMem.blinkVal > 0.02) {
        blinkExpr.mesh.visible = true;
        const e = Math.sin(Math.min(1, stateMem.blinkVal) * Math.PI * 0.5);
        blinkExpr.mesh.scale.y = 0.25 + 0.85 * e;
        blinkExpr.mat.opacity = Math.min(1, e * 1.25);
      } else {
        blinkExpr.mesh.visible = false;
      }

      // Smooth transition between relaxed groove smile and beaming open celebration laugh
      const celebAmt =
        actionState === 'celebration'
          ? 1.0
          : snap.isPlaying
            ? Math.max(0, (snap.energy - 0.55) * 1.35)
            : 0.0;
      stateMem.laughBlend += (Math.min(1, celebAmt) - stateMem.laughBlend) * kSlow;
      stateMem.smileBlend = 1.0 - stateMem.laughBlend;

      mouthGrooveExpr.mat.opacity = stateMem.smileBlend;
      mouthGrooveExpr.mesh.visible = stateMem.smileBlend > 0.02;
      mouthLaughExpr.mat.opacity = stateMem.laughBlend;
      mouthLaughExpr.mesh.visible = stateMem.laughBlend > 0.02;

      const targetBrow =
        actionState === 'celebration'
          ? 0.0062
          : actionState === 'deckInteraction'
            ? 0.0012
            : snap.isPlaying
              ? 0.0028 + snap.beatPulse * 0.0016
              : 0.0012;
      stateMem.browLift += (targetBrow - stateMem.browLift) * kSlow;
      browsExpr.mesh.position.y = browBaseY + stateMem.browLift;
      browsExpr.mesh.rotation.z = actionState === 'deckInteraction' ? 0.0 : sway * 0.02;

      return { state: actionState };
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
