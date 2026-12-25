/**
 * Pure helpers for the cosmic background. No DOM access here: everything is
 * deterministic and unit-testable, so SSR and the client compute the same values.
 */

/** Fixed seed: SSR markup and client bindings must produce identical stars. */
export const STAR_SEED = 0x2f6b1d3;
/** Full star budget (desktop, fine pointer). */
export const STAR_COUNT_DESKTOP = 80;
/** Star budget on small / touch screens — the rest get `.star--extra` and are hidden by CSS. */
export const STAR_COUNT_MOBILE = 30;
/** Breakpoint under which the background and the atmosphere FX go "lite". */
export const LITE_MAX_WIDTH = 767;

/** Parallax reach: ±10px, same as the old CSS-transition version. */
export const PARALLAX_AMPLITUDE_PX = 10;
/** Time constant of the parallax easing (≈ the feel of the old 1.2s ease-out). */
export const PARALLAX_TAU_MS = 300;
/** Distance under which the parallax loop snaps to target and goes idle. */
export const PARALLAX_EPSILON_PX = 0.05;

export interface Star {
  /** % of the viewport */
  x: number;
  y: number;
  /** px */
  size: number;
  /** s */
  duration: number;
  delay: number;
  isBright: boolean;
  /** Past the mobile budget → hidden on lite viewports. */
  extra: boolean;
}

/** mulberry32: tiny, fast, good-enough seeded PRNG in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Same distribution as the original Math.random() field, but seeded. Values are
 * rounded to 2 decimals so the server-serialized style attribute and the client
 * binding are byte-identical (no hydration "pop").
 */
export function buildStars(
  count = STAR_COUNT_DESKTOP,
  seed = STAR_SEED,
  mobileCount = STAR_COUNT_MOBILE
): Star[] {
  const rand = mulberry32(seed);
  return Array.from({ length: count }, (_, i) => ({
    x: Math.min(99.99, round2(rand() * 100)),
    y: Math.min(99.99, round2(rand() * 100)),
    size: Math.min(2.99, round2(rand() * 2.5 + 0.5)),
    duration: Math.min(5.99, round2(rand() * 4 + 2)),
    delay: Math.min(4.99, round2(rand() * 5)),
    isBright: rand() * 2.5 + 0.5 > 2,
    extra: i >= mobileCount,
  }));
}

/** Small or touch screens get the lighter background and FX. */
export function isLiteViewport(width: number, coarsePointer: boolean): boolean {
  return coarsePointer || width <= LITE_MAX_WIDTH;
}

/**
 * Exponential smoothing toward a target, frame-rate independent:
 * applying it twice with dt=16 equals once with dt=32.
 */
export function smoothToward(current: number, target: number, dtMs: number, tauMs: number): number {
  if (dtMs <= 0) return current;
  const k = 1 - Math.exp(-dtMs / tauMs);
  return current + (target - current) * k;
}

/** Pointer position → parallax offset in px (±amplitude around the center). */
export function parallaxTarget(
  clientX: number,
  clientY: number,
  width: number,
  height: number,
  amplitude = PARALLAX_AMPLITUDE_PX
): { x: number; y: number } {
  const x = (clientX / width - 0.5) * 2 * amplitude;
  const y = (clientY / height - 0.5) * 2 * amplitude;
  // normalize -0 → 0 so equality checks stay simple
  return { x: x + 0, y: y + 0 };
}
