import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { AtmosphereService, type Atmos } from '@app/services/atmosphere.service';
import { GraphicsCapabilityService } from '@app/services/graphics-capability.service';
import { I18nService } from '@app/services/i18n.service';
import { ATMOSPHERE } from '@constants/appConst';
import { isLiteViewport } from '@atoms/cosmic-background/cosmic-background.utils';

/** Center + reach of the wave, measured once from the button. */
interface Wavefront {
  cx: number;
  cy: number;
  /** Distance from the center to the farthest viewport corner. */
  maxD: number;
}

/** Minimal shape of the View Transitions API we rely on. */
interface ViewTransitionLike {
  ready: Promise<void>;
  finished: Promise<void>;
}
type StartViewTransition = (cb: () => void) => ViewTransitionLike;

const SHOCK_COLORS: Record<Atmos, string> = {
  ember: 'oklch(0.66 0.24 30)',
  nebula: 'hsla(268, 95%, 78%, 1)',
};

/** Id of the injected <style> that governs the View Transition. */
const VT_STYLE_ID = 'ml-vt-style';
/** Class on <html> that freezes every CSS transition while the wave runs. */
export const VT_LIVE_CLASS = 'vt-live';

/** Reveal duration (ms): desktop / small or touch viewports. */
const WAVE_MS = 720;
const LITE_WAVE_MS = 560;
/**
 * The reveal and the ring share this curve so the ring rides the clip edge.
 * A quick but not abrupt start and a short tail: with power3.out the circle
 * spent half the time crawling over the far corner, which read as "slow".
 */
const WAVE_EASING = 'cubic-bezier(0.45, 0, 0.15, 1)';
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN = 'cubic-bezier(0.55, 0.085, 0.68, 0.53)';
/** The clip overshoots the farthest corner a little so the edge fully leaves the screen. */
const CLIP_OVERSHOOT = 1.04;
/**
 * The ring is authored once per click at 1/RING_OVERSCALE of its final diameter
 * and then ONLY scaled (compositor). Rastered once at a mid size, it stays crisp
 * enough at both ends while its texture stays small.
 */
const RING_OVERSCALE = 3;
/** Visual diameter the ring is born at. */
const RING_START_PX = 16;
/** Fixed authoring sizes (CSS) of the local FX layers — scaled, never resized. */
const PUNCH_PX = 64;
const FLASH_PX = 220;
/** Orb-hatch particles emitted on the punch. */
const SPARK_COUNT = 8;
/** Fallback route (no View Transitions): the theme snaps at this fraction of the wave. */
const FALLBACK_COMMIT_AT = 0.3;

/**
 * Performance contract (60 fps):
 * - No full-screen FX layers. The only large layer is the ring, a thin border
 *   rastered once and then scaled. The old plasma/bloom/star-flare layers each
 *   covered the whole viewport (the bloom with mix-blend-mode), so every frame
 *   the compositor blended 4–5 screens of pixels on top of the live snapshot.
 * - Only transform/opacity animate, all through WAAPI (compositor thread), so
 *   the wave keeps running even while the main thread restyles the new theme.
 *   No GSAP: nothing to download on the first click, and no per-frame JS.
 * - While the reveal runs, every CSS transition is frozen (.vt-live), so the
 *   theme change does not start dozens of main-thread color transitions that
 *   repaint buttons, cards and the page background on every frame.
 */
