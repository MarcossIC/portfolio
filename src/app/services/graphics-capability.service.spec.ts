import { TestBed } from '@angular/core/testing';
import { GraphicsCapabilityService, RENDERING_ATTRIBUTE } from './graphics-capability.service';

describe('GraphicsCapabilityService', () => {
  const rendering = () => document.documentElement.getAttribute(RENDERING_ATTRIBUTE);

  /** jsdom has no WebGL: this is the browser boundary, answering like a real one. */
  function stubWebGl2({ hardware }: { hardware: boolean }): void {
    vi.stubGlobal('WebGL2RenderingContext', class {});
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
      _type: string,
      options?: WebGLContextAttributes
    ) =>
      hardware || !options?.failIfMajorPerformanceCaveat
        ? { getExtension: () => null }
        : null) as unknown as HTMLCanvasElement['getContext']);
  }

  afterEach(() => {
    document.documentElement.removeAttribute(RENDERING_ATTRIBUTE);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('flags software rendering on <html> when WebGL2 only runs on the CPU', () => {
    stubWebGl2({ hardware: false });

    const service = TestBed.inject(GraphicsCapabilityService);

    expect(service.accelerated).toBe(false);
    expect(rendering()).toBe('software');
  });

  it('leaves <html> untouched with hardware acceleration', () => {
    stubWebGl2({ hardware: true });

    const service = TestBed.inject(GraphicsCapabilityService);

    expect(service.accelerated).toBe(true);
    expect(rendering()).toBeNull();
  });

  // Firefox with `webgl.enable-webgl2` off does not even define the interface.
  it('does not take acceleration for granted when the browser has no WebGL2 to ask', () => {
    const service = TestBed.inject(GraphicsCapabilityService);

    expect(service.accelerated).toBe(false);
    expect(rendering()).toBe('software');
  });
});
