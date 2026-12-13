import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { allowConfirmations } from './confirmations';

/**
 * The conversation has one vertical scroll: the messages. The composer stays at the bottom edge,
 * whatever the conversation holds (plans, tool groups, approvals) and whichever panels are open.
 * Temporary profile and folder only.
 */

test.setTimeout(180_000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cas-e2e-layout-')));
const WORK = join(ROOT, 'work');
mkdirSync(WORK, { recursive: true });
writeFileSync(join(WORK, 'notas.txt'), 'una linea\n'.repeat(200));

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

/** Plans and reads first, then a long answer; "despacio" leaves the run going. */
function startFake(): Promise<{ baseUrl: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'tool-model', object: 'model' }] }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages: { role: string; content: string | null }[]; tools?: unknown[] };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const frame = (delta: unknown, finish: string | null) =>
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const lastUser = body.messages.map((message) => message.role).lastIndexOf('user');
      const user = body.messages[lastUser]?.content ?? '';
      const done = body.messages.slice(lastUser + 1).filter((message) => message.role === 'tool').length;
      const tools = body.tools === undefined ? [] : [
        ['plan__create', { replaces: 0, title: 'Plan de trabajo', tasks: Array.from({ length: 6 }, (_, i) => ({ title: `Paso ${i + 1} del trabajo` })) }],
        ['fs__read_file', { path: 'notas.txt' }],
        ['fs__list', { path: '.' }],
      ];
      const next = tools[done] as [string, unknown] | undefined;
      const text = Array.from({ length: 30 }, (_, i) => `Párrafo ${i + 1} de la respuesta, con texto suficiente para ocupar una línea entera.`).join('\n\n');
      if (next !== undefined) {
        frame({ tool_calls: [{ index: 0, id: `call_${lastUser}_${done}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }, null);
        frame({}, 'tool_calls');
      } else if (user.includes('despacio')) {
        frame({ content: text }, null);
        return; // never ends: the run stays active
      } else {
        frame({ content: text }, null);
        frame({}, 'stop');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

/** What can scroll vertically around the composer, and where the composer really is. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const scrolls = (element: Element) =>
      element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY);
    const main = document.querySelector('main')!;
    const dock = document.querySelector('.composer-dock')!;
    const chatScroll = document.querySelector('[data-testid="chat-scroll"]')!;
    const around: string[] = [];
    for (let element = chatScroll.parentElement; element !== null; element = element.parentElement) {
      if (scrolls(element)) around.push(element.className || element.tagName);
    }
    return {
      around,
      mainOverflow: main.scrollHeight - main.clientHeight,
      mainScrollTop: main.scrollTop,
      pageOverflow: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      gap: Math.round(main.getBoundingClientRect().bottom - dock.getBoundingClientRect().bottom) || 0,
      composerInsideScroll: chatScroll.contains(dock),
      messagesScroll: chatScroll.scrollHeight > chatScroll.clientHeight,
    };
  });

const anchored = { around: [], mainOverflow: 0, mainScrollTop: 0, pageOverflow: 0, gap: 0, composerInsideScroll: false };

test.describe.configure({ mode: 'serial' });

test.describe('conversation layout (isolated profile)', () => {
  let app: ElectronApplication;
  let page: Page;
  let fake: Awaited<ReturnType<typeof startFake>>;
  let threadId = '';

  test.beforeAll(async () => {
    fake = await startFake();
    app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${join(ROOT, 'profile')}`] });
    allowConfirmations(app);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, WORK);
    page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Fake', location: 'local', baseUrl: fake.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    await call(page, 'models.setToolCalling', { providerId: provider.id, modelId: 'tool-model', enabled: true });
    const { project } = await call<{ project: { id: string } }>(page, 'projects.create', { name: 'Taller' });
    const { path } = await call<{ path: string }>(page, 'projects.pickFolder', {}, 30_000);
    await call(page, 'projects.addFolder', { projectId: project.id, path }, 30_000);
    threadId = (await call<{ thread: { id: string } }>(page, 'threads.create', { projectId: project.id, title: 'Disposición' })).thread.id;
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await page.getByTestId(`thread-${threadId}`).click();
    await page.getByTestId('cmp-model').click();
    await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
  });

  test.afterAll(async () => {
    const child = app.process();
    await app.close();
    if (child.exitCode === null) await new Promise((resolve) => child.once('exit', resolve));
    await fake.close();
    rmSync(ROOT, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  });

  const send = async (text: string) => {
    await page.getByTestId('cmp-input').fill(text);
    await page.getByTestId('cmp-send').click();
  };
  const finished = async (answers: number) =>
    expect(page.locator('.msg-assistant').filter({ hasText: 'Párrafo 30' })).toHaveCount(answers, { timeout: 30_000 });

  test('a long conversation with plans and tools keeps one scroll and the composer at the bottom', async () => {
    expect(await layout(page)).toMatchObject(anchored);
    for (let i = 1; i <= 4; i += 1) {
      await send(`trabaja ${i}`);
      await finished(i);
      expect(await layout(page), `after answer ${i}`).toMatchObject(anchored);
    }
    expect((await layout(page)).messagesScroll).toBe(true);
    // Every collapsed group and plan opened.
    await page.locator('[data-testid="chat-scroll"] details > summary').evaluateAll((summaries) => summaries.forEach((s) => ((s.parentElement as HTMLDetailsElement).open = true)));
    expect(await layout(page), 'expanded').toMatchObject(anchored);
  });

  test('the end button reaches the real end, and manual scrolling is respected', async () => {
    const scroller = page.getByTestId('chat-scroll');
    await scroller.evaluate((element) => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
    await page.getByTestId('chat-to-bottom').click();
    await expect.poll(() => scroller.evaluate((element) => Math.round(element.scrollHeight - element.scrollTop - element.clientHeight))).toBeLessThanOrEqual(1);
    expect(await layout(page)).toMatchObject(anchored);
  });

  test('a pending approval and the dock stay inside a small window', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1000, 560));
    await call(page, 'permissions.setSettings', { scope: 'global', layer: { rules: { ask: ['Read'] } } });
    await send('trabaja con permiso');
    const card = page.locator('[data-testid^="approval-apr_"]');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => layout(page)).toMatchObject(anchored);
    await expect(page.getByTestId('cmp-input')).toBeInViewport();
    await card.getByTestId('approval-allow-once').click();
    // Listing the folder is a read as well: it asks too.
    await expect(card).toBeVisible();
    await card.getByTestId('approval-allow-once').click();
    await finished(5);
    await call(page, 'permissions.setSettings', { scope: 'global', layer: {} }).catch(() => undefined);
    await expect.poll(() => layout(page)).toMatchObject(anchored);
  });

  test('both themes, panels open and closed, smaller windows, and a run under way', async () => {
    await send('sigue despacio');
    await expect(page.getByTestId('cmp-stop')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('cmp-input').fill('mensaje en cola');
    await page.getByTestId('cmp-input').press('Enter');
    for (const theme of ['light', 'dark'] as const) {
      await page.keyboard.press('Control+,');
      await page.getByTestId('set-cat-appearance').click();
      await page.getByTestId(`theme-${theme}`).click();
      await page.getByTestId('settings-close').click();
      for (const [width, height] of [[1360, 860], [1000, 620]] as const) {
        await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size[0]!, size[1]!), [width, height]);
        for (const panel of ['closed', 'open']) {
          if (panel === 'open') await page.getByTestId('rp-toggle').click();
          await expect.poll(() => layout(page), { message: `${theme} ${width}x${height} panel ${panel}` }).toMatchObject(anchored);
          if (process.env['CAS_CAPTURE_LAYOUT'] === '1') {
            await page.screenshot({ path: join(__dirname, '..', 'docs', 'desarrollo', 'capturas-layout-0.0.8', `${theme}-${width}-${panel}.png`) });
          }
          if (panel === 'open') await page.getByTestId('rp-toggle').click();
        }
      }
    }
    await page.getByTestId('cmp-stop').click();
    await expect.poll(() => layout(page), { message: 'stopped' }).toMatchObject(anchored);
  });
});
