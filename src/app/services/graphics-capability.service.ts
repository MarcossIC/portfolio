import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject } from '@angular/core';

export const RENDERING_ATTRIBUTE = 'data-rendering';

/**
 * Whether the browser draws with the GPU. With hardware acceleration off, every
 * full-screen redraw runs on the CPU (~100 ms each with the hero animating), so
 * the page has to stay still instead of animating at 10 fps. A browser without
 * WebGL2 cannot confirm it either way and gets the still page too.
 *
 * <html data-rendering="software"> exposes the same answer to the stylesheets.
 */
@Injectable({ providedIn: 'root' })
export class GraphicsCapabilityService {
  private readonly document = inject(DOCUMENT);

  public readonly accelerated =
    !isPlatformBrowser(inject(PLATFORM_ID)) || this.hasHardwareWebGl();

  constructor() {
    if (!this.accelerated) {
      this.document.documentElement.setAttribute(RENDERING_ATTRIBUTE, 'software');
    }
  }

  private hasHardwareWebGl(): boolean {
    if (typeof WebGL2RenderingContext === 'undefined') return false;
    const gl = this.document
      .createElement('canvas')
      .getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    // Browsers cap live contexts (~16): free the probe instead of waiting for GC.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  }
}
