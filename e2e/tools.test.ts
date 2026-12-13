import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { allowConfirmations } from './confirmations';

/**
 * R3 E2E: an own agent asks for tools through a fake OpenAI-compatible server;
 * the permission request, the execution, the audit trail, the restore point
 * and the denials are exercised through the real UI on a temporary profile
 * and a temporary folder (never the installed profile, never real files).
 */

test.setTimeout(180_000);

/** Opt-in evidence (CAS_CAPTURE_R3=1): screenshots of the R3 screens in docs/desarrollo/capturas-r3. */
async function capture(page: Page, name: string): Promise<void> {
  if (process.env['CAS_CAPTURE_R3'] !== '1') return;
  const folder = join(__dirname, '..', 'docs', 'desarrollo', 'capturas-r3');
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: join(folder, `${name}.png`), animations: 'disabled' });
}

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cas-e2e-tools-')));
const USER_DATA_DIR = join(ROOT, 'profile');
const WORK = join(ROOT, 'work');
mkdirSync(WORK, { recursive: true });
writeFileSync(join(ROOT, 'outside.txt'), 'outside the granted folder');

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

// ---------------------------------------------------------------------------
// Fake OpenAI-compatible server that asks for tools depending on the prompt.
// ---------------------------------------------------------------------------

interface Wire {
  messages: { role: string; content: string | null; tool_calls?: unknown }[];
  tools?: { function: { name: string } }[];
}

function startFake(): Promise<{ baseUrl: string; requests: Wire[]; close(): Promise<void> }> {
  const requests: Wire[] = [];
  const script = (body: Wire): { name: string; args: unknown } | null => {
    const last = body.messages.at(-1);
    if (last?.role === 'tool') return null;
    const user = [...body.messages].reverse().find((message) => message.role === 'user')?.content ?? '';
    if (user.includes('escapa')) return { name: 'fs__read_file', args: { path: '..\\outside.txt' } };
    return { name: 'fs__write_file', args: { path: 'hello.txt', content: 'hola desde R3' } };
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (req.method === 'GET' && pathname.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'tool-model', object: 'model' }] }));
        return;
      }
      if (req.method === 'POST' && pathname.endsWith('/chat/completions')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Wire;
        requests.push(body);
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        const wanted = body.tools === undefined ? null : script(body);
        const frame = (delta: unknown, finish: string | null) =>
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
        if (wanted !== null) {
          frame({ tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: wanted.name, arguments: JSON.stringify(wanted.args) } }] }, null);
          frame({}, 'tool_calls');
        } else {
          frame({ content: 'Listo, todo registrado.' }, null);
          frame({}, 'stop');
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404).end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        requests,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

test.describe.configure({ mode: 'serial' });

