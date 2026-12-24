import {
  PARALLAX_AMPLITUDE_PX,
  STAR_COUNT_DESKTOP,
  STAR_COUNT_MOBILE,
  STAR_SEED,
  buildStars,
  isLiteViewport,
  mulberry32,
  parallaxTarget,
  smoothToward,
} from './cosmic-background.utils';

describe('cosmic-background utils', () => {
  describe('mulberry32 (seeded PRNG)', () => {
    it('produces the exact same sequence for the same seed (SSR === client)', () => {
      const a = mulberry32(1234);
      const b = mulberry32(1234);
      const seqA = Array.from({ length: 20 }, () => a());
      const seqB = Array.from({ length: 20 }, () => b());
      expect(seqA).toEqual(seqB);
    });

    it('produces a different sequence for a different seed', () => {
      const a = mulberry32(1);
      const b = mulberry32(2);
      expect(a()).not.toBe(b());
    });

    it('stays inside [0, 1)', () => {
      const r = mulberry32(STAR_SEED);
      for (let i = 0; i < 500; i++) {
        const v = r();
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    });
  });

  describe('buildStars', () => {
    it('is deterministic: two builds are identical', () => {
      expect(buildStars()).toEqual(buildStars());
    });

    it('builds the desktop count and flags everything past the mobile budget as extra', () => {
      const stars = buildStars();
      expect(stars).toHaveLength(STAR_COUNT_DESKTOP);
      expect(stars.filter((s) => !s.extra)).toHaveLength(STAR_COUNT_MOBILE);
      // the mobile set is the FIRST n stars, so hiding extras never reshuffles
      expect(stars.slice(0, STAR_COUNT_MOBILE).every((s) => !s.extra)).toBe(true);
      expect(stars.slice(STAR_COUNT_MOBILE).every((s) => s.extra)).toBe(true);
    });

    it('keeps every star inside the viewport box with sane sizes/timings', () => {
      for (const s of buildStars()) {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThan(100);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThan(100);
        expect(s.size).toBeGreaterThanOrEqual(0.5);
        expect(s.size).toBeLessThan(3);
        expect(s.duration).toBeGreaterThanOrEqual(2);
        expect(s.duration).toBeLessThan(6);
        expect(s.delay).toBeGreaterThanOrEqual(0);
        expect(s.delay).toBeLessThan(5);
      }
    });

    it('rounds values so SSR markup and client bindings serialize identically', () => {
      for (const s of buildStars()) {
        expect(Number(s.x.toFixed(2))).toBe(s.x);
        expect(Number(s.size.toFixed(2))).toBe(s.size);
      }
    });
  });

  describe('isLiteViewport (star budget / FX weight by breakpoint)', () => {
    it('is lite under 768px or on a coarse pointer', () => {
      expect(isLiteViewport(390, false)).toBe(true);
      expect(isLiteViewport(767, false)).toBe(true);
      expect(isLiteViewport(1440, true)).toBe(true);
    });

    it('is full on a wide fine-pointer viewport', () => {
      expect(isLiteViewport(768, false)).toBe(false);
      expect(isLiteViewport(1440, false)).toBe(false);
    });
  });

  describe('smoothToward (frame-rate independent exponential smoothing)', () => {
    it('does not move with dt = 0 and lands on target for huge dt', () => {
      expect(smoothToward(0, 10, 0, 300)).toBe(0);
      expect(smoothToward(0, 10, 1e6, 300)).toBeCloseTo(10, 6);
    });

    it('covers ~63% of the gap after one time constant', () => {
      expect(smoothToward(0, 10, 300, 300)).toBeCloseTo(10 * (1 - Math.exp(-1)), 6);
    });

    it('is frame-rate independent: 2 frames of 16ms == 1 frame of 32ms', () => {
      const twoSteps = smoothToward(smoothToward(0, 10, 16, 300), 10, 16, 300);
      const oneStep = smoothToward(0, 10, 32, 300);
      expect(twoSteps).toBeCloseTo(oneStep, 9);
    });

    it('works in both directions', () => {
      expect(smoothToward(10, 0, 300, 300)).toBeCloseTo(10 * Math.exp(-1), 6);
    });
  });

  describe('parallaxTarget', () => {
    it('maps the pointer to ±amplitude px around the center', () => {
      expect(parallaxTarget(500, 300, 1000, 600)).toEqual({ x: 0, y: 0 });
      expect(parallaxTarget(0, 0, 1000, 600)).toEqual({
        x: -PARALLAX_AMPLITUDE_PX,
        y: -PARALLAX_AMPLITUDE_PX,
      });
      expect(parallaxTarget(1000, 600, 1000, 600)).toEqual({
        x: PARALLAX_AMPLITUDE_PX,
        y: PARALLAX_AMPLITUDE_PX,
      });
    });
  });
});
