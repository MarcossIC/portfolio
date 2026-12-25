import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { CosmicBackgroundComponent } from './cosmic-background.component';
import { GraphicsCapabilityService } from '@app/services/graphics-capability.service';
import { STAR_COUNT_DESKTOP, STAR_COUNT_MOBILE } from './cosmic-background.utils';

describe('CosmicBackgroundComponent', () => {
  let fixture: ComponentFixture<CosmicBackgroundComponent>;

  const host = () => fixture.nativeElement as HTMLElement;
  const starStyles = (el: HTMLElement) =>
    Array.from(el.querySelectorAll<HTMLElement>('.star')).map((s) => s.getAttribute('style'));

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CosmicBackgroundComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated: true } }],
    }).compileComponents();

    fixture = TestBed.createComponent(CosmicBackgroundComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => fixture.destroy());

  it('should create', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('renders the desktop star budget, flagging the ones past the mobile budget as extra', () => {
    expect(host().querySelectorAll('.star')).toHaveLength(STAR_COUNT_DESKTOP);
    expect(host().querySelectorAll('.star:not(.star--extra)')).toHaveLength(STAR_COUNT_MOBILE);
  });

  it('places the stars deterministically (SSR markup === client render, no hydration pop)', () => {
    const second = TestBed.createComponent(CosmicBackgroundComponent);
    second.detectChanges();
    expect(starStyles(second.nativeElement as HTMLElement)).toEqual(starStyles(host()));
    second.destroy();
  });

  it('no longer filters the animated star container', () => {
    const field = host().querySelector<HTMLElement>('.star-field')!;
    expect(field.getAttribute('style') ?? '').not.toContain('filter');
  });

  it('pauses the infinite animations while the tab is hidden', async () => {
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    };

    setHidden(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host().classList.contains('is-paused')).toBe(true);

    setHidden(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host().classList.contains('is-paused')).toBe(false);

    delete (document as unknown as Record<string, unknown>)['hidden'];
  });
});

describe('CosmicBackgroundComponent (software rendering)', () => {
  let fixture: ComponentFixture<CosmicBackgroundComponent>;

  afterEach(() => {
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  async function mountAndMoveMouse(accelerated: boolean): Promise<HTMLElement> {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    await TestBed.configureTestingModule({
      imports: [CosmicBackgroundComponent],
      providers: [{ provide: GraphicsCapabilityService, useValue: { accelerated } }],
    }).compileComponents();
    fixture = TestBed.createComponent(CosmicBackgroundComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 0, clientY: 0 }));
    frames.splice(0).forEach((cb) => cb(16));
    return fixture.nativeElement as HTMLElement;
  }

  const drift = (host: HTMLElement) =>
    host.querySelector<HTMLElement>('.parallax-layer')!.style.transform;

  it('keeps the background still without hardware acceleration', async () => {
    const host = await mountAndMoveMouse(false);

    expect(drift(host)).toBe('');
    expect(host.classList.contains('is-paused')).toBe(true);
  });

  it('drifts with the mouse and animates with hardware acceleration', async () => {
    const host = await mountAndMoveMouse(true);

    expect(drift(host)).toContain('translate3d');
    expect(host.classList.contains('is-paused')).toBe(false);
  });
});
