import * as THREE from 'three';

export interface StylizedShaderLookOptions {
  /** Subtle colored shadow floor replacing flat black shadow regions (e.g. twilight cobalt/plum). */
  shadowTintHex?: string;
  shadowTintStrength?: number;
  /** View-dependent smoothstep rim highlight color + intensity (SkillDB Stylized Rendering). */
  rimColorHex?: string;
  rimStrength?: number;
  rimMin?: number;
  rimMax?: number;
  /** Optional warm dermal edge wrap for stylized illustrated skin tones. */
  skinWrapStrength?: number;
  /** Explicit PMREM IBL response per material class (0.20 skin/cloth, 0.45 lacquer, 1.15+ metal). */
  envMapIntensity?: number;
  /** Subtle crisp stylized glint boost for metallic/polished hardware accents. */
  specularBoost?: number;
}

/**
 * Unifies Three.js MeshStandardMaterial surfaces into one cohesive stylized illustrated 3D world
 * using SkillDB NPR guidelines: artist-tuned shadow color tint, smoothstep rim separation,
 * controlled PBR IBL reflection separation, and gentle dermal wrap without breaking shadow maps.
 */
export function applyStylizedShaderLook<T extends THREE.MeshStandardMaterial>(
  material: T,
  options: StylizedShaderLookOptions = {}
): T {
  const shadowTint = new THREE.Color(options.shadowTintHex ?? '#0d1430');
  const shadowStrength = options.shadowTintStrength ?? 0.14;
  const rimColor = new THREE.Color(options.rimColorHex ?? '#60a5fa');
  const rimStrength = options.rimStrength ?? 0.18;
  const rimMin = options.rimMin ?? 0.74;
  const rimMax = options.rimMax ?? 0.98;
  const skinWrap = options.skinWrapStrength ?? 0.0;
  const specularBoost = options.specularBoost ?? 0.0;

  if (typeof options.envMapIntensity === 'number') {
    material.envMapIntensity = options.envMapIntensity;
  } else {
    material.envMapIntensity =
      skinWrap > 0.01 ? 0.22 : material.metalness > 0.45 ? 1.12 : 0.34;
  }

  const key = `dhun_stylized_v1_${shadowTint.getHexString()}_${shadowStrength.toFixed(2)}_${rimColor.getHexString()}_${rimStrength.toFixed(2)}_${rimMin.toFixed(2)}_${skinWrap.toFixed(2)}_${specularBoost.toFixed(2)}`;

  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `
      vec3 stylN = normalize(vNormal);
      vec3 stylV = normalize(vViewPosition);
      float stylNdv = clamp(dot(stylN, stylV), 0.0, 1.0);
      float stylRim = smoothstep(${rimMin.toFixed(3)}, ${rimMax.toFixed(3)}, 1.0 - stylNdv);
      float luma = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));

      // Deep hue-shifted twilight shadow floor (only affects true deep shadows so dark hair & metal stay rich)
      float darkMask = 1.0 - smoothstep(0.004, 0.085, luma);
      vec3 stylShadowCol = vec3(${shadowTint.r.toFixed(4)}, ${shadowTint.g.toFixed(4)}, ${shadowTint.b.toFixed(4)}) * 0.45;
      gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, stylShadowCol), darkMask * ${shadowStrength.toFixed(3)});

      // Crisp silhouette-edge rim highlight (concentrated on outer grazing edge, never washing front faces)
      gl_FragColor.rgb += vec3(${rimColor.r.toFixed(4)}, ${rimColor.g.toFixed(4)}, ${rimColor.b.toFixed(4)}) * stylRim * ${rimStrength.toFixed(3)};

      ${
        skinWrap > 0.001
          ? `
      // Soft painterly dermal SSS wrap along glancing skin angles
      gl_FragColor.rgb += vec3(0.036, 0.016, 0.008) * pow(1.0 - stylNdv, 2.2) * ${skinWrap.toFixed(3)};
      `
          : ''
      }
      ${
        specularBoost > 0.001
          ? `
      // Crisp illustrated sheen step on bright metallic highlights
      float specStep = smoothstep(0.42, 0.72, luma) * ${specularBoost.toFixed(3)};
      gl_FragColor.rgb += gl_FragColor.rgb * specStep * 0.28;
      `
          : ''
      }
      #include <dithering_fragment>
      `
    );
  };
  material.customProgramCacheKey = () => key;
  material.needsUpdate = true;
  return material;
}
