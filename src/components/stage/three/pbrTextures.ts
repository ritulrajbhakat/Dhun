import * as THREE from 'three';

export interface DjPbrTextureSet {
  brushedMetalNormal: THREE.CanvasTexture;
  brushedMetalRoughness: THREE.CanvasTexture;
  boothApronMap: THREE.CanvasTexture;
  boothWoodAlbedo: THREE.CanvasTexture;
  boothWoodNormal: THREE.CanvasTexture;
  boothWoodRoughness: THREE.CanvasTexture;
  boothArchPanelMap: THREE.CanvasTexture;
  boothFriezeMap: THREE.CanvasTexture;
  boothPilasterMap: THREE.CanvasTexture;
  vinylNormal: THREE.CanvasTexture;
  vinylLabelA: THREE.CanvasTexture;
  vinylLabelB: THREE.CanvasTexture;
  speakerGrilleMap: THREE.CanvasTexture;
  speakerCabNormal: THREE.CanvasTexture;
  dhunPlateMap: THREE.CanvasTexture;
  mixerOledMap: THREE.CanvasTexture;
  mixerFaceplateMap: THREE.CanvasTexture;
  deckFaceplateMap: THREE.CanvasTexture;
  jackPanelMap: THREE.CanvasTexture;
  skinAlbedo: THREE.CanvasTexture;
  skinNormal: THREE.CanvasTexture;
  skinRoughness: THREE.CanvasTexture;
  eyeIrisMap: THREE.CanvasTexture;
  hairAlbedo: THREE.CanvasTexture;
  hairNormal: THREE.CanvasTexture;
  shirtAlbedo: THREE.CanvasTexture;
  shirtNormal: THREE.CanvasTexture;
  marigoldAlbedo: THREE.CanvasTexture;
  marigoldLeafAlbedo: THREE.CanvasTexture;
  disposeAll: () => void;
}

// Fast deterministic PRNG so surface grain/pores never jitter or re-randomize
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

function toTexture(
  canvas: HTMLCanvasElement,
  options: { srgb?: boolean; repeat?: [number, number]; clamp?: boolean } = {}
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = options.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = options.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  if (options.repeat) {
    tex.repeat.set(options.repeat[0], options.repeat[1]);
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Generate tangent-space normal map from a height callback h(x, y) in [0, 1]
function buildNormalFromHeight(
  size: number,
  strength: number,
  heightFn: (x: number, y: number) => number
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = heightFn(x / size, y / size);
    }
  }
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(canvas);
}

// Helper to paint an illustrated scalloped/bracketed plaque contour matching the 3D beveled backing shape
function traceScallopedPlaquePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  earR: number
): void {
  const cy = y + h * 0.5;
  const insetX = earR * 1.15;
  ctx.beginPath();
  // Top horizontal edge -> top-right inward step -> right ear arc -> bottom-right step
  ctx.moveTo(x + insetX, y);
  ctx.lineTo(x + w - insetX, y);
  ctx.quadraticCurveTo(x + w - insetX * 0.55, y + h * 0.12, x + w - insetX * 0.42, cy - earR * 0.85);
  ctx.arc(x + w - earR * 0.95, cy, earR * 0.85, -Math.PI * 0.36, Math.PI * 0.36);
  ctx.quadraticCurveTo(x + w - insetX * 0.55, y + h * 0.88, x + w - insetX, y + h);
  ctx.lineTo(x + insetX, y + h);
  ctx.quadraticCurveTo(x + insetX * 0.55, y + h * 0.88, x + insetX * 0.42, cy + earR * 0.85);
  ctx.arc(x + earR * 0.95, cy, earR * 0.85, Math.PI * 0.64, Math.PI * 1.36);
  ctx.quadraticCurveTo(x + insetX * 0.55, y + h * 0.12, x + insetX, y);
  ctx.closePath();
}

