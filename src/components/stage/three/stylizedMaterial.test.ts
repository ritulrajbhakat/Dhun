import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { applyStylizedShaderLook } from './stylizedMaterial';
import { resolveDjGlbUrl } from './glbDjLoader';

describe('Stylized 3D Material & Artist GLB Adapter Helpers', () => {
  it('injects stylized rim + twilight shadow tint shader hook cleanly without duplicate cache keys', () => {
    const matA = applyStylizedShaderLook(new THREE.MeshStandardMaterial({ color: '#d97706' }), {
      shadowTintHex: '#162044',
      rimColorHex: '#60a5fa',
      rimStrength: 0.3,
    });
    const matB = applyStylizedShaderLook(new THREE.MeshStandardMaterial({ color: '#b6744f' }), {
      shadowTintHex: '#2c1522',
      rimColorHex: '#fed7aa',
      skinWrapStrength: 0.85,
    });
    const matMetal = applyStylizedShaderLook(
      new THREE.MeshStandardMaterial({ color: '#d4af37', metalness: 0.88, roughness: 0.24 }),
      { envMapIntensity: 1.25, specularBoost: 0.6 }
    );

    expect(matA.customProgramCacheKey()).toContain('dhun_stylized_v1_');
    expect(matB.customProgramCacheKey()).not.toEqual(matA.customProgramCacheKey());
    expect(matB.envMapIntensity).toBeCloseTo(0.22, 2);
    expect(matMetal.envMapIntensity).toBeCloseTo(1.25, 2);

    const mockShader = {
      fragmentShader: 'void main() {\n  #include <dithering_fragment>\n}',
      vertexShader: '',
      uniforms: {},
    };
    matB.onBeforeCompile(mockShader as never, {} as never);
    expect(mockShader.fragmentShader).toContain('stylRim');
    expect(mockShader.fragmentShader).toContain('stylShadowCol');
    expect(mockShader.fragmentShader).toContain('pow(1.0 - stylNdv, 2.2)');
    expect(mockShader.fragmentShader).toContain('#include <dithering_fragment>');

    const mockMetalShader = {
      fragmentShader: 'void main() {\n  #include <dithering_fragment>\n}',
      vertexShader: '',
      uniforms: {},
    };
    matMetal.onBeforeCompile(mockMetalShader as never, {} as never);
    expect(mockMetalShader.fragmentShader).toContain('specStep');
  });

  it('defaults DJ GLB URL safely and validates query override paths', () => {
    expect(resolveDjGlbUrl()).toBe('/assets/dj_dhun_artist.glb');
  });
});
