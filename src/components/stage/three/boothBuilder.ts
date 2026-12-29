import * as THREE from 'three';
import type { DjPbrTextureSet } from './pbrTextures';
import { applyStylizedShaderLook } from './stylizedMaterial';

export interface BoothControlRefs {
  group: THREE.Group;
  platterA: THREE.Group;
  platterB: THREE.Group;
  tonearmA: THREE.Group;
  tonearmB: THREE.Group;
  crossfaderMesh: THREE.Mesh;
  faderACap: THREE.Mesh;
  faderBCap: THREE.Mesh;
  cueMatA: THREE.MeshStandardMaterial;
  cueMatB: THREE.MeshStandardMaterial;
  vuBarsA: THREE.Mesh[];
  vuBarsB: THREE.Mesh[];
  /** Exposed exact 3D surface coordinates so DJ IK hands lock accurately onto controls */
  targets: {
    crossfaderOrigin: THREE.Vector3;
    deckAJogTouch: THREE.Vector3;
    deckBJogTouch: THREE.Vector3;
    mixerEqRight: THREE.Vector3;
  };
  updatePlayback: (params: {
    platterARad: number;
    platterBRad: number;
    tonearmAOpen: boolean;
    tonearmBOpen: boolean;
    crossfaderNorm: number;
    faderA: number;
    faderB: number;
    vuLevelA: number;
    vuLevelB: number;
    beatPulse: number;
    isPlaying: boolean;
  }) => void;
  dispose: () => void;
}

