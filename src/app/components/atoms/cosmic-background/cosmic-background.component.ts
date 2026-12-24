import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { GraphicsCapabilityService } from '@app/services/graphics-capability.service';
import {
  PARALLAX_EPSILON_PX,
  PARALLAX_TAU_MS,
  buildStars,
  parallaxTarget,
  smoothToward,
} from './cosmic-background.utils';

@Component({
  standalone: true,
  selector: 'cosmic-background',
  templateUrl: './cosmic-background.component.html',
  styleUrl: './cosmic-background.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.is-paused]': 'paused()',
  },
})
export class CosmicBackgroundComponent {
  private readonly document = inject(DOCUMENT);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly destroyRef = inject(DestroyRef);
  private readonly graphics = inject(GraphicsCapabilityService);

  protected readonly parallaxLayer = viewChild.required<ElementRef<HTMLDivElement>>('parallaxLayer');

  /** Seeded → SSR and client agree on every star. */
  protected readonly stars = buildStars();

  protected readonly paused = signal(false);

  constructor() {
    afterNextRender(() => {
      if (!this.isBrowser) return;
      if (!this.graphics.accelerated) {
        this.paused.set(true);
        return;
      }
      this.watchVisibility();
      this.setupParallax();
    });
  }

  private watchVisibility(): void {
    const doc = this.document;
    const sync = () => this.paused.set(doc.hidden === true);
    sync();
    doc.addEventListener('visibilitychange', sync);
    this.destroyRef.onDestroy(() => doc.removeEventListener('visibilitychange', sync));
  }

  /**
   * Mouse parallax as a rAF loop with dt-based exponential smoothing: frame-rate
   * independent, writes the transform directly (no change detection) and goes
   * idle once converged. Fine pointers only.
   */
  private setupParallax(): void {
    const win = this.document.defaultView;
    if (!win?.matchMedia || !win.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const layer = this.parallaxLayer().nativeElement;
    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    let last = 0;
    let raf = 0;

    const frame = (now: number) => {
      const dt = last ? Math.min(now - last, 64) : 16;
      last = now;
      cx = smoothToward(cx, tx, dt, PARALLAX_TAU_MS);
      cy = smoothToward(cy, ty, dt, PARALLAX_TAU_MS);

      if (Math.abs(tx - cx) < PARALLAX_EPSILON_PX && Math.abs(ty - cy) < PARALLAX_EPSILON_PX) {
        cx = tx;
        cy = ty;
        raf = 0;
        last = 0;
      } else {
        raf = win.requestAnimationFrame(frame);
      }
      layer.style.transform = `translate3d(${cx.toFixed(2)}px, ${cy.toFixed(2)}px, 0)`;
    };

    const onMove = (e: MouseEvent) => {
      const t = parallaxTarget(e.clientX, e.clientY, win.innerWidth, win.innerHeight);
      tx = t.x;
      ty = t.y;
      if (!raf) raf = win.requestAnimationFrame(frame);
    };

    win.addEventListener('mousemove', onMove, { passive: true });
    this.destroyRef.onDestroy(() => {
      win.removeEventListener('mousemove', onMove);
      if (raf) win.cancelAnimationFrame(raf);
    });
  }
}
