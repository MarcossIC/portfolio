import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from './i18n.service';

const startWith = ({ browser, saved, platform = 'browser' }: {
  browser: string[];
  saved?: string;
  platform?: 'browser' | 'server';
}) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(browser);
  if (saved) localStorage.setItem('preferred-language', saved);
  TestBed.configureTestingModule({ providers: [{ provide: PLATFORM_ID, useValue: platform }] });
  const service = TestBed.inject(I18nService);
  service.loadDefaultLanguage();
  return service;
};

describe('I18nService (starting language)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('starts in the browser language when none is saved', () => {
    const service = startWith({ browser: ['fr-FR', 'en-US', 'es-AR'] });

    expect(service.currentLanguage()).toBe('en');
  });

  it('falls back to English when the browser speaks neither', () => {
    expect(startWith({ browser: ['fr-FR', 'de'] }).currentLanguage()).toBe('en');
  });

  // Node has a `navigator` too, and it speaks English.
  it('renders Spanish on the server', () => {
    expect(startWith({ browser: ['en-US'], platform: 'server' }).currentLanguage()).toBe('es');
  });

  it('prefers the saved language over the browser one', () => {
    expect(startWith({ browser: ['en-US'], saved: 'es' }).currentLanguage()).toBe('es');
  });
});