// Create a chamfered rectangular enclosure centered on X/Z with bottom resting at Y = 0
function createChamferedHousing(
  w: number,
  h: number,
  d: number,
  bevel = 0.008
): THREE.ExtrudeGeometry {
  const hw = Math.max(0.01, w * 0.5 - bevel);
  const hd = Math.max(0.01, d * 0.5 - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.005, h - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.translate(0, bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

// Create a real 3D beveled wooden arch trim frame (rectangular outer frame with cusped Rajasthani arch cutout)
function createArchTrimFrame(
  outerW: number,
  outerH: number,
  frameThick: number,
  depth = 0.022,
  bevel = 0.007
): THREE.ExtrudeGeometry {
  const hw = outerW * 0.5;
  const hh = outerH * 0.5;
  const outer = new THREE.Shape();
  outer.moveTo(-hw, -hh);
  outer.lineTo(hw, -hh);
  outer.lineTo(hw, hh);
  outer.lineTo(-hw, hh);
  outer.closePath();

  const ihw = hw - frameThick;
  const ihh = hh - frameThick;
  const archSpringY = ihh * 0.16;
  const hole = new THREE.Path();
  hole.moveTo(-ihw, -ihh);
  hole.lineTo(-ihw, archSpringY);
  hole.bezierCurveTo(-ihw, ihh * 0.68, -ihw * 0.36, ihh * 0.88, 0, ihh);
  hole.bezierCurveTo(ihw * 0.36, ihh * 0.88, ihw, ihh * 0.68, ihw, archSpringY);
  hole.lineTo(ihw, -ihh);
  hole.closePath();
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.computeVertexNormals();
  return geo;
}

// Create a sculpted scalloped/bracketed backing plate for the DHUN antique-brass medallion
function createScallopedPlaqueGeometry(
  w: number,
  h: number,
  depth = 0.020,
  bevel = 0.009
): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const earR = h * 0.24;
  const insetX = earR * 1.15;

  const shape = new THREE.Shape();
  shape.moveTo(-hw + insetX, hh);
  shape.lineTo(hw - insetX, hh);
  shape.quadraticCurveTo(hw - insetX * 0.55, hh * 0.76, hw - insetX * 0.42, earR * 0.85);
  shape.absarc(hw - earR * 0.95, 0, earR * 0.85, Math.PI * 0.36, -Math.PI * 0.36, true);
  shape.quadraticCurveTo(hw - insetX * 0.55, -hh * 0.76, hw - insetX, -hh);
  shape.lineTo(-hw + insetX, -hh);
  shape.quadraticCurveTo(-hw + insetX * 0.55, -hh * 0.76, -hw + insetX * 0.42, -earR * 0.85);
  shape.absarc(-hw + earR * 0.95, 0, earR * 0.85, -Math.PI * 0.64, -Math.PI * 1.36, true);
  shape.quadraticCurveTo(-hw + insetX * 0.55, hh * 0.76, -hw + insetX, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 16,
  });
  geo.computeVertexNormals();
  return geo;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  g.addColorStop(0, 'rgba(2, 3, 8, 0.92)');
  g.addColorStop(0.55, 'rgba(2, 3, 8, 0.52)');
  g.addColorStop(1, 'rgba(2, 3, 8, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function buildProceduralDjBooth(
  textures: DjPbrTextureSet,
  options: { enableAnisotropy?: boolean } = {}
): BoothControlRefs {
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
  root.name = 'DhunPhysicalBooth';

  const contactTex = makeContactShadowTexture();
  disposables.push(contactTex);

  // ---- Shared PBR + Stylized Shader Materials ----
  const stageFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0e1118',
      roughness: 0.86,
      metalness: 0.06,
      envMapIntensity: 0.22,
      normalMap: textures.speakerCabNormal,
      normalScale: new THREE.Vector2(0.22, 0.22),
    })
  );

  // Dark Espresso Wood (console top, carved pilasters, cabinet core)
  const espressoWoodMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.boothWoodAlbedo,
        roughness: 0.64,
        roughnessMap: textures.boothWoodRoughness,
        normalMap: textures.boothWoodNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        metalness: 0.06,
      }),
      { shadowTintHex: '#120b22', shadowTintStrength: 0.16, rimColorHex: '#fb923c', rimStrength: 0.16, rimMin: 0.76 }
    )
  );

  // Carved Arch Trim Wood (warmer antique teak/mahogany border so 3D arch relief pops!)
  const archTrimWoodMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#5a2d1b',
        map: textures.boothWoodAlbedo,
        roughness: 0.56,
        roughnessMap: textures.boothWoodRoughness,
        normalMap: textures.boothWoodNormal,
        normalScale: new THREE.Vector2(0.42, 0.42),
        metalness: 0.08,
      }),
      { shadowTintHex: '#140c24', shadowTintStrength: 0.16, rimColorHex: '#fbbf24', rimStrength: 0.20, rimMin: 0.74 }
    )
  );

  const boothFriezeMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.boothFriezeMap,
        roughness: 0.68,
        roughnessMap: textures.boothWoodRoughness,
        normalMap: textures.boothWoodNormal,
        normalScale: new THREE.Vector2(0.24, 0.24),
        metalness: 0.06,
      }),
      { shadowTintHex: '#161130', shadowTintStrength: 0.16, rimColorHex: '#fbbf24', rimStrength: 0.16, rimMin: 0.78 }
    )
  );

  const archRecessPanelMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.boothArchPanelMap,
        roughness: 0.72,
        roughnessMap: textures.boothWoodRoughness,
        normalMap: textures.boothWoodNormal,
        normalScale: new THREE.Vector2(0.26, 0.26),
        metalness: 0.05,
      }),
      { shadowTintHex: '#120a24', shadowTintStrength: 0.20, rimColorHex: '#f59e0b', rimStrength: 0.12, rimMin: 0.80 }
    )
  );

  const pilasterInlayMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.boothPilasterMap,
        roughness: 0.62,
        roughnessMap: textures.boothWoodRoughness,
        normalMap: textures.boothWoodNormal,
        normalScale: new THREE.Vector2(0.25, 0.25),
        metalness: 0.10,
      }),
      { shadowTintHex: '#0e162e', shadowTintStrength: 0.16, rimColorHex: '#fbbf24', rimStrength: 0.18, rimMin: 0.76 }
    )
  );

  const brushedSteelMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#252e3d',
        metalness: 0.76,
        roughness: 0.38,
        roughnessMap: textures.brushedMetalRoughness,
        normalMap: textures.brushedMetalNormal,
        normalScale: new THREE.Vector2(0.32, 0.32),
      }),
      { shadowTintHex: '#0d152e', shadowTintStrength: 0.14, rimColorHex: '#93c5fd', rimStrength: 0.20, rimMin: 0.76, envMapIntensity: 0.55, specularBoost: 0.28 }
    )
  );

  const darkDeckChassisMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#12161f',
        metalness: 0.28,
        roughness: 0.52,
        roughnessMap: textures.brushedMetalRoughness,
        normalMap: textures.brushedMetalNormal,
        normalScale: new THREE.Vector2(0.28, 0.28),
      }),
      { shadowTintHex: '#0e1732', shadowTintStrength: 0.14, rimColorHex: '#93c5fd', rimStrength: 0.18, rimMin: 0.76, envMapIntensity: 0.24, specularBoost: 0.12 }
    )
  );

  const deckFaceplateMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#647082',
        map: textures.deckFaceplateMap,
        metalness: 0.14,
        roughness: 0.58,
        roughnessMap: textures.brushedMetalRoughness,
        normalMap: textures.brushedMetalNormal,
        normalScale: new THREE.Vector2(0.22, 0.22),
      }),
      { shadowTintHex: '#0e1732', shadowTintStrength: 0.12, rimColorHex: '#cbd5e1', rimStrength: 0.12, rimMin: 0.80, envMapIntensity: 0.18, specularBoost: 0.10 }
    )
  );

  const mixerChassisMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#10141c',
        metalness: 0.26,
        roughness: 0.54,
        roughnessMap: textures.brushedMetalRoughness,
        normalMap: textures.brushedMetalNormal,
        normalScale: new THREE.Vector2(0.26, 0.26),
      }),
      { shadowTintHex: '#0e1732', shadowTintStrength: 0.14, rimColorHex: '#93c5fd', rimStrength: 0.16, rimMin: 0.76, envMapIntensity: 0.20, specularBoost: 0.10 }
    )
  );

  const mixerFaceplateMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#6a7688',
        map: textures.mixerFaceplateMap,
        metalness: 0.16,
        roughness: 0.54,
        roughnessMap: textures.brushedMetalRoughness,
        normalMap: textures.brushedMetalNormal,
        normalScale: new THREE.Vector2(0.22, 0.22),
      }),
      { shadowTintHex: '#0e1732', shadowTintStrength: 0.12, rimColorHex: '#cbd5e1', rimStrength: 0.12, rimMin: 0.80, envMapIntensity: 0.18, specularBoost: 0.12 }
    )
  );

  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      metalness: 0.94,
      roughness: 0.16,
      envMapIntensity: 1.15,
    })
  );

  const knobTopMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      metalness: 0.88,
      roughness: 0.22,
      envMapIntensity: 1.05,
    })
  );

  const brassAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#eab308',
      metalness: 0.88,
      roughness: 0.24,
      emissive: '#92400e',
      emissiveIntensity: 0.28,
      envMapIntensity: 1.12,
    })
  );

  const antiqueBronzeMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        color: '#6b4216',
        metalness: 0.86,
        roughness: 0.28,
        roughnessMap: textures.brushedMetalRoughness,
      }),
      { shadowTintHex: '#180c04', shadowTintStrength: 0.18, rimColorHex: '#fde047', rimStrength: 0.26, rimMin: 0.72, envMapIntensity: 1.05, specularBoost: 0.38 }
    )
  );

  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0d1016',
      metalness: 0.04,
      roughness: 0.88,
    })
  );

  const boreDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#050608',
      metalness: 0.05,
      roughness: 0.96,
    })
  );

  const acrylicOledMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.mixerOledMap,
      emissiveMap: textures.mixerOledMap,
      emissive: '#ffffff',
      emissiveIntensity: 1.18,
      roughness: 0.12,
      metalness: 0.1,
      envMapIntensity: 0.85,
    })
  );

  const cableBlackMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#151820', roughness: 0.78, metalness: 0.08 }),
      { rimColorHex: '#64748b', rimStrength: 0.16, rimMin: 0.78 }
    )
  );
  const cableRedMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.70, metalness: 0.10 }),
      { rimColorHex: '#fca5a5', rimStrength: 0.18, rimMin: 0.78 }
    )
  );

  const contactDecalMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.92,
    })
  );

  const addContactShadow = (parent: THREE.Object3D, x: number, y: number, z: number, w: number, d: number) => {
    const plane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(w, d)), contactDecalMat);
    plane.rotation.x = -Math.PI * 0.5;
    plane.position.set(x, y + 0.002, z);
    parent.add(plane);
  };

  // =====================================================================
  // 1. STAGE RISER PLATFORM (Ground plane receiving shadows)
  // =====================================================================
  const stageDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.0, 0.14, 2.6)), stageFloorMat);
  stageDeck.position.set(0, -0.07, -0.05);
  stageDeck.receiveShadow = true;
  root.add(stageDeck);

  // =====================================================================
  // 2. ARCHITECTURAL 3D CARVED BOOTH FRONT (Batched Pilasters + Recessed Arches + Bevel Trim)
  // =====================================================================
  // Solid recessed cabinet core (front face at z = 0.418 so arches & pilasters project cleanly)
  const cabinetCore = new THREE.Mesh(
    trackGeo(createChamferedHousing(2.60, 0.80, 0.51, 0.012)),
    espressoWoodMat
  );
  cabinetCore.position.set(0, 0, 0.163);
  cabinetCore.castShadow = true;
  cabinetCore.receiveShadow = true;
  root.add(cabinetCore);
  addContactShadow(root, 0, 0, 0.17, 2.88, 0.80);

  // Grounding stepped wooden plinth base at floor level (y = 0 -> 0.09)
  const plinthBase = new THREE.Mesh(
    trackGeo(createChamferedHousing(2.68, 0.09, 0.56, 0.01)),
    espressoWoodMat
  );
  plinthBase.position.set(0, 0, 0.175);
  plinthBase.castShadow = true;
  plinthBase.receiveShadow = true;
  root.add(plinthBase);

  // Three Recessed Rajasthani Folk Arch Panels + Real 3D Beveled Wooden Arch Trim Frames (Instanced)
  const archFrameGeo = trackGeo(createArchTrimFrame(0.75, 0.54, 0.058, 0.022, 0.007));
  const archRecessGeo = trackGeo(new THREE.PlaneGeometry(0.73, 0.53));

  const dummy = new THREE.Object3D();
  const archXs = [-0.84, 0.0, 0.84];
  const archRecessInst = new THREE.InstancedMesh(archRecessGeo, archRecessPanelMat, archXs.length);
  archRecessInst.receiveShadow = true;
  const archFrameInst = new THREE.InstancedMesh(archFrameGeo, archTrimWoodMat, archXs.length);
  archFrameInst.castShadow = true;
  archFrameInst.receiveShadow = true;

  archXs.forEach((ax, i) => {
    dummy.position.set(ax, 0.36, 0.421);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    archRecessInst.setMatrixAt(i, dummy.matrix);
    archFrameInst.setMatrixAt(i, dummy.matrix);
  });
  archRecessInst.instanceMatrix.needsUpdate = true;
  archFrameInst.instanceMatrix.needsUpdate = true;
  root.add(archRecessInst, archFrameInst);

  // Four Layered 3D Carved Wooden Arch Pilasters (batched via InstancedMesh for low draw calls)
  const pilasterColGeo = trackGeo(createChamferedHousing(0.088, 0.64, 0.048, 0.008));
  const pilasterInlayGeo = trackGeo(new THREE.BoxGeometry(0.054, 0.48, 0.01));
  const pilasterCapGeo = trackGeo(createChamferedHousing(0.112, 0.046, 0.062, 0.007));
  const pilasterBandGeo = trackGeo(new THREE.BoxGeometry(0.102, 0.012, 0.056));

  const pilasterXs = [-1.255, -0.42, 0.42, 1.255];
  const pilColInst = new THREE.InstancedMesh(pilasterColGeo, espressoWoodMat, pilasterXs.length);
  pilColInst.castShadow = true;
  pilColInst.receiveShadow = true;
  const pilInlayInst = new THREE.InstancedMesh(pilasterInlayGeo, pilasterInlayMat, pilasterXs.length);
  pilInlayInst.receiveShadow = true;
  const pilCapInst = new THREE.InstancedMesh(pilasterCapGeo, archTrimWoodMat, pilasterXs.length * 2);
  pilCapInst.castShadow = true;
  const pilBandInst = new THREE.InstancedMesh(pilasterBandGeo, brassAccentMat, pilasterXs.length);

  pilasterXs.forEach((rx, idx) => {
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);

    dummy.position.set(rx, 0.04, 0.435);
    dummy.updateMatrix();
    pilColInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(rx, 0.36, 0.460);
    dummy.updateMatrix();
    pilInlayInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(rx, 0.605, 0.438);
    dummy.updateMatrix();
    pilCapInst.setMatrixAt(idx * 2, dummy.matrix);

    dummy.position.set(rx, 0.08, 0.438);
    dummy.updateMatrix();
    pilCapInst.setMatrixAt(idx * 2 + 1, dummy.matrix);

    dummy.position.set(rx, 0.60, 0.442);
    dummy.updateMatrix();
    pilBandInst.setMatrixAt(idx, dummy.matrix);
  });
  [pilColInst, pilInlayInst, pilCapInst, pilBandInst].forEach((inst) => {
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
  });

  // Upper Ornamental Frieze Fascia Beam (y = 0.64 -> 0.80) + Carved Molding Rail
  const apronBeam = new THREE.Mesh(
    trackGeo(createChamferedHousing(2.66, 0.16, 0.56, 0.01)),
    espressoWoodMat
  );
  apronBeam.position.set(0, 0.64, 0.175);
  apronBeam.castShadow = true;
  apronBeam.receiveShadow = true;
  root.add(apronBeam);

  const fullFriezeFace = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.58, 0.132, 0.014)),
    boothFriezeMat
  );
  fullFriezeFace.position.set(0, 0.722, 0.456);
  fullFriezeFace.receiveShadow = true;
  root.add(fullFriezeFace);

  const friezeBottomRail = new THREE.Mesh(
    trackGeo(createChamferedHousing(2.66, 0.022, 0.032, 0.005)),
    archTrimWoodMat
  );
  friezeBottomRail.position.set(0, 0.642, 0.454);
  friezeBottomRail.castShadow = true;
  root.add(friezeBottomRail);

  const friezeBrassBead = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.62, 0.006, 0.012)),
    brassAccentMat
  );
  friezeBrassBead.position.set(0, 0.654, 0.468);
  root.add(friezeBrassBead);

  // =====================================================================
  // 2B. SCULPTED ANTIQUE-BRASS DHUN MEDALLION (thick beveled bronze plate + scrollwork plaque)
  // =====================================================================
  const plateBacking = new THREE.Mesh(
    trackGeo(createScallopedPlaqueGeometry(0.68, 0.195, 0.020, 0.009)),
    antiqueBronzeMat
  );
  plateBacking.position.set(0, 0.555, 0.464);
  plateBacking.castShadow = true;
  plateBacking.receiveShadow = true;
  root.add(plateBacking);

  const plateFaceMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.dhunPlateMap,
        alphaTest: 0.42,
        roughness: 0.34,
        metalness: 0.58,
        emissiveMap: textures.dhunPlateMap,
        emissive: '#fbbf24',
        emissiveIntensity: 0.36,
      }),
      { rimColorHex: '#fef08a', rimStrength: 0.24, rimMin: 0.72 }
    )
  );
  const plateFace = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.69, 0.205)), plateFaceMat);
  plateFace.position.set(0, 0.555, 0.494);
  root.add(plateFace);

  // =====================================================================
  // 3. RAISED DARK ESPRESSO WOOD CONSOLE TOP + WARM BRASS LIP TRIM (y = 0.84 -> 0.884)
  // =====================================================================
  const spacerGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.024, 0.04, 14));
  const spacerPos: Array<[number, number]> = [
    [-1.12, -0.02], [0, -0.02], [1.12, -0.02],
    [-1.12, 0.36], [0, 0.36], [1.12, 0.36],
  ];
  const spacerInst = new THREE.InstancedMesh(spacerGeo, chromeMat, spacerPos.length);
  spacerPos.forEach(([sx, sz], i) => {
    dummy.position.set(sx, 0.82, sz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    spacerInst.setMatrixAt(i, dummy.matrix);
  });
  spacerInst.instanceMatrix.needsUpdate = true;
  root.add(spacerInst);

  // Dark espresso walnut wood console tabletop with wood-grain normal/roughness
  const platformTop = new THREE.Mesh(
    trackGeo(createChamferedHousing(2.64, 0.044, 0.57, 0.009)),
    espressoWoodMat
  );
  platformTop.position.set(0, 0.84, 0.165);
  platformTop.castShadow = true;
  platformTop.receiveShadow = true;
  root.add(platformTop);

  // Stepped warm brass lip trim framing top and lower front bevel of console top
  const lipUpperBrass = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.60, 0.008, 0.012)),
    brassAccentMat
  );
  lipUpperBrass.position.set(0, 0.880, 0.448);
  root.add(lipUpperBrass);

  const lipLowerBrass = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.62, 0.007, 0.010)),
    brassAccentMat
  );
  lipLowerBrass.position.set(0, 0.844, 0.448);
  root.add(lipLowerBrass);

  // =====================================================================
  // 4. STUDIO-GRADE CDJ TURNTABLES (DECK A & DECK B)
  // =====================================================================
  const feetMatrices: THREE.Matrix4[] = [];
  const pushFoot = (x: number, y: number, z: number) => {
    dummy.position.set(x, y + 0.008, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    feetMatrices.push(dummy.matrix.clone());
  };

  // Bright machined brushed-silver metallic platter bevel (#cbd5e1)
  const platterMetalMat = options.enableAnisotropy
    ? trackMat(
        new THREE.MeshPhysicalMaterial({
          color: '#cbd5e1',
          metalness: 0.90,
          roughness: 0.22,
          anisotropy: 0.78,
          roughnessMap: textures.brushedMetalRoughness,
          normalMap: textures.brushedMetalNormal,
          normalScale: new THREE.Vector2(0.28, 0.28),
        })
      )
    : trackMat(
        new THREE.MeshStandardMaterial({
          color: '#cbd5e1',
          metalness: 0.90,
          roughness: 0.22,
          roughnessMap: textures.brushedMetalRoughness,
          normalMap: textures.brushedMetalNormal,
          normalScale: new THREE.Vector2(0.28, 0.28),
        })
      );

  // Stepped machined platter bevel profile (crisp outer chamfer + recessed vinyl lip)
  const platterPts = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(0.174, 0),
    new THREE.Vector2(0.178, 0.006),
    new THREE.Vector2(0.175, 0.012),
    new THREE.Vector2(0.165, 0.025),
    new THREE.Vector2(0.153, 0.025),
    new THREE.Vector2(0.151, 0.019),
    new THREE.Vector2(0.001, 0.019),
  ];
  const platterRimGeo = trackGeo(new THREE.LatheGeometry(platterPts, 44));
  const deckHousingGeo = trackGeo(createChamferedHousing(0.60, 0.066, 0.46, 0.01));
  const vinylDiscGeo = trackGeo(new THREE.CylinderGeometry(0.150, 0.150, 0.006, 44));
  const spindleGeo = trackGeo(new THREE.CylinderGeometry(0.005, 0.006, 0.026, 12));

  const armCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02, 0),
    new THREE.Vector3(0.015, 0.032, 0.07),
    new THREE.Vector3(-0.025, 0.028, 0.16),
    new THREE.Vector3(-0.052, 0.016, 0.22),
  ]);
  const tonearmGeo = trackGeo(new THREE.TubeGeometry(armCurve, 18, 0.0055, 8, false));

  const buildDeck = (
    xPos: number,
    vinylTex: THREE.CanvasTexture,
    accentColor: string,
    rimColor: string
  ): { deckGroup: THREE.Group; platter: THREE.Group; tonearm: THREE.Group; cueMat: THREE.MeshStandardMaterial } => {
    const deckGroup = new THREE.Group();
    deckGroup.position.set(xPos, 0.884, 0.16);
    root.add(deckGroup);

    [-0.23, 0.23].forEach((fx) => {
      [-0.17, 0.17].forEach((fz) => {
        pushFoot(xPos + fx, 0.884, 0.16 + fz);
      });
    });
    // Strong contact AO shadow underneath turntable housing
    addContactShadow(deckGroup, 0, 0.001, 0, 0.66, 0.54);

    // Main beveled gunmetal deck housing (y: 0.016 -> 0.082 relative)
    const housing = new THREE.Mesh(deckHousingGeo, darkDeckChassisMat);
    housing.position.y = 0.016;
    housing.castShadow = true;
    housing.receiveShadow = true;
    deckGroup.add(housing);

    // Brushed silkscreened top faceplate sitting flush on chassis
    const topPlate = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.56, 0.004, 0.42)),
      deckFaceplateMat
    );
    topPlate.position.y = 0.083;
    topPlate.receiveShadow = true;
    deckGroup.add(topPlate);

    // Platter recessed dark well + glowing cyan/amber rim ring
    const platterWell = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.178, 0.182, 0.008, 40)),
      rubberMat
    );
    platterWell.position.set(-0.03, 0.083, 0.01);
    deckGroup.add(platterWell);

    const rimGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: rimColor,
        emissive: rimColor,
        emissiveIntensity: 0.90,
        roughness: 0.24,
        metalness: 0.60,
        envMapIntensity: 0.85,
      })
    );
    const rimRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.175, 0.0045, 8, 44)),
      rimGlowMat
    );
    rimRing.rotation.x = Math.PI * 0.5;
    rimRing.position.set(-0.03, 0.087, 0.01);
    deckGroup.add(rimRing);

    const platter = new THREE.Group();
    platter.position.set(-0.03, 0.084, 0.01);
    deckGroup.add(platter);

    const metalPlatter = new THREE.Mesh(platterRimGeo, platterMetalMat);
    metalPlatter.castShadow = true;
    platter.add(metalPlatter);

    const vinylMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: vinylTex,
        normalMap: textures.vinylNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.24,
        metalness: 0.18,
        envMapIntensity: 0.65,
      })
    );
    const vinyl = new THREE.Mesh(vinylDiscGeo, vinylMat);
    vinyl.position.y = 0.020;
    platter.add(vinyl);

    const spindle = new THREE.Mesh(spindleGeo, chromeMat);
    spindle.position.y = 0.025;
    platter.add(spindle);

    // High-contrast Recessed Transport Pads: PLAY/PAUSE + CUE
    const transportBezel = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.116, 0.005, 0.052)),
      rubberMat
    );
    transportBezel.position.set(-0.205, 0.085, 0.165);
    deckGroup.add(transportBezel);

    const cueMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 1.0,
        roughness: 0.38,
        metalness: 0.12,
      })
    );
    const playBtn = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.020, 0.021, 0.008, 18)),
      cueMat
    );
    playBtn.position.set(-0.232, 0.088, 0.165);
    deckGroup.add(playBtn);

    const cueStopMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: '#f59e0b',
        emissiveIntensity: 0.85,
        roughness: 0.38,
        metalness: 0.12,
      })
    );
    const cueBtn = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.018, 0.019, 0.008, 18)),
      cueStopMat
    );
    cueBtn.position.set(-0.176, 0.088, 0.165);
    deckGroup.add(cueBtn);

    // Upper-left mini CDJ track/waveform screen + metallic browse encoder
    const cdjScreen = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.105, 0.006, 0.042)),
      acrylicOledMat
    );
    cdjScreen.position.set(-0.205, 0.086, -0.155);
    deckGroup.add(cdjScreen);

    const browseCollar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.015, 0.017, 0.012, 14)),
      rubberMat
    );
    browseCollar.position.set(-0.115, 0.090, -0.155);
    deckGroup.add(browseCollar);
    const browseCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.012, 0.013, 0.006, 14)),
      knobTopMetalMat
    );
    browseCap.position.set(-0.115, 0.097, -0.155);
    deckGroup.add(browseCap);

    // Tempo Pitch Fader Slot + Metallic Cap
    const pitchTrack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.014, 0.005, 0.16)), rubberMat);
    pitchTrack.position.set(0.215, 0.085, 0.055);
    deckGroup.add(pitchTrack);
    const pitchCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.034, 0.014, 0.020)), chromeMat);
    pitchCap.position.set(0.215, 0.092, 0.045);
    deckGroup.add(pitchCap);

    // Gimbal Pivot Base + S-Tonearm
    const gimbalBase = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.018, 18)),
      chromeMat
    );
    gimbalBase.position.set(0.18, 0.090, -0.13);
    deckGroup.add(gimbalBase);

    const tonearm = new THREE.Group();
    tonearm.position.set(0.18, 0.096, -0.13);
    deckGroup.add(tonearm);

    const armTube = new THREE.Mesh(tonearmGeo, chromeMat);
    tonearm.add(armTube);

    const counterWeight = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.028, 14)),
      brushedSteelMat
    );
    counterWeight.rotation.x = Math.PI * 0.5;
    counterWeight.position.set(0, 0.02, -0.026);
    tonearm.add(counterWeight);

    const headshell = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.018, 0.012, 0.038)), rubberMat);
    headshell.position.set(-0.056, 0.015, 0.232);
    headshell.rotation.y = -0.25;
    tonearm.add(headshell);

    return { deckGroup, platter, tonearm, cueMat };
  };

  const deckA = buildDeck(-0.63, textures.vinylLabelA, '#14b8a6', '#22d3ee');
  const deckB = buildDeck(0.63, textures.vinylLabelB, '#f59e0b', '#f59e0b');

  // =====================================================================
  // 5. STUDIO 4-CHANNEL CLUB MIXER (2-part knobs, dual-color pads, 2-row recessed jack bay)
  // =====================================================================
  const mixerGroup = new THREE.Group();
  mixerGroup.position.set(0, 0.884, 0.16);
  root.add(mixerGroup);

  [-0.26, 0.26].forEach((mx) => {
    [-0.17, 0.17].forEach((mz) => {
      pushFoot(mx, 0.884, 0.16 + mz);
    });
  });
  // Strong dark contact AO shadow under mixer
  addContactShadow(mixerGroup, 0, 0.001, 0, 0.70, 0.54);

  const mixerBody = new THREE.Mesh(
    trackGeo(createChamferedHousing(0.62, 0.082, 0.45, 0.01)),
    mixerChassisMat
  );
  mixerBody.position.y = 0.016;
  mixerBody.castShadow = true;
  mixerBody.receiveShadow = true;
  mixerGroup.add(mixerBody);

  // Silkscreened brushed aluminum/slate mixer top faceplate
  const mixerPlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.58, 0.006, 0.41)),
    mixerFaceplateMat
  );
  mixerPlate.position.y = 0.099;
  mixerPlate.receiveShadow = true;
  mixerGroup.add(mixerPlate);

  // Sloped front glass/acrylic OLED waveform readout + dark bezel
  const oledBezel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.336, 0.009, 0.084)),
    rubberMat
  );
  oledBezel.position.set(0, 0.102, -0.145);
  oledBezel.rotation.x = 0.18;
  mixerGroup.add(oledBezel);

  const oledPanel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.32, 0.008, 0.072)),
    acrylicOledMat
  );
  oledPanel.position.set(0, 0.105, -0.145);
  oledPanel.rotation.x = 0.18;
  mixerGroup.add(oledPanel);

  // 2-Row Recessed Brass & Chrome Jack Front Panel
  const jackFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.jackPanelMap,
      roughness: 0.45,
      metalness: 0.52,
    })
  );
  const jackBay = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.052, 0.012)), jackFaceMat);
  jackBay.position.set(0, 0.052, 0.218);
  mixerGroup.add(jackBay);

  const jackTopHood = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.56, 0.007, 0.018)), mixerChassisMat);
  jackTopHood.position.set(0, 0.080, 0.224);
  jackTopHood.castShadow = true;
  mixerGroup.add(jackTopHood);

  const socketRingGeo = trackGeo(new THREE.CylinderGeometry(0.0092, 0.0092, 0.010, 12));
  socketRingGeo.rotateX(Math.PI * 0.5);
  const socketBoreGeo = trackGeo(new THREE.CylinderGeometry(0.0048, 0.0048, 0.012, 10));
  socketBoreGeo.rotateX(Math.PI * 0.5);

  const socketXs = [-0.22, -0.17, -0.12, -0.07, 0.07, 0.12, 0.17, 0.22];
  const brassSocketCoords: Array<[number, number]> = [];
  const chromeSocketCoords: Array<[number, number]> = [];
  socketXs.forEach((sx, idx) => {
    if (idx % 2 === 0) {
      brassSocketCoords.push([sx, 0.062]);
      chromeSocketCoords.push([sx, 0.039]);
    } else {
      chromeSocketCoords.push([sx, 0.062]);
      brassSocketCoords.push([sx, 0.039]);
    }
  });

  const brassSocketInst = new THREE.InstancedMesh(socketRingGeo, brassAccentMat, brassSocketCoords.length);
  const chromeSocketInst = new THREE.InstancedMesh(socketRingGeo, chromeMat, chromeSocketCoords.length);
  const boreSocketInst = new THREE.InstancedMesh(socketBoreGeo, boreDarkMat, socketXs.length * 2);

  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, 1, 1);
  brassSocketCoords.forEach(([sx, sy], i) => {
    dummy.position.set(sx, sy, 0.224);
    dummy.updateMatrix();
    brassSocketInst.setMatrixAt(i, dummy.matrix);
  });
  chromeSocketCoords.forEach(([sx, sy], i) => {
    dummy.position.set(sx, sy, 0.224);
    dummy.updateMatrix();
    chromeSocketInst.setMatrixAt(i, dummy.matrix);
  });
  socketXs.forEach((sx, idx) => {
    dummy.position.set(sx, 0.062, 0.225);
    dummy.updateMatrix();
    boreSocketInst.setMatrixAt(idx * 2, dummy.matrix);
    dummy.position.set(sx, 0.039, 0.225);
    dummy.updateMatrix();
    boreSocketInst.setMatrixAt(idx * 2 + 1, dummy.matrix);
  });
  brassSocketInst.instanceMatrix.needsUpdate = true;
  chromeSocketInst.instanceMatrix.needsUpdate = true;
  boreSocketInst.instanceMatrix.needsUpdate = true;
  mixerGroup.add(brassSocketInst, chromeSocketInst, boreSocketInst);

  // Crisp 2-Part Rotary EQ & FX Knobs (matte dark collar + bright metallic top cap)
  const knobCollarGeo = trackGeo(new THREE.CylinderGeometry(0.0125, 0.0145, 0.014, 14));
  const knobCapGeo = trackGeo(new THREE.CylinderGeometry(0.0105, 0.0115, 0.008, 14));
  const knobPositions: Array<[number, number]> = [];
  [-0.19, -0.08, 0.08, 0.19].forEach((kx) => {
    [-0.085, -0.035, 0.015, 0.062].forEach((kz) => {
      knobPositions.push([kx, kz]);
    });
  });
  [-0.255, 0.255].forEach((kx) => {
    knobPositions.push([kx, -0.08], [kx, -0.02]);
  });

  const knobCollarInst = new THREE.InstancedMesh(knobCollarGeo, rubberMat, knobPositions.length);
  const knobCapInst = new THREE.InstancedMesh(knobCapGeo, knobTopMetalMat, knobPositions.length);
  knobPositions.forEach(([kx, kz], idx) => {
    const rotY = (idx * 0.7) % Math.PI;
    dummy.position.set(kx, 0.109, kz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    knobCollarInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(kx, 0.119, kz);
    dummy.updateMatrix();
    knobCapInst.setMatrixAt(idx, dummy.matrix);
  });
  knobCollarInst.instanceMatrix.needsUpdate = true;
  knobCapInst.instanceMatrix.needsUpdate = true;
  mixerGroup.add(knobCollarInst, knobCapInst);

  // Vibrant Dual-Color Tactile Performance Pads (Left Cyan/Teal bank + Right Amber/Orange bank)
  const padGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.008, 0.02));
  const leftPadPositions: Array<[number, number]> = [];
  const rightPadPositions: Array<[number, number]> = [];
  [-0.245, -0.21].forEach((px) => {
    [0.10, 0.135, 0.17, 0.195].forEach((pz) => leftPadPositions.push([px, pz]));
  });
  [0.21, 0.245].forEach((px) => {
    [0.10, 0.135, 0.17, 0.195].forEach((pz) => rightPadPositions.push([px, pz]));
  });

  [-0.227, 0.227].forEach((wx) => {
    const well = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.072, 0.003, 0.125)), rubberMat);
    well.position.set(wx, 0.102, 0.148);
    mixerGroup.add(well);
  });

  const padLeftInst = new THREE.InstancedMesh(padGeo, deckA.cueMat, leftPadPositions.length);
  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, 1, 1);
  leftPadPositions.forEach(([px, pz], idx) => {
    dummy.position.set(px, 0.105, pz);
    dummy.updateMatrix();
    padLeftInst.setMatrixAt(idx, dummy.matrix);
  });
  padLeftInst.instanceMatrix.needsUpdate = true;

  const padRightInst = new THREE.InstancedMesh(padGeo, deckB.cueMat, rightPadPositions.length);
  rightPadPositions.forEach(([px, pz], idx) => {
    dummy.position.set(px, 0.105, pz);
    dummy.updateMatrix();
    padRightInst.setMatrixAt(idx, dummy.matrix);
  });
  padRightInst.instanceMatrix.needsUpdate = true;
  mixerGroup.add(padLeftInst, padRightInst);

  // Channel Faders + Animated Crossfader
  [-0.145, -0.065, 0.065, 0.145].forEach((fx) => {
    const slot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.008, 0.004, 0.084)), rubberMat);
    slot.position.set(fx, 0.102, 0.12);
    mixerGroup.add(slot);
  });
  [-0.145, 0.145].forEach((fx, i) => {
    const outerCap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.024, 0.014, 0.013)),
      knobTopMetalMat
    );
    outerCap.position.set(fx, 0.11, i === 0 ? 0.135 : 0.115);
    mixerGroup.add(outerCap);
  });

  const faderACap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.015, 0.014)), brassAccentMat);
  faderACap.position.set(-0.065, 0.11, 0.10);
  mixerGroup.add(faderACap);

  const faderBCap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.015, 0.014)), chromeMat);
  faderBCap.position.set(0.065, 0.11, 0.14);
  mixerGroup.add(faderBCap);

  const cfSlot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.004, 0.01)), rubberMat);
  cfSlot.position.set(0, 0.102, 0.185);
  mixerGroup.add(cfSlot);

  const crossfaderMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.018, 0.016, 0.03)),
    chromeMat
  );
  crossfaderMesh.position.set(0, 0.111, 0.185);
  mixerGroup.add(crossfaderMesh);

  // Center VU Meter Ladders (A & B)
  const vuBarsA: THREE.Mesh[] = [];
  const vuBarsB: THREE.Mesh[] = [];
  const vuGeo = trackGeo(new THREE.BoxGeometry(0.014, 0.005, 0.009));
  for (let i = 0; i < 6; i++) {
    const color = i >= 5 ? '#ef4444' : i >= 3 ? '#f59e0b' : '#2dd4bf';
    const matA = trackMat(new THREE.MeshBasicMaterial({ color }));
    const matB = trackMat(new THREE.MeshBasicMaterial({ color }));
    const barA = new THREE.Mesh(vuGeo, matA);
    const barB = new THREE.Mesh(vuGeo, matB);
    const vz = 0.06 - i * 0.014;
    barA.position.set(-0.018, 0.103, vz);
    barB.position.set(0.018, 0.103, vz);
    mixerGroup.add(barA, barB);
    vuBarsA.push(barA);
    vuBarsB.push(barB);
  }

  // Batched Instanced Isolation Feet across Left Deck + Right Deck + Central Mixer (12 in 1 call)
  const footGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.021, 0.016, 14));
  const feetInst = new THREE.InstancedMesh(footGeo, rubberMat, feetMatrices.length);
  feetMatrices.forEach((mat, i) => feetInst.setMatrixAt(i, mat));
  feetInst.instanceMatrix.needsUpdate = true;
  root.add(feetInst);

  // =====================================================================
  // 6. THICKER NATURAL OVERLAPPING BLACK & RED PATCH CABLES + PLUG BARRELS
  // =====================================================================
  const plugSocketCoords: Array<[number, number, number]> = [
    [-0.22, 0.946, 0.388],
    [-0.12, 0.923, 0.388],
    [-0.07, 0.946, 0.388],
    [0.07, 0.946, 0.388],
    [0.12, 0.923, 0.388],
    [0.22, 0.946, 0.388],
  ];
  const plugBarrelGeo = trackGeo(new THREE.CylinderGeometry(0.010, 0.010, 0.028, 12));
  plugBarrelGeo.rotateX(Math.PI * 0.5);
  const plugInst = new THREE.InstancedMesh(plugBarrelGeo, chromeMat, plugSocketCoords.length);
  plugSocketCoords.forEach(([px, py, pz], idx) => {
    dummy.position.set(px, py, pz + 0.012);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    plugInst.setMatrixAt(idx, dummy.matrix);
  });
  plugInst.instanceMatrix.needsUpdate = true;
  root.add(plugInst);

  const patchCables: Array<[THREE.Vector3[], THREE.Material, number]> = [
    [
      [
        new THREE.Vector3(-0.22, 0.946, 0.405),
        new THREE.Vector3(-0.26, 0.84, 0.505),
        new THREE.Vector3(-0.42, 0.68, 0.515),
        new THREE.Vector3(-0.56, 0.77, 0.485),
        new THREE.Vector3(-0.63, 0.90, 0.405),
      ],
      cableBlackMat,
      0.0125,
    ],
    [
      [
        new THREE.Vector3(-0.12, 0.923, 0.405),
        new THREE.Vector3(-0.18, 0.70, 0.525),
        new THREE.Vector3(-0.34, 0.57, 0.505),
        new THREE.Vector3(-0.48, 0.69, 0.490),
        new THREE.Vector3(-0.53, 0.89, 0.410),
      ],
      cableBlackMat,
      0.0118,
    ],
    [
      [
        new THREE.Vector3(-0.07, 0.946, 0.405),
        new THREE.Vector3(-0.01, 0.75, 0.520),
        new THREE.Vector3(0.18, 0.66, 0.510),
        new THREE.Vector3(0.42, 0.88, 0.415),
      ],
      cableBlackMat,
      0.0115,
    ],
    [
      [
        new THREE.Vector3(0.07, 0.946, 0.405),
        new THREE.Vector3(0.14, 0.79, 0.515),
        new THREE.Vector3(0.32, 0.69, 0.505),
        new THREE.Vector3(0.48, 0.89, 0.410),
      ],
      cableRedMat,
      0.0122,
    ],
    [
      [
        new THREE.Vector3(0.12, 0.923, 0.405),
        new THREE.Vector3(0.22, 0.69, 0.525),
        new THREE.Vector3(0.38, 0.58, 0.505),
        new THREE.Vector3(0.55, 0.82, 0.475),
        new THREE.Vector3(0.58, 0.90, 0.405),
      ],
      cableRedMat,
      0.0120,
    ],
    [
      [
        new THREE.Vector3(0.22, 0.946, 0.405),
        new THREE.Vector3(0.30, 0.82, 0.515),
        new THREE.Vector3(0.48, 0.71, 0.510),
        new THREE.Vector3(0.65, 0.90, 0.405),
      ],
      cableBlackMat,
      0.0125,
    ],
  ];
  for (const [pts, mat, rad] of patchCables) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const cable = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(curve, 18, rad, 7, false)), mat);
    root.add(cable);
  }

  // =====================================================================
  // 7. LUSH STAGGERED MARIGOLD GARLANDS, LEAF CLUSTERS & HANGING TASSELS
  //    (3 instanced draw calls total <= 4 budget!)
  // =====================================================================
  const blossomGeo = trackGeo(new THREE.SphereGeometry(0.034, 10, 7));
  const posAttr = blossomGeo.attributes.position;
  for (let vi = 0; vi < posAttr.count; vi++) {
    const vx = posAttr.getX(vi);
    const vy = posAttr.getY(vi);
    const vz = posAttr.getZ(vi);
    const ruffle =
      1.0 +
      0.11 * Math.sin(vx * 145 + vy * 160) * Math.cos(vz * 140) +
      0.05 * Math.cos(vx * 260 - vz * 220);
    posAttr.setXYZ(vi, vx * ruffle, vy * ruffle, vz * ruffle);
  }
  blossomGeo.computeVertexNormals();

  const leafGeo = trackGeo(new THREE.PlaneGeometry(0.088, 0.056));
  const blossomMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.marigoldAlbedo,
        roughness: 0.84,
        metalness: 0.01,
        emissive: '#7c2d12',
        emissiveIntensity: 0.08,
      }),
      { shadowTintHex: '#2e0d05', shadowTintStrength: 0.18, rimColorHex: '#fde047', rimStrength: 0.18, rimMin: 0.76 }
    )
  );
  const leafMat = trackMat(
    applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({
        map: textures.marigoldLeafAlbedo,
        alphaTest: 0.38,
        roughness: 0.78,
        side: THREE.DoubleSide,
      }),
      { shadowTintHex: '#042211', shadowTintStrength: 0.20, rimColorHex: '#86efac', rimStrength: 0.14, rimMin: 0.76 }
    )
  );

  const blossomPts: Array<{ p: THREE.Vector3; tone: THREE.Color; scale: number; rot: number }> = [];
  const leafPts: Array<{ p: THREE.Vector3; rotZ: number; rotY: number; scale: number }> = [];
  const tasselTipPts: THREE.Vector3[] = [];

  const palette = ['#ea580c', '#f59e0b', '#fbbf24', '#d97706', '#c2410c'];
  const pushBlossom = (x: number, y: number, z: number, idx: number, scale: number) => {
    blossomPts.push({
      p: new THREE.Vector3(x, y, z),
      tone: new THREE.Color(palette[idx % palette.length]),
      scale,
      rot: idx * 1.17,
    });
  };

  // Dense multi-layered organic swags (left, center pinch above DHUN medallion, right)
  const swagSpans: Array<[number, number, number, number]> = [
    [-1.25, -0.30, 0.17, 30],
    [-0.30, 0.0, 0.042, 11],
    [0.0, 0.30, 0.042, 11],
    [0.30, 1.25, 0.17, 30],
  ];

  let bIdx = 0;
  swagSpans.forEach(([x0, x1, sag, steps], sIdx) => {
    for (let i = 0; i < steps; i++) {
      const t = (i + 0.5) / steps;
      const x = x0 + (x1 - x0) * t;
      const y = 0.822 - Math.sin(t * Math.PI) * sag;
      const z = 0.464 + Math.sin(t * Math.PI) * 0.014;

      pushBlossom(
        x + Math.sin(i * 1.9) * 0.006,
        y + Math.cos(i * 2.3) * 0.007,
        z + (i % 2 === 0 ? 0.010 : -0.004),
        bIdx++,
        0.92 + ((i + sIdx) % 4) * 0.11
      );
      pushBlossom(
        x + ((i % 2 === 0 ? 1 : -1) * 0.015),
        y + ((i % 3 === 0 ? 1 : -1) * 0.016),
        z + 0.016,
        bIdx++,
        0.72 + (i % 3) * 0.12
      );
      if (i % 2 === 0) {
        pushBlossom(
          x - 0.009,
          y - 0.016,
          z + 0.005,
          bIdx++,
          0.76 + (i % 2) * 0.14
        );
      }

      if (i % 3 === 0) {
        leafPts.push({
          p: new THREE.Vector3(x, y - 0.012, z - 0.012),
          rotZ: (i % 2 === 0 ? 0.55 : -0.55) + Math.sin(i) * 0.25,
          rotY: (i % 2 === 0 ? 0.25 : -0.25),
          scale: 0.9 + (i % 3) * 0.18,
        });
      }
    }
  });

  // Short vertical hanging marigold flower tassels at left nadir, center nadir, right nadir & outer knots
  const tasselConfigs: Array<{ x: number; topY: number; len: number; count: number; z: number }> = [
    { x: -0.775, topY: 0.640, len: 0.185, count: 6, z: 0.476 },
    { x: 0.0, topY: 0.775, len: 0.115, count: 4, z: 0.478 },
    { x: 0.775, topY: 0.640, len: 0.185, count: 6, z: 0.476 },
    { x: -1.245, topY: 0.810, len: 0.165, count: 5, z: 0.474 },
    { x: 1.245, topY: 0.810, len: 0.165, count: 5, z: 0.474 },
  ];

  for (const tc of tasselConfigs) {
    leafPts.push({
      p: new THREE.Vector3(tc.x - 0.018, tc.topY - 0.012, tc.z - 0.012),
      rotZ: 2.35,
      rotY: 0.2,
      scale: 1.15,
    });
    leafPts.push({
      p: new THREE.Vector3(tc.x + 0.018, tc.topY - 0.012, tc.z - 0.012),
      rotZ: 0.78,
      rotY: -0.2,
      scale: 1.15,
    });

    for (let k = 0; k < tc.count; k++) {
      const f = k / Math.max(1, tc.count - 1);
      const ty = tc.topY - f * tc.len;
      const taperScale = 1.08 - f * 0.42;
      pushBlossom(
        tc.x + Math.sin(k * 2.4) * 0.006,
        ty,
        tc.z + (k % 2 === 0 ? 0.006 : -0.003),
        bIdx++,
        taperScale
      );
      if (k === 0 || k === 1) {
        pushBlossom(tc.x - 0.022, ty - 0.006, tc.z + 0.004, bIdx++, 0.86);
        pushBlossom(tc.x + 0.022, ty - 0.006, tc.z + 0.004, bIdx++, 0.86);
      }
    }
    tasselTipPts.push(new THREE.Vector3(tc.x, tc.topY - tc.len - 0.026, tc.z));
  }

  // Instanced Call 1: All Marigold Blossoms (swags + organic clusters + tassels)
  const blossomInst = new THREE.InstancedMesh(blossomGeo, blossomMat, blossomPts.length);
  blossomPts.forEach((b, i) => {
    dummy.position.copy(b.p);
    dummy.rotation.set(b.rot * 0.4, b.rot, b.rot * 0.25);
    dummy.scale.set(b.scale, b.scale * 0.90, b.scale * 0.76);
    dummy.updateMatrix();
    blossomInst.setMatrixAt(i, dummy.matrix);
    blossomInst.setColorAt(i, b.tone);
  });
  blossomInst.instanceMatrix.needsUpdate = true;
  if (blossomInst.instanceColor) blossomInst.instanceColor.needsUpdate = true;
  // Rests directly against shaded wooden apron (skipping 160x redundant shadow pass saves ~30k tris on desktop)
  blossomInst.castShadow = false;
  root.add(blossomInst);

  // Instanced Call 2: All Dark Green Leaf Clusters
  const leafInst = new THREE.InstancedMesh(leafGeo, leafMat, leafPts.length);
  leafPts.forEach((lf, i) => {
    dummy.position.copy(lf.p);
    dummy.rotation.set(0.15, lf.rotY, lf.rotZ);
    dummy.scale.set(lf.scale, lf.scale, lf.scale);
    dummy.updateMatrix();
    leafInst.setMatrixAt(i, dummy.matrix);
  });
  leafInst.instanceMatrix.needsUpdate = true;
  root.add(leafInst);

  // Instanced Call 3: Golden Brass Tassel Bell/Bud Tips
  const tasselTipGeo = trackGeo(new THREE.ConeGeometry(0.014, 0.030, 8));
  tasselTipGeo.rotateX(Math.PI);
  const tasselTipInst = new THREE.InstancedMesh(tasselTipGeo, brassAccentMat, tasselTipPts.length);
  dummy.rotation.set(0, 0, 0);
  dummy.scale.set(1, 1, 1);
  tasselTipPts.forEach((tp, i) => {
    dummy.position.copy(tp);
    dummy.updateMatrix();
    tasselTipInst.setMatrixAt(i, dummy.matrix);
  });
  tasselTipInst.instanceMatrix.needsUpdate = true;
  root.add(tasselTipInst);

  const targets = {
    crossfaderOrigin: new THREE.Vector3(0, 0.996, 0.345),
    deckAJogTouch: new THREE.Vector3(-0.65, 0.99, 0.24),
    deckBJogTouch: new THREE.Vector3(0.61, 0.99, 0.24),
    mixerEqRight: new THREE.Vector3(0.11, 1.005, 0.19),
  };

  return {
    group: root,
    platterA: deckA.platter,
    platterB: deckB.platter,
    tonearmA: deckA.tonearm,
    tonearmB: deckB.tonearm,
    crossfaderMesh,
    faderACap,
    faderBCap,
    cueMatA: deckA.cueMat,
    cueMatB: deckB.cueMat,
    vuBarsA,
    vuBarsB,
    targets,
    updatePlayback: ({
      platterARad,
      platterBRad,
      tonearmAOpen,
      tonearmBOpen,
      crossfaderNorm,
      faderA,
      faderB,
      vuLevelA,
      vuLevelB,
      beatPulse,
      isPlaying,
    }) => {
      deckA.platter.rotation.y = -platterARad;
      deckB.platter.rotation.y = -platterBRad;
      deckA.tonearm.rotation.y += ((tonearmAOpen ? 0.24 : -0.18) - deckA.tonearm.rotation.y) * 0.12;
      deckB.tonearm.rotation.y += ((tonearmBOpen ? 0.24 : -0.18) - deckB.tonearm.rotation.y) * 0.12;

      const cfOffsetX = (Math.max(0, Math.min(1, crossfaderNorm)) - 0.5) * 0.15;
      crossfaderMesh.position.x = cfOffsetX;
      faderACap.position.z = 0.15 - faderA * 0.055;
      faderBCap.position.z = 0.15 - faderB * 0.055;

      deckA.cueMat.emissiveIntensity = isPlaying ? 0.8 + beatPulse * 0.7 : 0.4;
      deckB.cueMat.emissiveIntensity = isPlaying ? 0.65 + (1 - beatPulse) * 0.45 : 0.35;

      for (let i = 0; i < vuBarsA.length; i++) {
        vuBarsA[i].visible = vuLevelA * vuBarsA.length > i;
        vuBarsB[i].visible = vuLevelB * vuBarsB.length > i;
      }
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
