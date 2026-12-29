import React, { useEffect, useRef } from 'react';
import { DjPerformanceSnapshot, ResolvedStageMotionProfile } from './djPerformanceSignals';

interface LedTunnelShaderCanvasProps {
  snapshotRef: React.MutableRefObject<DjPerformanceSnapshot>;
  motionProfile: ResolvedStageMotionProfile;
}

const VERTEX_SRC = `#version 300 es
in vec2 aPosition;
out vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// GLSL fragment shader rendering Reference Image 2's deep cobalt-blue LED tunnel matrix
// with perspective diode grid cells, beat-synced depth pulse, subtle shimmer noise, and ACES filmic tone mapping.
const FRAGMENT_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uResolution;
uniform float uTime;
uniform float uBeatPulse;
uniform float uEnergy;
uniform float uRms;
uniform float uIsPlaying;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Analytical ACES filmic tone mapping curve
vec3 acesFilm(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  // Center tunnel vanishing point cleanly behind DJ head/upper torso
  vec2 center = vec2(0.5, 0.44);
  vec2 p = (vUv - center) * vec2(aspect * 0.85, 1.0);

  // Rectangular Chebyshev + subtle radial perspective for stage LED tunnel corridor
  float boxDist = max(abs(p.x) * 0.72, abs(p.y));
  float euclid = length(p);
  float dist = mix(boxDist, euclid, 0.22);
  float safeDist = max(dist, 0.045);

  float depth = 0.68 / safeDist;
  float scroll = uTime * (0.45 + 0.95 * uIsPlaying * (0.55 + uEnergy * 0.65));

  // Concentric receding ribs + longitudinal architectural light ribs
  float ribPattern = sin(depth * 7.5 - scroll * 4.2) * 0.5 + 0.5;
  float ringSharp = pow(ribPattern, 2.2);

  float angle = atan(p.y, p.x);
  float beamColumns = pow(abs(cos(angle * 12.0)), 3.0);
  float diagonalFrame = pow(max(0.0, 1.0 - abs(abs(p.x) * 0.72 - abs(p.y)) * 5.0), 2.0);

  // Physical discrete LED matrix diode mask
  vec2 ledGrid = vec2(128.0 * max(1.0, aspect * 0.7), 78.0);
  vec2 cellUv = fract(vUv * ledGrid) - 0.5;
  vec2 cellId = floor(vUv * ledGrid);
  float diodeMask = smoothstep(0.49, 0.15, max(abs(cellUv.x), abs(cellUv.y)));
  float scanlineGap = 0.76 + 0.24 * sin(vUv.y * ledGrid.y * 6.28318);

  // Subtle deterministic LED cell twinkle / procedural shimmer
  float cellNoise = hash21(cellId);
  float shimmer = 0.88 + 0.12 * sin(uTime * (2.2 + uBeatPulse * 2.5) + cellNoise * 6.2831);

  float pulseGain = 1.0 + uIsPlaying * (uBeatPulse * 0.42 + uRms * 0.55);
  float tunnelWall = (0.32 + 0.68 * ringSharp) * (0.45 + 0.55 * beamColumns);
  float edgeGlow = diagonalFrame * 0.45;

  // Bright cyan-blue core flare at vanishing depth center
  float coreFlare = exp(-euclid * (4.8 - uBeatPulse * 1.1)) * (1.25 + uRms * 0.8);
  float sideGlow = smoothstep(0.95, 0.18, safeDist);

  vec3 deepCobalt = vec3(0.015, 0.055, 0.34);
  vec3 electricBlue = vec3(0.055, 0.30, 1.05);
  vec3 cyanCore = vec3(0.42, 0.82, 1.25);

  vec3 hdrColor = deepCobalt * (0.45 + sideGlow * 0.55);
  hdrColor += electricBlue * (tunnelWall * 1.15 + edgeGlow) * pulseGain;
  hdrColor += cyanCore * coreFlare;

  // Apply physical LED diode dot pitch + dark inter-diode housing
  float ledBody = mix(0.28, 1.0, diodeMask * scanlineGap) * shimmer;
  hdrColor *= ledBody;

  // Gentle vignette toward LED bezel edges
  vec2 edge = abs(vUv - 0.5) * 2.0;
  float bezelVignette = 1.0 - 0.38 * dot(edge, edge);
  hdrColor *= max(0.22, bezelVignette);

  vec3 mapped = acesFilm(hdrColor * 1.12);
  fragColor = vec4(mapped, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function drawCanvasFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  time: number,
  snap: DjPerformanceSnapshot,
  isStill: boolean
) {
  const cx = w * 0.5;
  const cy = h * 0.45;
  const pulse = snap.isPlaying ? snap.beatPulse * 0.28 : 0;

  // Deep midnight cobalt backdrop with bright electric core
  const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(w, h) * 0.72);
  bg.addColorStop(0, `rgba(175, 232, 255, ${0.92 + pulse * 0.08})`);
  bg.addColorStop(0.16, '#2a6fff');
  bg.addColorStop(0.45, '#0b2ec4');
  bg.addColorStop(0.82, '#04104f');
  bg.addColorStop(1, '#020621');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Receding perspective LED ribs (Chebyshev tunnel planes)
  const steps = 14;
  const scroll = isStill ? 0.35 : (time * (snap.isPlaying ? 0.72 : 0.09)) % 1;
  for (let i = 0; i < steps; i++) {
    const t = (i + scroll) / steps;
    const scale = Math.pow(t, 1.55);
    const rw = w * scale * 1.12;
    const rh = h * scale * 1.12;
    const alpha = (1 - t * 0.38) * (0.34 + pulse * 0.45);
    ctx.strokeStyle = `rgba(96, 185, 255, ${alpha})`;
    ctx.lineWidth = Math.max(1.2, 3.2 * scale);
    ctx.strokeRect(cx - rw * 0.5, cy - rh * 0.46, rw, rh);
  }

  // Discrete LED diode matrix dots converging in columns (matches Reference 2 texture)
  const cols = Math.min(84, Math.max(36, Math.round(w / 10)));
  const rows = Math.min(48, Math.max(22, Math.round(h / 10)));
  const cellW = w / cols;
  const cellH = h / rows;
  const dotR = Math.max(1.0, Math.min(cellW, cellH) * 0.3);
  for (let r = 0; r < rows; r++) {
    const py = (r + 0.5) * cellH;
    const ny = Math.abs(py - cy) / (h * 0.52);
    for (let c = 0; c < cols; c++) {
      const px = (c + 0.5) * cellW;
      const nx = Math.abs(px - cx) / (w * 0.52);
      const cheb = Math.max(nx, ny);
      const rib = 0.5 + 0.5 * Math.sin(cheb * 26 - scroll * Math.PI * 2);
      const a = (0.14 + rib * 0.36) * (0.55 + (1 - Math.min(1, cheb)) * 0.45);
      ctx.fillStyle = `rgba(110, 198, 255, ${a.toFixed(2)})`;
      ctx.fillRect(px - dotR, py - dotR, dotR * 2, dotR * 2);
    }
  }

  // Crisp LED panel scanlines
  ctx.fillStyle = 'rgba(2, 6, 26, 0.34)';
  const lineStep = Math.max(3, Math.round(h / 64));
  for (let y = 0; y < h; y += lineStep) {
    ctx.fillRect(0, y, w, 1);
  }
}

export const LedTunnelShaderCanvas: React.FC<LedTunnelShaderCanvasProps> = ({
  snapshotRef,
  motionProfile,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const useWebGl = motionProfile.tier === 'full';
    let gl: WebGL2RenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vao: WebGLVertexArrayObject | null = null;
    let vbo: WebGLBuffer | null = null;
    let uniforms: {
      res: WebGLUniformLocation | null;
      time: WebGLUniformLocation | null;
      beat: WebGLUniformLocation | null;
      energy: WebGLUniformLocation | null;
      rms: WebGLUniformLocation | null;
      playing: WebGLUniformLocation | null;
    } | null = null;
    let ctx2d: CanvasRenderingContext2D | null = null;
    let contextLost = false;

    const initWebGl = (): boolean => {
      try {
        const context = canvas.getContext('webgl2', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: 'default',
        });
        if (!context) return false;

        const vs = compileShader(context, context.VERTEX_SHADER, VERTEX_SRC);
        const fs = compileShader(context, context.FRAGMENT_SHADER, FRAGMENT_SRC);
        if (!vs || !fs) {
          if (vs) context.deleteShader(vs);
          if (fs) context.deleteShader(fs);
          return false;
        }

        const prog = context.createProgram();
        if (!prog) return false;
        context.attachShader(prog, vs);
        context.attachShader(prog, fs);
        context.linkProgram(prog);
        context.deleteShader(vs);
        context.deleteShader(fs);

        if (!context.getProgramParameter(prog, context.LINK_STATUS)) {
          context.deleteProgram(prog);
          return false;
        }

        const arrayObj = context.createVertexArray();
        const buf = context.createBuffer();
        if (!arrayObj || !buf) {
          context.deleteProgram(prog);
          return false;
        }

        context.bindVertexArray(arrayObj);
        context.bindBuffer(context.ARRAY_BUFFER, buf);
        context.bufferData(
          context.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
          context.STATIC_DRAW
        );
        const loc = context.getAttribLocation(prog, 'aPosition');
        context.enableVertexAttribArray(loc);
        context.vertexAttribPointer(loc, 2, context.FLOAT, false, 0, 0);

        gl = context;
        program = prog;
        vao = arrayObj;
        vbo = buf;
        uniforms = {
          res: context.getUniformLocation(prog, 'uResolution'),
          time: context.getUniformLocation(prog, 'uTime'),
          beat: context.getUniformLocation(prog, 'uBeatPulse'),
          energy: context.getUniformLocation(prog, 'uEnergy'),
          rms: context.getUniformLocation(prog, 'uRms'),
          playing: context.getUniformLocation(prog, 'uIsPlaying'),
        };
        return true;
      } catch {
        return false;
      }
    };

    const webGlReady = useWebGl && initWebGl();
    if (!webGlReady) {
      ctx2d = canvas.getContext('2d');
    }

    const resize = () => {
      const dpr = motionProfile.tier === 'full' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(2, Math.round(rect.width * dpr));
      const h = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('resize', resize, { passive: true });

    let timeAcc = 0;
    let lastNow = performance.now();
    let lastDraw = 0;
    const minFrameMs = motionProfile.targetFps <= 30 ? 32 : 0;
    let rafId = 0;

    const renderFrame = (now: number) => {
      if (contextLost || document.hidden) {
        if (motionProfile.tier !== 'still') {
          rafId = requestAnimationFrame(renderFrame);
        }
        return;
      }
      if (minFrameMs > 0 && now - lastDraw < minFrameMs) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      lastDraw = now;
      timeAcc += dt;

      const snap = snapshotRef.current;

      if (webGlReady && gl && program && vao && uniforms) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform2f(uniforms.res, canvas.width, canvas.height);
        gl.uniform1f(uniforms.time, timeAcc);
        gl.uniform1f(uniforms.beat, snap.beatPulse);
        gl.uniform1f(uniforms.energy, snap.energy);
        gl.uniform1f(uniforms.rms, snap.masterRms);
        gl.uniform1f(uniforms.playing, snap.isPlaying ? 1.0 : 0.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        drawCanvasFallback(
          ctx2d,
          canvas.width,
          canvas.height,
          timeAcc,
          snap,
          motionProfile.tier === 'still'
        );
      }

      if (motionProfile.tier !== 'still') {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    if (motionProfile.tier === 'still') {
      renderFrame(performance.now());
    } else {
      rafId = requestAnimationFrame(renderFrame);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('resize', resize);
      if (gl) {
        if (vbo) gl.deleteBuffer(vbo);
        if (vao) gl.deleteVertexArray(vao);
        if (program) gl.deleteProgram(program);
      }
    };
  }, [motionProfile, snapshotRef]);

  // Remount canvas element when backend switches between WebGL2 and Canvas2D
  // because HTMLCanvasElement permanently locks to its first acquired context type.
  const canvasBackendKey = motionProfile.tier === 'full' ? 'webgl2' : 'canvas2d';

  return (
    <canvas
      key={canvasBackendKey}
      ref={canvasRef}
      className="w-full h-full block"
      aria-label="LED Stage Visual Screen"
    />
  );
};
