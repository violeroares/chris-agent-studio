import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Page, _electron as electron, expect, test } from '@playwright/test';

/** Visual evidence of the V2.5 screens, on a temporary profile. Opt in: CAS_SHOTS=<folder>. */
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
        args: { tasks: [{ title: 'Revisar la carpeta', status: 'completed' }, { title: 'Escribir el informe', status: 'in_progress' }, { title: 'Publicar el resumen', status: 'blocked' }] },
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

test('V2.5 screens in both themes', async () => {
  test.skip(OUT === '', 'Set CAS_SHOTS=<folder> to generate the visual evidence');
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cas-shots-')));
  const work = join(root, 'taller');
  mkdirSync(work);
  writeFileSync(join(work, 'leeme.txt'), 'ejemplo');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: work, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  git('add', '.');
  git('commit', '-m', 'inicio');
  writeFileSync(join(work, 'leeme.txt'), 'ejemplo con un cambio');
  const fake = await startFake();
  const app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${join(root, 'profile')}`, '--force-device-scale-factor=1'] });
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBox = (async () => ({ response: 1, checkboxChecked: false })) as unknown as typeof dialog.showMessageBox;
    }, work);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
    const page = await app.firstWindow();
    const ready = () => expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await ready();
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Servidor de prueba', location: 'local', baseUrl: fake.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    await call(page, 'models.setToolCalling', { providerId: provider.id, modelId: 'tool-model', enabled: true });
    const { project } = await call<{ project: { id: string } }>(page, 'projects.create', { name: 'Taller' });
    const { path } = await call<{ path: string }>(page, 'projects.pickFolder', {}, 30_000);
    const added = await call<{ project: { folders: { id: string }[] } }>(page, 'projects.addFolder', { projectId: project.id, path });
    await call(page, 'projects.setFolderAccess', { projectId: project.id, folderId: added.project.folders[0]!.id, access: 'write' }, 30_000);
    const { thread } = await call<{ thread: { id: string } }>(page, 'threads.create', { projectId: project.id, title: 'Primer archivo' });

    for (const theme of ['light', 'dark'] as const) {
      await call(page, 'settings.set', { key: 'theme', value: theme });
      await page.reload();
      await ready();
      const shot = async (name: string): Promise<void> => {
        await page.screenshot({ path: join(OUT, `${theme}-${name}.png`), animations: 'disabled' });
      };
      await shot('1-inicio');
      if (theme === 'light') {
        // Profile end to end: names through the form, picture through the (answered) native dialog.
        const picture = join(root, 'avatar.png');
        await page.screenshot({ path: picture, clip: { x: 0, y: 0, width: 200, height: 160 } });
        await app.evaluate(({ dialog }, file) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        }, picture);
        await page.keyboard.press('Control+,');
        await page.getByTestId('set-cat-profile').click();
        await page.getByTestId('profile-fullName').fill('Persona de Prueba');
        await page.getByTestId('profile-preferredName').fill('Alex');
        await page.getByTestId('profile-save').click();
        await page.getByRole('button', { name: /Elegir imagen/ }).click();
        await expect(page.locator('.profile-form img.av')).toBeVisible();
        await shot('10-perfil');
        await page.getByTestId('settings-close').click();
        await expect(page.locator('h1')).toContainText('Alex');
        await expect(page.getByTestId('profile-btn')).toContainText('Alex');
        await shot('11-inicio-con-perfil');
      }
      await page.getByTestId(`thread-${thread.id}`).click();
      if (theme === 'light') {
        await page.getByTestId('cmp-model').click();
        await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
        await page.getByTestId('cmp-input').fill('crea hello.txt');
        await page.getByTestId('cmp-send').click();
        await expect(page.locator('[data-testid^="approval-apr_"]')).toBeVisible();
        await page.getByTestId('cmp-input').fill('y luego resume lo que hiciste');
        await page.getByTestId('cmp-input').press('Enter');
        await expect(page.getByTestId('message-queue')).toBeVisible();
        await shot('2-aprobacion');
        await page.getByRole('button', { name: 'Quitar de la cola' }).click();
        await page.getByTestId('approval-allow-once').click();
      }
      await expect(page.getByTestId('tool-group').first()).toBeVisible();
      await expect(page.getByText('Creé').first()).toBeVisible();
      await shot('3-conversacion');
      const ring = page.locator('.ctx-ring-btn');
      if (await ring.count()) {
        await ring.click();
        await shot('4-anillo');
        await page.getByRole('button', { name: /panel completo/i }).click();
        await shot('5-panel');
      }
      await page.getByTestId('nav-more').click();
      await page.getByTestId('menu-item-more-approvals').click();
      await page.getByRole('tab', { name: /Permisos por proyecto/ }).click();
      await shot('6-permisos');
      await page.getByTestId('nav-projects').click();
      await shot('7-proyectos');
      await page.getByTestId(`thread-menu-${thread.id}`).click();
      await shot('8-menu-conversacion');
      await page.keyboard.press('Escape');
      await page.getByTestId(`thread-${thread.id}`).click();
      await page.getByTestId('mode-code').first().click();
      await page.getByTestId('rp-code-tab-git').click();
      await expect(page.getByTestId('git-branch')).toHaveText('main');
      await page.locator('.git-file', { hasText: 'leeme.txt' }).click();
      await expect(page.getByTestId('git-diff')).toBeVisible();
      await shot('9-git');
      if (theme === 'light') {
        await page.getByTestId('cmp-input').fill('planifica el informe');
        await page.getByTestId('cmp-send').click();
        await expect(page.getByTestId('work-plan')).toContainText('1/3');
        await page.getByTestId('work-plan').locator('summary').click();
        await expect(page.getByTestId('cmp-stop')).toHaveCount(0);
        await shot('12-tareas');
        await page.locator('[data-testid^="artifact-msg_"]').last().click();
      }
      await page.getByTestId('nav-artifacts').click();
      await expect(page.locator('.art-lib li')).toHaveCount(1);
      await shot('13-artefactos');
      await page.locator('.art-open').click();
      await expect(page.getByTestId('artifact-view')).toBeVisible();
      await shot('14-artefacto');
      await page.getByTestId(`thread-${thread.id}`).click();
    }

    // Narrowest window the app allows and 150 % zoom, in both languages: nothing may spill sideways.
    await call(page, 'settings.set', { key: 'theme', value: 'light' });
    const views: [string, () => Promise<void>][] = [
      ['conversacion', async () => page.getByTestId(`thread-${thread.id}`).dispatchEvent('click')],
      ['artefactos', async () => page.getByTestId('nav-artifacts').dispatchEvent('click')],
      ['proyectos', async () => page.getByTestId('nav-projects').dispatchEvent('click')],
      ['perfil', async () => { await page.keyboard.press('Control+,'); const tab = page.getByTestId('set-cat-profile'); if (await tab.isVisible()) await tab.click(); else await page.getByTestId('settings-category-select').selectOption('profile'); }],
    ];
    for (const lang of ['es', 'en'] as const) {
      await call(page, 'settings.set', { key: 'lang', value: lang });
      for (const [size, zoom] of [[[1280, 800], 1.5], [[1000, 700], 1]] as const) {
        await page.reload();
        await ready();
        await app.evaluate(({ BrowserWindow }, [bounds, factor]) => {
          const window = BrowserWindow.getAllWindows()[0]!;
          window.setContentSize(bounds[0]!, bounds[1]!);
          window.webContents.setZoomFactor(factor);
        }, [size, zoom] as const);
        for (const [name, open] of views) {
          await open();
          await page.waitForTimeout(400);
          const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect.soft(spill, `${lang} ${size[0]}@${zoom} ${name}`).toBeLessThanOrEqual(0);
          // The window's own image: the page screenshot crops a zoomed view.
          const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
          writeFileSync(join(OUT, `${lang}-${size[0]}x${zoom * 100}-${name}.png`), Buffer.from(png, 'base64'));
        }
        await page.getByTestId('settings-close').click();
      }
    }

  } finally {
    await app.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  }
});
