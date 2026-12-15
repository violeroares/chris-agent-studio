import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { captureReviewState } from './review-evidence.js';

test.setTimeout(90000);
test.describe.configure({ mode: 'serial' });

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const USER_DATA_DIR = mkdtempSync(join(tmpdir(), 'cas-e2e-panels-'));

let app: ElectronApplication;
let page: Page;

async function launchApp(): Promise<ElectronApplication> {
  return electron.launch({ args: [APP_ENTRY, `--user-data-dir=${USER_DATA_DIR}`] });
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
  await waitForReady();
});

test.afterAll(async () => {
  await app.close();
  rmSync(USER_DATA_DIR, { recursive: true, force: true });
});

test('the header exposes both panel toggles with their pressed state', async () => {
  const bp = page.getByTestId('bp-toggle');
  const rp = page.getByTestId('rp-toggle');
  await expect(bp).toBeVisible();
  await expect(rp).toBeVisible();
  await expect(bp).toHaveAttribute('aria-pressed', 'false');
  await expect(rp).toHaveAttribute('aria-pressed', 'false');
  await expect(bp).toHaveAttribute('aria-label', 'Panel inferior');
  await expect(rp).toHaveAttribute('aria-label', 'Panel contextual');
});

test('Ctrl+J opens the bottom panel with the six faithful tabs', async () => {
  await page.keyboard.press('Control+j');
  const panel = page.getByTestId('bp-panel');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('bp-toggle')).toHaveAttribute('aria-pressed', 'true');
  for (const id of ['terminal', 'jobs', 'logs', 'proc', 'tests', 'diag']) {
    await expect(page.getByTestId(`bp-tab-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId('bp-tab-terminal')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('bottom-panel-terminal')).toContainText(
    'No hay terminal conectada.',
  );
});

test('the bottom panel tabs switch the selection', async () => {
  await page.getByTestId('bp-tab-jobs').click();
  await expect(page.getByTestId('bp-tab-jobs')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('bp-tab-terminal')).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bp-panel')).toBeHidden();
});

test('Ctrl+Alt+B opens the context panel with its honest empty state', async () => {
  await page.keyboard.press('Control+Alt+b');
  await expect(page.getByTestId('rp-panel')).toBeVisible();
  await expect(page.getByTestId('rp-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('rp-panel')).toContainText('Contexto y uso');
  await expect(page.getByTestId('context-structure')).toContainText(
    'Abre una conversación para ver su contexto.',
  );
});

test('the context panel maximizes and restores', async () => {
  const max = page.getByTestId('rp-max-btn');
  await max.click();
  await expect(max).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.body')).toHaveClass(/rp-max/);
  await max.click();
  await expect(max).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.body')).not.toHaveClass(/rp-max/);
});

test('the context panel resizes by keyboard and closes', async () => {
  const resizer = page.getByTestId('rp-resizer');
  await resizer.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(resizer).toHaveAttribute('aria-valuenow', '436');
  await page.keyboard.press('ArrowRight');
  await expect(resizer).toHaveAttribute('aria-valuenow', '420');
  await page.getByTestId('rp-close-btn').click();
  await expect(page.getByTestId('rp-panel')).toBeHidden();
  await expect(page.getByTestId('rp-toggle')).toHaveAttribute('aria-pressed', 'false');
});

test('the bottom panel resizes by keyboard', async () => {
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bp-panel')).toBeVisible();
  const resizer = page.getByTestId('bp-resizer');
  await resizer.focus();
  await page.keyboard.press('ArrowUp');
  await expect(resizer).toHaveAttribute('aria-valuenow', '256');
  await page.keyboard.press('ArrowDown');
  await expect(resizer).toHaveAttribute('aria-valuenow', '240');
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bp-panel')).toBeHidden();
});

test('panel shortcuts stay inert while the search modal is open', async () => {
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('search-modal')).toBeVisible();
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('bp-panel')).toBeHidden();
  await page.keyboard.press('Control+Alt+b');
  await expect(page.getByTestId('rp-panel')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-modal')).toBeHidden();
});

test('the Code mode home shows the honest repository pill and the context panel switches to code tabs', async () => {
  // E1: Code is the second mode (Ctrl+2); Work is no longer a mode.
  await page.keyboard.press('Control+2');
  await expect(page.getByTestId('home-code-repos')).toBeVisible();
  await expect(page.getByTestId('home-code-repos')).toContainText('Sin repositorio conectado');
  await expect(page.getByTestId('home-code-repos').getByRole('button').first()).toBeDisabled();
  await page.keyboard.press('Control+Alt+b');
  await expect(page.getByTestId('rp-code-tab-files')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('code-panel-files')).toContainText(
    'No hay repositorio seleccionado.',
  );
  await page.getByTestId('rp-code-tab-git').click();
  await expect(page.getByTestId('rp-code-tab-git')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Alt+b');
  await expect(page.getByTestId('rp-panel')).toBeHidden();
  await page.keyboard.press('Control+1');
});
/** Resizes and waits for a rendered frame, which is when ResizeObserver reports the new size. */
async function resize(size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

test('B-36 auto-hides the integrated panel and keeps the draft and desired width', async () => {
  const panel = page.getByTestId('rp-panel');
  await resize({ width: 1440, height: 800 });
  await page.keyboard.press('Control+n');
  const input = page.getByTestId('cmp-input');
  await input.fill('Borrador de prueba B-36');
  await page.keyboard.press('Control+Alt+b');
  const resizer = page.getByTestId('rp-resizer');
  await expect(resizer).toBeVisible();
  await resizer.press('ArrowLeft');
  const chosen = await resizer.getAttribute('aria-valuenow');
  await captureReviewState(page, 'b36-integrado');
  await resize({ width: 650, height: 760 });
  await expect(panel).toBeHidden();
  await expect(input).toHaveValue('Borrador de prueba B-36');
  await captureReviewState(page, 'b36-oculto');
  await resize({ width: 1440, height: 800 });
  await expect(panel).toBeVisible();
  await expect(resizer).toHaveAttribute('aria-valuenow', chosen ?? '');
  await captureReviewState(page, 'b36-restaurado');
  await resize({ width: 650, height: 760 });
  await expect(panel).toBeHidden();
  await page.keyboard.press('Control+Alt+b');
  await expect(panel).toHaveClass(/fullscreen/);
  await expect(resizer).toBeHidden();
  await expect(page.getByTestId('rp-close-btn')).toBeFocused();
  await captureReviewState(page, 'b36-pantalla-completa');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(input).toHaveValue('Borrador de prueba B-36');
  await resize({ width: 1440, height: 800 });
  await expect(panel).toBeHidden();
});

for (const mode of [{ key: '1', name: 'chat' }, { key: '2', name: 'code' }]) {
  test('B-36 offers a full work area in ' + mode.name, async () => {
    await resize({ width: 1366, height: 800 });
    await page.keyboard.press('Control+' + mode.key);
    await page.keyboard.press('Control+Alt+b');
    const panel = page.getByTestId('rp-panel');
    await expect(panel).toBeVisible();
    await resize({ width: 500, height: 720 });
    await expect(panel).toBeHidden();
    await page.keyboard.press('Control+Alt+b');
    await expect(panel).toHaveClass(/fullscreen/);
    await expect.poll(() => panel.evaluate((element) => {
      const parent = element.closest('.body');
      return parent ? Math.abs(element.getBoundingClientRect().width - parent.getBoundingClientRect().width) : Infinity;
    })).toBeLessThan(1);
    const close = page.getByTestId('rp-close-btn');
    await expect(close).toBeInViewport({ ratio: 1 });
    await captureReviewState(page, 'b36-' + mode.name + '-compacto');
    await close.click();
    await expect(panel).toBeHidden();
    await resize({ width: 1366, height: 800 });
    await expect(panel).toBeHidden();
  });
}
