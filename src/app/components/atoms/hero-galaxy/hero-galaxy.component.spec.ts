import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { GalaxySceneHooks } from '@app/lib/galaxy-scene';
import {
  FIRST_FRAME_TIMEOUT_MS,
  GALAXY_SCENE_LOADER,
  HeroGalaxyComponent,
  type GalaxySceneFactory,
} from './hero-galaxy.component';
import { GraphicsCapabilityService } from '@app/services/graphics-capability.service';

/** afterNextRender + the awaited loader both resolve off the microtask queue. */
const settle = async (fixture: ComponentFixture<unknown>) => {
  fixture.detectChanges();
  await new Promise((r) => setTimeout(r, 10));
  await fixture.whenStable();
};

const isLive = (fixture: ComponentFixture<unknown>) =>
  (fixture.nativeElement as HTMLElement).classList.contains('is-live');

// jsdom has no WebGL2 to confirm acceleration, and without it the scene never starts.
beforeEach(() => {
  TestBed.overrideProvider(GraphicsCapabilityService, { useValue: { accelerated: true } });
});

describe('HeroGalaxyComponent', () => {
  let fixture: ComponentFixture<HeroGalaxyComponent>;

  const cleanup = vi.fn();
  const createGalaxyScene = vi.fn<GalaxySceneFactory>(() => cleanup);

  /** The scene module is framework-free and needs WebGL, so DI swaps it out here:
   *  what this component owns is the lifecycle contract, not the rendering. */
  const mount = async (loader: () => Promise<GalaxySceneFactory>) => {
    await TestBed.configureTestingModule({
      imports: [HeroGalaxyComponent],
      providers: [{ provide: GALAXY_SCENE_LOADER, useValue: loader }],
    }).compileComponents();

    fixture = TestBed.createComponent(HeroGalaxyComponent);
    await settle(fixture);
  };

  const mountWithScene = () => mount(async () => createGalaxyScene);

  beforeEach(() => {
    cleanup.mockClear();
    createGalaxyScene.mockClear().mockReturnValue(cleanup);
  });

  afterEach(() => document.documentElement.removeAttribute('data-atmos'));

  it('should create', async () => {
    await mountWithScene();
    expect(fixture.componentInstance).toBeTruthy();
  });

  // Purely decorative: it must never reach the accessibility tree.
  it('hides itself from assistive tech', async () => {
    await mountWithScene();
    expect((fixture.nativeElement as HTMLElement).getAttribute('aria-hidden')).toBe('true');
  });

  it('boots the scene into its own host element after render', async () => {
    await mountWithScene();

    expect(createGalaxyScene).toHaveBeenCalledTimes(1);
    expect(createGalaxyScene).toHaveBeenCalledWith(fixture.nativeElement, expect.any(Object));
    expect(isLive(fixture)).toBe(false);
  });

  // The image already is the whole picture there: ~130 KB of engine would buy one frame.
  it('never loads the 3D engine without hardware acceleration', async () => {
    TestBed.overrideProvider(GraphicsCapabilityService, { useValue: { accelerated: false } });
    const loader = vi.fn(async () => createGalaxyScene);

    await mount(loader);

    expect(loader).not.toHaveBeenCalled();
    expect(isLive(fixture)).toBe(false);
  });

  // Left behind the scene, the image shows as a second galaxy as soon as the arms turn.
  it('hides the image in either atmosphere once the scene is live', async () => {
    await mountWithScene();
    createGalaxyScene.mock.calls[0][1]!.onFirstFrame!();
    await settle(fixture);
    const isHidden = (image: string) => {
      let el: HTMLElement = fixture.nativeElement.querySelector(`.image--${image}`);
      while (el !== fixture.nativeElement && getComputedStyle(el).opacity !== '0') {
        el = el.parentElement!;
      }
      return el !== fixture.nativeElement;
    };

    expect(isHidden('nebula')).toBe(true);
    document.documentElement.setAttribute('data-atmos', 'ember');
    expect(isHidden('ember')).toBe(true);
  });

  // No leaks: renderer, geometry and listeners must go down with the view.
  it('runs the scene cleanup when the component is destroyed', async () => {
    await mountWithScene();
    expect(cleanup).not.toHaveBeenCalled();

    fixture.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  // null = no WebGL context.
  it('keeps the image when the scene reports no WebGL support', async () => {
    createGalaxyScene.mockReturnValue(null);

    await mountWithScene();

    expect(createGalaxyScene).toHaveBeenCalledTimes(1);
    expect(isLive(fixture)).toBe(false);
  });

  it('keeps the image when the scene throws instead of returning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    createGalaxyScene.mockImplementation(() => {
      throw new Error('WebGL boom');
    });

    await mountWithScene();

    expect(isLive(fixture)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  // A chunk that never arrives (offline, CDN hiccup) must not leave the hero empty.
  it('keeps the image when the three.js chunk cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await mount(() => Promise.reject(new Error('chunk load error')));

    expect(isLive(fixture)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  // A failed boot leaves nothing to dispose — calling a null cleanup would throw.
  it('does not blow up on destroy after a failed boot', async () => {
    createGalaxyScene.mockReturnValue(null);
    await mountWithScene();

    expect(() => fixture.destroy()).not.toThrow();
    expect(cleanup).not.toHaveBeenCalled();
  });
});

// The scene can create a context and still never show a frame (a compile that
// never settles, a lost context, a program that fails to link). The component
// owns the fallback decision: no frame in time, or a reported failure → back to the image.
describe('HeroGalaxyComponent (first-frame watchdog)', () => {
  let fixture: ComponentFixture<HeroGalaxyComponent>;
  let hooks: GalaxySceneHooks | undefined;
  const cleanup = vi.fn();
  const createGalaxyScene = vi.fn<GalaxySceneFactory>((_host, h) => {
    hooks = h;
    return cleanup;
  });

  /** Fake timers drive both the boot (afterNextRender, the awaited loader) and the watchdog. */
  const flush = async (ms = 20) => {
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(ms);
  };

  const mount = async (loader: () => Promise<GalaxySceneFactory> = async () => createGalaxyScene) => {
    await TestBed.configureTestingModule({
      imports: [HeroGalaxyComponent],
      providers: [{ provide: GALAXY_SCENE_LOADER, useValue: loader }],
    }).compileComponents();
    fixture = TestBed.createComponent(HeroGalaxyComponent);
    await flush();
  };

  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    hooks = undefined;
    cleanup.mockClear();
    createGalaxyScene.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    warn.mockRestore();
  });

  it('hands the scene its lifecycle hooks', async () => {
    await mount();
    expect(createGalaxyScene).toHaveBeenCalledTimes(1);
    expect(hooks?.onFirstFrame).toEqual(expect.any(Function));
    expect(hooks?.onActiveChange).toEqual(expect.any(Function));
    expect(hooks?.onFailure).toEqual(expect.any(Function));
  });

  it('hands over from the image once the scene presents its first frame', async () => {
    await mount();
    expect(isLive(fixture)).toBe(false);

    hooks!.onFirstFrame!();
    await flush();

    expect(isLive(fixture)).toBe(true);
  });

  it('keeps the image and releases the scene when no frame shows up in time', async () => {
    await mount();
    await vi.advanceTimersByTimeAsync(FIRST_FRAME_TIMEOUT_MS);
    expect(isLive(fixture)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    // Destroying afterwards must not release it twice.
    fixture.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('stays quiet once the first frame is presented', async () => {
    await mount();
    hooks!.onFirstFrame!();
    await flush(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(isLive(fixture)).toBe(true);
    expect(cleanup).not.toHaveBeenCalled();
  });

  // Hidden tab, hero off-screen, faded out by scroll: legitimately not drawing.
  it('does not count time while the scene reports it is idle', async () => {
    await mount();
    hooks!.onActiveChange!(false);
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(cleanup).not.toHaveBeenCalled();
    hooks!.onActiveChange!(true);
    await vi.advanceTimersByTimeAsync(FIRST_FRAME_TIMEOUT_MS);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  // createScene builds geometry and, without KHR_parallel_shader_compile, links the
  // shaders synchronously: seconds on a slow phone. That is boot work, not a
  // missing frame — the budget starts once the build has returned.
  it('does not count the synchronous scene build against the first-frame budget', async () => {
    createGalaxyScene.mockImplementationOnce((_host, h) => {
      hooks = h;
      vi.advanceTimersByTime(FIRST_FRAME_TIMEOUT_MS + 1000); // the build hogs the thread
      return cleanup;
    });
    await mount();
    await vi.advanceTimersByTimeAsync(FIRST_FRAME_TIMEOUT_MS - 100);
    expect(cleanup).not.toHaveBeenCalled();
    hooks!.onFirstFrame!();
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(warn).not.toHaveBeenCalled();
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('still falls back when no frame follows a slow build', async () => {
    createGalaxyScene.mockImplementationOnce((_host, h) => {
      hooks = h;
      vi.advanceTimersByTime(FIRST_FRAME_TIMEOUT_MS + 1000);
      return cleanup;
    });
    await mount();
    await vi.advanceTimersByTimeAsync(FIRST_FRAME_TIMEOUT_MS);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  // The scene reports its initial activity from inside createScene: a hero that
  // boots off-screen (reload mid-page) or in a hidden tab must start paused.
  it('honors the activity the scene reported while it was being built', async () => {
    createGalaxyScene.mockImplementationOnce((_host, h) => {
      hooks = h;
      h?.onActiveChange?.(false);
      return cleanup;
    });
    await mount();
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(cleanup).not.toHaveBeenCalled();
    hooks!.onActiveChange!(true);
    await vi.advanceTimersByTimeAsync(FIRST_FRAME_TIMEOUT_MS);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('keeps the image when the scene fails', async () => {
    await mount();
    hooks!.onFirstFrame!();
    await flush();
    expect(isLive(fixture)).toBe(true);

    hooks!.onFailure!('context lost');
    await flush();

    expect(isLive(fixture)).toBe(false);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('gives up only once', async () => {
    await mount();
    hooks!.onFailure!('context lost');
    hooks!.onFailure!('shader');
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('stops the watchdog when the component is destroyed', async () => {
    await mount();
    fixture.destroy();
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(warn).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  // The view can go away while the three.js chunk is still loading (hydration
  // re-render, fast navigation). Registering on a destroyed DestroyRef throws
  // NG0911 and would leak a live WebGL context nobody can release.
  it('never builds a scene for a view destroyed while the chunk was loading', async () => {
    let release!: (f: GalaxySceneFactory) => void;
    await mount(() => new Promise((r) => (release = r)));
    fixture.destroy();
    release(createGalaxyScene);
    await vi.advanceTimersByTimeAsync(10 * FIRST_FRAME_TIMEOUT_MS);
    expect(createGalaxyScene).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

// End-to-end on the real module: jsdom has no WebGL, so this exercises the exact
// path a browser without a GPU context takes — no mocks, no stubs.
describe('HeroGalaxyComponent (real scene, no WebGL)', () => {
  it('falls back through the real galaxy-scene module when WebGL is missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await TestBed.configureTestingModule({ imports: [HeroGalaxyComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HeroGalaxyComponent);
    fixture.detectChanges();

    // The real chunk is three.js: give the dynamic import room to resolve.
    for (let i = 0; i < 100 && warn.mock.calls.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await fixture.whenStable();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(isLive(fixture)).toBe(false);
    expect(() => fixture.destroy()).not.toThrow();
    warn.mockRestore();
  });
});