test.describe('R3 tools, permissions and approvals (isolated profile)', () => {
  let app: ElectronApplication;
  let page: Page;
  let fake: Awaited<ReturnType<typeof startFake>>;
  let threadId = '';
  let projectId = '';

  test.beforeAll(async () => {
    fake = await startFake();
    app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${USER_DATA_DIR}`] });
    // Native dialogs cannot be driven: the folder choice and the write confirmation are answered here.
    allowConfirmations(app);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, WORK);
    page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  });

  test.afterAll(async () => {
    const child = app.process();
    await app.close();
    if (child.exitCode === null) await new Promise((resolve) => child.once('exit', resolve));
    await fake.close();
    rmSync(ROOT, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  });

  test('setup: provider, model with tools on, project with a write folder, conversation', async () => {
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Fake tools', location: 'local', baseUrl: fake.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    // A local model is "unknown" until the user turns tools on.
    await call(page, 'models.setToolCalling', { providerId: provider.id, modelId: 'tool-model', enabled: true });
    const { project } = await call<{ project: { id: string } }>(page, 'projects.create', { name: 'Taller' });
    projectId = project.id;
    const { path } = await call<{ path: string }>(page, 'projects.pickFolder', {}, 30_000);
    // Adding a folder asks, in a window of main, whether to trust it as a workspace.
    const added = await call<{ project: { folders: { id: string; access: string; trusted: boolean }[] } }>(page, 'projects.addFolder', { projectId, path }, 30_000);
    expect(added.project.folders[0]).toMatchObject({ access: 'write', trusted: true });
    // Lowering asks nothing; raising it again is confirmed.
    await call(page, 'projects.setFolderAccess', { projectId, folderId: added.project.folders[0]!.id, access: 'read' });
    const raised = await call<{ project: { folders: { access: string }[] } }>(page, 'projects.setFolderAccess', {
      projectId, folderId: added.project.folders[0]!.id, access: 'write',
    }, 30_000);
    expect(raised.project.folders[0]?.access).toBe('write');
    const { thread } = await call<{ thread: { id: string } }>(page, 'threads.create', { projectId, title: 'Herramientas' });
    threadId = thread.id;
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  });

  test('a write waits for approval, runs once allowed, and leaves a restore point', async () => {
    await page.getByTestId(`thread-${threadId}`).click();
    await page.getByTestId('cmp-model').click();
    await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
    await expect(page.getByTestId('tools-status')).toContainText(/archivos|files/);

    await page.getByTestId('cmp-input').fill('crea hello.txt');
    await page.getByTestId('cmp-send').click();

    const card = page.locator('[data-testid^="approval-apr_"]');
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-trust', 'N1');
    await expect(card.getByTestId('approval-target')).toContainText('hello.txt');
    expect(existsSync(join(WORK, 'hello.txt'))).toBe(false); // nothing ran before the decision
    await capture(page, 'chat-aprobacion-pendiente');
    await card.getByTestId('approval-allow-once').click();

    await expect(page.getByTestId('tool-group')).toBeVisible();
    await expect(page.locator('.msg-assistant').last()).toContainText('Listo, todo registrado.');
    expect(readFileSync(join(WORK, 'hello.txt'), 'utf8')).toBe('hola desde R3');
    await page.getByTestId('tool-group').locator('summary').click().catch(() => undefined);
    await capture(page, 'chat-herramienta-ejecutada');
    // The model received the result framed as untrusted data.
    const withResult = fake.requests.find((request) => request.messages.at(-1)?.role === 'tool');
    expect(JSON.stringify(withResult?.messages.at(-1))).toContain('<<tool-result');
    await expect(page.locator('[data-testid^="approval-apr_"]')).toHaveCount(0);
  });

  test('the approvals page lists the decision and the restore point, and the undo works', async () => {
    await page.getByTestId('nav-more').click();
    await page.getByTestId('menu-item-more-approvals').click();
    await expect(page.getByTestId('projected-page-approvals')).toBeVisible();
    await page.getByRole('tab', { name: /^(Historial|History)$/ }).click();
    await expect(page.getByTestId('approval-history')).toContainText('hello.txt');
    await capture(page, 'aprobaciones-historial');
    const row = page.locator('[data-testid^="checkpoint-chk_"]').first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Restaurar|Restore/ }).click();
    // A per-file point offers the force option; the whole-folder warning belongs to terminal/manual points.
    await expect(page.getByTestId('dialog-restore').getByRole('checkbox')).toHaveCount(1);
    await expect(page.getByTestId('restore-folder-warning')).toHaveCount(0);
    await page.getByTestId('dialog-restore').getByTestId('dialog-submit').click();
    await expect(page.getByTestId('restore-report')).toBeVisible();
    expect(existsSync(join(WORK, 'hello.txt'))).toBe(false); // created by the agent: the undo removes it
    await page.getByRole('tab', { name: /Permisos por proyecto|Permissions by project/ }).click();
    await capture(page, 'aprobaciones-matriz');
    await page.getByTestId('nav-more').click();
    await page.getByTestId('menu-item-more-tools').click();
    await expect(page.getByTestId('tool-registry')).toContainText('terminal.run');
    await capture(page, 'herramientas-registro');
  });

  test('a path outside the granted folder is denied without any request to the user', async () => {
    await page.getByTestId(`thread-${threadId}`).click();
    // The thread already holds a reply with these words: the run is over when there is one more.
    const replies = page.locator('.msg-assistant', { hasText: 'Listo, todo registrado.' });
    await expect(replies).not.toHaveCount(0);
    const before = await replies.count();
    await page.getByTestId('cmp-input').fill('escapa de la carpeta');
    await page.getByTestId('cmp-send').click();
    await expect(replies).toHaveCount(before + 1);
    await expect(page.locator('[data-testid^="approval-apr_"]')).toHaveCount(0);
    const calls = await call<{ toolCalls: { status: string; errorCode: string | null; resultText: string | null }[] }>(page, 'toolCalls.list', { threadId });
    const denied = calls.toolCalls.at(-1);
    expect(denied).toMatchObject({ status: 'denied', errorCode: 'PATH_DENIED' });
    expect(JSON.stringify(fake.requests)).not.toContain('outside the granted folder');
  });

  test('a denial executes nothing and the model is told', async () => {
    await page.getByTestId('cmp-input').fill('crea hello.txt otra vez');
    await page.getByTestId('cmp-send').click();
    const card = page.locator('[data-testid^="approval-apr_"]');
    await expect(card).toBeVisible();
    await card.getByTestId('approval-deny').click();
    await expect(page.locator('.msg-assistant').last()).toContainText('Listo, todo registrado.');
    expect(existsSync(join(WORK, 'hello.txt'))).toBe(false);
  });

  test('project conversations and details use the page width, in both themes (UX-03, UX-04)', async () => {
    for (const theme of ['light', 'dark'] as const) {
      await page.keyboard.press('Control+,');
      await page.getByTestId('set-cat-appearance').click();
      await page.getByTestId(`theme-${theme}`).click();
      await page.getByTestId('settings-close').click();
      await page.getByTestId('nav-projects').click();
      if (!(await page.getByTestId('project-detail').isVisible())) {
        await page.getByRole('button', { name: /^(Abrir|Open) Taller$/ }).click();
      }
      await page.getByRole('tab', { name: /^(Conversaciones|Conversations)$/ }).click();
      await expect(page.getByTestId('project-detail')).toBeVisible();
      await expect(page.getByTestId('project-new-conversation')).toBeVisible();
      // The new-conversation button sits to the right of the heading, and the list spans the page.
      const head = await page.locator('.list-head h2').boundingBox();
      const button = await page.getByTestId('project-new-conversation').boundingBox();
      expect(button!.x).toBeGreaterThan(head!.x + head!.width);
      await capture(page, `proyecto-conversaciones-${theme}`);
      await page.getByRole('tab', { name: /Detalles del proyecto|Project details/ }).click();
      await expect(page.locator('.detail-cols')).toBeVisible();
      await expect(page.getByTestId('project-detail')).toContainText(/carpetas en las que confías|folders you trust/);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);
      await capture(page, `proyecto-detalles-${theme}`);
    }
  });
});
