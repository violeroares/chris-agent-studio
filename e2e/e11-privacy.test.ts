import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Page, _electron as electron, expect, test } from '@playwright/test';

/** Deleting, cleaning up and the app's own copies (E11.1a), on a temporary profile. Screenshots: CAS_SHOTS=<folder>. */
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
    if (user.includes('planifica')) {
      return {
        name: 'plan__update',
        args: { tasks: [{ title: 'Revisar la carpeta', status: 'completed' }] },
      };
    }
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
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'tool-model', object: 'model', meta: { n_ctx: 32000 } }] }));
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
          frame({ reasoning_content: 'Hace falta crear el archivo.' }, null);
          frame({ content: 'Voy a crear el archivo.\n' }, null);
          frame({ tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: wanted.name, arguments: JSON.stringify(wanted.args) } }] }, null);
          frame({}, 'tool_calls');
        } else {
          frame({ content: 'Listo. Creé `hello.txt` en la carpeta del proyecto.\n\n- El archivo queda con un punto de restauración.' }, null);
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

test('deletes a conversation, cleans up an earlier deletion and manages the copies', async () => {
  test.setTimeout(240_000);
  if (OUT !== '') mkdirSync(OUT, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cas-e11-')));
  const work = join(root, 'taller');
  const profile = join(root, 'profile');
  mkdirSync(work);
  const fake = await startFake();
  const launch = async () => {
    const app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${profile}`, '--force-device-scale-factor=1'] });
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
    }, work);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
    const page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    return { app, page };
  };
  const shot = async (page: Page, name: string) => {
    if (OUT !== '') await page.screenshot({ path: join(OUT, `e11-${name}.png`), animations: 'disabled' });
  };
  const themed = async (page: Page, name: string, open: () => Promise<void>) => {
    for (const theme of ['light', 'dark'] as const) {
      await call(page, 'settings.set', { key: 'theme', value: theme });
      await page.reload();
      await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
      await open();
      await shot(page, `${theme}-${name}`);
    }
  };
  let session = await launch();
  try {
    let { page } = session;
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Servidor de prueba', location: 'local', baseUrl: fake.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    await call(page, 'models.setToolCalling', { providerId: provider.id, modelId: 'tool-model', enabled: true });
    const { project } = await call<{ project: { id: string } }>(page, 'projects.create', { name: 'Taller' });
    const { path } = await call<{ path: string }>(page, 'projects.pickFolder', {}, 30_000);
    const added = await call<{ project: { folders: { id: string }[] } }>(page, 'projects.addFolder', { projectId: project.id, path });
    await call(page, 'projects.setFolderAccess', { projectId: project.id, folderId: added.project.folders[0]!.id, access: 'write' }, 30_000);
    const make = async (title: string) =>
      (await call<{ thread: { id: string } }>(page, 'threads.create', { projectId: project.id, title })).thread.id;
    const old = await make('Borrada antes');
    const current = await make('Con un archivo');
    for (const threadId of [old, current]) {
      rmSync(join(work, 'hello.txt'), { force: true });
      await page.reload();
      await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
      await page.getByTestId(`thread-${threadId}`).click();
      await page.getByTestId('cmp-model').click();
      await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
      await page.getByTestId('cmp-input').fill('crea hello.txt');
      await page.getByTestId('cmp-send').click();
      await page.getByTestId('approval-allow-once').click();
      await expect(page.getByText('Creé').first()).toBeVisible();
    }

    const openDelete = async () => {
      await page.getByTestId(`thread-menu-${current}`).click();
      await page.getByRole('menuitem', { name: /Eliminar/ }).click();
      await expect(page.getByTestId('conversation-delete-points')).toBeVisible();
    };
    await themed(page, '1-eliminar', openDelete);
    await page.getByTestId('conversation-dialog-submit').click();
    await expect(page.getByTestId(`thread-${current}`)).toHaveCount(0);
    expect(readFileSync(join(work, 'hello.txt'), 'utf8')).toBe('hola desde R3');

    // What an earlier version did when deleting: the mark and nothing else.
    await session.app.close();
    const database = new DatabaseSync(join(profile, 'studio.db'));
    database.prepare('UPDATE threads SET deleted_at = 1 WHERE id = ?').run(old);
    database.close();
    session = await launch();
    page = session.page;

    const openData = async () => {
      await page.keyboard.press('Control+,');
      await page.getByTestId('set-cat-data').click();
      await expect(page.getByTestId('data-privacy')).toBeVisible();
    };
    await themed(page, '2-datos-pendiente', openData);
    await page.getByTestId('privacy-cleanup').click();
    await shot(page, 'dark-3-confirmar-limpieza');
    await page.getByTestId('dialog-submit').click();
    await expect(page.getByTestId('privacy-clean')).toBeVisible();
    const copy = page.locator('[data-testid^="backup-pre-purge-"]');
    await expect(copy).toHaveCount(1);
    const stored = new DatabaseSync(join(profile, 'studio.db'), { readOnly: true });
    expect(stored.prepare('SELECT COUNT(*) AS n FROM run_entries WHERE thread_id = ?').get(old)).toMatchObject({ n: 0 });
    stored.close();
    await themed(page, '4-datos-con-copia', openData);

    const openPoints = async () => {
      await page.getByTestId('nav-more').click();
      await page.getByTestId('menu-item-more-approvals').click();
      await page.getByRole('tab', { name: /Historial/ }).click();
      await expect(page.getByTestId('checkpoints-list')).toContainText('Conversación eliminada');
      await page.getByRole('button', { name: /Ver los archivos/ }).first().click();
      await expect(page.locator('[data-testid^="checkpoint-files-"]')).toContainText('hello.txt');
      await page.getByTestId('checkpoints-list').scrollIntoViewIfNeeded();
    };
    await themed(page, '5-puntos', openPoints);

    // Narrowest window: nothing spills sideways.
    await session.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1000, 700));
    const spill = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const [name, open] of [['puntos', openPoints], ['datos', openData]] as const) {
      await page.reload();
      await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
      await open();
      expect(await spill(), name).toBeLessThanOrEqual(0);
      await shot(page, `1000-${name}`);
    }
    await page.locator('[data-testid^="backup-delete-pre-purge-"]').click();
    await page.getByTestId('dialog-submit').click();
    await expect(page.locator('[data-testid^="backup-pre-purge-"]')).toHaveCount(0);
    expect(existsSync(join(work, 'hello.txt'))).toBe(true);
  } finally {
    await session.app.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  }
});
