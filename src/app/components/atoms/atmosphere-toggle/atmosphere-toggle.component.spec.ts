import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ApplicationRef } from '@angular/core';
import { AtmosphereToggleComponent } from './atmosphere-toggle.component';
import { AtmosphereService, ATMOS_STORAGE_KEY } from '@app/services/atmosphere.service';
import { I18nService } from '@app/services/i18n.service';
import { GraphicsCapabilityService } from '@app/services/graphics-capability.service';

describe('AtmosphereToggleComponent', () => {
  let fixture: ComponentFixture<AtmosphereToggleComponent>;
  let service: AtmosphereService;

  const html = () => document.documentElement;
  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button')!;

  beforeEach(async () => {
    delete html().dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);

    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(AtmosphereToggleComponent);
    service = TestBed.inject(AtmosphereService);
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('renders an accessible button announcing the current atmosphere', () => {
    expect(button().getAttribute('aria-label')).toBe('Switch atmosphere, current mode: Nebula');
    expect(button().getAttribute('title')).toBe('Atmosphere: Nebula');
  });

  it('updates the title after switching', () => {
    service.commit('ember');
    fixture.detectChanges();

    expect(button().getAttribute('title')).toBe('Atmosphere: Ember');
  });

  it('renders the compact row with label and current mode name', () => {
    fixture.componentRef.setInput('variant', 'compact');
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Atmosphere');
    expect(text).toContain('Nebula');
  });
});

describe('AtmosphereToggleComponent (i18n)', () => {
  it('renders Spanish labels while keeping the atmosphere proper names', async () => {
    delete document.documentElement.dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);
    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
    }).compileComponents();
    const i18n = TestBed.inject(I18nService);
    i18n.loadDefaultLanguage();
    // loadDefaultLanguage honours a saved preference; force Spanish for determinism.
    await i18n.setLanguage('es');

    const fixture = TestBed.createComponent(AtmosphereToggleComponent);
    fixture.componentRef.setInput('variant', 'compact');
    fixture.detectChanges();

    const btn = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    expect(btn.getAttribute('aria-label')).toBe('Cambiar atmósfera, modo actual: Nebula');
    expect(btn.getAttribute('title')).toBe('Atmósfera: Nebula');
    expect(btn.textContent).toContain('Atmósfera');
    expect(btn.textContent).not.toContain('Atmosphere');
  });
});

describe('AtmosphereToggleComponent (fallback wave, no View Transitions)', () => {
  let fixture: ComponentFixture<AtmosphereToggleComponent>;
  let service: AtmosphereService;

  const html = () => document.documentElement;
  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button')!;
  const click = () => button().dispatchEvent(new MouseEvent('click', { bubbles: true }));

  beforeEach(async () => {
    vi.useFakeTimers();
    delete html().dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);

    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated: true } }],
    }).compileComponents();

    fixture = TestBed.createComponent(AtmosphereToggleComponent);
    service = TestBed.inject(AtmosphereService);
    fixture.detectChanges();
  });

  // Overlays get relocated onto <body>; destroy the fixture so they don't pile up.
  afterEach(() => {
    fixture.destroy();
    vi.useRealTimers();
  });

  // Overlays MUST live outside the header so they ride the root snapshot.
  it('relocates the FX overlays onto <body>, out of the header', () => {
    click();

    const ring = document.querySelector('.shock-ring');
    expect(ring).toBeTruthy();
    expect(ring!.parentElement).toBe(document.body);
    expect((fixture.nativeElement as HTMLElement).contains(ring!)).toBe(false);
  });

  it('has no full-screen blended layers (plasma / bloom were the per-frame cost)', () => {
    click();
    expect(document.querySelector('.shock-plasma')).toBeNull();
    expect(document.querySelector('.shock-bloom')).toBeNull();
  });

  it('commits the atmosphere mid-wave and unlocks once the wave ends', () => {
    const commitSpy = vi.spyOn(service, 'commit');
    click();
    expect(commitSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(commitSpy).toHaveBeenCalledWith('ember');
    expect(service.atmos()).toBe('ember');
    expect(html().dataset['atmos']).toBe('ember');

    click();
    vi.advanceTimersByTime(1000);
    expect(service.atmos()).toBe('nebula');
  });

  it('ignores clicks while a wave is running', () => {
    const commitSpy = vi.spyOn(service, 'commit');
    click();
    click();
    vi.advanceTimersByTime(1000);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(service.atmos()).toBe('ember');
  });

  it('locks busy synchronously and needs no lazy-loaded animation library', () => {
    const cmp = fixture.componentInstance as unknown as {
      toggle: (e: MouseEvent) => void;
      busy: boolean;
    };
    cmp.toggle({ currentTarget: button() } as unknown as MouseEvent);
    expect(cmp.busy).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(service.atmos()).toBe('ember');
    expect(cmp.busy).toBe(false);
  });

  it('still commits and unlocks if building the FX throws', () => {
    const cmp = fixture.componentInstance as unknown as { runOverlayFX: () => void; busy: boolean };
    vi.spyOn(cmp, 'runOverlayFX').mockImplementation(() => {
      throw new Error('fx boom');
    });

    click();
    expect(service.atmos()).toBe('ember');
    expect(cmp.busy).toBe(false);
  });
});

