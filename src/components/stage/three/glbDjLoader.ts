import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DjPerformanceSnapshot } from '../djPerformanceSignals';
import { applyStylizedShaderLook } from './stylizedMaterial';

export type DjActionState =
  | 'idle'
  | 'beatResponse'
  | 'deckInteraction'
  | 'mixerInteraction'
  | 'celebration';

export interface LoadedGlbDjController {
  root: THREE.Group;
  update: (params: {
    dt: number;
    timeSec: number;
    snap: DjPerformanceSnapshot;
    crossfaderPos: THREE.Vector3;
    deckATouch: THREE.Vector3;
    deckBTouch: THREE.Vector3;
    isStill: boolean;
  }) => { state: DjActionState };
  dispose: () => void;
}

const _vA = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vPoleR = new THREE.Vector3();
const _vPoleL = new THREE.Vector3();
const _vUpper = new THREE.Vector3();
const _vLower = new THREE.Vector3();
const _vShoulderR = new THREE.Vector3();
const _vShoulderL = new THREE.Vector3();
const _vElbowR = new THREE.Vector3();
const _vElbowL = new THREE.Vector3();
const _vWristR = new THREE.Vector3();
const _vWristL = new THREE.Vector3();
const _invChest = new THREE.Matrix4();
const _invUpper = new THREE.Matrix4();
const _invForearm = new THREE.Matrix4();
const _qTemp = new THREE.Quaternion();
const _eulerHand = new THREE.Euler();
const _mBasis = new THREE.Matrix4();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _downY = new THREE.Vector3(0, -1, 0);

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
  const minDist = Math.abs(len1 - len2) + 0.035;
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

const glbBinaryCache = new Map<string, Promise<ArrayBuffer>>();

function resolveMorphIndex(mesh: THREE.Mesh | null, name: string, fallbackIdx: number): number {
  if (!mesh?.morphTargetInfluences) return -1;
  const dictIdx = mesh.morphTargetDictionary?.[name];
  if (typeof dictIdx === 'number' && dictIdx >= 0 && dictIdx < mesh.morphTargetInfluences.length) {
    return dictIdx;
  }
  return fallbackIdx >= 0 && fallbackIdx < mesh.morphTargetInfluences.length ? fallbackIdx : -1;
}

function collectFingerChains(bones: Record<string, THREE.Bone>, side: 'R' | 'L'): THREE.Bone[][] {
  const names = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
  return names.map((f) => {
    const phalanges = [
      bones[`${f}_${side}_01`] ?? bones[`${f}_01_${side}`] ?? bones[`${f}_${side}`],
      bones[`${f}_${side}_02`] ?? bones[`${f}_02_${side}`],
      bones[`${f}_${side}_03`] ?? bones[`${f}_03_${side}`],
    ].filter((b): b is THREE.Bone => Boolean(b));
    return phalanges;
  });
}

function measureSegmentLength(parentBone?: THREE.Bone, childBone?: THREE.Bone, fallback = 0.28): number {
  if (!parentBone || !childBone) return fallback;
  const p = new THREE.Vector3();
  const c = new THREE.Vector3();
  parentBone.getWorldPosition(p);
  childBone.getWorldPosition(c);
  const d = p.distanceTo(c);
  return d > 0.05 && d < 1.2 ? d : fallback;
}

export function resolveDjGlbUrl(defaultUrl = '/assets/dj_dhun_artist.glb'): string {
  if (typeof window !== 'undefined' && window.location?.search) {
    const override = new URLSearchParams(window.location.search).get('djGlb');
    if (override && override.startsWith('/assets/') && override.endsWith('.glb')) {
      return override;
    }
  }
  return defaultUrl;
}

