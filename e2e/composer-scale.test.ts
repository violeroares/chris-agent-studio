import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { type Page, _electron as electron, expect, test } from '@playwright/test';

/**
 * Composer scale validation (DESIGN-SYSTEM.md §20.1): the five visual states
 * of the composer at 100 % zoom on an isolated profile, with the computed
 * dimensions checked in the page. Opt in: CAS_SHOTS=<folder> to also write
 * the screenshots of the five states in both themes.
 */
const OUT = process.env['CAS_SHOTS'] ?? '';
const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');

interface ResponseLike {
  kind: string;
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: unknown;
}

async function call<T = unknown>(page: Page, method: string, params: unknown, timeoutMs = 15_000): Promise<T> {
  const args: [string, unknown, number] = [method, params, timeoutMs];
  return page.evaluate(async ([m, p, limit]) => {
    const bridge = (window as unknown as {
      casBridge: { connect(): Promise<void>; send(data: unknown): void; onMessage(handler: (data: unknown) => void): () => void };
    }).casBridge;
    await bridge.connect();
    const id = `e2e-${m}-${Date.now()}-${Math.random()}`;
    const envelope = await new Promise<ResponseLike>((resolve, reject) => {
      let off: (() => void) | null = null;
      const timer = setTimeout(() => {
        off?.();
        reject(new Error(`timed out waiting for ${m}`));
      }, limit);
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
    if (envelope.ok !== true) throw new Error(`method ${m} failed: ${JSON.stringify(envelope.error)}`);
    return envelope.result;
  }, args) as Promise<T>;
}

/** A minimal OpenAI-compatible server: lists one model and answers slowly. */
function startFake(): Promise<{ baseUrl: string; release(): void; close(): Promise<void> }> {
  let pending: (() => void) | null = null;
  const server: Server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && pathname.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'slow-model', object: 'model' }] }));
      return;
    }
    if (req.method === 'POST' && pathname.endsWith('/chat/completions')) {
      // Held until the test releases it: enough time to observe the stop state.
      pending = () => {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Listo.' }, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        pending = null;
      };
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${String(port)}/v1`,
        release: () => pending?.(),
        close: () => new Promise((done) => { pending?.(); server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

/** The computed measure of a composer control, in CSS pixels. */
async function measure(page: Page, selector: string): Promise<{ width: number; height: number; fontSize: string; strokeWidth: string; borderRadius: string; background: string; color: string; visibility: string }> {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (element === null) throw new Error(`missing element: ${sel}`);
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      fontSize: style.fontSize,
      strokeWidth: style.strokeWidth,
      borderRadius: style.borderRadius,
      background: style.backgroundColor,
      color: style.color,
      visibility: style.visibility,
    };
  }, selector);
}

test('composer scale and the five states (Claude parity)', async () => {
  test.setTimeout(180_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cas-cmp-')));
  const fake = await startFake();
  const app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${join(root, 'profile')}`, '--force-device-scale-factor=1'] });
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
    const page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Prueba', location: 'local', baseUrl: fake.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    // A known window, so the context ring has something to show.
    await call(page, 'models.setParameters', {
      providerId: provider.id, modelId: 'slow-model',
      contextWindow: 32_768, maxOutputTokens: null, temperature: null, topP: null, keepAliveSeconds: null, reasoningEffort: null,
    });
    await call(page, 'projects.create', { name: 'Chris Agent Studio' });
    await call(page, 'agents.create', { name: 'CAS Developer', instructions: '' });
    if (OUT !== '') {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(OUT, { recursive: true });
    }
    const shot = async (name: string): Promise<void> => {
      if (OUT === '') return;
      await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' });
    };

    await call(page, 'settings.set', { key: 'theme', value: 'light' });
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });

    // 1. Welcome composer, without text: up arrow visible, disabled, no solid fill.
    await page.getByTestId('cmp-model').click();
    await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
    for (const [pill, name] of [['Proyecto', 'Chris Agent Studio'], ['Agente', 'CAS Developer']] as const) {
      await page.getByTitle(pill, { exact: true }).click();
      await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name })).first().click();
    }
    const welcomeEmpty = page.getByTestId('cmp-send');
    await expect(welcomeEmpty).toHaveAttribute('data-icon-kind', 'up');
    await expect(welcomeEmpty).toHaveAttribute('disabled', '');
    await expect(welcomeEmpty.locator('svg[data-icon="up"]')).toBeVisible();
    const emptyMeasure = await measure(page, '[data-testid="cmp-send"]');
    expect(emptyMeasure.width).toBe(28);
    expect(emptyMeasure.height).toBe(28);
    expect(emptyMeasure.borderRadius).toBe('8px');
    expect(emptyMeasure.visibility).toBe('visible');
    const emptyBg = await welcomeEmpty.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(emptyBg).toBe('rgba(0, 0, 0, 0)');
    await shot('cmp-1-bienvenida-sin-texto');

    // 2. Welcome composer, with text: same up arrow, solid ready button.
    await page.getByTestId('cmp-input').fill('hola');
    await expect(page.getByTestId('cmp-send')).toHaveClass(/ready/);
    // Let the background transition finish before measuring the computed color.
    await page.waitForTimeout(300);
    const readyMeasure = await measure(page, '[data-testid="cmp-send"].ready');
    expect(readyMeasure.width).toBe(28);
    expect(readyMeasure.height).toBe(28);
    expect(readyMeasure.borderRadius).toBe('8px');
    // Solid ready surface: the computed background is the accent, not transparent.
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--acc').trim());
    const [r, g, b] = [1, 3, 5].map((start) => parseInt(accent.slice(start, start + 2), 16));
    expect(readyMeasure.background).toBe(`rgb(${String(r)}, ${String(g)}, ${String(b)})`);
    // The mic sits immediately left of the send button.
    const micBox = await page.getByTestId('cmp-mic').boundingBox();
    const sendBox = await welcomeEmpty.boundingBox();
    expect(micBox).not.toBeNull();
    expect(sendBox).not.toBeNull();
    expect(micBox!.x + micBox!.width).toBeLessThanOrEqual(sendBox!.x + 1);
    await shot('cmp-2-bienvenida-con-texto');
    await page.getByTestId('cmp-input').fill('');

    // Typed and placeholder text: 15 px; selector pills: 14 px.
    const inputMeasure = await measure(page, '[data-testid="cmp-input"]');
    expect(inputMeasure.fontSize).toBe('15px');
    const pillMeasure = await measure(page, '[data-testid="cmp-model"]');
    expect(pillMeasure.fontSize).toBe('14px');
    // The selectors sit under the box, the model at the far end.
    const boxRect = (await page.getByTestId('chat-composer').boundingBox())!;
    const modelRect = (await page.getByTestId('cmp-model').boundingBox())!;
    expect(modelRect.y).toBeGreaterThan(boxRect.y + boxRect.height - 1);
    // What is drawn, not only the box around it: each glyph measures what the reference does.
    const drawn = (selector: string): Promise<number> =>
      page.locator(selector).first().evaluate((svg) => {
        const boxes = [...svg.children].map((child) => child.getBoundingClientRect());
        const left = Math.min(...boxes.map((b) => b.left));
        const right = Math.max(...boxes.map((b) => b.right));
        const top = Math.min(...boxes.map((b) => b.top));
        const bottom = Math.max(...boxes.map((b) => b.bottom));
        return Math.max(right - left, bottom - top);
      });
    for (const [selector, min] of [['[data-testid="cmp-add"] svg', 12], ['[data-testid="cmp-mic"] svg', 14.5], ['[data-testid="cmp-model"] svg', 12.5], ['[data-testid="cmp-model"] svg.xs', 8]] as const) {
      expect(await drawn(selector), selector).toBeGreaterThanOrEqual(min);
    }

    // 3. Conversation composer: send once to create the conversation; while
    // the first run streams, the stop state can be observed (state 5).
    await page.getByTestId('cmp-input').fill('hola');
    await page.getByTestId('cmp-send').click();
    await expect(page.getByTestId('chat-composer')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('chat-scroll')).toBeVisible();
    // 5. During a run: the bare 12 px stop square on its 28 × 28 surface.
    await expect(page.getByTestId('cmp-stop')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('cmp-send')).toHaveCount(0);
    const stopMeasure = await measure(page, '[data-testid="cmp-stop"]');
    expect(stopMeasure.width).toBe(28);
    expect(stopMeasure.height).toBe(28);
    const square = await page.locator('[data-testid="cmp-stop"] svg rect').evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { width: rect.width, height: rect.height, rx: getComputedStyle(element).rx };
    });
    expect(square.width).toBeCloseTo(12, 0);
    expect(square.height).toBeCloseTo(12, 0);
    await shot('cmp-5-detencion');
    // The mic stays immediately left of the stop control.
    const stopMic = await page.getByTestId('cmp-mic').boundingBox();
    const stopBox = await page.getByTestId('cmp-stop').boundingBox();
    expect(stopMic).not.toBeNull();
    expect(stopBox).not.toBeNull();
    expect(stopMic!.x + stopMic!.width).toBeLessThanOrEqual(stopBox!.x + 1);

    // Let the answer finish, then observe the idle states of the conversation.
    fake.release();
    await expect(page.getByTestId('cmp-stop')).toHaveCount(0, { timeout: 15_000 });

    // 3'. Conversation composer, without text: return arrow visible, disabled.
    await expect(page.getByTestId('cmp-send')).toHaveAttribute('data-icon-kind', 'return', { timeout: 15_000 });
    await expect(page.getByTestId('cmp-send')).toHaveAttribute('disabled', '');
    await expect(page.getByTestId('cmp-send').locator('svg[data-icon="return"]')).toBeVisible();
    const threadEmpty = await measure(page, '[data-testid="cmp-send"]');
    expect(threadEmpty.width).toBe(28);
    expect(threadEmpty.visibility).toBe('visible');
    await expect(page.getByTestId('context-ring')).toBeVisible();
    await page.getByTestId('context-ring').click();
    await expect(page.getByTestId('context-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await shot('cmp-3-conversacion-sin-texto');

    // 4. Conversation composer, with text: solid ready button, same arrow.
    await page.getByTestId('cmp-input').fill('hola de nuevo');
    await expect(page.getByTestId('cmp-send')).toHaveClass(/ready/);
    const threadReady = await measure(page, '[data-testid="cmp-send"].ready');
    expect(threadReady.width).toBe(28);
    expect(threadReady.borderRadius).toBe('8px');
    await shot('cmp-4-conversacion-con-texto');

    // Switch to the dark theme: the same states keep their scale and contrast.
    await call(page, 'settings.set', { key: 'theme', value: 'dark' });
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await page.getByTestId('cmp-input').fill('hola');
    await expect(page.getByTestId('cmp-send')).toHaveClass(/ready/, { timeout: 15_000 });
    await shot('cmp-6-oscuro-con-texto');
    const darkReady = await measure(page, '[data-testid="cmp-send"].ready');
    expect(darkReady.width).toBe(28);
    expect(darkReady.borderRadius).toBe('8px');
  } finally {
    await app.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  }
});