import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { allowConfirmations } from './confirmations';

/**
 * E11.1: a work plan in the real app, with a scripted local model and a temporary profile.
 * Screenshots are written when CAS_SHOTS=<folder> is set.
 */
const OUT = process.env['CAS_SHOTS'] ?? '';
const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');

async function call<T = unknown>(page: Page, method: string, params: unknown): Promise<T> {
  return page.evaluate(
    async ([m, p]) => {
      const bridge = (window as unknown as {
        casBridge: { connect(): Promise<void>; send(data: unknown): void; onMessage(handler: (data: unknown) => void): () => void };
      }).casBridge;
      await bridge.connect();
      const id = `e2e-${m as string}-${Date.now()}-${Math.random()}`;
      return new Promise<unknown>((resolve, reject) => {
        const off = bridge.onMessage((data: unknown) => {
          const answer = data as { kind?: string; id?: string; ok?: boolean; result?: unknown; error?: unknown } | null;
          if (answer?.kind !== 'response' || answer.id !== id) return;
          off();
          if (answer.ok === true) resolve(answer.result);
          else reject(new Error(JSON.stringify(answer.error)));
        });
        bridge.send({ v: 1, kind: 'request', id, method: m, params: p });
      });
    },
    [method, params] as [string, unknown],
  ) as Promise<T>;
}

/** Text in the plan cards whose contrast with what is behind it is under WCAG AA (4.5:1). */
function lowContrast(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (color: string): number[] => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data];
    };
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * (top[3]! / 255) + under[i]! * (1 - top[3]! / 255));
    const background = (element: Element | null): number[] => {
      if (element === null) return [255, 255, 255];
      const own = rgba(getComputedStyle(element).backgroundColor);
      return own[3] === 255 ? own.slice(0, 3) : over(own, background(element.parentElement));
    };
    const luminance = (color: number[]) =>
      color.slice(0, 3).reduce((sum, channel, i) => {
        const c = channel / 255;
        return sum + [0.2126, 0.7152, 0.0722][i]! * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
    const found: string[] = [];
    for (const element of document.querySelectorAll('.plan-card *')) {
      const text = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join('').trim();
      if (text === '') continue;
      const behind = background(element);
      const [a, b] = [luminance(over(rgba(getComputedStyle(element).color), behind)), luminance(behind)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) found.push(`${text.slice(0, 30)} ${ratio.toFixed(2)}`);
    }
    return found;
  });
}

interface Wire {
  messages: { role: string; content: unknown }[];
  tools?: { function: { name: string } }[];
}
type Action = { tool: string; args: unknown; text?: string } | { say: string } | 'hang';

const update = (plan: number, v: number, rest: object): Action => ({ tool: 'plan__update', args: { plan, v, ...rest } });

