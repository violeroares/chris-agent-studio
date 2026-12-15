import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electron, chromium, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const root = join(__dirname, '..');
const entry = join(root, 'apps', 'desktop', 'out', 'main', 'index.js');
const captureRun = process.env['CAS_CAPTURE_RUN'] ?? 'final';
if (!/^[a-z0-9-]+$/.test(captureRun)) throw new Error('Invalid capture run name');
const evidence = join(root, 'docs', 'desarrollo', 'evidencias', 'R1-UX1-B-CLAUDE-FINAL', captureRun);
const prototype = pathToFileURL(join(root, 'docs', 'diseno', 'prototipos', 'claude-v2.4.html')).href;

const primary = ['projects', 'artifacts', 'agents', 'tasks'] as const;
const secondary = ['plugins', 'skills', 'engines', 'memory', 'approvals', 'tools', 'usage', 'activity'] as const;
type ProjectedRoute = (typeof primary)[number] | (typeof secondary)[number];

async function openRoute(page: Page, route: ProjectedRoute, keyboard = false) {
  async function activate(id: string) {
    const button = page.getByTestId(id);
    if (keyboard) {
      await button.focus();
      await page.keyboard.press('Enter');
    } else {
      await button.click();
    }
  }
  if ((primary as readonly string[]).includes(route)) {
    await activate(`nav-${route}`);
  } else {
    await activate('nav-more');
    await activate(`menu-item-more-${route}`);
  }
  await expect(page.getByTestId(`projected-page-${route}`)).toBeVisible();
}

async function launch(capture = false): Promise<{ app: ElectronApplication; profile: string; page: Page }> {
  const profile = mkdtempSync(join(tmpdir(), 'cas-e2e-projected-'));
  try {
    const args = [entry, `--user-data-dir=${profile}`];
    if (capture) args.push('--force-device-scale-factor=1');
    const app = await electron.launch({ args });
    const page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready');
    return { app, profile, page };
  } catch (cause) {
    rmSync(profile, { recursive: true, force: true });
    throw cause;
  }
}

