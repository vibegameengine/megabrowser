import { useEffect, useRef } from 'react';
import mineralDarkNormalUrl from '../assets/mineral-dark-normal.webp';
import mineralDarkUrl from '../assets/mineral-dark.webp';
import mineralLightNormalUrl from '../assets/mineral-light-normal.webp';
import mineralLightUrl from '../assets/mineral-light.webp';
import { prefersReducedMotion } from '../hooks/useMotion';
import { createMineralProgram, loadRepeatTexture, MineralUniforms } from '../lib/mineralShader';

interface MineralCanvasProps {
  theme: 'dark' | 'light';
}

interface DrawState {
  visible: boolean;
  rafId: number;
  targetX: number;
  targetY: number;
  curX: number;
  curY: number;
  startMs: number;
}

function createGlContext(canvas: HTMLCanvasElement): WebGLRenderingContext | null {
  return canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'default',
  });
}

function syncCanvasSize(canvas: HTMLCanvasElement, gl: WebGLRenderingContext): number {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    gl.viewport(0, 0, w, h);
  }
  return dpr;
}

function drawFrame(
  gl: WebGLRenderingContext,
  canvas: HTMLCanvasElement,
  uniforms: MineralUniforms,
  state: DrawState,
  isLight: boolean,
  dpr: number,
): void {
  state.curX += (state.targetX - state.curX) * 0.08;
  state.curY += (state.targetY - state.curY) * 0.08;
  gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
  gl.uniform1f(uniforms.tilePx, 512.0 * dpr);
  gl.uniform1f(uniforms.time, (performance.now() - state.startMs) * 0.001);
  gl.uniform2f(uniforms.pointer, state.curX, state.curY);
  gl.uniform1f(uniforms.isLight, isLight ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

export function MineralCanvas({ theme }: MineralCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = createGlContext(canvas);
    if (!gl) return;
    const built = createMineralProgram(gl);
    if (!built) return;

    const isLight = theme === 'light';
    const reduced = prefersReducedMotion();
    const state: DrawState = {
      visible: true,
      rafId: 0,
      targetX: 0.36,
      targetY: 0.32,
      curX: 0.36,
      curY: 0.32,
      startMs: performance.now(),
    };

    gl.useProgram(built.program);
    gl.uniform1i(built.uniforms.albedo, 0);
    gl.uniform1i(built.uniforms.normal, 1);

    const renderOnce = () => {
      const dpr = syncCanvasSize(canvas, gl);
      drawFrame(gl, canvas, built.uniforms, state, isLight, dpr);
    };

    const tick = () => {
      if (!state.visible) {
        state.rafId = 0;
        return;
      }
      renderOnce();
      state.rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (reduced) {
        renderOnce();
        return;
      }
      if (!state.rafId && state.visible) state.rafId = window.requestAnimationFrame(tick);
    };

    const fallbackAlbedo: [number, number, number] = isLight ? [238, 235, 237] : [28, 25, 38];
    const texAlbedo = loadRepeatTexture(gl, 0, isLight ? mineralLightUrl : mineralDarkUrl, fallbackAlbedo, renderOnce);
    const texNormal = loadRepeatTexture(gl, 1, isLight ? mineralLightNormalUrl : mineralDarkNormalUrl, [128, 128, 255], renderOnce);

    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      state.targetX = (event.clientX - rect.left) / rect.width;
      state.targetY = (event.clientY - rect.top) / rect.height;
    };

    const resizeObs = new ResizeObserver(renderOnce);
    resizeObs.observe(canvas);

    const viewObs = new IntersectionObserver(
      (entries) => {
        state.visible = entries.some((entry) => entry.isIntersecting);
        if (state.visible) startLoop();
      },
      { threshold: 0.01 },
    );
    viewObs.observe(canvas);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    startLoop();

    return () => {
      if (state.rafId) window.cancelAnimationFrame(state.rafId);
      window.removeEventListener('pointermove', onPointerMove);
      resizeObs.disconnect();
      viewObs.disconnect();
      if (texAlbedo) gl.deleteTexture(texAlbedo);
      if (texNormal) gl.deleteTexture(texNormal);
      gl.deleteBuffer(built.buffer);
      gl.deleteProgram(built.program);
    };
  }, [theme]);

  return <canvas ref={canvasRef} className="mineral-canvas" aria-hidden="true" />;
}