/** Whether the first element comes before the second one in the conversation. */
const precedes = (page: Page, first: string, second: string): Promise<boolean> =>
  page.evaluate(
    ([a, b]) => (document.querySelector(a!)!.compareDocumentPosition(document.querySelector(b!)!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    [first, second],
  );

/** One scripted turn per request, chosen by the last thing the user said. */
const SCRIPTS: Record<string, Action[]> = {
  planifica: [
    {
      text: 'Voy a organizarlo en pasos.\n',
      tool: 'plan__create',
      args: {
        replaces: 0,
        title: 'Preparar el informe trimestral',
        tasks: [
          { ref: 'a', title: 'Revisar las notas existentes' },
          { ref: 'b', title: 'Redactar el informe', after: ['a'] },
          { title: 'Escribir informe.md', parent: 'b' },
          { title: 'Añadir un resumen ejecutivo', parent: 'b' },
          { title: 'Verificar los enlaces', after: ['b'] },
          { title: 'Publicar el resultado' },
        ],
      },
    },
    update(1, 1, { changes: [{ task: 't1', status: 'completed', evidence: 'revisadas las 4 notas' }, { task: 't2', status: 'in_progress' }, { task: 't3', status: 'in_progress' }] }),
    { tool: 'write', args: { path: 'informe.md', content: '# Informe\n' } },
    update(1, 2, {
      changes: [
        { task: 't3', status: 'completed' },
        { task: 't4', status: 'completed' },
        { task: 't2', status: 'completed' },
        { task: 't5', status: 'blocked', reason: 'la sesión no tiene acceso a la red' },
        { task: 't6', status: 'skipped', reason: 'depende de la verificación' },
      ],
    }),
    { say: `El informe está escrito. Quedan los enlaces por comprobar.\n\n${Array.from({ length: 45 }, (_, i) => `- Nota ${String(i + 1)} del informe.`).join('\n')}` },
  ],
  continúa: [
    { tool: 'plan__get', args: {} },
    update(1, 3, { changes: [{ task: 't5', status: 'completed' }], close: 'completed' }),
    { say: 'Enlaces comprobados. El plan queda cerrado.' },
  ],
  anexo: [
    {
      tool: 'plan__create',
      args: { replaces: 0, title: 'Escribir el anexo', tasks: [{ title: 'Recoger los datos' }, { title: 'Escribir el anexo' }, { title: 'Revisar el anexo' }] },
    },
    update(2, 1, { changes: [{ task: 't1', status: 'completed' }, { task: 't2', status: 'in_progress' }] }),
    'hang',
  ],
  retoma: [{ tool: 'plan__get', args: {} }, update(2, 2, { changes: [{ task: 't3', title: 'Revisar el anexo completo' }] }), 'hang'],
};

function startModel(): Promise<{ baseUrl: string; requests: Wire[]; close(): Promise<void> }> {
  const requests: Wire[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'tool-model', object: 'model', meta: { n_ctx: 32000 } }] }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Wire;
      requests.push(body);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const frame = (delta: unknown, finish: string | null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const lastUser = body.messages.map((message) => message.role).lastIndexOf('user');
      const content = body.messages[lastUser]?.content;
      const raw = typeof content === 'string' ? content : Array.isArray(content)
        ? content.map((part: { text?: string }) => part.text ?? '').join('')
        : '';
      const said = raw.split('\n')[0]!;
      const script = Object.entries(SCRIPTS).find(([word]) => said.includes(word))?.[1];
      const step = body.messages.slice(lastUser + 1).filter((message) => message.role === 'tool').length;
      const action: Action = body.tools === undefined ? { say: 'resumen' } : (script?.[step] ?? { say: 'Listo.' });
      if (action === 'hang') {
        frame({ content: 'Trabajando en ello.' }, null);
        return;
      }
      if ('tool' in action) {
        if (action.text !== undefined) frame({ content: action.text }, null);
        frame({ tool_calls: [{ index: 0, id: `call_${String(requests.length)}`, type: 'function', function: { name: action.tool, arguments: JSON.stringify(action.args) } }] }, null);
        frame({}, 'tool_calls');
      } else {
        frame({ content: action.say }, null);
        frame({}, 'stop');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1`,
        requests,
        close: () => new Promise((done) => {
          server.closeAllConnections();
          server.close(() => done());
        }),
      });
    });
  });
}

test('a plan is followed in the conversation through approval, stop and restart', async () => {
  test.setTimeout(240_000);
  if (OUT !== '') mkdirSync(OUT, { recursive: true });
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cas-e11-plans-')));
  const work = join(root, 'taller');
  mkdirSync(work);
  writeFileSync(join(work, 'notas.txt'), 'notas');
  const model = await startModel();
  let app: ElectronApplication | null = null;
  const launch = async (): Promise<Page> => {
    app = await electron.launch({ args: [APP_ENTRY, `--user-data-dir=${join(root, 'profile')}`, '--force-device-scale-factor=1'] });
    allowConfirmations(app);
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    }, work);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 860));
    const page = await app.firstWindow();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    return page;
  };
  try {
    let page = await launch();
    const shot = async (name: string): Promise<void> => {
      if (OUT === '') return;
      await page.waitForTimeout(400);
      const png = await app!.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
      writeFileSync(join(OUT, `${name}.png`), Buffer.from(png, 'base64'));
    };
    const { provider } = await call<{ provider: { id: string } }>(page, 'providers.upsert', {
      kind: 'openai-compatible', name: 'Modelo de prueba', location: 'local', baseUrl: model.baseUrl,
    });
    await call(page, 'models.refresh', { providerId: provider.id });
    await call(page, 'models.setToolCalling', { providerId: provider.id, modelId: 'tool-model', enabled: true });
    const { project } = await call<{ project: { id: string } }>(page, 'projects.create', { name: 'Taller' });
    const { path } = await call<{ path: string }>(page, 'projects.pickFolder', {});
    const added = await call<{ project: { folders: { id: string }[] } }>(page, 'projects.addFolder', { projectId: project.id, path });
    await call(page, 'projects.setFolderAccess', { projectId: project.id, folderId: added.project.folders[0]!.id, access: 'write' });
    const { thread } = await call<{ thread: { id: string } }>(page, 'threads.create', { projectId: project.id, title: 'Informe' });
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready');
    await page.getByTestId(`thread-${thread.id}`).click();
    await page.getByTestId('cmp-model').click();
    await page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first().click();
    const send = async (text: string) => {
      await page.getByTestId('cmp-input').fill(text);
      await page.getByTestId('cmp-send').click();
    };

    // Under what the run has produced, above its activity line, and updated in place.
    await send('planifica el informe');
    const card = page.getByTestId('plan-card-1');
    await expect(page.locator('[data-testid^="approval-apr_"]')).toBeVisible();
    await expect(card).toHaveAttribute('data-mood', 'awaiting');
    await expect(card).toContainText('1 de 4 · 25 %');
    await expect(card).toContainText('Espera aprobación');
    await expect(card).toContainText('Declarado: «revisadas las 4 notas»');
    await expect(page.locator('.plan-card')).toHaveCount(1);
    await expect(page.getByTestId('chat')).not.toContainText('plan__');
    await expect(page.getByTestId('chat')).not.toContainText('"replaces"');
    expect(await precedes(page, '[data-testid="chat-streaming"]', '[data-testid="plan-card-1"]')).toBe(true);
    expect(await precedes(page, '[data-testid="plan-card-1"]', '[data-testid="run-status"]')).toBe(true);
    await expect(page.getByTestId('run-status')).toBeInViewport();
    await shot('plan-1-aprobacion-claro');
    await page.getByTestId('approval-allow-once').click();

    await expect(card).toHaveAttribute('data-mood', 'unfinished');
    await expect(card).toContainText('2 de 4 · 1 omitida');
    await expect(card).toContainText('Motivo: la sesión no tiene acceso a la red');
    await expect(card).toContainText('1 operación registrada');
    await expect(card).not.toContainText('En curso');
    // Folding is the user's and is remembered.
    await card.locator('.plan-head').click();
    await expect(card.locator('li')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready');
    await page.getByTestId(`thread-${thread.id}`).click();
    await expect(card.locator('.plan-head')).toHaveAttribute('aria-expanded', 'false');
    await card.locator('.plan-head').press('Enter');
    await expect(card.locator('li')).toHaveCount(6);
    await shot('plan-2-con-pendientes-claro');

    // The line by the composer only when the card is out of sight, and it leads back to it.
    const indicator = page.getByTestId('plan-indicator');
    await page.getByTestId('chat-scroll').evaluate((element) => element.scrollTo(0, 0));
    await expect(indicator).toContainText('Plan 2 de 4');
    await shot('plan-3-indicador-claro');
    await indicator.click();
    await expect(card.locator('.plan-head')).toBeInViewport();
    await expect(indicator).toHaveCount(0);

    // A later run reads it, finishes it and closes it.
    await send('continúa');
    await expect(card).toHaveAttribute('data-mood', 'closedPending');
    await expect(card).toContainText('3 de 4 · 1 omitida');
    await expect(card).toContainText('Cerrado con pendientes');
    const resumed = model.requests.find((request) => JSON.stringify(request.messages).includes('Note from the app'))!;
    expect(JSON.stringify(resumed.messages)).toContain('plan 1 · v3 · 2/4');

    // Stopped: nothing keeps looking busy.
    await send('anexo, por favor');
    const second = page.getByTestId('plan-card-2');
    await expect(second).toHaveAttribute('data-mood', 'running');
    await expect(second).toContainText('En curso');
    expect(await precedes(page, '[data-testid="chat-streaming"]', '[data-testid="plan-card-2"]')).toBe(true);
    expect(await precedes(page, '[data-testid="plan-card-2"]', '[data-testid="run-status"]')).toBe(true);
    // The closed plan stays with the run that closed it, above what was said next.
    expect(await precedes(page, '[data-testid="plan-card-1"]', '[data-testid="chat-streaming"]')).toBe(true);
    await shot('plan-4-en-ejecucion-claro');
    // Reading further up is the person's choice: more activity does not pull them down.
    await page.getByTestId('chat-scroll').evaluate((element) => element.scrollTo(0, 0));
    await page.waitForTimeout(600);
    expect(await page.getByTestId('chat-scroll').evaluate((element) => element.scrollTop)).toBe(0);
    await page.getByTestId('chat-to-bottom').click();
    await page.getByTestId('cmp-stop').click();
    await expect(second).toHaveAttribute('data-mood', 'stopped');
    await expect(second).toContainText('Interrumpida');
    await expect(second).not.toContainText('En curso');
    await shot('plan-5-detenido-claro');

    // Closed in the middle of a run: the plan survives and shows as paused.
    await send('retoma lo pendiente');
    await expect(second).toContainText('Revisar el anexo completo');
    await expect(page.locator('.plan-card')).toHaveCount(2);
    expect(await precedes(page, '[data-testid="plan-card-2"]', '[data-testid="run-status"]')).toBe(true);
    // A normal window close cancels the run. Kill only this test-owned
    // Electron process to exercise crash recovery into the paused state.
    const crashed = app!.process();
    const exited = new Promise<void>((resolve) => crashed.once('exit', () => resolve()));
    if (process.platform === 'win32' && crashed.pid !== undefined) {
      execFileSync('taskkill.exe', ['/PID', String(crashed.pid), '/T', '/F']);
    } else {
      crashed.kill('SIGKILL');
    }
    await exited;
    page = await launch();
    await page.getByTestId(`thread-${thread.id}`).click();
    const again = page.getByTestId('plan-card-2');
    await expect(again).toHaveAttribute('data-mood', 'paused');
    await expect(again).toContainText('Interrumpida');
    // After restarting, the plan with work left is still the last thing in the conversation.
    expect(await precedes(page, '[data-testid="chat-scroll"] article:last-of-type', '[data-testid="plan-card-2"]')).toBe(true);
    await expect(page.getByTestId('plan-card-1')).toContainText('Cerrado con pendientes');
    await shot('plan-6-tras-reinicio-claro');

    // Both themes and languages, the narrowest window and 150 % zoom: nothing spills sideways.
    for (const theme of ['light', 'dark'] as const) {
      for (const lang of ['es', 'en'] as const) {
        await call(page, 'settings.set', { key: 'theme', value: theme });
        await call(page, 'settings.set', { key: 'lang', value: lang });
        for (const [width, height, zoom] of [[1280, 860, 1], [1000, 700, 1], [1280, 800, 1.5], [1280, 800, 2]] as const) {
          await page.reload();
          await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready');
          await app!.evaluate(
            ({ BrowserWindow }, [w, h, factor]) => {
              const window = BrowserWindow.getAllWindows()[0]!;
              window.setContentSize(w, h);
              window.webContents.setZoomFactor(factor);
            },
            [width, height, zoom] as const,
          );
          await page.getByTestId(`thread-${thread.id}`).dispatchEvent('click');
          await expect(again).toHaveAttribute('data-mood', 'paused');
          await expect(again).toContainText(lang === 'es' ? 'Pausado' : 'Paused');
          await again.scrollIntoViewIfNeeded();
          const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect.soft(spill, `${theme} ${lang} ${String(width)}@${String(zoom)}`).toBeLessThanOrEqual(0);
          if (zoom === 1) expect.soft(await lowContrast(page), `${theme} ${lang}: text under 4.5:1`).toEqual([]);
          await shot(`plan-7-${theme}-${lang}-${String(width)}x${String(zoom * 100)}`);
        }
      }
    }
  } finally {
    await (app as ElectronApplication | null)?.close();
    await model.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
  }
});