test('projected navigation, mode controls, menu geometry and focus work through the app shell', async () => {
  const { app, profile, page } = await launch();
  try {
    for (const route of [...primary, ...secondary]) await openRoute(page, route);

    await page.keyboard.press('Control+n');
    // E1: Ctrl+2 is Code now; the Work home context no longer exists.
    await page.keyboard.press('Control+2');
    await expect(page.getByTestId('home').getByTestId('home-code-repos')).toBeVisible();
    await expect(page.getByTestId('home-code-repos').getByRole('button')).toHaveCount(2);

    await page.getByTestId('nav-more').click();
    const menu = page.getByTestId('menu-pop');
    const menuFits = await menu.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const readable = [...element.querySelectorAll('.mi .lbl, .mi .r')].every((item) => item.scrollWidth <= item.clientWidth + 1);
      return readable && box.left >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
    });
    expect(menuFits).toBe(true);
    const first = menu.getByRole('menuitem').first();
    await expect(first).toBeFocused();
    expect(await first.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(() => getComputedStyle(document.activeElement ?? document.body).outlineStyle)).toBe('solid');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('nav-more')).toBeFocused();

    await page.keyboard.press('Control+,');
    const dialog = page.getByTestId('settings-modal');
    const appearanceHeight = await dialog.evaluate((element) => element.clientHeight);
    await expect(dialog.getByRole('tab')).toHaveCount(17);
    await page.getByTestId('set-cat-providers').click();
    expect(await dialog.evaluate((element) => element.clientHeight)).toBe(appearanceHeight);
    expect(await dialog.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('every projected view and tab fits from 1920 to 500 px, zoom 90–150, both languages and themes', async () => {
  test.setTimeout(240_000);
  const { app, profile, page } = await launch();
  const overflows: string[] = [];
  try {
    const sizes = [
      { width: 1920, height: 1000, zoom: 100, lang: 'es', theme: 'light' },
      { width: 1366, height: 860, zoom: 125, lang: 'en', theme: 'dark' },
      { width: 1024, height: 760, zoom: 150, lang: 'es', theme: 'dark' },
      { width: 760, height: 760, zoom: 90, lang: 'en', theme: 'light' },
      { width: 500, height: 700, zoom: 100, lang: 'es', theme: 'light' },
    ] as const;
    for (const size of sizes) {
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.webContents.setZoomFactor(1);
        win?.setContentSize(1366, 860);
      });
      await page.keyboard.press('Control+,');
      await page.getByTestId('set-cat-appearance').click();
      await page.getByTestId(`theme-${size.theme}`).click();
      await page.getByTestId('set-cat-lang').click();
      await page.getByRole('combobox', { name: /idioma de la interfaz|interface language/i }).selectOption(size.lang);
      await page.getByTestId('settings-close').click();
      for (const route of [...primary, ...secondary]) {
        // Navigate at a comfortable size, then apply the size under test.
        await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          win?.webContents.setZoomFactor(1);
          win?.setContentSize(1366, 860);
        });
        await openRoute(page, route);
        await app.evaluate(({ BrowserWindow }, view) => {
          const win = BrowserWindow.getAllWindows()[0];
          win?.setContentSize(view.width, view.height);
          win?.webContents.setZoomFactor(view.zoom / 100);
        }, size);
        const tabs = page.getByTestId(`projected-page-${route}`).getByRole('tab');
        const count = await tabs.count();
        for (let index = 0; index < Math.max(count, 1); index += 1) {
          if (count > 0) await tabs.nth(index).evaluate((element: HTMLElement) => element.click());
          // Let the sidebar and the container queries react to the new size.
          await page.evaluate(
            () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
          );
          await expect.poll(() => page.evaluate(() => document.getAnimations()
            .filter((animation) => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity).length)).toBe(0);
          const excess = await page.evaluate(() => {
            const main = document.querySelector('[data-testid="main"]');
            return main === null ? 0 : main.scrollWidth - main.clientWidth;
          });
          if (excess > 1) overflows.push(`${route}#${index} ${size.width}px z${size.zoom} ${size.lang}: +${excess}px`);
        }
      }
    }
    expect(overflows).toEqual([]);
  } finally {
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('capture comparable V2.4 projected and app views', async () => {
  test.skip(process.env['CAS_CAPTURE_V24'] !== '1', 'Set CAS_CAPTURE_V24=1 to generate the visual evidence');
  test.setTimeout(300_000);
  const { app, profile, page } = await launch(true);
  const cdp = await page.context().newCDPSession(page);
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    page.setDefaultTimeout(6000);
    const tabs = [
      ['agents', 'agTab', ['agents', 'teams', 'run']],
      ['tasks', 'taskTab', ['mine', 'tpl', 'hist']],
      ['plugins', 'plugTab', ['active', 'avail', 'mcp', 'plugins', 'skills', 'hooks', 'ext']],
      ['engines', 'engTab', ['local', 'cloud', 'models', 'res', 'diag']],
      ['memory', 'memTab', ['ctx', 'mem', 'dec', 'comp']],
      ['approvals', 'secTab', ['pend', 'rules', 'matrix', 'hist']],
      ['usage', 'usageBy', ['agent', 'proj', 'conv', 'model']],
    ] as const;
    const cases = [
      { name: 'chat', action: 'home', width: 1920, height: 920, zoom: 100, theme: 'light', lang: 'es' },
      { name: 'work', action: 'work', width: 1366, height: 860, zoom: 100, theme: 'dark', lang: 'es' },
      { name: 'code', action: 'code', width: 1280, height: 820, zoom: 100, theme: 'light', lang: 'en' },
      { name: 'code-panels', action: 'code-panels', width: 1600, height: 900, zoom: 100, theme: 'dark', lang: 'es' },
      { name: 'work-max', action: 'work-max', width: 1280, height: 800, zoom: 100, theme: 'auto', lang: 'en' },
      { name: 'configuration', action: 'settings', width: 1024, height: 800, zoom: 125, theme: 'dark', lang: 'es' },
      { name: 'search', action: 'search', width: 650, height: 800, zoom: 90, theme: 'light', lang: 'en' },
      { name: 'more', action: 'more', width: 500, height: 760, zoom: 150, theme: 'dark', lang: 'es' },
      ...['appearance', 'providers', 'general', 'tray', 'lang', 'engines', 'agents', 'context',
        'tools', 'security', 'notifications', 'storage', 'data', 'keys', 'updates', 'diagnostics'].map((category) => ({
        name: `settings-${category}`, action: 'settings' as const, category,
        width: 1366, height: 900, zoom: 100, theme: 'light', lang: 'es',
      })),
      ...[...primary, ...secondary].map((route) => ({
        name: route, action: route, width: 1366, height: 900, zoom: 100, theme: 'light', lang: 'es',
      })),
      ...tabs.flatMap(([route, tabAction, values]) => values.map((tabValue, tabIndex) => ({
        name: route + '-' + tabValue, action: route, tabAction, tabValue, tabIndex,
        width: 1366, height: 900, zoom: 100, theme: 'light', lang: 'es',
      }))),
    ] as const;
    mkdirSync(evidence, { recursive: true });
    const manifest: object[] = [];

    for (const item of cases) {
      console.log('[captura V2.4]', item.name);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+n');
      await page.keyboard.press('Control+1');
      if (await page.getByTestId('rp-toggle').getAttribute('aria-pressed') === 'true') await page.keyboard.press('Control+Alt+b');
      if (await page.getByTestId('bp-toggle').getAttribute('aria-pressed') === 'true') await page.keyboard.press('Control+j');
      await page.keyboard.press('Control+,');
      const categorySelector = page.getByTestId('settings-category-select');
      if (await categorySelector.isVisible()) await categorySelector.selectOption('appearance');
      else await page.getByTestId('set-cat-appearance').click();
      await page.getByTestId(`theme-${item.theme}`).click();
      if (await categorySelector.isVisible()) await categorySelector.selectOption('lang');
      else await page.getByTestId('set-cat-lang').click();
      await page.getByRole('combobox', { name: /idioma de la interfaz|interface language/i }).selectOption(item.lang);
      await page.getByTestId('settings-close').focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('settings-modal')).toBeHidden();
      await app.evaluate(({ BrowserWindow }, view) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.setContentSize(view.width, view.height);
        win?.webContents.setZoomFactor(view.zoom / 100);
      }, item);
      await page.waitForFunction((lang) => document.documentElement.lang === lang, item.lang);
      if (item.action === 'work' || item.action === 'work-max') await page.keyboard.press('Control+2');
      else if (item.action === 'code' || item.action === 'code-panels') await page.keyboard.press('Control+3');
      else if (item.action === 'settings') {
        await page.keyboard.press('Control+,');
        if ('category' in item) await page.getByTestId(`set-cat-${item.category}`).click();
      }
      else if (item.action === 'search') await page.keyboard.press('Control+k');
      else if (item.action === 'more') {
        if (await page.getByTestId('sidebar').getAttribute('data-state') === 'hidden') await page.getByTestId('sb-toggle-header').click();
        await page.getByTestId('nav-more').click();
      } else if (item.action !== 'home') {
        await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'open');
        await openRoute(page, item.action, true);
      }
      if ('tabIndex' in item) {
        const view = page.getByTestId('projected-page-' + item.action);
        const tab = view.getByRole('tab').nth(item.tabIndex);
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
      }
      if (item.action === 'code-panels' || item.action === 'work-max') {
        await page.keyboard.press('Control+Alt+b');
        await page.keyboard.press('Control+j');
        if (item.action === 'work-max') await page.getByTestId('bp-max-btn').click();
      }
      await page.evaluate(async () => {
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        const finite = document.getAnimations().filter(animation => animation.effect?.getComputedTiming().endTime !== Infinity);
        await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
      });
      const screenshot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      writeFileSync(join(evidence, `${item.name}-app.png`), Buffer.from(screenshot.data, 'base64'));

      const reference = await browser.newPage({ viewport: { width: item.width, height: item.height } });
      await reference.addInitScript(({ action, theme, lang, zoom }) => {
        localStorage.setItem('cas.r1View_v24', 'false');
        localStorage.setItem('cas.theme', JSON.stringify(theme));
        localStorage.setItem('cas.lang', JSON.stringify(lang));
        localStorage.setItem('cas.ap', JSON.stringify({ zoom }));
        localStorage.setItem('cas.mode', JSON.stringify(action.startsWith('work') ? 'work' : action.startsWith('code') ? 'code' : 'chat'));
      }, item);
      await reference.goto(prototype);
      await expect(reference.locator('#app')).toBeVisible();
      await expect(reference.locator('.r1-badge')).toHaveCount(0);
      if (item.action === 'settings') {
        await reference.keyboard.press('Control+,');
        if ('category' in item) {
          const legacy = item.category === 'notifications' ? 'notif' : item.category === 'diagnostics' ? 'diag' : item.category;
          await reference.locator(`#setNav [data-v="${legacy}"]`).dispatchEvent('click', {}, { timeout: 3000 });
        }
      }
      else if (item.action === 'search') await reference.keyboard.press('Control+k');
      else if (item.action === 'more') {
        if (await reference.locator('#sb').evaluate((side) => side.hasAttribute('inert'))) {
          await reference.locator('[data-act="toggleSb"]').filter({ visible: true }).first().dispatchEvent('click', {}, { timeout: 3000 });
        }
        await reference.locator('[data-act="moreMenu"]').first().dispatchEvent('click', {}, { timeout: 3000 });
      } else if (item.action === 'code-panels' || item.action === 'work-max') {
        await reference.keyboard.press('Control+Alt+b');
        await reference.keyboard.press('Control+j');
        if (item.action === 'work-max') await reference.locator('[data-act="bpMax"]').first().dispatchEvent('click', {}, { timeout: 3000 });
      } else if (item.action === 'tools') {
        await reference.keyboard.press('Control+,');
        await reference.locator('#setNav [data-v="tools"]').dispatchEvent('click', {}, { timeout: 3000 });
      } else if (item.action === 'activity') {
        await reference.keyboard.press('Control+j');
        await reference.locator('[data-act="bpTab"][data-v="jobs"]').dispatchEvent('click', {}, { timeout: 3000 });
      } else if (item.action !== 'home' && item.action !== 'work' && item.action !== 'code') {
        const target = item.action === 'approvals' ? 'security' : item.action;
        let link = reference.locator(`#sb [data-act="go"][data-v="${target}"]`);
        if (!(await link.first().isVisible())) {
          await reference.locator('[data-act="moreMenu"]').first().click();
          link = reference.locator(`.pop [data-act="go"][data-v="${target}"]`);
        }
        await link.first().dispatchEvent('click', {}, { timeout: 3000 });
      }
      if (item.action === 'more') await expect(reference.locator('.pop')).toBeVisible();
      if ('tabIndex' in item) {
        const tab = reference.getByRole('tab').and(
          reference.locator('[data-act="' + item.tabAction + '"][data-v="' + item.tabValue + '"]'),
        );
        await tab.dispatchEvent('click', {}, { timeout: 3000 });
        await expect(tab).toHaveAttribute('aria-selected', 'true');
      }
      await reference.screenshot({ path: join(evidence, `${item.name}-v24.png`), animations: 'disabled' });
      await reference.close();
      const actual = await page.evaluate(() => ({
        width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio,
        sidebar: document.querySelector('[data-testid="sidebar"]')?.getAttribute('data-state'),
        contextOpen: document.querySelector('[data-testid="rp-panel"]')?.hasAttribute('hidden') === false,
        bottomOpen: document.querySelector('[data-testid="bp-panel"]')?.hasAttribute('hidden') === false,
        contextMaximized: document.querySelector('.rp-max') !== null,
        bottomMaximized: document.querySelector('.bp-max') !== null,
      }));
      manifest.push({ ...item, actual });
      writeFileSync(join(evidence, 'capturas.json'), JSON.stringify(manifest, null, 2) + '\n');
    }
  } finally {
    await browser.close();
    await app.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
