import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { DestroyRef, inject, Injectable, PLATFORM_ID } from '@angular/core';

/**
 * Time constant (ms) of the exponential glide toward the wheel target: ~63% of the
 * remaining distance is covered every TAU ms. Low enough that the page still feels
 * attached to the wheel, high enough to blend the ~100px notches of a mouse wheel
 * into one continuous motion.
 */
export const SMOOTH_WHEEL_TAU_MS = 90;
/** Under this distance (px) the glide snaps onto the target and the rAF loop idles. */
export const SMOOTH_WHEEL_EPSILON_PX = 0.5;
/** Pixels per line for `deltaMode === DOM_DELTA_LINE` (Firefox with some mice). */
export const WHEEL_LINE_PX = 16;
/** Scroll drift (px) from what the glide wrote that means someone else scrolled. */
const EXTERNAL_SCROLL_PX = 2;
/** Elements (or their ancestors) with this attribute always get the native wheel. */
export const SMOOTH_WHEEL_PREVENT_ATTR = 'data-smooth-wheel-prevent';

/** Wheel delta in pixels, whatever unit the browser reported it in. */
export function wheelDeltaPx(deltaY: number, deltaMode: number, viewportH: number): number {
  if (deltaMode === 1) return deltaY * WHEEL_LINE_PX; // DOM_DELTA_LINE
  if (deltaMode === 2) return deltaY * viewportH; // DOM_DELTA_PAGE
  return deltaY;
}

/** Frame-rate independent exponential approach. */
export function glide(current: number, target: number, dtMs: number, tauMs = SMOOTH_WHEEL_TAU_MS): number {
  const next = current + (target - current) * (1 - Math.exp(-dtMs / tauMs));
  return Math.abs(target - next) < SMOOTH_WHEEL_EPSILON_PX ? target : next;
}

/**
 * True when something between `target` and the root should take the wheel itself:
 * an opt-out attribute, or a nested scroller that can still move in that direction.
 */
export function wantsNativeWheel(target: EventTarget | null, deltaY: number, root: Element): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== root && el !== root.ownerDocument?.body) {
    if (el.hasAttribute(SMOOTH_WHEEL_PREVENT_ATTR)) return true;
    if (el.scrollHeight > el.clientHeight) {
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        const canMove = deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
        if (canMove) return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

/**
 * Smooth wheel scrolling for the page.
 *
 * A mouse wheel moves the page in discrete ~100px notches, which reads as a
 * stutter, especially next to the continuously animated galaxy, cursor and
 * parallax. This takes over only the vertical wheel: each event moves a target,
 * and a rAF loop glides `window.scrollY` toward it with dt-based exponential
 * smoothing (frame-rate independent), then idles. Keyboard, scrollbar, touch,
 * anchors and the programmatic scroll in `ScrollProgressService` stay native: any
 * scroll the glide did not write cancels it, and it resyncs from `scrollY` on the
 * next wheel event.
 *
 * Left alone: pinch zoom (ctrl+wheel), horizontal/shift wheels, a locked root
 * (`overflow: hidden`, mobile menu), nested scrollers that can still move, and
 * anything under `[data-smooth-wheel-prevent]`.
 *
 * Zoneless: no signals are touched, so scrolling never schedules change detection.
 */
@Injectable({ providedIn: 'root' })
export class SmoothWheelService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private started = false;
  private raf = 0;
  private last = 0;
  private current = 0;
  private target = 0;
  /** Last value the glide wrote; anything else means the user or code scrolled. */
  private written = -1;

  /** Starts listening. Idempotent. */
  start(): void {
    if (!this.isBrowser || this.started) return;
    this.started = true;
    const win = this.document.defaultView!;

    // Non-passive on purpose: preventDefault is what replaces the native notch jump.
    const onWheel = (e: WheelEvent) => this.onWheel(e);
    win.addEventListener('wheel', onWheel, { passive: false });
    this.destroyRef.onDestroy(() => {
      win.removeEventListener('wheel', onWheel);
      this.stop();
    });
  }

  /** Drops any glide in flight (e.g. a programmatic scroll is about to run). */
  stop(): void {
    if (this.raf) this.document.defaultView?.cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.written = -1;
  }

  private onWheel(e: WheelEvent): void {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const win = this.document.defaultView!;
    const root = this.document.documentElement;
    if (getComputedStyle(root).overflowY === 'hidden') return;
    if (wantsNativeWheel(e.target, e.deltaY, root)) return;

    const max = Math.max(0, root.scrollHeight - win.innerHeight);
    if (max === 0) return;

    if (!this.raf) {
      // Idle (or cancelled): start from wherever the page really is.
      this.current = win.scrollY;
      this.target = win.scrollY;
    }
    const delta = wheelDeltaPx(e.deltaY, e.deltaMode, win.innerHeight);
    const next = Math.min(max, Math.max(0, this.target + delta));
    // At an edge: let the native event through (overscroll glow / parent behaviour).
    if (next === this.target && !this.raf) return;

    e.preventDefault();
    this.target = next;
    if (!this.raf) {
      this.last = 0;
      this.raf = win.requestAnimationFrame(this.frame);
    }
  }

  private readonly frame = (now: number): void => {
    const win = this.document.defaultView!;
    if (this.written >= 0 && Math.abs(win.scrollY - this.written) > EXTERNAL_SCROLL_PX) {
      this.stop(); // scrollbar drag, keyboard, anchor or programmatic scroll took over
      return;
    }
    const dt = this.last ? Math.min(now - this.last, 64) : 16;
    this.last = now;

    const max = Math.max(0, this.document.documentElement.scrollHeight - win.innerHeight);
    this.target = Math.min(this.target, max); // content may have shrunk mid-glide
    this.current = glide(this.current, this.target, dt);

    win.scrollTo({ top: this.current, left: 0, behavior: 'instant' });
    this.written = win.scrollY;

    if (this.current === this.target) {
      this.raf = 0;
      this.written = -1;
      return;
    }
    this.raf = win.requestAnimationFrame(this.frame);
  };
}
