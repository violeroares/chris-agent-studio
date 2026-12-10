import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';

test.setTimeout(90000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const USER_DATA_DIR = mkdtempSync(join(tmpdir(), 'cas-e2e-security-'));

let app: ElectronApplication;
let page: Page;

test.beforeAll(async () => {
  app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${USER_DATA_DIR}`] });
  page = await app.firstWindow();
  await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', {
    timeout: 30000,
  });
});

test.afterAll(async () => {
  await app.close();
  rmSync(USER_DATA_DIR, { recursive: true, force: true });
});

test('strict CSP blocks inline scripts (app:// packaged path)', async () => {
  const executed = await page.evaluate(() => {
    const probe = document.createElement('script');
    probe.textContent = 'window.__casCspProbe = true;';
    document.head.appendChild(probe);
    probe.remove();
    return (window as unknown as { __casCspProbe?: boolean }).__casCspProbe === true;
  });
  expect(executed).toBe(false);
});

test('window.open is denied', async () => {
  const opened = await page.evaluate(() => window.open('https://example.com/') !== null);
  expect(opened).toBe(false);
});

test('top-level navigation is blocked', async () => {
  const urlBefore = page.url();
  expect(urlBefore).toContain('index.html');
  await page.evaluate(() => {
    window.location.href = 'app://local/index.html?nav-probe=1';
  });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(urlBefore);
  // Locator-based waits hang on the aborted navigation state (Playwright
  // keeps "waiting for navigation to finish"), so assert through evaluate.
  const documentIntact = await page.evaluate(
    () => document.querySelector('[data-testid="shell"]') !== null && document.readyState === 'complete',
  );
  expect(documentIntact).toBe(true);
});