// Fase 1: when the browser supports View Transitions, the toggle takes the
// circular-reveal route instead of the shockwave fallback.
type StartVT = (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };

describe('AtmosphereToggleComponent (view transition path)', () => {
  let fixture: ComponentFixture<AtmosphereToggleComponent>;
  let service: AtmosphereService;
  let originalSVT: StartVT | undefined;

  const html = () => document.documentElement;
  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button')!;

  const docWithVt = () =>
    document as unknown as { startViewTransition?: StartVT };

  beforeEach(async () => {
    delete html().dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);
    document.getElementById('ml-vt-style')?.remove();

    // Stub the View Transitions API: run the callback synchronously, resolve both promises.
    originalSVT = docWithVt().startViewTransition;
    docWithVt().startViewTransition = (cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    };

    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated: true } }],
    }).compileComponents();

    fixture = TestBed.createComponent(AtmosphereToggleComponent);
    service = TestBed.inject(AtmosphereService);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy(); // triggers overlay cleanup off <body>
    if (originalSVT === undefined) delete docWithVt().startViewTransition;
    else docWithVt().startViewTransition = originalSVT;
    document.getElementById('ml-vt-style')?.remove();
  });

  it('drives the swap through startViewTransition and unlocks on finish', async () => {
    const svtSpy = vi.spyOn(docWithVt() as Required<ReturnType<typeof docWithVt>>, 'startViewTransition');
    const commitSpy = vi.spyOn(service, 'commit');

    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();

    expect(svtSpy).toHaveBeenCalled();
    expect(commitSpy).toHaveBeenCalledWith('ember');
    expect(service.atmos()).toBe('ember');

    // busy released via vt.finished → second click flips back
    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();
    expect(service.atmos()).toBe('nebula');
  });

  it('injects the VT style once and does NOT name the header (Fix 1)', async () => {
    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();

    const style = document.getElementById('ml-vt-style');
    expect(style).toBeTruthy();
    expect(style?.textContent).toContain('view-transition-old(root)');
    // Fix 1: the header must NOT be pulled into its own group, or it won't ride the wave.
    expect(style?.textContent).not.toContain('ml-header');
    expect(style?.textContent).not.toContain('view-transition-name');

    // second toggle must NOT duplicate the style tag
    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();
    expect(document.querySelectorAll('#ml-vt-style').length).toBe(1);
  });

  // Fix 2: the .vt-live class must gate CSS transitions during the wave and be
  // cleaned off <html> once the transition finishes.
  it('toggles the .vt-live class on <html> for the duration of the transition', async () => {
    const addSpy = vi.spyOn(html().classList, 'add');
    const removeSpy = vi.spyOn(html().classList, 'remove');

    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();

    expect(addSpy).toHaveBeenCalledWith('vt-live');
    // Removed in an idle slot after the reveal, not on its last frame.
    await new Promise((r) => setTimeout(r, 600));
    expect(removeSpy).toHaveBeenCalledWith('vt-live');
    expect(html().classList.contains('vt-live')).toBe(false); // cleaned up
  });

  // Fix 3: a synchronous render must run inside the VT callback so signal-driven
  // views reflect the new theme before the new snapshot is captured.
  it('forces a synchronous render (appRef.tick) inside the VT callback', async () => {
    const appRef = TestBed.inject(ApplicationRef);
    const tickSpy = vi.spyOn(appRef, 'tick').mockImplementation(() => {});
    const commitSpy = vi.spyOn(service, 'commit');

    button().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    await fixture.whenStable();

    expect(commitSpy).toHaveBeenCalledWith('ember');
    expect(tickSpy).toHaveBeenCalled();
  });
});