export async function loadStylizedDjCharacter(url = resolveDjGlbUrl()): Promise<LoadedGlbDjController> {
  const loader = new GLTFLoader();
  let bufPromise = glbBinaryCache.get(url);
  if (!bufPromise) {
    bufPromise = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Failed to fetch GLB (${r.status}): ${url}`);
      return r.arrayBuffer();
    });
    glbBinaryCache.set(url, bufPromise);
  }
  const arrayBuffer = await bufPromise;
  const gltf = await loader.parseAsync(arrayBuffer.slice(0), '');

  const root = gltf.scene;
  root.name = 'LoadedDjDhunGlb';

  const bones: Record<string, THREE.Bone> = {};
  let headMorphMesh: THREE.Mesh | null = null;
  const disposables: Array<{ dispose: () => void }> = [];

  root.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      bones[obj.name] = obj as THREE.Bone;
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.frustumCulled = false; // Skinned bounds extend dynamically when arms raise/reach
      mesh.castShadow = mesh.name.includes('Head') || mesh.name.includes('Body') || mesh.name.includes('Hair');
      mesh.receiveShadow = true;

      if (mesh.geometry) disposables.push(mesh.geometry);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        disposables.push(m);
        if (m instanceof THREE.MeshStandardMaterial) {
          if (m.map) disposables.push(m.map);
          if (m.normalMap) disposables.push(m.normalMap);
          if (m.roughnessMap) disposables.push(m.roughnessMap);
          if (m.metalnessMap) disposables.push(m.metalnessMap);

          const isSkin = m.name.includes('Skin');
          applyStylizedShaderLook(m, {
            shadowTintHex: isSkin ? '#2c1522' : '#162044',
            shadowTintStrength: isSkin ? 0.16 : 0.22,
            rimColorHex: isSkin ? '#fed7aa' : '#60a5fa',
            rimStrength: isSkin ? 0.20 : 0.26,
            skinWrapStrength: isSkin ? 0.85 : 0.0,
          });
        }
      }

      if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length >= 4) {
        headMorphMesh = mesh;
      }
    }
  });

  root.updateMatrixWorld(true);

  const spine = bones['Spine'];
  const chest = bones['Chest'];
  const neck = bones['Neck'];
  const head = bones['Head'];
  const eyeL = bones['Eye_L'];
  const eyeR = bones['Eye_R'];
  const clavicleR = bones['Clavicle_R'];
  const clavicleL = bones['Clavicle_L'];
  const shoulderR = bones['Shoulder_R'];
  const forearmR = bones['Forearm_R'];
  const handR = bones['Hand_R'];
  const shoulderL = bones['Shoulder_L'];
  const forearmL = bones['Forearm_L'];
  const handL = bones['Hand_L'];

  const upperLenR = measureSegmentLength(shoulderR, forearmR, 0.30);
  const forearmLenR = measureSegmentLength(forearmR, handR, 0.27);
  const upperLenL = measureSegmentLength(shoulderL, forearmL, 0.30);
  const forearmLenL = measureSegmentLength(forearmL, handL, 0.27);

  const fingersR = collectFingerChains(bones, 'R');
  const fingersL = collectFingerChains(bones, 'L');

  const spineBasePos = spine ? spine.position.clone() : new THREE.Vector3(0, 0.88, -0.34);

  const stateMem = {
    weightX: 0,
    bounceY: 0,
    torsoLean: 0.08,
    torsoTwist: 0,
    chestLean: 0.05,
    headPitch: 0.04,
    headYaw: 0,
    headRoll: 0,
    handTargetR: new THREE.Vector3(-0.08, 1.04, 0.22),
    handTargetL: new THREE.Vector3(0.28, 1.08, 0.08),
    curlR: 0.45,
    curlL: 0.35,
    blinkTimer: 2.2,
    blinkVal: 0,
    smileBlend: 0.42,
    mouthOpenBlend: 0.05,
    browBlend: 0.2,
    browFocusBlend: 0.0,
  };

  const desiredHandR = new THREE.Vector3();
  const desiredHandL = new THREE.Vector3();

  // Compute exact hierarchical IK bone quaternions so UpperArm + Forearm + Wrist align cleanly
  const solveArmHierarchy = (
    shoulderBone: THREE.Bone | undefined,
    forearmBone: THREE.Bone | undefined,
    handBone: THREE.Bone | undefined,
    shoulderWorld: THREE.Vector3,
    targetWorld: THREE.Vector3,
    poleHint: THREE.Vector3,
    len1: number,
    len2: number,
    outElbow: THREE.Vector3,
    outWrist: THREE.Vector3,
    handPose: 'deck' | 'mixer' | 'raise' | 'rest'
  ) => {
    if (!shoulderBone || !forearmBone || !chest) return;

    solveTwoBoneIK(shoulderWorld, targetWorld, len1, len2, poleHint, outElbow, outWrist);

    // 1. Align Shoulder bone in Chest-local space with planar twist aligned to elbow pole
    _invChest.copy(chest.matrixWorld).invert();
    _vUpper.subVectors(outElbow, shoulderWorld).normalize().transformDirection(_invChest);
    _vPole.copy(poleHint).transformDirection(_invChest).normalize();

    _by.copy(_vUpper).negate(); // Bind bone runs along -Y, so +Y local aligns opposite upper dir
    _bx.crossVectors(_vPole, _vUpper);
    if (_bx.lengthSq() < 1e-5) _bx.set(1, 0, 0);
    else _bx.normalize();
    _bz.crossVectors(_bx, _by).normalize();
    _mBasis.makeBasis(_bx, _by, _bz);
    shoulderBone.quaternion.setFromRotationMatrix(_mBasis);
    shoulderBone.updateMatrixWorld(true);

    // 2. Align Forearm bone cleanly in Shoulder-local space with ZERO 180-deg twist singularity!
    _invUpper.copy(shoulderBone.matrixWorld).invert();
    _vLower.subVectors(outWrist, outElbow).normalize().transformDirection(_invUpper);
    _by.copy(_vLower).negate(); // Forearm bone runs along -Y_local
    // Keep elbow hinge axis close to shoulder-local +X (arm bend plane normal!)
    _bx.set(1, 0, 0).addScaledVector(_by, -_by.x);
    if (_bx.lengthSq() < 1e-5) _bx.set(0, 0, 1);
    else _bx.normalize();
    _bz.crossVectors(_bx, _by).normalize();
    _mBasis.makeBasis(_bx, _by, _bz);
    forearmBone.quaternion.setFromRotationMatrix(_mBasis);
    forearmBone.updateMatrixWorld(true);

    // 3. Ergonomic Wrist / Palm orientation without 180-deg candy-wrapper wrist twist
    if (handBone) {
      if (handPose === 'raise') {
        // Raised hand naturally extends cleanly straight out along forearm with gentle wrist tilt
        handBone.quaternion.setFromEuler(_eulerHand.set(0.14, 0.0, -0.08));
      } else if (handPose === 'deck' || handPose === 'mixer') {
        // Subtle downward wrist flexion toward platter/crossfader
        handBone.quaternion.setFromEuler(_eulerHand.set(0.32, 0.0, 0.0));
      } else {
        handBone.quaternion.identity();
      }
    }
  };

  return {
    root,
    update: ({ dt, timeSec, snap, crossfaderPos, deckATouch, deckBTouch, isStill }) => {
      // 1. Deterministic State Selection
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
      const kSlow = isStill ? 1 : 1 - Math.exp(-dt * 4.5);

      const phase = isStill ? 0.35 : snap.beatPhase * Math.PI * 2;
      const sway = snap.isPlaying ? Math.sin(phase * 0.5) : Math.sin(timeSec * 0.7) * 0.2;
      const pulse = snap.isPlaying ? snap.beatPulse * 0.024 : Math.sin(timeSec * 1.2) * 0.003;

      // 2. Coordinated Spine, Weight Shift & Torso Lean
      const deckLeftActive = Math.sin(timeSec * 0.38) >= 0;
      let targetWeight = sway * 0.028;
      let targetLean = snap.isPlaying ? 0.14 + snap.energy * 0.06 : 0.04;
      let targetTwist = -sway * 0.08;

      if (actionState === 'celebration') {
        targetWeight = -0.04;
        targetLean = 0.06;
        targetTwist = -0.14;
      } else if (actionState === 'deckInteraction') {
        targetWeight = deckLeftActive ? -0.05 : 0.05;
        targetLean = 0.22;
        targetTwist = deckLeftActive ? -0.24 : 0.24;
      } else if (actionState === 'mixerInteraction') {
        targetWeight = (snap.crossfaderNorm - 0.5) * 0.04;
        targetLean = 0.20;
        targetTwist = 0.05;
      }

      stateMem.weightX += (targetWeight - stateMem.weightX) * kSlow;
      stateMem.bounceY += (pulse - stateMem.bounceY) * k;
      stateMem.torsoLean += (targetLean - stateMem.torsoLean) * kSlow;
      stateMem.torsoTwist += (targetTwist - stateMem.torsoTwist) * kSlow;
      stateMem.chestLean += ((targetLean * 0.55) - stateMem.chestLean) * kSlow;

      if (spine) {
        spine.position.set(
          spineBasePos.x + stateMem.weightX,
          spineBasePos.y - stateMem.bounceY,
          spineBasePos.z
        );
        spine.rotation.set(stateMem.torsoLean * 0.45, stateMem.torsoTwist * 0.45, -stateMem.weightX * 0.5);
      }
      const breath = isStill ? 0 : Math.sin(timeSec * 1.9) * 0.012;
      if (chest) {
        chest.rotation.set(stateMem.chestLean + breath, stateMem.torsoTwist * 0.55, -stateMem.weightX * 0.3);
      }

      // 3. Rhythmic Head Bob with Subtle Lag & Look Target
      const headBob = snap.isPlaying ? Math.sin(phase - 0.5) * 0.075 * (0.45 + snap.energy * 0.55) : 0;
      const targetYaw =
        actionState === 'deckInteraction'
          ? (deckLeftActive ? -0.24 : 0.24)
          : actionState === 'mixerInteraction'
            ? (snap.crossfaderNorm - 0.5) * 0.20
            : Math.sin(timeSec * 0.55) * 0.10;
      const targetPitch =
        actionState === 'mixerInteraction' || actionState === 'deckInteraction'
          ? 0.16 + headBob
          : actionState === 'celebration'
            ? 0.04 + headBob
            : 0.05 + headBob;

      stateMem.headPitch += (targetPitch - stateMem.headPitch) * k;
      stateMem.headYaw += (targetYaw - stateMem.headYaw) * kSlow;
      stateMem.headRoll += (-stateMem.weightX * 0.85 - stateMem.headRoll) * kSlow;

      if (neck) neck.rotation.set(stateMem.headPitch * 0.4, stateMem.headYaw * 0.35, stateMem.headRoll * 0.35);
      if (head) head.rotation.set(stateMem.headPitch * 0.6, stateMem.headYaw * 0.65, stateMem.headRoll * 0.65);

      root.updateMatrixWorld(true);

      // 4. Arm Targets & Smooth 2-Bone IK + 5-Finger Articulation
      let poseR: 'deck' | 'mixer' | 'raise' | 'rest' = 'mixer';
      let poseL: 'deck' | 'mixer' | 'raise' | 'rest' = 'rest';
      let targetCurlR = 0.48;
      let targetCurlL = 0.36;

      if (actionState === 'mixerInteraction') {
        desiredHandR.copy(crossfaderPos).add(_vA.set(-0.02, 0.072, -0.025));
        desiredHandL.set(0.14, 1.075 + pulse * 0.4, 0.14);
        poseR = 'mixer';
        poseL = 'mixer';
        targetCurlR = 0.72;
        targetCurlL = 0.56;
      } else if (actionState === 'deckInteraction') {
        // Real jog-wheel scratching/cueing wave!
        const scratch = isStill ? 0 : Math.sin(timeSec * 5.2) * 0.032;
        if (deckLeftActive) {
          desiredHandR.copy(deckATouch).add(_vA.set(scratch, 0.068, Math.cos(timeSec * 5.2) * 0.02));
          desiredHandL.set(0.10, 1.075, 0.18);
          poseR = 'deck';
          poseL = 'mixer';
          targetCurlR = 0.65;
          targetCurlL = 0.54;
        } else {
          desiredHandR.copy(crossfaderPos).add(_vA.set(0, 0.072, -0.02));
          desiredHandL.copy(deckBTouch).add(_vA.set(scratch, 0.068, Math.cos(timeSec * 5.2) * 0.02));
          poseR = 'mixer';
          poseL = 'deck';
          targetCurlR = 0.58;
          targetCurlL = 0.65;
        }
      } else if (actionState === 'celebration') {
        desiredHandR.set(crossfaderPos.x - 0.04, 1.068, 0.08);
        desiredHandL.set(0.36, 1.49 + (isStill ? 0 : Math.sin(phase) * 0.03), 0.02);
        poseR = 'mixer';
        poseL = 'raise';
        targetCurlR = 0.56;
        targetCurlL = 0.24;
      } else if (actionState === 'beatResponse') {
        desiredHandR.set(-0.08 + sway * 0.03, 1.075 + pulse * 0.5, 0.17);
        desiredHandL.set(0.24 + sway * 0.02, 1.13 + pulse * 0.8, 0.06);
        poseR = 'mixer';
        poseL = 'rest';
        targetCurlR = 0.50;
        targetCurlL = 0.36;
      } else {
        desiredHandR.set(-0.18, 1.055 + pulse * 0.3, 0.06);
        desiredHandL.set(0.22, 1.055 + pulse * 0.3, 0.04);
        poseR = 'rest';
        poseL = 'rest';
        targetCurlR = 0.32;
        targetCurlL = 0.32;
      }

      stateMem.handTargetR.lerp(desiredHandR, kSlow);
      stateMem.handTargetL.lerp(desiredHandL, kSlow);
      stateMem.curlR += (targetCurlR - stateMem.curlR) * k;
      stateMem.curlL += (targetCurlL - stateMem.curlL) * k;

      if (clavicleL) {
        clavicleL.rotation.z = actionState === 'celebration' ? 0.14 : 0.02;
      }
      if (clavicleR) {
        clavicleR.rotation.z = actionState === 'deckInteraction' && deckLeftActive ? -0.05 : -0.01;
      }

      if (shoulderR) shoulderR.getWorldPosition(_vShoulderR);
      if (shoulderL) shoulderL.getWorldPosition(_vShoulderL);

      const elbowPoleR = _vPoleR.set(-0.55, -0.45, -0.42);
      solveArmHierarchy(
        shoulderR, forearmR, handR,
        _vShoulderR, stateMem.handTargetR,
        elbowPoleR,
        upperLenR, forearmLenR,
        _vElbowR, _vWristR, poseR
      );
      const elbowPoleL = poseL === 'raise' ? _vPoleL.set(0.68, -0.58, 0.24) : _vPoleL.set(0.55, -0.45, -0.42);
      solveArmHierarchy(
        shoulderL, forearmL, handL,
        _vShoulderL, stateMem.handTargetL,
        elbowPoleL,
        upperLenL, forearmLenL,
        _vElbowL, _vWristL, poseL
      );

      // Curl articulated fingers across 1-3 phalanges naturally
      const applyFingerCurl = (chains: THREE.Bone[][], baseCurl: number) => {
        chains.forEach((chain, idx) => {
          const extra = idx === 0 ? -0.18 : idx >= 3 ? 0.14 : 0.02;
          const totalCurl = baseCurl + extra;
          const perBone = totalCurl / Math.max(1, chain.length);
          chain.forEach((b, pIdx) => {
            b.rotation.x = -(perBone * (pIdx === 0 ? 1.0 : 0.85));
          });
        });
      };
      applyFingerCurl(fingersR, stateMem.curlR);
      applyFingerCurl(fingersL, stateMem.curlL);

      // Subtle eye gaze tracking (deck cue focus vs audience connection)
      const gazeYaw =
        actionState === 'deckInteraction'
          ? (deckLeftActive ? -0.12 : 0.12)
          : (snap.crossfaderNorm - 0.5) * 0.06;
      const gazePitch = actionState === 'deckInteraction' || actionState === 'mixerInteraction' ? 0.10 : 0.0;
      if (eyeL) eyeL.rotation.set(gazePitch, gazeYaw, 0);
      if (eyeR) eyeR.rotation.set(gazePitch, gazeYaw, 0);

      // 5. Facial Blendshapes (Natural Blinking + Micro-Expressions + Real Energy Smile, ZERO random lip sync)
      if (!isStill) {
        stateMem.blinkTimer -= dt;
        if (stateMem.blinkTimer <= 0) {
          stateMem.blinkVal = 1.0;
          stateMem.blinkTimer = 2.7 + ((Math.sin(timeSec * 5.7) + 1.0) * 1.1);
        }
        stateMem.blinkVal = Math.max(0, stateMem.blinkVal - dt * 7.2);
      } else {
        stateMem.blinkVal = 0;
      }

      const targetSmile = actionState === 'celebration' ? 0.92 : snap.isPlaying ? 0.55 : 0.25;
      const targetMouthOpen = actionState === 'celebration' ? 0.38 : 0.06;
      const targetBrow = actionState === 'celebration' ? 0.72 : actionState === 'deckInteraction' ? 0.0 : 0.25;
      const targetFocus = actionState === 'deckInteraction' ? 0.65 : 0.0;

      stateMem.smileBlend += (targetSmile - stateMem.smileBlend) * kSlow;
      stateMem.mouthOpenBlend += (targetMouthOpen - stateMem.mouthOpenBlend) * kSlow;
      stateMem.browBlend += (targetBrow - stateMem.browBlend) * kSlow;
      stateMem.browFocusBlend += (targetFocus - stateMem.browFocusBlend) * kSlow;

      if (headMorphMesh && headMorphMesh.morphTargetInfluences) {
        const inf = headMorphMesh.morphTargetInfluences;
        const setMorph = (name: string, fallback: number, val: number) => {
          const i = resolveMorphIndex(headMorphMesh, name, fallback);
          if (i >= 0) inf[i] = val;
        };
        setMorph('blink_L', 0, stateMem.blinkVal);
        setMorph('blink_R', 1, stateMem.blinkVal);
        setMorph('smile_wide', 2, stateMem.smileBlend);
        setMorph('mouth_open', 3, stateMem.mouthOpenBlend);
        setMorph('brow_lift', 4, stateMem.browBlend);
        setMorph('brow_focus', -1, stateMem.browFocusBlend);
      }

      return { state: actionState };
    },
    dispose: () => {
      for (const d of disposables) {
        d.dispose();
      }
    },
  };
}
