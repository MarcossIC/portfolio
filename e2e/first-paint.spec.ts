import { expect, test } from '@playwright/test';

// Without the bundles the page never hydrates: only the prerendered HTML, the inline
// script and the CSS are left, which is what decides the first paint.
test.beforeEach(async ({ page }) => {
  await page.route(/\.m?js(\?|$)|@vite/, (route) => route.abort());
});

test('brings the galaxy image back at once when the 3D scene stops', async ({ page }) => {
  await page.goto('/');

  const opacity = await page.locator('hero-galaxy').evaluate(async (host) => {
    const image = host.querySelector('.image--nebula')!;
    const shown = () => {
      let value = 1;
      for (let el: Element = image; el !== host; el = el.parentElement!) {
        value *= Number(getComputedStyle(el).opacity);
      }
      return value;
    };
    const finishFades = () =>
      host.getAnimations({ subtree: true }).forEach((animation) => animation.finish());

    finishFades();
    shown();
    host.classList.add('is-live');
    const handoverStart = shown();
    finishFades();
    const live = shown();
    host.classList.remove('is-live');
    return { handoverStart, live, afterFailure: shown() };
  });

  expect(opacity.handoverStart).toBeGreaterThan(0.9);
  expect(opacity.live).toBe(0);
  expect(opacity.afterFailure).toBe(1);
});