export function createDjPbrTextures(): DjPbrTextureSet {
  const allTextures: THREE.CanvasTexture[] = [];
  const track = <T extends THREE.CanvasTexture>(t: T): T => {
    allTextures.push(t);
    return t;
  };
  const rand = mulberry32(20261225);

  // 1. Brushed Anisotropic Metal (decks, mixer faceplate, frame bevels)
  const brushedMetalNormal = track(
    buildNormalFromHeight(256, 2.2, (x, y) => {
      const streak = Math.sin(y * 290 + Math.sin(x * 18) * 1.4) * 0.5 + 0.5;
      const fine = Math.sin(y * 620 + x * 12) * 0.25 + 0.5;
      return streak * 0.7 + fine * 0.3;
    })
  );

  const [metalRoughC, metalRoughCtx] = makeCanvas(256, 256);
  metalRoughCtx.fillStyle = '#5a5a5a'; // ~0.35 base roughness
  metalRoughCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 480; i++) {
    const y = rand() * 256;
    const v = 64 + Math.floor(rand() * 48);
    metalRoughCtx.fillStyle = `rgb(${v},${v},${v})`;
    metalRoughCtx.fillRect(0, y, 256, 1 + rand() * 1.5);
  }
  const brushedMetalRoughness = track(toTexture(metalRoughC));

  // 2A. Rich Dark Espresso Wood Console & Carved Trim Texture
  const [woodAlbC, woodAlbCtx] = makeCanvas(512, 512);
  const woodGrad = woodAlbCtx.createLinearGradient(0, 0, 512, 512);
  woodGrad.addColorStop(0, '#2a1511');
  woodGrad.addColorStop(0.5, '#341b15');
  woodGrad.addColorStop(1, '#23110e');
  woodAlbCtx.fillStyle = woodGrad;
  woodAlbCtx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 2) {
    const wave = Math.sin(y * 0.08) * 14;
    const dark = rand() > 0.48;
    woodAlbCtx.strokeStyle = dark ? 'rgba(14, 6, 5, 0.32)' : 'rgba(116, 62, 38, 0.16)';
    woodAlbCtx.lineWidth = 1 + rand() * 2.2;
    woodAlbCtx.beginPath();
    woodAlbCtx.moveTo(0, y);
    woodAlbCtx.bezierCurveTo(170, y + wave, 340, y - wave, 512, y + (rand() - 0.5) * 6);
    woodAlbCtx.stroke();
  }
  // Subtle wood knots & painterly edge highlights
  for (let i = 0; i < 900; i++) {
    woodAlbCtx.fillStyle = rand() > 0.5 ? 'rgba(155, 89, 52, 0.05)' : 'rgba(8, 4, 4, 0.10)';
    woodAlbCtx.fillRect(rand() * 512, rand() * 512, 10 + rand() * 24, 1.5);
  }
  const boothWoodAlbedo = track(toTexture(woodAlbC, { srgb: true }));

  const boothWoodNormal = track(
    buildNormalFromHeight(256, 2.35, (x, y) => {
      const grain = Math.sin(y * 145 + Math.sin(x * 20) * 3.4) * 0.5 + 0.5;
      const pore = Math.sin(x * 110 + y * 36) * 0.22 + 0.5;
      return grain * 0.75 + pore * 0.25;
    })
  );

  const [woodRoughC, woodRoughCtx] = makeCanvas(256, 256);
  woodRoughCtx.fillStyle = '#a8a8a8'; // ~0.66 satin-oiled wood finish
  woodRoughCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 700; i++) {
    const shade = 140 + Math.floor(rand() * 62);
    woodRoughCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    woodRoughCtx.fillRect(rand() * 256, rand() * 256, 8 + rand() * 18, 1.5 + rand() * 3.5);
  }
  const boothWoodRoughness = track(toTexture(woodRoughC));

  // 2B. Upper Ornamental Frieze Texture (Rajasthani scalloped arches, ink contours, teal/gold inlays)
  const [friezeC, friezeCtx] = makeCanvas(1024, 160);
  const frBg = friezeCtx.createLinearGradient(0, 0, 0, 160);
  frBg.addColorStop(0, '#3e1116');
  frBg.addColorStop(0.4, '#6e1d22');
  frBg.addColorStop(1, '#310d11');
  friezeCtx.fillStyle = frBg;
  friezeCtx.fillRect(0, 0, 1024, 160);

  // Top & bottom brass-gold border rails with dark ink contours
  friezeCtx.fillStyle = '#d97706';
  friezeCtx.fillRect(0, 8, 1024, 10);
  friezeCtx.fillRect(0, 142, 1024, 10);
  friezeCtx.strokeStyle = '#180709';
  friezeCtx.lineWidth = 3;
  friezeCtx.strokeRect(0, 8, 1024, 10);
  friezeCtx.strokeRect(0, 142, 1024, 10);

  // Scalloped rhythmic frieze arches (16 arches across booth width)
  const fStep = 64;
  for (let i = 0; i < 16; i++) {
    const x = i * fStep;
    const cx = x + fStep * 0.5;
    // Teal chevron spandrels
    friezeCtx.fillStyle = '#0f5e61';
    friezeCtx.beginPath();
    friezeCtx.moveTo(x, 20);
    friezeCtx.lineTo(x + fStep, 20);
    friezeCtx.lineTo(cx, 72);
    friezeCtx.closePath();
    friezeCtx.fill();
    friezeCtx.strokeStyle = '#180709';
    friezeCtx.lineWidth = 2.5;
    friezeCtx.stroke();

    // Scalloped golden arch
    friezeCtx.fillStyle = '#c2410c';
    friezeCtx.beginPath();
    friezeCtx.moveTo(x + 5, 138);
    friezeCtx.lineTo(x + 5, 76);
    friezeCtx.quadraticCurveTo(cx, 30, x + fStep - 5, 76);
    friezeCtx.lineTo(x + fStep - 5, 138);
    friezeCtx.closePath();
    friezeCtx.fill();
    friezeCtx.strokeStyle = '#fbbf24';
    friezeCtx.lineWidth = 3.5;
    friezeCtx.stroke();

    // Inner cream pearl dot & teal diamond
    friezeCtx.fillStyle = '#fef3c7';
    friezeCtx.beginPath();
    friezeCtx.arc(cx, 54, 4.5, 0, Math.PI * 2);
    friezeCtx.fill();

    friezeCtx.fillStyle = '#115e59';
    friezeCtx.beginPath();
    friezeCtx.moveTo(cx, 74);
    friezeCtx.lineTo(cx + 13, 102);
    friezeCtx.lineTo(cx, 130);
    friezeCtx.lineTo(cx - 13, 102);
    friezeCtx.closePath();
    friezeCtx.fill();
    friezeCtx.strokeStyle = '#f59e0b';
    friezeCtx.lineWidth = 2;
    friezeCtx.stroke();
  }
  // Baked top & bottom ambient occlusion under espresso lip
  const frAoTop = friezeCtx.createLinearGradient(0, 0, 0, 42);
  frAoTop.addColorStop(0, 'rgba(6, 2, 8, 0.78)');
  frAoTop.addColorStop(1, 'rgba(6, 2, 8, 0)');
  friezeCtx.fillStyle = frAoTop;
  friezeCtx.fillRect(0, 0, 1024, 42);
  const boothFriezeMap = track(toTexture(friezeC, { srgb: true }));

  // 2C. Recessed Rajasthani Folk Arch Panel Texture (for inside each 3D beveled arch bay)
  const [archC, archCtx] = makeCanvas(512, 512);
  const archBg = archCtx.createRadialGradient(256, 220, 30, 256, 256, 310);
  archBg.addColorStop(0, '#8a2521');
  archBg.addColorStop(0.55, '#5a161a');
  archBg.addColorStop(1, '#26090e');
  archCtx.fillStyle = archBg;
  archCtx.fillRect(0, 0, 512, 512);

  // Outer teal frame border inside recess
  archCtx.strokeStyle = '#0d6e6e';
  archCtx.lineWidth = 26;
  archCtx.strokeRect(18, 18, 476, 476);
  archCtx.strokeStyle = '#fbbf24';
  archCtx.lineWidth = 4;
  archCtx.strokeRect(32, 32, 448, 448);

  // Ornate cusped Mehrab Arch painted outline + inner dark shadow
  archCtx.fillStyle = '#380e14';
  archCtx.beginPath();
  archCtx.moveTo(64, 440);
  archCtx.lineTo(64, 195);
  archCtx.bezierCurveTo(64, 110, 170, 68, 256, 48);
  archCtx.bezierCurveTo(342, 68, 448, 110, 448, 195);
  archCtx.lineTo(448, 440);
  archCtx.closePath();
  archCtx.fill();
  archCtx.strokeStyle = '#140608';
  archCtx.lineWidth = 8;
  archCtx.stroke();
  archCtx.strokeStyle = '#f59e0b';
  archCtx.lineWidth = 4;
  archCtx.stroke();

  // Central golden Rajasthani lotus mandala inside arch
  for (let ring = 0; ring < 2; ring++) {
    const petals = ring === 0 ? 12 : 8;
    const rad = ring === 0 ? 96 : 56;
    for (let p = 0; p < petals; p++) {
      const a = (p / petals) * Math.PI * 2;
      archCtx.save();
      archCtx.translate(256, 232);
      archCtx.rotate(a);
      archCtx.fillStyle = ring === 0 ? '#0f766e' : '#d97706';
      archCtx.beginPath();
      archCtx.moveTo(0, -rad * 0.28);
      archCtx.quadraticCurveTo(18, -rad * 0.72, 0, -rad);
      archCtx.quadraticCurveTo(-18, -rad * 0.72, 0, -rad * 0.28);
      archCtx.fill();
      archCtx.strokeStyle = '#180709';
      archCtx.lineWidth = 2;
      archCtx.stroke();
      archCtx.restore();
    }
  }
  archCtx.fillStyle = '#fbbf24';
  archCtx.beginPath();
  archCtx.arc(256, 232, 24, 0, Math.PI * 2);
  archCtx.fill();
  archCtx.strokeStyle = '#180709';
  archCtx.lineWidth = 3;
  archCtx.stroke();

  // Bottom lotus-chevron folk border (matches lower booth motifs in reference!)
  for (let i = 0; i < 6; i++) {
    const bx = 56 + i * 66;
    archCtx.fillStyle = i % 2 === 0 ? '#0f766e' : '#d97706';
    archCtx.beginPath();
    archCtx.moveTo(bx, 444);
    archCtx.lineTo(bx + 33, 376);
    archCtx.lineTo(bx + 66, 444);
    archCtx.closePath();
    archCtx.fill();
    archCtx.strokeStyle = '#140608';
    archCtx.lineWidth = 2.5;
    archCtx.stroke();

    archCtx.fillStyle = '#fef08a';
    archCtx.beginPath();
    archCtx.arc(bx + 33, 418, 5, 0, Math.PI * 2);
    archCtx.fill();
  }

  // Deep recessed AO perimeter vignette (makes recessed panel read with rich shadow depth!)
  const archAo = archCtx.createRadialGradient(256, 256, 130, 256, 256, 330);
  archAo.addColorStop(0, 'rgba(0,0,0,0)');
  archAo.addColorStop(1, 'rgba(8, 3, 10, 0.72)');
  archCtx.fillStyle = archAo;
  archCtx.fillRect(0, 0, 512, 512);
  // Subtle painterly brushwork patina
  for (let i = 0; i < 900; i++) {
    archCtx.fillStyle = rand() > 0.55 ? 'rgba(254, 240, 138, 0.035)' : 'rgba(10, 4, 12, 0.08)';
    archCtx.fillRect(rand() * 512, rand() * 512, 4 + rand() * 8, 2);
  }
  const boothArchPanelMap = track(toTexture(archC, { srgb: true }));

  // 2D. Vertical Carved Pilaster Inlay Texture (teal & gold lotus scrollwork)
  const [pilC, pilCtx] = makeCanvas(128, 512);
  pilCtx.fillStyle = '#0d4f52';
  pilCtx.fillRect(0, 0, 128, 512);
  pilCtx.strokeStyle = '#d97706';
  pilCtx.lineWidth = 8;
  pilCtx.strokeRect(8, 8, 112, 496);
  pilCtx.strokeStyle = '#180709';
  pilCtx.lineWidth = 3;
  pilCtx.strokeRect(14, 14, 100, 484);
  for (let py = 52; py < 470; py += 68) {
    pilCtx.fillStyle = '#fbbf24';
    pilCtx.beginPath();
    pilCtx.moveTo(64, py - 24);
    pilCtx.quadraticCurveTo(94, py, 64, py + 24);
    pilCtx.quadraticCurveTo(34, py, 64, py - 24);
    pilCtx.fill();
    pilCtx.strokeStyle = '#180709';
    pilCtx.lineWidth = 2.5;
    pilCtx.stroke();
    pilCtx.fillStyle = '#7c2320';
    pilCtx.beginPath();
    pilCtx.arc(64, py, 7, 0, Math.PI * 2);
    pilCtx.fill();
  }
  const boothPilasterMap = track(toTexture(pilC, { srgb: true }));

  // 2E. Legacy/Composite Booth Apron Map (preserved & upgraded for full compatibility)
  const [apronC, apronCtx] = makeCanvas(1024, 512);
  apronCtx.drawImage(friezeC, 0, 0, 1024, 104);
  apronCtx.drawImage(archC, 0, 104, 341, 408);
  apronCtx.drawImage(archC, 341, 104, 342, 408);
  apronCtx.drawImage(archC, 683, 104, 341, 408);
  const boothApronMap = track(toTexture(apronC, { srgb: true }));

  // 3. Concentric Vinyl Micro-Groove Normal Map + High-Contrast Deck A/B Labels
  const vinylNormal = track(
    buildNormalFromHeight(256, 3.4, (x, y) => {
      const dx = x - 0.5;
      const dy = y - 0.5;
      const dist = Math.sqrt(dx * dx + dy * dy);
      return 0.5 + 0.5 * Math.sin(dist * 380);
    })
  );

  const buildVinylLabel = (primary: string, ring: string, glowRim: string, code: string) => {
    const [vc, vctx] = makeCanvas(512, 512);
    vctx.fillStyle = '#0d1119';
    vctx.fillRect(0, 0, 512, 512);
    // Concentric vinyl grooves + subtle specular highlight bands
    for (let r = 104; r < 248; r += 5) {
      vctx.strokeStyle = r % 20 === 0 ? 'rgba(203, 213, 225, 0.14)' : 'rgba(255, 255, 255, 0.05)';
      vctx.lineWidth = 1.5;
      vctx.beginPath();
      vctx.arc(256, 256, r, 0, Math.PI * 2);
      vctx.stroke();
    }
    // Outer strobe timing dots on disc perimeter
    for (let a = 0; a < 48; a++) {
      const ang = (a / 48) * Math.PI * 2;
      vctx.fillStyle = a % 4 === 0 ? glowRim : 'rgba(226, 232, 240, 0.45)';
      vctx.beginPath();
      vctx.arc(256 + Math.cos(ang) * 238, 256 + Math.sin(ang) * 238, a % 4 === 0 ? 3.5 : 2.0, 0, Math.PI * 2);
      vctx.fill();
    }
    // Center printed label
    const lblGrad = vctx.createRadialGradient(256, 256, 12, 256, 256, 94);
    lblGrad.addColorStop(0, primary);
    lblGrad.addColorStop(1, '#091016');
    vctx.fillStyle = lblGrad;
    vctx.beginPath();
    vctx.arc(256, 256, 94, 0, Math.PI * 2);
    vctx.fill();
    vctx.strokeStyle = ring;
    vctx.lineWidth = 7;
    vctx.stroke();
    // Crisp high-contrast rotating cue stripe
    vctx.fillStyle = '#f8fafc';
    vctx.fillRect(251, 166, 10, 48);
    vctx.fillStyle = '#fef3c7';
    vctx.font = 'bold 30px sans-serif';
    vctx.textAlign = 'center';
    vctx.fillText(code, 256, 304);
    return track(toTexture(vc, { srgb: true }));
  };
  const vinylLabelA = buildVinylLabel('#0f766e', '#2dd4bf', '#5eead4', 'DECK A');
  const vinylLabelB = buildVinylLabel('#b45309', '#fbbf24', '#fcd34d', 'DECK B');

  // 4. Speaker Grille & Pebble Elastomer Cabinet Texture
  const [grilleC, grilleCtx] = makeCanvas(128, 128);
  grilleCtx.fillStyle = '#1c212b';
  grilleCtx.fillRect(0, 0, 128, 128);
  grilleCtx.fillStyle = '#04060a';
  for (let y = 4; y < 128; y += 8) {
    const off = (y / 8) % 2 === 0 ? 0 : 4;
    for (let x = 4; x < 128; x += 8) {
      grilleCtx.beginPath();
      grilleCtx.arc((x + off) % 128, y, 2.3, 0, Math.PI * 2);
      grilleCtx.fill();
    }
  }
  const speakerGrilleMap = track(toTexture(grilleC, { srgb: true, repeat: [3, 4] }));

  const speakerCabNormal = track(
    buildNormalFromHeight(128, 2.4, (x, y) => {
      const n1 = Math.sin(x * 190) * Math.cos(y * 190);
      const n2 = Math.sin((x + y) * 310);
      return 0.5 + 0.25 * n1 + 0.2 * n2;
    })
  );

  // 5. Sculpted Ornate Scalloped/Arched Antique-Brass DHUN Medallion Plaque (transparent corners!)
  const [plateC, plateCtx] = makeCanvas(768, 256);
  plateCtx.clearRect(0, 0, 768, 256);

  // Outer plaque silhouette matching 3D beveled backing plate
  traceScallopedPlaquePath(plateCtx, 18, 16, 732, 224, 52);
  const bronzeGrad = plateCtx.createLinearGradient(0, 16, 0, 240);
  bronzeGrad.addColorStop(0, '#78501c');
  bronzeGrad.addColorStop(0.28, '#533512');
  bronzeGrad.addColorStop(0.74, '#3d250b');
  bronzeGrad.addColorStop(1, '#261505');
  plateCtx.fillStyle = bronzeGrad;
  plateCtx.fill();

  // Outer warm-gold beveled rim & dark ink contour
  plateCtx.strokeStyle = '#180c04';
  plateCtx.lineWidth = 10;
  plateCtx.stroke();
  plateCtx.strokeStyle = '#fbbf24';
  plateCtx.lineWidth = 5;
  plateCtx.stroke();

  // Recessed inner panel with deep inner drop-shadow
  plateCtx.save();
  traceScallopedPlaquePath(plateCtx, 34, 30, 700, 196, 42);
  plateCtx.clip();
  const innerBg = plateCtx.createLinearGradient(0, 30, 0, 226);
  innerBg.addColorStop(0, '#1e1006');
  innerBg.addColorStop(0.22, '#3c230d');
  innerBg.addColorStop(0.8, '#4e2f12');
  innerBg.addColorStop(1, '#241306');
  plateCtx.fillStyle = innerBg;
  plateCtx.fillRect(0, 0, 768, 256);

  // Inner top drop-shadow cast by brass frame lip
  const innerShadow = plateCtx.createLinearGradient(0, 30, 0, 72);
  innerShadow.addColorStop(0, 'rgba(6, 2, 0, 0.85)');
  innerShadow.addColorStop(1, 'rgba(6, 2, 0, 0)');
  plateCtx.fillStyle = innerShadow;
  plateCtx.fillRect(0, 30, 768, 42);

  // Fine hammered antique brass patina
  for (let i = 0; i < 650; i++) {
    plateCtx.fillStyle = rand() > 0.5 ? 'rgba(253, 224, 71, 0.04)' : 'rgba(12, 6, 2, 0.14)';
    plateCtx.fillRect(rand() * 768, rand() * 256, 3 + rand() * 6, 2);
  }
  plateCtx.restore();

  // Double gold hairline border
  traceScallopedPlaquePath(plateCtx, 34, 30, 700, 196, 42);
  plateCtx.strokeStyle = '#d97706';
  plateCtx.lineWidth = 3;
  plateCtx.stroke();

  // Carved scrollwork corner flourishes (4 corners)
  const drawScroll = (cx: number, cy: number, sx: number, sy: number) => {
    plateCtx.save();
    plateCtx.translate(cx, cy);
    plateCtx.scale(sx, sy);
    plateCtx.strokeStyle = '#fbbf24';
    plateCtx.lineWidth = 3.2;
    plateCtx.beginPath();
    plateCtx.moveTo(0, 0);
    plateCtx.bezierCurveTo(22, -4, 36, 12, 24, 24);
    plateCtx.bezierCurveTo(14, 32, 6, 20, 14, 14);
    plateCtx.stroke();
    plateCtx.beginPath();
    plateCtx.moveTo(4, 10);
    plateCtx.quadraticCurveTo(18, 34, 42, 28);
    plateCtx.stroke();
    plateCtx.restore();
  };
  drawScroll(100, 44, 1, 1);
  drawScroll(668, 44, -1, 1);
  drawScroll(100, 212, 1, -1);
  drawScroll(668, 212, -1, -1);

  // Brushed brass corner & side-ear rivets with drop shadow + specular dot
  const rivets: Array<[number, number]> = [
    [54, 128],
    [714, 128],
    [110, 52],
    [658, 52],
    [110, 204],
    [658, 204],
  ];
  for (const [rx, ry] of rivets) {
    plateCtx.fillStyle = 'rgba(10, 4, 0, 0.78)';
    plateCtx.beginPath();
    plateCtx.arc(rx + 2, ry + 3, 7.5, 0, Math.PI * 2);
    plateCtx.fill();
    const rGrad = plateCtx.createRadialGradient(rx - 2, ry - 2, 1, rx, ry, 7);
    rGrad.addColorStop(0, '#fef9c3');
    rGrad.addColorStop(0.55, '#eab308');
    rGrad.addColorStop(1, '#78350f');
    plateCtx.fillStyle = rGrad;
    plateCtx.beginPath();
    plateCtx.arc(rx, ry, 7, 0, Math.PI * 2);
    plateCtx.fill();
  }

  // Bold warm-gold beveled DHUN emblem with dark drop shadow & crisp contour
  plateCtx.font = '900 116px Impact, "Arial Black", sans-serif';
  plateCtx.textAlign = 'center';
  plateCtx.textBaseline = 'middle';
  // Deep cast shadow
  plateCtx.fillStyle = 'rgba(10, 4, 0, 0.88)';
  plateCtx.fillText('D H U N', 388, 138);
  // Crisp dark bevel outline
  plateCtx.strokeStyle = '#2e1605';
  plateCtx.lineWidth = 8;
  plateCtx.strokeText('D H U N', 384, 131);
  // Warm sculpted gold gradient fill
  const textGrad = plateCtx.createLinearGradient(0, 74, 0, 186);
  textGrad.addColorStop(0, '#fefce8');
  textGrad.addColorStop(0.28, '#fde047');
  textGrad.addColorStop(0.58, '#f59e0b');
  textGrad.addColorStop(1, '#92400e');
  plateCtx.fillStyle = textGrad;
  plateCtx.fillText('D H U N', 384, 131);
  // Subtle top bevel glint line
  plateCtx.strokeStyle = 'rgba(254, 249, 195, 0.55)';
  plateCtx.lineWidth = 1.6;
  plateCtx.strokeText('D H U N', 384, 130);

  const dhunPlateMap = track(toTexture(plateC, { srgb: true, clamp: true }));

  // 6. Central Mixer Acrylic OLED Waveform Display + Studio Mixer & Deck Faceplates
  const [oledC, oledCtx] = makeCanvas(256, 96);
  oledCtx.fillStyle = '#030814';
  oledCtx.fillRect(0, 0, 256, 96);
  for (let i = 0; i < 44; i++) {
    const h = 10 + Math.abs(Math.sin(i * 0.42)) * 38 + Math.cos(i * 0.9) * 10;
    oledCtx.fillStyle = i < 22 ? '#2dd4bf' : '#f59e0b';
    oledCtx.fillRect(12 + i * 5.2, 48 - h * 0.5, 3.2, h);
  }
  oledCtx.fillStyle = '#e2e8f0';
  oledCtx.font = 'bold 12px monospace';
  oledCtx.fillText('CH1   CH2   CH3   CH4', 18, 16);
  const mixerOledMap = track(toTexture(oledC, { srgb: true, clamp: true }));

  // 6B. Silkscreened 4-Channel Studio Mixer Faceplate Texture
  const [mixFaceC, mixFaceCtx] = makeCanvas(512, 512);
  mixFaceCtx.fillStyle = '#1b2230';
  mixFaceCtx.fillRect(0, 0, 512, 512);
  // Subtle vertical brushed streaks
  for (let i = 0; i < 450; i++) {
    mixFaceCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.06)';
    mixFaceCtx.fillRect(0, rand() * 512, 512, 1.5);
  }
  // Channel strip divider lines
  mixFaceCtx.strokeStyle = 'rgba(203, 213, 225, 0.25)';
  mixFaceCtx.lineWidth = 2;
  for (const divX of [104, 206, 306, 408]) {
    mixFaceCtx.beginPath();
    mixFaceCtx.moveTo(divX, 130);
    mixFaceCtx.lineTo(divX, 465);
    mixFaceCtx.stroke();
  }
  // EQ Knob tick arcs across 4 channels (mapped to faceplate 0.58 x 0.41)
  const colXs = [90, 185, 327, 422];
  const rowZs = [150, 212, 274, 332];
  for (const cx of colXs) {
    for (const cz of rowZs) {
      for (let t = -4; t <= 4; t++) {
        const a = -Math.PI * 0.5 + t * 0.42;
        mixFaceCtx.strokeStyle = t === 0 ? '#fbbf24' : 'rgba(226, 232, 240, 0.5)';
        mixFaceCtx.lineWidth = t === 0 ? 2.5 : 1.5;
        mixFaceCtx.beginPath();
        mixFaceCtx.moveTo(cx + Math.cos(a) * 15, cz + Math.sin(a) * 15);
        mixFaceCtx.lineTo(cx + Math.cos(a) * 20, cz + Math.sin(a) * 20);
        mixFaceCtx.stroke();
      }
    }
  }
  // Fader graduation scale ticks
  for (const fx of [128, 199, 313, 384]) {
    for (let s = 0; s <= 8; s++) {
      const sy = 365 + s * 11;
      mixFaceCtx.fillStyle = s % 4 === 0 ? '#e2e8f0' : 'rgba(148, 163, 184, 0.55)';
      mixFaceCtx.fillRect(fx - 13, sy, 7, 2);
      mixFaceCtx.fillRect(fx + 6, sy, 7, 2);
    }
  }
  // Crossfader scale ticks at bottom
  for (let s = -6; s <= 6; s++) {
    const cx = 256 + s * 12;
    mixFaceCtx.fillStyle = s === 0 ? '#fbbf24' : 'rgba(226, 232, 240, 0.65)';
    mixFaceCtx.fillRect(cx - 1, 468, 2, s === 0 ? 12 : 8);
  }
  mixFaceCtx.fillStyle = 'rgba(226, 232, 240, 0.75)';
  mixFaceCtx.font = 'bold 14px monospace';
  mixFaceCtx.textAlign = 'center';
  mixFaceCtx.fillText('CH1', 90, 126);
  mixFaceCtx.fillText('CH2', 185, 126);
  mixFaceCtx.fillText('CH3', 327, 126);
  mixFaceCtx.fillText('CH4', 422, 126);
  const mixerFaceplateMap = track(toTexture(mixFaceC, { srgb: true, clamp: true }));

  // 6C. Studio CDJ Turntable Top Faceplate Texture
  const [deckFaceC, deckFaceCtx] = makeCanvas(512, 512);
  deckFaceCtx.fillStyle = '#1e2634';
  deckFaceCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 400; i++) {
    deckFaceCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
    deckFaceCtx.fillRect(0, rand() * 512, 512, 1.5);
  }
  // Platter perimeter strobe tick circle
  const pCx = 230;
  const pCy = 266;
  for (let a = 0; a < 72; a++) {
    const ang = (a / 72) * Math.PI * 2;
    deckFaceCtx.strokeStyle = a % 6 === 0 ? '#e2e8f0' : 'rgba(148, 163, 184, 0.4)';
    deckFaceCtx.lineWidth = a % 6 === 0 ? 3 : 1.5;
    deckFaceCtx.beginPath();
    deckFaceCtx.moveTo(pCx + Math.cos(ang) * 158, pCy + Math.sin(ang) * 158);
    deckFaceCtx.lineTo(pCx + Math.cos(ang) * 168, pCy + Math.sin(ang) * 168);
    deckFaceCtx.stroke();
  }
  // Pitch tempo fader graduation scale on right
  for (let s = -6; s <= 6; s++) {
    const py = 310 + s * 14;
    deckFaceCtx.fillStyle = s === 0 ? '#38bdf8' : 'rgba(226, 232, 240, 0.65)';
    deckFaceCtx.fillRect(428, py, s === 0 ? 12 : 8, 2);
    deckFaceCtx.fillRect(458, py, s === 0 ? 12 : 8, 2);
  }
  // Crisp silkscreen panel trim lines
  deckFaceCtx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  deckFaceCtx.lineWidth = 2;
  deckFaceCtx.strokeRect(12, 12, 488, 488);
  const deckFaceplateMap = track(toTexture(deckFaceC, { srgb: true, clamp: true }));

  // 6D. Front Mixer Recessed Jack Bay Faceplate Texture
  const [jackC, jackCtx] = makeCanvas(512, 96);
  jackCtx.fillStyle = '#0e131b';
  jackCtx.fillRect(0, 0, 512, 96);
  jackCtx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  jackCtx.lineWidth = 2;
  jackCtx.strokeRect(4, 4, 504, 88);
  jackCtx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  jackCtx.font = 'bold 11px monospace';
  jackCtx.textAlign = 'center';
  jackCtx.fillText('LINE IN 1/2', 110, 18);
  jackCtx.fillText('MASTER OUT', 256, 18);
  jackCtx.fillText('RETURN / BOOTH', 402, 18);
  const jackPanelMap = track(toTexture(jackC, { srgb: true, clamp: true }));

  // 7. Natural Human Skin Atlas (512x512): tonal variation, pores, slight blemishes, fine lines
  const [skinC, skinCtx] = makeCanvas(512, 512);
  skinCtx.fillStyle = '#9c6244';
  skinCtx.fillRect(0, 0, 512, 512);
  const blotches: Array<[number, number, number, string]> = [
    [160, 220, 120, 'rgba(182, 92, 64, 0.22)'],
    [350, 210, 110, 'rgba(182, 92, 64, 0.22)'],
    [256, 130, 140, 'rgba(128, 76, 52, 0.20)'],
    [256, 380, 150, 'rgba(116, 68, 48, 0.22)'],
  ];
  for (const [bx, by, br, col] of blotches) {
    const g = skinCtx.createRadialGradient(bx, by, 4, bx, by, br);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    skinCtx.fillStyle = g;
    skinCtx.fillRect(0, 0, 512, 512);
  }
  for (let i = 0; i < 4200; i++) {
    const px = rand() * 512;
    const py = rand() * 512;
    const dark = rand() > 0.35;
    skinCtx.fillStyle = dark ? 'rgba(62, 32, 20, 0.14)' : 'rgba(225, 168, 132, 0.10)';
    skinCtx.fillRect(px, py, 1.4, 1.4);
  }
  const marks: Array<[number, number, number]> = [
    [182, 248, 2.2],
    [340, 166, 1.8],
    [118, 392, 1.9],
  ];
  skinCtx.fillStyle = 'rgba(54, 26, 16, 0.65)';
  for (const [mx, my, mr] of marks) {
    skinCtx.beginPath();
    skinCtx.arc(mx, my, mr, 0, Math.PI * 2);
    skinCtx.fill();
  }
  skinCtx.strokeStyle = 'rgba(72, 36, 22, 0.18)';
  skinCtx.lineWidth = 1;
  for (let i = 0; i < 18; i++) {
    const lx = 120 + rand() * 270;
    const ly = 140 + rand() * 220;
    skinCtx.beginPath();
    skinCtx.moveTo(lx, ly);
    skinCtx.quadraticCurveTo(lx + 10, ly + (rand() - 0.5) * 4, lx + 20, ly);
    skinCtx.stroke();
  }
  const skinAlbedo = track(toTexture(skinC, { srgb: true }));

  const skinNormal = track(
    buildNormalFromHeight(256, 1.35, (x, y) => {
      const pore = Math.sin(x * 380) * Math.sin(y * 380) * 0.35;
      const micro = Math.sin((x * 1.7 + y * 0.8) * 190) * 0.25;
      return 0.5 + pore + micro;
    })
  );

  const [skinRoughC, skinRoughCtx] = makeCanvas(256, 256);
  skinRoughCtx.fillStyle = '#b4b4b4';
  skinRoughCtx.fillRect(0, 0, 256, 256);
  const tZone = skinRoughCtx.createRadialGradient(128, 108, 10, 128, 108, 95);
  tZone.addColorStop(0, '#8c8c8c');
  tZone.addColorStop(1, 'rgba(180,180,180,0)');
  skinRoughCtx.fillStyle = tZone;
  skinRoughCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 148 + Math.floor(rand() * 58);
    skinRoughCtx.fillStyle = `rgb(${v},${v},${v})`;
    skinRoughCtx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  const skinRoughness = track(toTexture(skinRoughC));

  // 8. Detailed Eye Iris Texture
  const [eyeC, eyeCtx] = makeCanvas(256, 256);
  eyeCtx.fillStyle = '#ece6de';
  eyeCtx.fillRect(0, 0, 256, 256);
  const scleraShade = eyeCtx.createRadialGradient(128, 128, 48, 128, 128, 128);
  scleraShade.addColorStop(0, 'rgba(255,255,255,0)');
  scleraShade.addColorStop(1, 'rgba(195,148,132,0.32)');
  eyeCtx.fillStyle = scleraShade;
  eyeCtx.fillRect(0, 0, 256, 256);
  eyeCtx.fillStyle = '#1b110d';
  eyeCtx.beginPath();
  eyeCtx.arc(128, 128, 52, 0, Math.PI * 2);
  eyeCtx.fill();
  const irisGrad = eyeCtx.createRadialGradient(128, 128, 12, 128, 128, 48);
  irisGrad.addColorStop(0, '#5c341d');
  irisGrad.addColorStop(0.6, '#3d2214');
  irisGrad.addColorStop(1, '#1d100a');
  eyeCtx.fillStyle = irisGrad;
  eyeCtx.beginPath();
  eyeCtx.arc(128, 128, 47, 0, Math.PI * 2);
  eyeCtx.fill();
  for (let a = 0; a < 72; a++) {
    const ang = (a / 72) * Math.PI * 2;
    eyeCtx.strokeStyle = a % 2 === 0 ? 'rgba(180, 122, 74, 0.35)' : 'rgba(24, 12, 8, 0.45)';
    eyeCtx.lineWidth = 1.4;
    eyeCtx.beginPath();
    eyeCtx.moveTo(128 + Math.cos(ang) * 18, 128 + Math.sin(ang) * 18);
    eyeCtx.lineTo(128 + Math.cos(ang) * 45, 128 + Math.sin(ang) * 45);
    eyeCtx.stroke();
  }
  eyeCtx.fillStyle = '#050507';
  eyeCtx.beginPath();
  eyeCtx.arc(128, 128, 20, 0, Math.PI * 2);
  eyeCtx.fill();
  eyeCtx.fillStyle = 'rgba(255, 248, 232, 0.85)';
  eyeCtx.beginPath();
  eyeCtx.arc(116, 114, 5.2, 0, Math.PI * 2);
  eyeCtx.fill();
  eyeCtx.fillStyle = 'rgba(147, 197, 253, 0.55)';
  eyeCtx.beginPath();
  eyeCtx.arc(140, 138, 2.5, 0, Math.PI * 2);
  eyeCtx.fill();
  const eyeIrisMap = track(toTexture(eyeC, { srgb: true }));

  // 9. Hair Strand Anisotropic Map
  const [hairC, hairCtx] = makeCanvas(256, 256);
  hairCtx.fillStyle = '#141114';
  hairCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 650; i++) {
    const hx = rand() * 256;
    hairCtx.strokeStyle = rand() > 0.6 ? 'rgba(62, 54, 68, 0.42)' : 'rgba(6, 5, 8, 0.72)';
    hairCtx.lineWidth = 1 + rand() * 1.4;
    hairCtx.beginPath();
    hairCtx.moveTo(hx, 0);
    hairCtx.bezierCurveTo(hx + (rand() - 0.5) * 16, 85, hx + (rand() - 0.5) * 16, 170, hx, 256);
    hairCtx.stroke();
  }
  const hairAlbedo = track(toTexture(hairC, { srgb: true }));
  const hairNormal = track(
    buildNormalFromHeight(256, 2.8, (x, y) => Math.sin(x * 320 + Math.sin(y * 12) * 2.0) * 0.5 + 0.5)
  );

  // 10. Patterned Camp-Collar Shirt Textile + Woven Cotton Normal
  const [shirtC, shirtCtx] = makeCanvas(512, 512);
  shirtCtx.fillStyle = '#bf4224';
  shirtCtx.fillRect(0, 0, 512, 512);
  const motifColors = ['#0d9488', '#f59e0b', '#fbbf24', '#115e59', '#ea580c', '#fef08a'];
  for (let i = 0; i < 42; i++) {
    shirtCtx.fillStyle = motifColors[i % motifColors.length];
    shirtCtx.globalAlpha = 0.72 + (i % 3) * 0.08;
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 26 + rand() * 54;
    shirtCtx.beginPath();
    shirtCtx.moveTo(x, y);
    shirtCtx.lineTo(x + r, y + (rand() - 0.5) * 32);
    shirtCtx.lineTo(x + (rand() - 0.5) * 38, y + r);
    shirtCtx.closePath();
    shirtCtx.fill();
  }
  shirtCtx.globalAlpha = 1;
  for (let y = 0; y < 512; y += 3) {
    shirtCtx.fillStyle = 'rgba(0,0,0,0.06)';
    shirtCtx.fillRect(0, y, 512, 1);
  }
  const shirtAlbedo = track(toTexture(shirtC, { srgb: true }));
  const shirtNormal = track(
    buildNormalFromHeight(128, 1.9, (x, y) => 0.5 + 0.35 * Math.sin(x * 260) * Math.sin(y * 260))
  );

  // 11A. Lush Soft-Petal Marigold Blossom Texture with Baked AO Crevices (256x256)
  const [mariC, mariCtx] = makeCanvas(256, 256);
  const mg = mariCtx.createRadialGradient(128, 128, 8, 128, 128, 124);
  mg.addColorStop(0, '#7c2d12'); // deep warm center AO crevice
  mg.addColorStop(0.22, '#ea580c');
  mg.addColorStop(0.55, '#fbbf24');
  mg.addColorStop(0.84, '#fef08a'); // sunlit petal crown
  mg.addColorStop(1, '#9a3412'); // outer shadow wrap
  mariCtx.fillStyle = mg;
  mariCtx.fillRect(0, 0, 256, 256);

  // Layered concentric ruffled marigold petals with dark AO gaps
  for (let ring = 0; ring < 3; ring++) {
    const count = 18 - ring * 4;
    const rad = 92 - ring * 26;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + ring * 0.25;
      const px = 128 + Math.cos(a) * rad;
      const py = 128 + Math.sin(a) * rad;
      mariCtx.fillStyle = ring === 2 ? 'rgba(254, 249, 195, 0.58)' : ring === 1 ? 'rgba(251, 191, 36, 0.52)' : 'rgba(234, 88, 12, 0.48)';
      mariCtx.beginPath();
      mariCtx.arc(px, py, 16 - ring * 2, 0, Math.PI * 2);
      mariCtx.fill();
      mariCtx.strokeStyle = 'rgba(124, 45, 18, 0.36)';
      mariCtx.lineWidth = 2;
      mariCtx.stroke();
    }
  }
  const marigoldAlbedo = track(toTexture(mariC, { srgb: true }));

  // 11B. Botanical Marigold / Mango Leaf Cluster Alpha Texture (128x128)
  const [leafC, leafCtx] = makeCanvas(128, 128);
  leafCtx.clearRect(0, 0, 128, 128);
  const drawLeaf = (cx: number, cy: number, ang: number, len: number, wid: number, dark: string, mid: string) => {
    leafCtx.save();
    leafCtx.translate(cx, cy);
    leafCtx.rotate(ang);
    const lg = leafCtx.createLinearGradient(0, 0, len, 0);
    lg.addColorStop(0, '#052e16');
    lg.addColorStop(0.45, dark);
    lg.addColorStop(1, mid);
    leafCtx.fillStyle = lg;
    leafCtx.beginPath();
    leafCtx.moveTo(0, 0);
    leafCtx.quadraticCurveTo(len * 0.45, -wid, len, 0);
    leafCtx.quadraticCurveTo(len * 0.45, wid, 0, 0);
    leafCtx.fill();
    leafCtx.strokeStyle = '#041d0f';
    leafCtx.lineWidth = 2;
    leafCtx.stroke();
    // Leaf midrib vein
    leafCtx.strokeStyle = 'rgba(134, 239, 172, 0.35)';
    leafCtx.lineWidth = 1.5;
    leafCtx.beginPath();
    leafCtx.moveTo(6, 0);
    leafCtx.lineTo(len * 0.85, 0);
    leafCtx.stroke();
    leafCtx.restore();
  };
  drawLeaf(14, 64, -0.45, 96, 22, '#14532d', '#15803d');
  drawLeaf(14, 64, 0.45, 96, 22, '#14532d', '#166534');
  drawLeaf(16, 64, 0, 108, 24, '#166534', '#22c55e');
  const marigoldLeafAlbedo = track(toTexture(leafC, { srgb: true, clamp: true }));

  return {
    brushedMetalNormal,
    brushedMetalRoughness,
    boothApronMap,
    boothWoodAlbedo,
    boothWoodNormal,
    boothWoodRoughness,
    boothArchPanelMap,
    boothFriezeMap,
    boothPilasterMap,
    vinylNormal,
    vinylLabelA,
    vinylLabelB,
    speakerGrilleMap,
    speakerCabNormal,
    dhunPlateMap,
    mixerOledMap,
    mixerFaceplateMap,
    deckFaceplateMap,
    jackPanelMap,
    skinAlbedo,
    skinNormal,
    skinRoughness,
    eyeIrisMap,
    hairAlbedo,
    hairNormal,
    shirtAlbedo,
    shirtNormal,
    marigoldAlbedo,
    marigoldLeafAlbedo,
    disposeAll: () => {
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}