@Component({
  standalone: true,
  selector: 'atmosphere-toggle',
  templateUrl: './atmosphere-toggle.component.html',
  styleUrl: './atmosphere-toggle.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtmosphereToggleComponent {
  public readonly variant = input<'icon' | 'compact'>('icon');

  private readonly atmosphere = inject(AtmosphereService);
  private readonly i18n = inject(I18nService);
  private readonly graphics = inject(GraphicsCapabilityService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly appRef = inject(ApplicationRef);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly ring = viewChild.required<ElementRef<HTMLDivElement>>('ring');
  private readonly punch = viewChild.required<ElementRef<HTMLDivElement>>('punch');
  private readonly flash = viewChild.required<ElementRef<HTMLDivElement>>('flash');
  private readonly sparks = viewChild.required<ElementRef<HTMLDivElement>>('sparks');

  protected readonly atmos = this.atmosphere.atmos;
  protected readonly TEXT = computed(
    () => this.i18n.getConstant('appConst')?.ATMOSPHERE || ATMOSPHERE
  );
  // Nebula / Ember are proper names of the atmospheres, so they stay untranslated.
  protected readonly modeName = computed(() => this.TEXT().NAMES[this.atmos()]);
  protected readonly switchLabel = computed(
    () => `${this.TEXT().SWITCH_ARIA} ${this.modeName()}`
  );
  protected readonly titleText = computed(
    () => `${this.TEXT().LABEL}: ${this.modeName()}`
  );

  private busy = false;
  private overlaysRelocated = false;
  /** WAAPI animations of the current wave. */
  private fx: Animation[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.cancelFx();
      this.document.documentElement.classList.remove(VT_LIVE_CLASS);
    });
  }

  protected toggle(event: MouseEvent): void {
    if (this.busy) return;

    const next: Atmos = this.atmos() === 'ember' ? 'nebula' : 'ember';
    const btn = event.currentTarget as HTMLElement | null;

    // No DOM → instant swap, no wavefront.
    if (!this.isBrowser || !btn) {
      this.atmosphere.commit(next);
      return;
    }

    this.busy = true;
    try {
      // MUST happen before startViewTransition: the overlays have to be part of
      // the root snapshot (see ensureOverlaysAtBody).
      this.ensureOverlaysAtBody();
      const wf = this.wavefront(btn);
      if (!this.graphics.accelerated) this.immediateSwitch(btn, next, wf);
      else if (this.supportsViewTransitions()) this.revealTransition(btn, next, wf);
      else this.fallbackWave(btn, next, wf);
    } catch {
      // The FX are enhancement only: the theme must still switch and unlock.
      this.document.documentElement.classList.remove(VT_LIVE_CLASS);
      if (this.atmos() !== next) this.atmosphere.commit(next);
      this.busy = false;
    }
  }

  /**
   * Move the FX overlays out of the header and onto <body>, once. They keep
   * their emulated-encapsulation attributes, so the scoped CSS still matches;
   * being position:fixed, their on-screen spot is unchanged. Angular no longer
   * owns them under the host → remove them on destroy.
   */
  private ensureOverlaysAtBody(): void {
    if (this.overlaysRelocated) return;
    this.overlaysRelocated = true;

    const nodes = [
      this.ring().nativeElement,
      this.punch().nativeElement,
      this.flash().nativeElement,
      this.sparks().nativeElement,
    ];
    nodes.forEach((node) => this.document.body.appendChild(node));
    this.destroyRef.onDestroy(() => nodes.forEach((node) => node.remove()));
  }

  /** Center of the button + distance to the farthest viewport corner. */
  private wavefront(btn: HTMLElement): Wavefront {
    const rect = btn.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const maxD = Math.max(
      Math.hypot(cx, cy),
      Math.hypot(w - cx, cy),
      Math.hypot(cx, h - cy),
      Math.hypot(w - cx, h - cy)
    );
    return { cx, cy, maxD };
  }

  private supportsViewTransitions(): boolean {
    return (
      typeof (this.document as unknown as { startViewTransition?: unknown })
        .startViewTransition === 'function'
    );
  }

  /** Small or touch viewport → shorter wave, no sparks. */
  private isLite(): boolean {
    const win = this.document.defaultView;
    if (!win) return false;
    return isLiteViewport(win.innerWidth, !!win.matchMedia?.('(pointer: coarse)').matches);
  }

  /**
   * Preferred route. The old theme's pixels freeze on screen; the new theme is
   * revealed inside a circle that grows from the button, with a thin glowing
   * ring riding its edge.
   */
  private revealTransition(btn: HTMLElement, next: Atmos, wf: Wavefront): void {
    this.ensureVtStyle();

    const lite = this.isLite();
    const waveMs = lite ? LITE_WAVE_MS : WAVE_MS;
    const html = this.document.documentElement;
    const start = (this.document as unknown as { startViewTransition: StartViewTransition })
      .startViewTransition;

    // The callback is synchronous and minimal. .vt-live goes on in the SAME
    // style pass as the theme (one document-wide recalc, not two), so no color
    // transition starts: every pixel inside the circle shows the final theme.
    // appRef.tick() renders the signal-driven views before the new snapshot.
    const vt = start.call(this.document, () => {
      html.classList.add(VT_LIVE_CLASS);
      this.atmosphere.commit(next);
      this.appRef.tick();
    });

    const fx = () => {
      try {
        this.animateClip(wf, waveMs);
        this.runOverlayFX(btn, next, wf, waveMs, lite);
      } catch {
        /* FX are enhancement only */
      }
    };
    // Snapshot capture failed → the theme is already committed; still play the FX.
    vt.ready.then(fx, fx);

    vt.finished.finally(() => this.unlock());
  }

  /**
   * Route without hardware acceleration. The reveal would blend two full-screen
   * snapshots on the CPU: 200+ ms before its first frame, then ~10 fps. The theme
   * is applied within the click instead, and only the small layers around the
   * button animate.
   */
  private immediateSwitch(btn: HTMLElement, next: Atmos, wf: Wavefront): void {
    this.document.documentElement.classList.add(VT_LIVE_CLASS);
    this.atmosphere.commit(next);
    this.runOverlayFX(btn, next, wf, LITE_WAVE_MS, this.isLite());
    this.later(() => this.unlock(), LITE_WAVE_MS);
  }

  private unlock(): void {
    this.busy = false;
    // Dropping .vt-live restyles the whole document once. Do it when the
    // main thread is idle instead of on the first frame after the animation.
    this.whenIdle(() => {
      if (!this.busy) this.document.documentElement.classList.remove(VT_LIVE_CLASS);
    });
  }

  /** Expanding clip-path over the NEW snapshot — this is what reveals the theme. */
  private animateClip(wf: Wavefront, waveMs: number): void {
    const r = wf.maxD * CLIP_OVERSHOOT;
    this.document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${wf.cx}px ${wf.cy}px)`,
          `circle(${r}px at ${wf.cx}px ${wf.cy}px)`,
        ],
      },
      {
        duration: waveMs,
        easing: WAVE_EASING,
        pseudoElement: '::view-transition-new(root)',
      }
    );
  }

  /**
   * Fallback route (no View Transitions): the ring sweeps the screen and the
   * theme snaps a third of the way in, then the regular 0.6–0.7s CSS color
   * transitions blend it.
   */
  private fallbackWave(btn: HTMLElement, next: Atmos, wf: Wavefront): void {
    const lite = this.isLite();
    const waveMs = lite ? LITE_WAVE_MS : WAVE_MS;
    this.runOverlayFX(btn, next, wf, waveMs, lite);
    this.later(() => this.atmosphere.commit(next), waveMs * FALLBACK_COMMIT_AT);
    this.later(() => (this.busy = false), waveMs);
  }

  /**
   * Ring + punch + local flash + sparks. Every layer gets ONE style write per
   * click (position/color) and then only transform/opacity animate via WAAPI.
   */
  private runOverlayFX(
    btn: HTMLElement,
    next: Atmos,
    wf: Wavefront,
    waveMs: number,
    lite: boolean
  ): void {
    const ring = this.ring().nativeElement;
    const punch = this.punch().nativeElement;
    const flash = this.flash().nativeElement;
    const color = SHOCK_COLORS[next];

    this.cancelFx();

    // Final ring diameter hugs the clip edge (slightly inside so its glow shows).
    const ringDiameter = wf.maxD * CLIP_OVERSHOOT * 2 * 0.985;
    const ringBase = Math.round(ringDiameter / RING_OVERSCALE);
    const place = (el: HTMLElement, size: number) =>
      Object.assign(el.style, {
        display: 'block',
        left: `${wf.cx}px`,
        top: `${wf.cy}px`,
        width: `${size}px`,
        height: `${size}px`,
        marginLeft: `${-size / 2}px`,
        marginTop: `${-size / 2}px`,
      });

    place(punch, PUNCH_PX);
    punch.style.borderColor = color;
    punch.style.boxShadow = `0 0 22px 4px ${color}, 0 0 10px 2px #fff`;

    place(flash, FLASH_PX);
    flash.style.background = `radial-gradient(circle, ${color} 0%, transparent 65%)`;

    // 1. Ring riding the reveal edge; fades over the last part of the sweep.
    // It grows to the whole screen, which the CPU would redraw on every frame.
    if (this.graphics.accelerated) {
      place(ring, ringBase);
      ring.style.borderColor = color;
      ring.style.boxShadow = `0 0 14px 1px ${color}, inset 0 0 10px 0 ${color}`;
      this.animate(
        ring,
        [{ transform: `scale(${RING_START_PX / ringBase})` }, { transform: `scale(${RING_OVERSCALE})` }],
        { duration: waveMs, easing: WAVE_EASING }
      );
      this.animate(
        ring,
        [{ opacity: 1 }, { opacity: 1, offset: 0.55, easing: EASE_IN }, { opacity: 0 }],
        { duration: waveMs }
      );
    }

    // 2. Punch: the thick, bright birth of the wave at the button.
    const punchMs = Math.round(waveMs * 0.6);
    this.animate(punch, [{ transform: 'scale(0.25)' }, { transform: 'scale(3.2)' }], {
      duration: punchMs,
      easing: EASE_OUT,
    });
    this.animate(punch, [{ opacity: 1 }, { opacity: 0 }], { duration: punchMs, easing: EASE_IN });

    // 3. Local flash around the button (small texture, normal compositing).
    this.animate(
      flash,
      [
        { transform: 'scale(0.4)', opacity: 0 },
        { transform: 'scale(1)', opacity: lite ? 0.45 : 0.6, offset: 0.25 },
        { transform: 'scale(1.6)', opacity: 0 },
      ],
      { duration: punchMs, easing: EASE_OUT }
    );

    // 4. Button press: squash then a small overshoot. Composited (transform only).
    this.animate(
      btn,
      [
        { transform: 'scale(1)' },
        { transform: 'scale(0.82)', offset: 0.2 },
        { transform: 'scale(1.08)', offset: 0.6 },
        { transform: 'scale(1)' },
      ],
      { duration: 520, easing: 'ease-out' }
    );

    // 5. Orb hatch.
    if (!lite) this.orbHatch(btn, color);

    // Hide the layers once the wave is over so they cost nothing at rest.
    this.later(() => {
      this.cancelFx();
      [ring, punch, flash].forEach((el) => (el.style.display = 'none'));
      this.sparks().nativeElement.replaceChildren();
    }, waveMs + 40);
  }

  /** WAAPI with a no-op fallback (old engines / jsdom): the FX is enhancement only. */
  private animate(el: Element | null, keyframes: Keyframe[], options: KeyframeAnimationOptions): Animation | null {
    if (!el || typeof el.animate !== 'function') return null;
    try {
      const a = el.animate(keyframes, options);
      this.fx.push(a);
      return a;
    } catch {
      return null;
    }
  }

  private cancelFx(): void {
    this.fx.forEach((a) => a.cancel());
    this.fx = [];
    this.timers.forEach((t) => clearTimeout(t));
    this.timers = [];
  }

  private later(fn: () => void, ms: number): void {
    this.timers.push(setTimeout(fn, ms));
  }

  private whenIdle(fn: () => void): void {
    const win = this.document.defaultView as (Window & typeof globalThis) | null;
    if (win && 'requestIdleCallback' in win) win.requestIdleCallback(fn, { timeout: 500 });
    else setTimeout(fn, 120);
  }

  /**
   * Orb eclosion: fling SPARK_COUNT tiny motes out of the orb in the destination
   * color. Inline-styled (encapsulation can't reach runtime nodes); each one is
   * a composited WAAPI transform/opacity animation and removes itself at the end.
   */
  private orbHatch(btn: HTMLElement, color: string): void {
    const orb = (btn.querySelector('.atmos-orb') as HTMLElement | null) ?? btn;
    const rect = orb.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const host = this.sparks().nativeElement;
    host.replaceChildren();

    for (let i = 0; i < SPARK_COUNT; i++) {
      const size = 3 + Math.random(); // 3–4px
      const spark = this.document.createElement('span');
      Object.assign(spark.style, {
        position: 'absolute',
        left: `${cx - size / 2}px`,
        top: `${cy - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: '50%',
        background: color,
        boxShadow: `0 0 6px 1px ${color}`,
      });
      host.appendChild(spark);

      const angle = (i / SPARK_COUNT) * Math.PI * 2 + (Math.random() - 0.5) * 0.6;
      const dist = 18 + Math.random() * 14; // 18–32px
      const anim = this.animate(
        spark,
        [
          { transform: 'translate(0, 0)', opacity: 1 },
          {
            transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist}px)`,
            opacity: 0,
          },
        ],
        { duration: 480 + Math.random() * 180, delay: 90, easing: EASE_OUT, fill: 'backwards' }
      );
      if (anim) anim.onfinish = () => spark.remove();
    }
  }

  /**
   * Inject (once) the stylesheet that governs the View Transition: kill the
   * browser's default root crossfade so our clip-path owns the reveal.
   *
   * We deliberately DON'T give the header a view-transition-name: it would be
   * lifted out of the root snapshot into its own crossfading group and would
   * not ride the wave.
   */
  private ensureVtStyle(): void {
    const doc = this.document;
    if (doc.getElementById(VT_STYLE_ID)) return;

    const style = doc.createElement('style');
    style.id = VT_STYLE_ID;
    style.textContent = `
      ::view-transition-old(root),
      ::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
    `;
    doc.head.appendChild(style);
  }
}
