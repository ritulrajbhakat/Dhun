import * as THREE from 'three';
import type { DjPbrTextureSet } from './pbrTextures';
import type { DjPerformanceSnapshot } from '../djPerformanceSignals';

export type DjPerformanceActionState =
  | 'idle'
  | 'beatResponse'
  | 'deckInteraction'
  | 'mixerInteraction'
  | 'celebration';

export interface DjCharacterRigRefs {
  group: THREE.Group;
  update: (params: {
    dt: number;
    timeSec: number;
    snap: DjPerformanceSnapshot;
    crossfaderPos: THREE.Vector3;
    deckATouch: THREE.Vector3;
    deckBTouch: THREE.Vector3;
    isStill: boolean;
  }) => { state: DjPerformanceActionState };
  dispose: () => void;
}

// Reusable scratch vectors to eliminate GC pressure inside per-frame IK updates
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vBend = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _qLook = new THREE.Quaternion();
const _mRot = new THREE.Matrix4();
const _upY = new THREE.Vector3(0, 1, 0);

/**
 * Analytic 2-bone IK solver with anatomical reach clamping & knee/elbow pole vector.
 * Computes exact joint midpoint `outMid` and clamped end `outEnd` between `root` and `target`.
 */
function solveTwoBoneIK(
  root: THREE.Vector3,
  target: THREE.Vector3,
  len1: number,
  len2: number,
  poleHint: THREE.Vector3,
  outMid: THREE.Vector3,
  outEnd: THREE.Vector3
) {
  _vDir.subVectors(target, root);
  const rawDist = _vDir.length();
  const minDist = Math.abs(len1 - len2) + 0.03;
  // Never allow full 180-deg straight snapping (prevents rubber-limb pop!)
  const maxDist = (len1 + len2) * 0.975;
  const dist = Math.max(minDist, Math.min(maxDist, rawDist));

  if (rawDist > 1e-5) _vDir.multiplyScalar(1 / rawDist);
  else _vDir.set(0, -1, 0);

  outEnd.copy(root).addScaledVector(_vDir, dist);

  // Law of cosines for upper bone bend angle
  const cosAngle = Math.max(
    -0.99,
    Math.min(0.99, (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist))
  );
  const sinAngle = Math.sqrt(Math.max(0, 1 - cosAngle * cosAngle));

  // Orthogonalize pole hint relative to reach vector
  _vPole.copy(poleHint);
  const proj = _vPole.dot(_vDir);
  _vPole.addScaledVector(_vDir, -proj);
  if (_vPole.lengthSq() < 1e-5) {
    _vPole.set(0, 0, 1);
  } else {
    _vPole.normalize();
  }

  outMid
    .copy(root)
    .addScaledVector(_vDir, len1 * cosAngle)
    .addScaledVector(_vPole, len1 * sinAngle);
}

// Orient a cylinder/capsule limb segment centered at midpoint cleanly along (p0 -> p1)
function alignLimbSegment(mesh: THREE.Object3D, p0: THREE.Vector3, p1: THREE.Vector3, radiusScale = 1) {
  _vMid.addVectors(p0, p1).multiplyScalar(0.5);
  _vBend.subVectors(p1, p0);
  const len = Math.max(1e-4, _vBend.length());
  _vBend.multiplyScalar(1 / len);
  _qLook.setFromUnitVectors(_upY, _vBend);
  mesh.position.copy(_vMid);
  mesh.quaternion.copy(_qLook);
  mesh.scale.set(radiusScale, len, radiusScale);
}

function makeCapsuleMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  castShadow = true
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  return m;
}

