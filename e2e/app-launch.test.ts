import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';

test.setTimeout(90000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const USER_DATA_DIR = mkdtempSync(join(tmpdir(), 'cas-e2e-'));

interface CasBridgeLike {
  connect(): Promise<void>;
  send(data: unknown): void;
  onMessage(handler: (data: unknown) => void): () => void;
  close(): void;
}

interface ResponseLike {
  kind: string;
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: unknown;
}

let app: ElectronApplication;
let page: Page;

async function launchApp(): Promise<ElectronApplication> {
  return electron.launch({ args: [APP_ENTRY, `--user-data-dir=${USER_DATA_DIR}`] });
}

async function callViaBridge(method: string, params: unknown): Promise<unknown> {
  const args: [string, unknown] = [method, params];
  return page.evaluate(async ([m, p]) => {
    const bridge = (window as unknown as { casBridge: CasBridgeLike }).casBridge;
    await bridge.connect();
    const id = `e2e-${m}-${Date.now()}`;
    const envelope = await new Promise<ResponseLike>((resolve, reject) => {
      let off: (() => void) | null = null;
      const timer = setTimeout(() => {
        off?.();
        reject(new Error(`timed out waiting for response to ${m}`));
      }, 15000);
      off = bridge.onMessage((data: unknown) => {
        const candidate = data as ResponseLike | null;
        if (candidate !== null && candidate.kind === 'response' && candidate.id === id) {
          clearTimeout(timer);
          off?.();
          resolve(candidate);
        }
      });
      bridge.send({ v: 1, kind: 'request', id, method: m, params: p });
    });
    if (envelope.ok !== true) {
      throw new Error(`method ${m} failed: ${JSON.stringify(envelope.error)}`);
    }
    return envelope.result;
  }, args);
}

async function waitForReady(): Promise<void> {
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', {
    timeout: 30000,
  });
}

test.beforeAll(async () => {
  app = await launchApp();
  page = await app.firstWindow();
});

test.afterAll(async () => {
  await app.close();
  rmSync(USER_DATA_DIR, { recursive: true, force: true });
});

test('the V2.2 shell renders and the bridge reaches ready', async () => {
  await waitForReady();
  await expect(page.getByTestId('sidebar')).toBeVisible();
  await expect(page.getByTestId('header')).toBeVisible();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByTestId('home')).toContainText('Your agents. Your workspace. Your rules.');
});

test('core host answers app.info through the full bridge', async () => {
  await expect(page.getByTestId('status')).toContainText('Chris Agent Studio v0.0.12');
  await expect(page.getByTestId('status')).toContainText('protocol 1');
});

test('the theme choice in Settings > Appearance persists through the core host and an app restart', async () => {
  await waitForReady();
  // Fresh profile: the default theme is light.
  expect(await page.evaluate(() => document.body.classList.contains('t-light'))).toBe(true);
  // R0-UX: the theme control left the header.
  expect(await page.getByTestId('theme-toggle').count()).toBe(0);

  // R0-UX.3: settings opens as a modal over the current screen.
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await page.getByTestId('theme-dark').click();
  await expect
    .poll(() => page.evaluate(() => document.body.classList.contains('t-dark')), { timeout: 10000 })
    .toBe(true);
  expect(await callViaBridge('settings.get', { key: 'theme' })).toEqual({ key: 'theme', value: 'dark' });
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);

  await app.close();
  app = await launchApp();
  page = await app.firstWindow();
  await waitForReady();

  expect(await page.evaluate(() => document.body.classList.contains('t-dark'))).toBe(true);
  expect(await callViaBridge('settings.get', { key: 'theme' })).toEqual({ key: 'theme', value: 'dark' });
  expect(existsSync(join(USER_DATA_DIR, 'studio.db'))).toBe(true);
});

test('the R0-UX shell keeps the mode selector in the sidebar with a header fallback when collapsed', async () => {
  await waitForReady();
  // Open sidebar at the default 1280x800: the compact selector lives in the sidebar.
  const sidebarSeg = page.getByTestId('sidebar').getByTestId('mode-seg');
  await expect(sidebarSeg).toBeVisible();
  await expect(page.getByTestId('header').getByTestId('mode-seg')).toHaveCount(0);

  // Collapse: the header takes over with the compact selector and the history
  // controls; the fold control stays on the rail (DESIGN-SYSTEM.md §13).
  await page.getByTestId('sb-toggle').click();
  await expect(page.getByTestId('header').getByTestId('mode-seg')).toBeVisible();
  await expect(sidebarSeg).toHaveCount(0);
  await expect(page.getByTestId('sb-toggle-header')).toHaveCount(0);
  await expect(page.getByTestId('sb-toggle')).toBeVisible();

  // Switching mode from the header persists through the core host.
  await page.getByTestId('mode-work').click();
  expect(await callViaBridge('settings.get', { key: 'mode' })).toEqual({ key: 'mode', value: 'work' });

  // Restore the shell for a tidy profile.
  await page.getByTestId('sb-toggle').click();
  await expect(sidebarSeg).toBeVisible();
  await page.getByTestId('mode-chat').click();
  expect(await callViaBridge('settings.get', { key: 'mode' })).toEqual({ key: 'mode', value: 'chat' });
});