// Perf: the FX must only animate compositor-friendly properties (transform /
// opacity) through WAAPI, never touch <html>'s style, and go lighter on small
// / touch viewports.
describe('AtmosphereToggleComponent (compositor-only FX)', () => {
  let fixture: ComponentFixture<AtmosphereToggleComponent>;
  let animateSpy: ReturnType<typeof vi.fn>;
  let originalAnimate: typeof Element.prototype.animate | undefined;
  const originalWidth = window.innerWidth;

  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button')!;
  const click = () => button().dispatchEvent(new MouseEvent('click', { bubbles: true }));

  const setWidth = (w: number) =>
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });

  beforeEach(async () => {
    vi.useFakeTimers();
    delete document.documentElement.dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);

    // jsdom has no WAAPI: stub it so we can inspect the keyframes.
    originalAnimate = Element.prototype.animate;
    animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: Promise.resolve() }));
    Element.prototype.animate = animateSpy as unknown as typeof Element.prototype.animate;

    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated: true } }],
    }).compileComponents();

    fixture = TestBed.createComponent(AtmosphereToggleComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    if (originalAnimate) Element.prototype.animate = originalAnimate;
    else delete (Element.prototype as Partial<Element>).animate;
    setWidth(originalWidth);
    vi.useRealTimers();
  });

  it('animates only transform / opacity', () => {
    click();

    expect(animateSpy).toHaveBeenCalled();
    for (const [keyframes] of animateSpy.mock.calls as [Keyframe[] | PropertyIndexedKeyframes][]) {
      const frames = Array.isArray(keyframes) ? keyframes : [keyframes];
      for (const frame of frames) {
        for (const key of Object.keys(frame)) {
          expect(['transform', 'opacity', 'offset', 'easing']).toContain(key);
        }
      }
    }
  });

  it('never animates <html> outside a View Transition', () => {
    click();
    expect(animateSpy.mock.contexts).not.toContain(document.documentElement);
  });

  it('drives the ring, the punch, the flash and the button', () => {
    click();
    const contexts = animateSpy.mock.contexts;
    expect(contexts).toContain(document.querySelector('.shock-ring'));
    expect(contexts).toContain(document.querySelector('.shock-punch'));
    expect(contexts).toContain(document.querySelector('.shock-flash'));
    expect(contexts).toContain(button());
  });

  it('hatches orb particles on desktop', () => {
    click();
    const count = document.querySelector('.atmos-sparks')?.querySelectorAll('span').length ?? 0;
    expect(count).toBeGreaterThanOrEqual(6);
    expect(count).toBeLessThanOrEqual(8);
  });

  it('uses the lighter FX on small viewports: no sparks, the ring still runs', () => {
    setWidth(390);
    click();
    expect(document.querySelector('.atmos-sparks')?.querySelectorAll('span').length).toBe(0);
    expect(animateSpy.mock.contexts).toContain(document.querySelector('.shock-ring'));
  });

  it('hides the overlays and clears the sparks once the wave is over', () => {
    click();
    vi.advanceTimersByTime(1500);
    for (const sel of ['.shock-ring', '.shock-punch', '.shock-flash']) {
      expect(document.querySelector<HTMLElement>(sel)!.style.display).toBe('none');
    }
    expect(document.querySelector('.atmos-sparks')?.children.length).toBe(0);
  });
});

describe('AtmosphereToggleComponent (no hardware acceleration)', () => {
  let fixture: ComponentFixture<AtmosphereToggleComponent>;
  let service: AtmosphereService;
  let startViewTransition: ReturnType<typeof vi.fn>;
  let animateSpy: ReturnType<typeof vi.fn>;
  let originalAnimate: typeof Element.prototype.animate | undefined;
  let originalSVT: StartVT | undefined;

  const html = () => document.documentElement;
  const docWithVt = () => document as unknown as { startViewTransition?: unknown };
  const button = (): HTMLButtonElement =>
    (fixture.nativeElement as HTMLElement).querySelector('button')!;
  const click = () => button().dispatchEvent(new MouseEvent('click', { bubbles: true }));

  beforeEach(async () => {
    vi.useFakeTimers();
    delete html().dataset['atmos'];
    localStorage.removeItem(ATMOS_STORAGE_KEY);

    // A browser still capturing the page: the callback has not run yet.
    originalSVT = docWithVt().startViewTransition as StartVT | undefined;
    const pending = new Promise<void>(() => undefined);
    startViewTransition = vi.fn(() => ({ ready: pending, finished: pending }));
    docWithVt().startViewTransition = startViewTransition;

    originalAnimate = Element.prototype.animate;
    animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: Promise.resolve() }));
    Element.prototype.animate = animateSpy as unknown as typeof Element.prototype.animate;

    await TestBed.configureTestingModule({
      imports: [AtmosphereToggleComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated: false } }],
    }).compileComponents();

    fixture = TestBed.createComponent(AtmosphereToggleComponent);
    service = TestBed.inject(AtmosphereService);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    if (originalSVT === undefined) delete docWithVt().startViewTransition;
    else docWithVt().startViewTransition = originalSVT;
    if (originalAnimate) Element.prototype.animate = originalAnimate;
    else delete (Element.prototype as Partial<Element>).animate;
    vi.useRealTimers();
  });

  it('switches the theme within the click, without a view transition, when there is no hardware acceleration', () => {
    click();

    expect(html().dataset['atmos']).toBe('ember');
    expect(service.atmos()).toBe('ember');
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('keeps the effect around the button, without the full-screen ring, when there is no hardware acceleration', () => {
    click();

    const animated = animateSpy.mock.contexts;
    expect(animated).toContain(button());
    expect(animated).toContain(document.querySelector('.shock-punch'));
    expect(animated).toContain(document.querySelector('.shock-flash'));
    expect(animated).not.toContain(document.querySelector('.shock-ring'));
  });

  it('unfreezes CSS transitions and accepts another click after an immediate switch', () => {
    click();
    expect(html().classList.contains('vt-live')).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(html().classList.contains('vt-live')).toBe(false);

    click();
    expect(service.atmos()).toBe('nebula');
  });
});
