import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export interface ConcertEnvironmentRig {
  texture: THREE.Texture;
  dispose: () => void;
}

/**
 * Bakes a lightweight procedural stylized concert environment cubemap once on startup
 * via PMREMGenerator so metallic decks, tonearms, chrome jacks, brass DHUN medallion,
 * and lacquered booth edges catch authentic cobalt LED & warm marigold reflections.
 */
export function createConcertEnvironmentTexture(
  renderer: THREE.WebGLRenderer
): ConcertEnvironmentRig {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#0c1028');

  const tempGeo: THREE.BufferGeometry[] = [];
  const tempMat: THREE.Material[] = [];

  const addPanel = (
    w: number,
    h: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    colorHex: string,
    intensity: number
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide });
    tempGeo.push(geo);
    tempMat.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...pos);
    mesh.lookAt(...lookAt);
    envScene.add(mesh);
  };

  // Dusk twilight sky canopy
  addPanel(14, 14, [0, 6, 0], [0, 0, 0], '#251752', 0.55);
  // Warm terracotta/stage ground bounce
  addPanel(14, 14, [0, -5, 0], [0, 0, 0], '#2c120d', 0.42);
  // Electric cobalt LED backdrop glow panel (rear stage — controlled intensity so gunmetal stays sleek)
  addPanel(10, 6, [0, 1.5, -5.5], [0, 1.0, 0], '#1d6bff', 0.95);
  addPanel(4, 3, [0, 1.5, -5.2], [0, 1.0, 0], '#67e8f9', 1.05);
  // Warm amber terrace string-light bounce wings
  addPanel(5, 4, [-5.5, 2.0, -0.5], [0, 1.0, 0], '#f59e0b', 0.85);
  addPanel(5, 4, [5.5, 2.0, -0.5], [0, 1.0, 0], '#fb923c', 0.85);
  // Soft warm key highlight above console
  addPanel(5, 3, [1.2, 4.5, 4.5], [0, 0.8, 0], '#ffe7c2', 0.72);

  const envRT = pmrem.fromScene(envScene, 0.04);

  tempGeo.forEach((g) => g.dispose());
  tempMat.forEach((m) => m.dispose());
  pmrem.dispose();

  return {
    texture: envRT.texture,
    dispose: () => {
      envRT.dispose();
    },
  };
}

export interface StageRenderPipeline {
  setSize: (width: number, height: number, pixelRatio: number) => void;
  render: (beatPulse: number, energy: number) => void;
  dispose: () => void;
}

/**
 * Adaptive Three.js rendering pipeline:
 * - `Full` tier: MSAA HalfFloat RenderTarget -> EffectComposer -> calibrated selective UnrealBloomPass
 *   (strictly targets high-luminance LED emitters, amber festoons & VU meters) -> ACES OutputPass.
 * - `Lite` / `Still` tiers: direct zero-overhead `renderer.render(scene, camera)` for strict 60 Hz mobile pacing.
 */
export function createStageRenderPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  options: { enableBloom: boolean }
): StageRenderPipeline {
  if (!options.enableBloom) {
    return {
      setSize: (w, h, dpr) => {
        renderer.setPixelRatio(dpr);
        renderer.setSize(w, h, false);
      },
      render: () => {
        renderer.render(scene, camera);
      },
      dispose: () => {},
    };
  }

  const samples = renderer.capabilities.isWebGL2 ? 4 : 0;
  const rt = new THREE.WebGLRenderTarget(1280, 720, {
    type: THREE.HalfFloatType,
    samples,
  });

  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(1280, 720),
    0.26, // subtle optical stage halation without muting illustration contrast
    0.46, // smooth medium radius
    0.84 // high luminance threshold so skin/shirt stays crisp while lights/LEDs glow
  );
  const outputPass = new OutputPass();

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  return {
    setSize: (w, h, dpr) => {
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
    },
    render: (beatPulse, energy) => {
      bloomPass.strength = 0.22 + beatPulse * 0.06 + energy * 0.06;
      composer.render();
    },
    dispose: () => {
      bloomPass.dispose();
      renderPass.dispose();
      outputPass.dispose();
      composer.dispose();
      rt.dispose();
    },
  };
}