test('R0-UX.2 appearance and sidebar preferences persist through the core host and an app restart', async () => {
  await waitForReady();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();

  // Zoom and code size are written through the settings bridge immediately.
  await page.getByTestId('zoom-select').selectOption('125');
  expect(await callViaBridge('settings.get', { key: 'zoom' })).toEqual({ key: 'zoom', value: 125 });
  await page.getByTestId('code-size-select').selectOption('16');
  expect(await callViaBridge('settings.get', { key: 'codeFontSize' })).toEqual({
    key: 'codeFontSize',
    value: 16,
  });

  // The modal blocks the sidebar behind it: close it before toggling.
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);

  // Collapse the sidebar: the manual preference persists (the automatic
  // narrow state never writes it).
  await page.getByTestId('sb-toggle').click();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'rail');
  expect(await callViaBridge('settings.get', { key: 'sidebarCollapsed' })).toEqual({
    key: 'sidebarCollapsed',
    value: true,
  });

  await app.close();
  app = await launchApp();
  page = await app.firstWindow();
  await waitForReady();

  // The restart reloads the persisted preferences and re-applies them.
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'rail');
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--code-size'))).toBe(
    '16px',
  );

  // The rail hides the profile controls, so expand before opening Settings.
  await page.getByTestId('sb-toggle').click();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'open');
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await expect(page.getByTestId('zoom-select')).toHaveValue('125');

  // Restore a tidy profile: documented defaults for zoom and code size.
  await page.getByTestId('zoom-select').selectOption('100');
  await page.getByTestId('code-size-select').selectOption('13');
  expect(await callViaBridge('settings.get', { key: 'zoom' })).toEqual({ key: 'zoom', value: 100 });
  expect(await callViaBridge('settings.get', { key: 'codeFontSize' })).toEqual({
    key: 'codeFontSize',
    value: 13,
  });
  expect(await callViaBridge('settings.get', { key: 'sidebarCollapsed' })).toEqual({
    key: 'sidebarCollapsed',
    value: false,
  });
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);
});

test('R0-UX.3: the settings modal opens from Chat, Work and Code, preserves the screen and restores focus', async () => {
  await waitForReady();

  // Chat (welcome): the home screen stays underneath, untouched.
  await expect(page.getByTestId('home')).toBeVisible();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await expect(page.getByTestId('home')).toBeVisible();

  // Escape closes and focus returns to the profile control that opened it.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')))
    .toBe('nav-settings');

  // Work: the mode and its welcome subtitle survive the modal round-trip.
  await page.getByTestId('mode-work').click();
  await expect(page.getByTestId('home')).toContainText('¿Qué trabajo dejamos en marcha?');
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await expect(page.getByTestId('home')).toContainText('¿Qué trabajo dejamos en marcha?');
  await page.getByTestId('settings-close').click();
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);
  await expect(page.getByTestId('home')).toContainText('¿Qué trabajo dejamos en marcha?');

  // Code: same behavior.
  await page.getByTestId('mode-code').click();
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-modal')).toHaveCount(0);
  await expect(page.getByTestId('home')).toContainText('¿Qué construimos hoy?');

  // Settings is not a navigation route: the "Más" menu lists no settings item
  // (the only access is the profile footer button, which opened the modal).
  await page.getByTestId('nav-more').click();
  expect(await page.locator('.nav [data-testid="nav-settings"]').count()).toBe(0);
  await page.getByTestId('nav-more').click();

  // Restore the tidy profile.
  await page.getByTestId('mode-chat').click();
});

test('R1 block 6: the layout stays valid and adaptive at the minimum window width (500 px)', async () => {
  await waitForReady();
  await page.setViewportSize({ width: 500, height: 700 });

  // The adaptive sidebar takes the narrow treatment (hidden, overlay on demand).
  await expect
    .poll(() => page.getByTestId('sidebar').getAttribute('data-state'), { timeout: 5000 })
    .toMatch(/hidden|over/);
  // No horizontal overflow in the shell.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  // The header fold control is reachable and opens the floating sidebar.
  await expect(page.getByTestId('sb-toggle-header')).toBeVisible();
  await page.getByTestId('sb-toggle-header').click();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'over');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'hidden');

  // A real conversation stays usable at the minimum width: composer visible,
  // message bubbles and composer bar without horizontal overflow. The narrow
  // sidebar is inert while hidden, so the overlay is reopened to pick the
  // thread; opening the conversation closes the overlay again.
  const created = (await callViaBridge('threads.create', {
    title: 'Ventana estrecha',
    mode: 'chat',
  })) as { thread: { id: string } };
  await page.getByTestId('sb-toggle-header').click();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'over');
  await page.getByTestId(`thread-${created.thread.id}`).click();
  await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'hidden');
  await expect(page.getByTestId('cmp-input')).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
  const chatOverflow = await page.evaluate(() => {
    const col = document.querySelector('.chat-col');
    return col === null ? -1 : col.scrollWidth - col.clientWidth;
  });
  expect(chatOverflow).toBeLessThanOrEqual(0);
  await callViaBridge('threads.delete', { threadId: created.thread.id });

  // Restore the default size for a tidy profile.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect
    .poll(() => page.getByTestId('sidebar').getAttribute('data-state'), { timeout: 5000 })
    .toMatch(/open|rail/);
});
