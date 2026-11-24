import {
  SMOOTH_WHEEL_EPSILON_PX,
  SMOOTH_WHEEL_PREVENT_ATTR,
  WHEEL_LINE_PX,
  glide,
  wantsNativeWheel,
  wheelDeltaPx,
} from './smooth-wheel.service';

describe('smooth wheel helpers', () => {
  describe('wheelDeltaPx', () => {
    it('keeps pixel deltas', () => expect(wheelDeltaPx(100, 0, 800)).toBe(100));
    it('converts lines', () => expect(wheelDeltaPx(3, 1, 800)).toBe(3 * WHEEL_LINE_PX));
    it('converts pages', () => expect(wheelDeltaPx(-1, 2, 800)).toBe(-800));
  });

  describe('glide', () => {
    it('moves part of the way toward the target', () => {
      const next = glide(0, 100, 16);
      expect(next).toBeGreaterThan(0);
      expect(next).toBeLessThan(100);
    });

    it('is frame-rate independent', () => {
      const twoSmall = glide(glide(0, 100, 8), 100, 8);
      expect(twoSmall).toBeCloseTo(glide(0, 100, 16), 6);
    });

    it('snaps onto the target when close', () => {
      expect(glide(100 - SMOOTH_WHEEL_EPSILON_PX / 2, 100, 16)).toBe(100);
    });
  });

  describe('wantsNativeWheel', () => {
    afterEach(() => (document.body.innerHTML = ''));

    it('is false for plain page content', () => {
      document.body.innerHTML = '<section><p id="t">x</p></section>';
      expect(wantsNativeWheel(document.getElementById('t'), 100, document.documentElement)).toBe(false);
    });

    it('honours the opt-out attribute', () => {
      document.body.innerHTML = `<div ${SMOOTH_WHEEL_PREVENT_ATTR}><p id="t">x</p></div>`;
      expect(wantsNativeWheel(document.getElementById('t'), 100, document.documentElement)).toBe(true);
    });

    it('yields to a nested scroller that can still move, not to one at its edge', () => {
      document.body.innerHTML = '<div id="s" style="overflow-y:auto"><p id="t">x</p></div>';
      const s = document.getElementById('s')!;
      Object.defineProperty(s, 'scrollHeight', { value: 500 });
      Object.defineProperty(s, 'clientHeight', { value: 100 });
      const t = document.getElementById('t');
      const root = document.documentElement;

      s.scrollTop = 0;
      expect(wantsNativeWheel(t, 100, root)).toBe(true); // can scroll down
      expect(wantsNativeWheel(t, -100, root)).toBe(false); // already at the top
    });
  });
});