export function buildGroundedDjCharacter(textures: DjPbrTextureSet): DjCharacterRigRefs {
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
  root.name = 'DhunGroundedDj';

  // ---- Physically Informed Character Materials (Non-Plastic!) ----
  const skinMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.skinAlbedo,
      normalMap: textures.skinNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.72,
      roughnessMap: textures.skinRoughness,
      metalness: 0.0,
    })
  );

  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.hairAlbedo,
      normalMap: textures.hairNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.62,
      metalness: 0.08,
    })
  );

  const shirtMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.shirtAlbedo,
      normalMap: textures.shirtNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.90,
      metalness: 0.0,
    })
  );

  const shirtDarkTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0f766e', roughness: 0.88, metalness: 0.0 })
  );
  const shirtWarmTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.88, metalness: 0.0 })
  );

  const trouserMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#1b202b',
      normalMap: textures.shirtNormal,
      normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const shoeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#14171f', roughness: 0.72, metalness: 0.1 })
  );
  const shoeSoleMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.65, metalness: 0.05 })
  );

  const eyeIrisMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.eyeIrisMap,
      roughness: 0.16,
      metalness: 0.04,
    })
  );
  const corneaMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.05,
      metalness: 0.1,
      transparent: true,
      opacity: 0.28,
    })
  );

  const lipMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#783f32', roughness: 0.52, metalness: 0.02 })
  );
  const innerMouthMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#2b0d0d', roughness: 0.8 })
  );
  const naturalTeethMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#dcd2c0', roughness: 0.42, metalness: 0.04 })
  );

  const headphonePadMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#13161d', roughness: 0.68, metalness: 0.15 })
  );
  const watchBandMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.62, metalness: 0.35 })
  );
  const wristRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.82 })
  );
  const wristTealMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0d9488', roughness: 0.82 })
  );

  // Reusable unit-height anatomically tapered limb geometries
  const unitUpperArmGeo = trackGeo(new THREE.CylinderGeometry(0.043, 0.037, 1.0, 12));
  const unitForearmGeo = trackGeo(new THREE.CylinderGeometry(0.037, 0.028, 1.0, 12));
  const unitLegGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.054, 1.0, 12));
  const jointSphereGeo = trackGeo(new THREE.SphereGeometry(0.037, 10, 8));

  // =====================================================================
  // 1. PLANTED FEET & GROUNDED LOWER STANCE (y = 0 Locked!)
  // =====================================================================
  const buildShoe = (xPos: number, zPos: number, yaw: number): THREE.Group => {
    const fg = new THREE.Group();
    fg.position.set(xPos, 0.0, zPos);
    fg.rotation.y = yaw;

    const sole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.095, 0.022, 0.23)), shoeSoleMat);
    sole.position.set(0, 0.011, 0.04);
    fg.add(sole);

    const upper = makeCapsuleMesh(
      trackGeo(new THREE.BoxGeometry(0.09, 0.058, 0.205)),
      shoeMat
    );
    upper.position.set(0, 0.048, 0.03);
    fg.add(upper);

    root.add(fg);
    return fg;
  };

  buildShoe(-0.18, -0.37, 0.14);
  buildShoe(0.18, -0.33, -0.18);

  const ankleL = new THREE.Vector3(-0.18, 0.075, -0.37);
  const ankleR = new THREE.Vector3(0.18, 0.075, -0.33);

  const thighL = makeCapsuleMesh(unitLegGeo, trouserMat);
  const shinL = makeCapsuleMesh(unitLegGeo, trouserMat);
  const thighR = makeCapsuleMesh(unitLegGeo, trouserMat);
  const shinR = makeCapsuleMesh(unitLegGeo, trouserMat);
  const kneeLJoint = makeCapsuleMesh(jointSphereGeo, trouserMat);
  const kneeRJoint = makeCapsuleMesh(jointSphereGeo, trouserMat);
  kneeLJoint.scale.setScalar(1.2);
  kneeRJoint.scale.setScalar(1.2);
  root.add(thighL, shinL, thighR, shinR, kneeLJoint, kneeRJoint);

  // =====================================================================
  // 2. PELVIS, TORSO, PATTERNED CAMP SHIRT & NECK HEADPHONES
  // =====================================================================
  const pelvisGroup = new THREE.Group();
  pelvisGroup.position.set(0, 0.92, -0.36);
  root.add(pelvisGroup);

  const pelvisMesh = makeCapsuleMesh(
    trackGeo(new THREE.CylinderGeometry(0.135, 0.148, 0.15, 16)),
    trouserMat
  );
  pelvisMesh.scale.set(1.15, 1, 0.78);
  pelvisGroup.add(pelvisMesh);

  const spineGroup = new THREE.Group();
  spineGroup.position.set(0, 0.07, 0);
  pelvisGroup.add(spineGroup);

  // Tapered Natural Shirted Torso (with slight chest curvature)
  const chestProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.135, 0.0),
    new THREE.Vector2(0.155, 0.16),
    new THREE.Vector2(0.182, 0.34),
    new THREE.Vector2(0.165, 0.44),
    new THREE.Vector2(0.068, 0.46),
    new THREE.Vector2(0.0, 0.46),
  ];
  const chestGeo = trackGeo(new THREE.LatheGeometry(chestProfile, 18));
  chestGeo.scale(1.16, 1, 0.74);
  const chestMesh = makeCapsuleMesh(chestGeo, shirtMat);
  spineGroup.add(chestMesh);

  // Loose lower shirt drape tail responding with gentle spring pendulum
  const shirtHemGroup = new THREE.Group();
  shirtHemGroup.position.set(0, 0.04, 0);
  spineGroup.add(shirtHemGroup);
  const hemMesh = makeCapsuleMesh(
    trackGeo(new THREE.CylinderGeometry(0.145, 0.162, 0.11, 16, 1, true)),
    shirtMat,
    false
  );
  hemMesh.scale.set(1.16, 1, 0.76);
  shirtHemGroup.add(hemMesh);

  // Exposed Chest V-Neck & Folded Open Camp-Collar Lapels
  const vChestSkin = makeCapsuleMesh(
    trackGeo(new THREE.ConeGeometry(0.068, 0.17, 10)),
    skinMat,
    false
  );
  vChestSkin.rotation.x = Math.PI;
  vChestSkin.scale.set(1.0, 1, 0.42);
  vChestSkin.position.set(0, 0.38, 0.115);
  spineGroup.add(vChestSkin);

  const lapelGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.14, 0.016));
  const lapelLeft = makeCapsuleMesh(lapelGeo, shirtWarmTrimMat, false);
  lapelLeft.position.set(-0.052, 0.39, 0.125);
  lapelLeft.rotation.set(0.18, 0.22, -0.34);
  const lapelRight = makeCapsuleMesh(lapelGeo, shirtDarkTrimMat, false);
  lapelRight.position.set(0.052, 0.39, 0.125);
  lapelRight.rotation.set(0.18, -0.22, 0.34);
  spineGroup.add(lapelLeft, lapelRight);

  // Draped Rolled Camp Sleeves at Clavicles (enclosing upperArm cleanly with zero seam gaps)
  const sleeveGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.078, 0.17, 14));
  const sleeveAnchorR = new THREE.Group(); // Viewer-left (-X)
  sleeveAnchorR.position.set(-0.182, 0.415, 0.018);
  spineGroup.add(sleeveAnchorR);
  const sleeveMeshR = makeCapsuleMesh(sleeveGeo, shirtMat, false);
  sleeveMeshR.position.set(-0.016, -0.055, 0);
  sleeveMeshR.rotation.z = -0.34;
  sleeveAnchorR.add(sleeveMeshR);

  const sleeveAnchorL = new THREE.Group(); // Viewer-right (+X)
  sleeveAnchorL.position.set(0.182, 0.415, 0.018);
  spineGroup.add(sleeveAnchorL);
  const sleeveMeshL = makeCapsuleMesh(sleeveGeo, shirtMat, false);
  sleeveMeshL.position.set(0.016, -0.055, 0);
  sleeveMeshL.rotation.z = 0.34;
  sleeveAnchorL.add(sleeveMeshL);

  // Neck + Matte Padded DJ Headphones resting physically on collarbones (Spring Pivot)
  const neckMesh = makeCapsuleMesh(
    trackGeo(new THREE.CylinderGeometry(0.052, 0.06, 0.11, 14)),
    skinMat
  );
  neckMesh.position.set(0, 0.48, 0.01);
  spineGroup.add(neckMesh);

  const headphonesGroup = new THREE.Group();
  headphonesGroup.position.set(0, 0.468, 0.025);
  spineGroup.add(headphonesGroup);
  const hbArc = makeCapsuleMesh(
    trackGeo(new THREE.TorusGeometry(0.088, 0.013, 8, 20, Math.PI)),
    headphonePadMat,
    false
  );
  hbArc.rotation.x = Math.PI * 0.65;
  hbArc.rotation.z = Math.PI;
  hbArc.position.set(0, 0.018, -0.025);
  headphonesGroup.add(hbArc);

  [-0.082, 0.082].forEach((cx, i) => {
    const cup = makeCapsuleMesh(
      trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 14)),
      headphonePadMat,
      false
    );
    cup.rotation.z = Math.PI * 0.48;
    cup.rotation.y = i === 0 ? -0.4 : 0.4;
    cup.position.set(cx, -0.024, 0.086);
    headphonesGroup.add(cup);
  });

  // =====================================================================
  // 3. DETAILED HEAD, ASYMMETRIC FACE, NATURAL EYES, BLINK, WARM SMILE & STYLED HAIR
  // =====================================================================
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.54, 0.02);
  spineGroup.add(headGroup);

  // Sculpted slightly ovoid cranial + jaw base (textured with pores/blemishes/warmth)
  const skullMesh = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.114, 24, 20)), skinMat);
  skullMesh.scale.set(0.88, 1.12, 0.96);
  skullMesh.position.y = 0.092;
  headGroup.add(skullMesh);

  const jawMesh = makeCapsuleMesh(
    trackGeo(new THREE.CylinderGeometry(0.078, 0.052, 0.085, 16)),
    skinMat,
    false
  );
  jawMesh.scale.set(0.95, 1, 0.92);
  jawMesh.position.set(0, 0.038, 0.018);
  headGroup.add(jawMesh);

  // Nose bridge + nostrils
  const noseBridge = makeCapsuleMesh(
    trackGeo(new THREE.BoxGeometry(0.022, 0.048, 0.032)),
    skinMat,
    false
  );
  noseBridge.position.set(0, 0.088, 0.101);
  noseBridge.rotation.x = -0.22;
  headGroup.add(noseBridge);
  const noseTip = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.015, 10, 8)), skinMat, false);
  noseTip.position.set(0, 0.068, 0.112);
  headGroup.add(noseTip);

  // Ears catching subtle back rim & warm cheek bounce
  [-0.098, 0.098].forEach((ex, i) => {
    const ear = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.024, 10, 8)), skinMat, false);
    ear.scale.set(0.45, 1.2, 0.72);
    ear.position.set(ex, 0.086, -0.008);
    ear.rotation.z = i === 0 ? 0.15 : -0.15;
    headGroup.add(ear);
  });

  // Crimson Tilak subtly off-perfect-symmetry
  const tilak = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.0055, 0.02, 0.005)),
    wristRedMat
  );
  tilak.position.set(0.0015, 0.128, 0.106);
  headGroup.add(tilak);

  // Recessed Natural Eyes + Upper Eyelids (upper lid rests gently across top of iris!)
  const eyeBallGeo = trackGeo(new THREE.SphereGeometry(0.0142, 16, 14));
  const lidGeo = trackGeo(new THREE.SphereGeometry(0.0156, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56));
  const browGeo = trackGeo(new THREE.BoxGeometry(0.036, 0.0065, 0.011));

  const upperLidL = new THREE.Mesh(lidGeo, skinMat);
  const upperLidR = new THREE.Mesh(lidGeo, skinMat);
  const eyeMeshL = new THREE.Mesh(eyeBallGeo, eyeIrisMat);
  const eyeMeshR = new THREE.Mesh(eyeBallGeo, eyeIrisMat);
  const browR = new THREE.Mesh(browGeo, hairMat); // Viewer-left (DJ right brow)
  const browL = new THREE.Mesh(browGeo, hairMat); // Viewer-right (DJ left brow)

  [
    { x: -0.034, eye: eyeMeshR, lid: upperLidR, brow: browR, browTilt: 0.11 },
    { x: 0.034, eye: eyeMeshL, lid: upperLidL, brow: browL, browTilt: -0.08 },
  ].forEach(({ x, eye, lid, brow, browTilt }) => {
    eye.position.set(x, 0.104, 0.089);
    eye.rotation.x = 0.02;
    eye.rotation.y = -Math.PI * 0.5;
    headGroup.add(eye);

    lid.position.copy(eye.position);
    lid.rotation.x = -0.24; // Covers top 25% of iris naturally!
    headGroup.add(lid);

    brow.position.set(x, 0.126, 0.103);
    brow.rotation.z = browTilt;
    headGroup.add(brow);
  });

  // Sculpted Warm Horizontal Crescent Smile (Natural closed/soft smile, no boxy teeth!)
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, 0.038, 0.102);
  headGroup.add(mouthGroup);

  const upperLip = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.022, 0.004, 8, 16, Math.PI * 0.85)),
    lipMat
  );
  upperLip.rotation.z = Math.PI * 1.075; // Gently upturned warm smile corners!
  upperLip.scale.set(1.25, 0.5, 1.0);
  upperLip.position.set(0, 0.004, 0.002);
  mouthGroup.add(upperLip);

  const mouthCavity = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.028, 0.007, 0.008)),
    innerMouthMat
  );
  mouthCavity.position.set(0, -0.001, -0.001);
  mouthGroup.add(mouthCavity);

  const teethArc = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.024, 0.004, 0.006)),
    naturalTeethMat
  );
  teethArc.position.set(0, 0.001, 0.001);
  mouthGroup.add(teethArc);

  const lowerLipGroup = new THREE.Group();
  lowerLipGroup.position.set(0, -0.004, 0.002);
  mouthGroup.add(lowerLipGroup);
  const lowerLip = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.021, 0.0045, 8, 16, Math.PI * 0.85)),
    lipMat
  );
  lowerLip.rotation.z = Math.PI * 1.075;
  lowerLip.scale.set(1.22, 0.62, 1.0);
  lowerLipGroup.add(lowerLip);

  // Swept-Up Natural Layered Hair Volume + Soft Crown Wisps (Reference Image 2 hairstyle!)
  const hairCrown = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.114, 20, 16)), hairMat);
  hairCrown.scale.set(0.92, 0.88, 1.01);
  hairCrown.position.set(0, 0.132, -0.018);
  headGroup.add(hairCrown);

  const hairQuiff = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.072, 14, 12)), hairMat);
  hairQuiff.scale.set(1.22, 0.64, 0.96);
  hairQuiff.position.set(-0.014, 0.192, 0.012);
  hairQuiff.rotation.set(-0.35, 0, 0.22); // Swept cleanly UP & BACK from forehead!
  headGroup.add(hairQuiff);

  const sideWaveR = makeCapsuleMesh(trackGeo(new THREE.SphereGeometry(0.056, 12, 10)), hairMat, false);
  sideWaveR.scale.set(0.75, 1.0, 0.88);
  sideWaveR.position.set(0.058, 0.175, -0.006);
  sideWaveR.rotation.set(-0.2, 0, -0.32);
  headGroup.add(sideWaveR);

  // Subtle upward crown wisps (only 4 light curved locks catching blue backlight!)
  const strayHairGroup = new THREE.Group();
  strayHairGroup.position.set(0, 0.205, 0.005);
  headGroup.add(strayHairGroup);
  const strandGeo = trackGeo(new THREE.ConeGeometry(0.011, 0.044, 5));
  for (let i = 0; i < 4; i++) {
    const strand = new THREE.Mesh(strandGeo, hairMat);
    const angle = -0.5 + (i / 3) * 1.0;
    strand.position.set(Math.sin(angle) * 0.046, 0.004, -0.01);
    strand.rotation.set(-0.45, 0, angle * 0.45);
    strayHairGroup.add(strand);
  }

  // =====================================================================
  // 4. COORDINATED ARMS (Clavicles, Upper/Forearm, 5-Finger Articulated Hands)
  // =====================================================================
  const buildArticulatedArm = (isLeftViewerRight: boolean) => {
    const upperArm = makeCapsuleMesh(unitUpperArmGeo, skinMat);
    const forearm = makeCapsuleMesh(unitForearmGeo, skinMat);
    const elbowJoint = makeCapsuleMesh(jointSphereGeo, skinMat, false);
    elbowJoint.scale.setScalar(0.98);
    root.add(upperArm, forearm, elbowJoint);

    // Wrist bands / Watch (castShadow off)
    const wristAccessory = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.022, 10)),
      isLeftViewerRight ? watchBandMat : wristRedMat
    );
    const wristBand2 = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.016, 10)),
      isLeftViewerRight ? watchBandMat : wristTealMat
    );
    root.add(wristAccessory, wristBand2);

    // 5-Finger Contoured Hand Group (zero per-finger shadow map draws!)
    const handGroup = new THREE.Group();
    const palm = makeCapsuleMesh(trackGeo(new THREE.BoxGeometry(0.068, 0.022, 0.078)), skinMat, false);
    palm.position.set(0, 0, 0.038);
    handGroup.add(palm);

    const fingers: THREE.Group[] = [];
    const fingerOffsets: Array<[number, number, number]> = [
      [-0.024, 0.002, 0.076], // Index
      [-0.008, 0.003, 0.08], // Middle
      [0.009, 0.002, 0.077], // Ring
      [0.025, 0.001, 0.07], // Pinky
      [isLeftViewerRight ? -0.038 : 0.038, -0.006, 0.036], // Thumb
    ];
    const fingerGeo = trackGeo(new THREE.CylinderGeometry(0.0072, 0.0058, 0.056, 6));
    fingerGeo.rotateX(Math.PI * 0.5);
    fingerGeo.translate(0, 0, 0.028);

    fingerOffsets.forEach(([fx, fy, fz], fIdx) => {
      const fPivot = new THREE.Group();
      fPivot.position.set(fx, fy, fz);
      const fMesh = makeCapsuleMesh(fingerGeo, skinMat, false);
      fPivot.add(fMesh);
      if (fIdx === 4) {
        fPivot.rotation.y = isLeftViewerRight ? -0.55 : 0.55;
      }
      handGroup.add(fPivot);
      fingers.push(fPivot);
    });

    root.add(handGroup);
    return { upperArm, forearm, elbowJoint, wristAccessory, wristBand2, handGroup, fingers };
  };

  // DJ Right Arm (Viewer-Left, -X: controls Mixer / Deck A)
  const armRight = buildArticulatedArm(false);
  // DJ Left Arm (Viewer-Right, +X: raised celebration or Deck B cue)
  const armLeft = buildArticulatedArm(true);

  // =====================================================================
  // 5. DETERMINISTIC ANIMATION PHYSICS & BLEND CONTROLLER
  // =====================================================================
  const anim = {
    hipShiftX: 0,
    pelvisY: 0.92,
    torsoLeanX: 0.08,
    torsoTwistY: 0,
    torsoTiltZ: 0,
    headPitch: 0.08,
    headYaw: 0,
    headRoll: 0,
    phoneLagY: 0,
    hairLagX: 0,
    hairLagZ: 0,
    hemSway: 0,
    smileOpen: 0.25,
    handRightTarget: new THREE.Vector3(-0.08, 1.03, 0.26),
    handLeftTarget: new THREE.Vector3(0.32, 1.08, 0.05),
    handRightCurl: 0.35,
    handLeftCurl: 0.22,
    blinkTimer: 2.1,
    blinkClosed: 0,
    state: 'idle' as DjPerformanceActionState,
  };

  // Persistent scratch target vectors for IK evaluation
  const pShoulderR = new THREE.Vector3();
  const pShoulderL = new THREE.Vector3();
  const pElbowR = new THREE.Vector3();
  const pElbowL = new THREE.Vector3();
  const pWristR = new THREE.Vector3();
  const pWristL = new THREE.Vector3();
  const pHipL = new THREE.Vector3();
  const pHipR = new THREE.Vector3();
  const pKneeL = new THREE.Vector3();
  const pKneeR = new THREE.Vector3();
  const pAnkleOutL = new THREE.Vector3();
  const pAnkleOutR = new THREE.Vector3();

  const desiredRightHand = new THREE.Vector3();
  const desiredLeftHand = new THREE.Vector3();

  return {
    group: root,
    update: ({ dt, timeSec, snap, crossfaderPos, deckATouch, deckBTouch, isStill }) => {
      // 1. Select deterministic performance state
      let nextState: DjPerformanceActionState = 'idle';
      if (!snap.isPlaying) {
        nextState = 'idle';
      } else if (snap.mode === 'drop') {
        nextState = 'celebration';
      } else if (snap.mode === 'transition') {
        nextState = 'mixerInteraction';
      } else if (snap.mode === 'buildup' || Math.sin(timeSec * 0.45) > 0.58) {
        nextState = 'deckInteraction';
      } else {
        nextState = 'beatResponse';
      }
      anim.state = nextState;

      // Smooth alpha adjusted by framerate & Still mode
      const k = isStill ? 1 : 1 - Math.exp(-dt * 8.5);
      const kSlow = isStill ? 1 : 1 - Math.exp(-dt * 4.2);

      // 2. Weight Shift, Pelvis Bounce & Grounded Foot-Locked Stance
      const phase = isStill ? 0.3 : snap.beatPhase * Math.PI * 2;
      const grooveWave = snap.isPlaying ? Math.sin(phase * 0.5) : Math.sin(timeSec * 0.7) * 0.25;
      const bounce = snap.isPlaying ? snap.beatPulse * 0.032 : Math.sin(timeSec * 1.4) * 0.004;

      let targetWeightX = grooveWave * 0.035;
      let targetLeanX = snap.isPlaying ? 0.14 + snap.energy * 0.06 : 0.04;
      let targetTwistY = -grooveWave * 0.07;

      if (nextState === 'celebration') {
        targetWeightX = -0.045; // Shift weight firmly onto planted right leg while raising left hand!
        targetLeanX = 0.06;
        targetTwistY = -0.14;
      } else if (nextState === 'deckInteraction') {
        const towardDeckA = Math.sin(timeSec * 0.35) >= 0;
        targetWeightX = towardDeckA ? -0.055 : 0.055;
        targetLeanX = 0.20;
        targetTwistY = towardDeckA ? -0.22 : 0.22;
      } else if (nextState === 'mixerInteraction') {
        targetWeightX = -0.02 + (snap.crossfaderNorm - 0.5) * 0.04;
        targetLeanX = 0.19;
        targetTwistY = 0.06;
      }

      anim.hipShiftX += (targetWeightX - anim.hipShiftX) * kSlow;
      anim.pelvisY += (0.92 - bounce - anim.pelvisY) * k;
      anim.torsoLeanX += (targetLeanX - anim.torsoLeanX) * kSlow;
      anim.torsoTwistY += (targetTwistY - anim.torsoTwistY) * kSlow;
      anim.torsoTiltZ += (-anim.hipShiftX * 0.65 - anim.torsoTiltZ) * kSlow;

      pelvisGroup.position.set(anim.hipShiftX, anim.pelvisY, -0.36);
      pelvisGroup.rotation.set(0.03, -anim.torsoTwistY * 0.35, -anim.hipShiftX * 0.4);
      spineGroup.rotation.set(anim.torsoLeanX, anim.torsoTwistY, anim.torsoTiltZ);

      // Update world matrices once so Shoulder & Hip sockets give exact 3D IK roots!
      pelvisGroup.updateMatrixWorld(true);

      // Solve Grounded Leg IK (Feet stay strictly locked on stage mat at y = 0.075!)
      pHipL.set(-0.105, -0.03, 0).applyMatrix4(pelvisGroup.matrixWorld);
      pHipR.set(0.105, -0.03, 0).applyMatrix4(pelvisGroup.matrixWorld);

      solveTwoBoneIK(pHipL, ankleL, 0.45, 0.44, _vPole.set(-0.12, 0.05, 0.85), pKneeL, pAnkleOutL);
      solveTwoBoneIK(pHipR, ankleR, 0.45, 0.44, _vPole.set(0.12, 0.05, 0.85), pKneeR, pAnkleOutR);

      alignLimbSegment(thighL, pHipL, pKneeL, 1.0);
      alignLimbSegment(shinL, pKneeL, ankleL, 0.88);
      alignLimbSegment(thighR, pHipR, pKneeR, 1.0);
      alignLimbSegment(shinR, pKneeR, ankleR, 0.88);
      kneeLJoint.position.copy(pKneeL);
      kneeRJoint.position.copy(pKneeR);

      // 3. Coordinated Arm Targets + Clavicle Protraction + 2-Bone IK
      let targetRightCurl = 0.42;
      let targetLeftCurl = 0.28;

      if (nextState === 'mixerInteraction') {
        desiredRightHand.copy(crossfaderPos).add(_vA.set(0, 0.035, 0.02));
        desiredLeftHand.set(0.30, 1.09 + bounce * 0.6, 0.02);
        targetRightCurl = 0.62;
        targetLeftCurl = 0.35;
      } else if (nextState === 'deckInteraction') {
        const useLeftDeck = Math.sin(timeSec * 0.35) >= 0;
        if (useLeftDeck) {
          desiredRightHand.copy(deckATouch).add(_vA.set(0.06, 0.04, 0.02));
          desiredLeftHand.set(0.24, 1.06, 0.06);
          targetRightCurl = 0.55;
        } else {
          desiredRightHand.copy(crossfaderPos).add(_vA.set(-0.04, 0.05, -0.04));
          desiredLeftHand.copy(deckBTouch).add(_vA.set(-0.05, 0.04, 0.02));
          targetLeftCurl = 0.55;
        }
      } else if (nextState === 'celebration') {
        desiredRightHand.copy(crossfaderPos).add(_vA.set(0.04, 0.04, -0.02));
        // Controlled iconic Reference-2 salute pose (elbow naturally bent, wrist eased)
        const waveY = isStill ? 0 : Math.sin(phase) * 0.045;
        desiredLeftHand.set(0.34, 1.66 + waveY, -0.04);
        targetRightCurl = 0.58;
        targetLeftCurl = 0.14;
      } else if (nextState === 'beatResponse') {
        desiredRightHand.set(
          -0.06 + Math.sin(phase * 0.5) * 0.03,
          1.05 + bounce * 0.5,
          0.16
        );
        desiredLeftHand.set(
          0.32 + Math.cos(phase * 0.5) * 0.02,
          1.22 + bounce * 1.1,
          -0.02
        );
        targetRightCurl = 0.45;
        targetLeftCurl = 0.25;
      } else {
        // Idle relaxed rest
        desiredRightHand.set(-0.18, 1.02 + bounce * 0.4, 0.04);
        desiredLeftHand.set(0.29, 1.02 + bounce * 0.4, -0.05);
        targetRightCurl = 0.25;
        targetLeftCurl = 0.24;
      }

      anim.handRightTarget.lerp(desiredRightHand, kSlow);
      anim.handLeftTarget.lerp(desiredLeftHand, kSlow);
      anim.handRightCurl += (targetRightCurl - anim.handRightCurl) * k;
      anim.handLeftCurl += (targetLeftCurl - anim.handLeftCurl) * k;

      // Clavicles elevate & shift subtly toward active arm reach (prevents stiff robot shoulders)
      const liftL = nextState === 'celebration' ? 0.026 : 0;
      pShoulderR.set(-0.195, 0.415, 0.025).applyMatrix4(spineGroup.matrixWorld);
      pShoulderL.set(0.195, 0.415 + liftL, 0.02).applyMatrix4(spineGroup.matrixWorld);

      solveTwoBoneIK(
        pShoulderR,
        anim.handRightTarget,
        0.31,
        0.29,
        _vPole.set(-0.42, -0.24, -0.78),
        pElbowR,
        pWristR
      );
      solveTwoBoneIK(
        pShoulderL,
        anim.handLeftTarget,
        0.31,
        0.29,
        _vPole.set(0.45, -0.22, -0.76),
        pElbowL,
        pWristL
      );

      alignLimbSegment(armRight.upperArm, pShoulderR, pElbowR, 1.0);
      alignLimbSegment(armRight.forearm, pElbowR, pWristR, 1.0);
      armRight.elbowJoint.position.copy(pElbowR);
      armRight.wristAccessory.position.copy(pWristR).lerp(pElbowR, 0.14);
      armRight.wristAccessory.quaternion.copy(armRight.forearm.quaternion);
      armRight.wristBand2.position.copy(pWristR).lerp(pElbowR, 0.22);
      armRight.wristBand2.quaternion.copy(armRight.forearm.quaternion);

      alignLimbSegment(armLeft.upperArm, pShoulderL, pElbowL, 1.0);
      alignLimbSegment(armLeft.forearm, pElbowL, pWristL, 1.0);
      armLeft.elbowJoint.position.copy(pElbowL);
      armLeft.wristAccessory.position.copy(pWristL).lerp(pElbowL, 0.15);
      armLeft.wristAccessory.quaternion.copy(armLeft.forearm.quaternion);
      armLeft.wristBand2.visible = false;

      // Align Upper Camp Sleeves directly coaxial with upper arms (zero shoulder gap)
      _vB.subVectors(pElbowR, pShoulderR).normalize();
      sleeveAnchorR.quaternion.setFromUnitVectors(_vRight.set(-0.32, -0.95, 0).normalize(), _vB);
      _vB.subVectors(pElbowL, pShoulderL).normalize();
      sleeveAnchorL.quaternion.setFromUnitVectors(_vRight.set(0.32, -0.95, 0).normalize(), _vB);

      // Pose 5-Finger Hands cleanly facing down over Mixer/Deck OR outward in Celebration
      armRight.handGroup.position.copy(pWristR);
      _vDir.subVectors(pWristR, pElbowR).normalize();
      _mRot.lookAt(pWristR, _vA.copy(pWristR).add(_vDir), _upY);
      armRight.handGroup.rotation.set(
        nextState === 'mixerInteraction' || nextState === 'deckInteraction' ? 0.35 : 0.18,
        Math.atan2(_vDir.x, _vDir.z),
        -0.12
      );
      armRight.fingers.forEach((f, idx) => {
        f.rotation.x = anim.handRightCurl + (idx < 4 ? idx * 0.04 : 0);
      });

      armLeft.handGroup.position.copy(pWristL);
      _vDir.subVectors(pWristL, pElbowL).normalize();
      armLeft.handGroup.rotation.set(
        nextState === 'celebration' ? -1.15 : 0.2,
        Math.atan2(_vDir.x, _vDir.z),
        nextState === 'celebration' ? -0.25 : 0.15
      );
      armLeft.fingers.forEach((f, idx) => {
        f.rotation.x = anim.handLeftCurl + (idx === 1 && nextState === 'celebration' ? -0.08 : 0.04 * idx);
      });

      // 4. Expressive Head Look, Blinking, Smile & Secondary Spring Follow-through
      const nod = snap.isPlaying ? Math.sin(phase - 0.55) * 0.095 * (0.4 + snap.energy * 0.6) : 0;
      const targetHeadYaw =
        nextState === 'deckInteraction'
          ? anim.torsoTwistY * 0.85
          : nextState === 'mixerInteraction'
            ? (snap.crossfaderNorm - 0.5) * 0.24
            : Math.sin(timeSec * 0.6) * 0.12;
      const targetHeadPitch =
        nextState === 'mixerInteraction' || nextState === 'deckInteraction'
          ? 0.18 + nod
          : nextState === 'celebration'
            ? -0.06 + nod
            : 0.05 + nod;

      anim.headPitch += (targetHeadPitch - anim.headPitch) * k;
      anim.headYaw += (targetHeadYaw - anim.headYaw) * kSlow;
      anim.headRoll += (-anim.hipShiftX * 0.9 - anim.headRoll) * kSlow;
      headGroup.rotation.set(anim.headPitch, anim.headYaw, anim.headRoll);

      // Realistic Natural Blinking (quick blink every ~3.2s, soft eyelid drop during laugh)
      if (!isStill) {
        anim.blinkTimer -= dt;
        if (anim.blinkTimer <= 0) {
          anim.blinkClosed = 1;
          anim.blinkTimer = 2.6 + ((Math.sin(timeSec * 7.3) + 1) * 0.9);
        }
        anim.blinkClosed = Math.max(0, anim.blinkClosed - dt * 6.5);
      } else {
        anim.blinkClosed = 0;
      }

      const smileFactor = nextState === 'celebration' ? 0.85 : snap.isPlaying ? 0.45 : 0.18;
      anim.smileOpen += (smileFactor - anim.smileOpen) * kSlow;
      lowerLipGroup.position.y = -0.002 - anim.smileOpen * 0.005;
      mouthCavity.visible = anim.smileOpen > 0.5;
      mouthCavity.scale.y = 0.35 + anim.smileOpen * 0.55;
      teethArc.visible = anim.smileOpen > 0.55;

      const lidClose = Math.min(1, anim.blinkClosed * 1.15 + anim.smileOpen * 0.14);
      upperLidL.rotation.x = -0.24 + lidClose * 0.62;
      upperLidR.rotation.x = -0.24 + lidClose * 0.62;
      browL.position.y = 0.126 + anim.smileOpen * 0.004;
      browR.position.y = 0.126 + anim.smileOpen * 0.004;

      // Secondary spring follow-through on collar headphones, shirt hem & stray hair
      anim.phoneLagY += ((nod * 0.05) - anim.phoneLagY) * k;
      headphonesGroup.rotation.x = anim.phoneLagY * 2.2;
      shirtHemGroup.rotation.z = -anim.hipShiftX * 0.55;
      strayHairGroup.rotation.x = -nod * 0.85;
      strayHairGroup.rotation.z = anim.hipShiftX * 0.9;

      return { state: nextState };
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
