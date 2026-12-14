import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test';
import { captureReviewState } from './review-evidence.js';

/**
 * Conversation E2E (R1 block 7): the full chat path — provider setup through
 * the real Settings UI, model discovery, streaming send with exact usage,
 * persisted history, cancellation and domain-error actions — against a local
 * fake OpenAI-compatible server and an isolated temporary profile (never the
 * personal database). The fake server records what reached the wire, so the
 * assertions cover the whole renderer → bridge → Core Host → provider → HTTP
 * path, including "cancellation reaches the provider" (H06).
 */

test.setTimeout(120_000);

const APP_ENTRY = join(__dirname, '..', 'apps', 'desktop', 'out', 'main', 'index.js');
const USER_DATA_DIR = mkdtempSync(join(tmpdir(), 'cas-e2e-conv-'));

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

interface ModelRefLike {
  providerId: string;
  modelId: string;
}

interface MessageLike {
  id: string;
  role: string;
  text: string;
  reasoning: string | null;
  modelRef: ModelRefLike | null;
  runId: string | null;
  tokenCount: number | null;
  tokenCountKind: string | null;
  /** R1-UX1-D7: 'complete' | 'cancelled' (0005_r1_message_status). */
  status: string;
}

interface RunLike {
  id: string;
  threadId: string;
  status: string;
}

interface ThreadLike {
  id: string;
}

async function launchApp(userDataDir: string): Promise<ElectronApplication> {
  const scale = process.env['CAS_UI_SCALE'];
  return electron.launch({ args: [APP_ENTRY, `--user-data-dir=${userDataDir}`, ...(scale && /^\d+(\.\d+)?$/.test(scale) ? [`--force-device-scale-factor=${scale}`] : [])] });
}

async function callViaBridge(page: Page, method: string, params: unknown): Promise<unknown> {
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
      }, 15_000);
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

async function waitForReady(page: Page): Promise<void> {
  await expect(page.getByTestId('shell')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveAttribute('data-status', 'ready', {
    timeout: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Fake OpenAI-compatible server (test process; the app connects over HTTP).
// ---------------------------------------------------------------------------

interface RecordedRequest {
  path: string;
  body: {
    model?: string;
    messages?: { role: string; content: string | { type: string; text: string }[] }[];
    stream?: boolean;
  } | null;
}

function parseRecordedBody(raw: string): RecordedRequest['body'] {
  try {
    return JSON.parse(raw) as RecordedRequest['body'];
  } catch {
    return null;
  }
}

interface FakeState {
  chunks: string[];
  chunkDelayMs: number;
  holdBeforeOutput: boolean;
  usage: { promptTokens: number; completionTokens: number } | null;
  failStatus: number | null;
  failDetail: string;
  /** `retry-after` header of the failed response, in seconds. */
  failRetryAfter: string | null;
  models: string[];
  requests: RecordedRequest[];
  clientAborts: number;
}

interface FakeOpenAI {
  baseUrl: string;
  state: FakeState;
  close(): Promise<void>;
}

const REPLY_TEXT = 'Hola desde el servidor fake.';

function startFakeOpenAI(): Promise<FakeOpenAI> {
  const state: FakeState = {
    chunks: ['Hola', ' desde', ' el', ' servidor', ' fake.'],
    chunkDelayMs: 0,
    holdBeforeOutput: false,
    usage: { promptTokens: 12, completionTokens: 5 },
    failStatus: null,
    failDetail: '',
    failRetryAfter: null,
    models: ['fake-model-a', 'fake-model-b'],
    requests: [],
    clientAborts: 0,
  };
  const server: Server = createServer((req, res) => {
    const bodyChunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => bodyChunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(bodyChunks).toString('utf8');
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (req.method === 'GET' && pathname.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: state.models.map((id) => ({ id, object: 'model' })),
          }),
        );
        return;
      }
      if (req.method === 'POST' && pathname.endsWith('/chat/completions')) {
        state.requests.push({ path: pathname, body: parseRecordedBody(raw) });
        if (state.failStatus !== null) {
          res.writeHead(state.failStatus, {
            'content-type': 'application/json',
            ...(state.failRetryAfter === null ? {} : { 'retry-after': state.failRetryAfter }),
          });
          res.end(JSON.stringify({ error: { message: state.failDetail, type: 'api_error' } }));
          return;
        }
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
        });
        let clientGone = false;
        let writerDone = false;
        res.on('close', () => {
          clientGone = true;
          if (!writerDone) {
            state.clientAborts += 1;
          }
        });
        void (async () => {
          res.flushHeaders();
          while (state.holdBeforeOutput && !clientGone) {
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          for (const chunk of state.chunks) {
            if (clientGone) {
              return;
            }
            if (state.chunkDelayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, state.chunkDelayMs));
            }
            if (clientGone) {
              return;
            }
            const frame = {
              choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }],
            };
            res.write(`data: ${JSON.stringify(frame)}\n\n`);
          }
          if (clientGone) {
            return;
          }
          const usage =
            state.usage === null
              ? {}
              : {
                  usage: {
                    prompt_tokens: state.usage.promptTokens,
                    completion_tokens: state.usage.completionTokens,
                    total_tokens: state.usage.promptTokens + state.usage.completionTokens,
                  },
                };
          const final = {
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            ...usage,
          };
          res.write(`data: ${JSON.stringify(final)}\n\n`);
          res.write('data: [DONE]\n\n');
          writerDone = true;
          res.end();
        })();
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'not found', type: 'not_found' } }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        state,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

test.describe.configure({ mode: 'serial' });

test.describe('R1 conversation flow (fake provider, isolated profile)', () => {
  let app: ElectronApplication;
  let page: Page;
  let fake: FakeOpenAI;

  test.beforeAll(async () => {
    fake = await startFakeOpenAI();
    app = await launchApp(USER_DATA_DIR);
    page = await app.firstWindow();
    await waitForReady(page);
  });

  test.afterAll(async () => {
    await app.close();
    rmSync(USER_DATA_DIR, { recursive: true, force: true });
    await fake.close();
  });

  async function newThreadViaSidebar(): Promise<void> {
    const before = (await callViaBridge(page, 'threads.list', {})) as { threads: ThreadLike[] };
    await page.getByTestId('nav-create').click();
    await expect(page.getByTestId('home')).toBeVisible();
    await expect(page.getByTestId('cmp-input')).toBeFocused();
    const after = (await callViaBridge(page, 'threads.list', {})) as { threads: ThreadLike[] };
    expect(after.threads.map(({ id }) => id)).toEqual(before.threads.map(({ id }) => id));
  }

  async function activeThreadId(): Promise<string> {
    const active = page.locator('[data-testid^="thread-"][aria-current="true"]');
    await expect(active).toBeVisible();
    return (await active.getAttribute('data-testid'))?.slice('thread-'.length) ?? '';
  }

  async function selectFirstModel(): Promise<void> {
    // V2.4 composer: the model pill opens the grouped menu; the first enabled
    // item is the first discovered model (fake-model-a).
    const pill = page.getByTestId('cmp-model');
    await expect(pill).toBeEnabled();
    await pill.click();
    const first = page.locator('[data-testid^="menu-item-model-"]:not([disabled])').first();
    await expect(first).toBeVisible();
    await first.click();
  }

  async function typeAndSend(text: string): Promise<void> {
    await page.getByTestId('cmp-input').fill(text);
    await page.getByTestId('cmp-send').click();
  }

  test('provider setup, discovery, streaming send and persisted history work end to end', async () => {
    // Provider creation through the real Settings UI (§3.6 type-card flow).
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await page.getByTestId('set-cat-providers').click();
    await expect(page.getByTestId('providers-category')).toBeVisible();
    await page.getByTestId('prov-add').click();
    await page.getByTestId('prov-type-openai-compatible').click();
    await expect(page.getByTestId('prov-form')).toBeVisible();
    await page.getByTestId('prov-name').fill('Fake Local');
    // §3.6.2: the base URL arrives pre-filled for the local type; point it at
    // the fake server instead.
    await page.getByTestId('prov-base-url').fill(fake.baseUrl);
    await page.getByTestId('prov-save').click();

    // §3.6: creating opens the provider detail and auto-discovers the models.
    const detail = page.locator('[data-testid^="prov-detail-"]').first();
    await expect(detail).toBeVisible();
    const note = page.locator('[data-testid^="prov-note-"]').first();
    await expect(note).toContainText('Lista actualizada');
    const models = page.locator('[data-testid^="prov-models-"]').first();
    await expect(models).toContainText('fake-model-a');
    await expect(models).toContainText('fake-model-b');

    // Connection probe through the UI (GET /models on the fake server); the
    // result lands in the inline note of the detail level.
    await page.locator('[data-testid^="prov-test-"]').first().click();
    await expect(note).toContainText('Conexión correcta');

    // §3.2: the list row carries location, protocol and the discovered count.
    await page.getByTestId('prov-back').click();
    await expect(page.getByTestId('prov-list')).toContainText('Fake Local');
    await expect(page.getByTestId('prov-list')).toContainText('Local · OpenAI-compatible · 2 modelos');

    // Re-open the detail and discover again: nothing new the second time.
    await page.locator('[data-testid^="prov-"]').filter({ hasText: 'Fake Local' }).first().click();
    await expect(detail).toBeVisible();
    await page.locator('[data-testid^="prov-discover-"]').first().click();
    await expect(note).toContainText('ningún modelo nuevo');
    await expect(models).toContainText('fake-model-a');
    await page.getByTestId('settings-close').click();
    await expect(page.getByTestId('settings-modal')).toHaveCount(0);

    // A real conversation: create, select the discovered model, send.
    await newThreadViaSidebar();
    await selectFirstModel();
    await typeAndSend('Primer mensaje de prueba');
    const threadId = await activeThreadId();

    // Streaming completes into the final bubble with exact metrics.
    await expect(page.locator('.msg')).toHaveCount(2);
    await expect(page.locator('.msg').last()).toContainText(REPLY_TEXT);
    await expect(page.locator('[data-testid^="tokens-"]').first()).toBeVisible();

    const evidence = process.env['CAS_UI_EVIDENCE'];
    if (evidence) {
      if (process.env['CAS_UI_SCALE']) {
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(960, 710));
      }
      await page.screenshot({ path: join(evidence, 'chat-light.png') });
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('theme-dark').click();
      await page.getByTestId('settings-close').click();
      await expect(page.locator('body')).toHaveClass(/t-dark/);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.maximize());
      await page.screenshot({ path: join(evidence, 'chat-dark-maximized.png') });
      if (!(await page.getByTestId('rp-toggle').getAttribute('aria-pressed') === 'true')) await page.getByTestId('rp-toggle').click();
      await expect(page.getByTestId('rp-toggle')).toHaveAttribute('aria-pressed', 'true');
      await page.screenshot({ path: join(evidence, 'chat-dark-context.png') });
      await page.getByTestId('rp-toggle').click();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.unmaximize());
      await page.getByTestId('nav-settings').click();
      await page.getByTestId('theme-light').click();
      await page.getByTestId('settings-close').click();
      if (process.env['CAS_UI_SCALE']) {
        await callViaBridge(page, 'projects.create', { name: 'Proyecto de muestra' });
        await page.getByTestId('nav-projects').click();
        await page.getByRole('searchbox', { name: 'Buscar proyectos' }).fill('muestra');
        await page.getByRole('button', { name: 'Abrir Proyecto de muestra' }).click();
        await page.getByRole('button', { name: 'Editar proyecto' }).click();
        await page.screenshot({ path: join(evidence, 'project-settings.png') });
        await page.keyboard.press('Escape');
        await page.getByTestId(`thread-${threadId}`).click();
        await expect(page.locator('.msg')).toHaveCount(2);
      }
    }

    // What reached the wire: the selected model and the user text.
    const completion = fake.state.requests.find((entry) => entry.body?.model === 'fake-model-a');
    expect(completion).toBeDefined();
    expect(
      completion?.body?.messages?.some(
        (message) =>
          message.role === 'user' &&
          (message.content === 'Primer mensaje de prueba' ||
            (Array.isArray(message.content) &&
              message.content.length === 1 &&
              message.content[0]?.type === 'text' &&
              message.content[0].text === 'Primer mensaje de prueba')),
      ),
    ).toBe(true);

    // Persisted history through the protocol (exact usage from the fake).
    const listed = (await callViaBridge(page, 'messages.list', { threadId })) as {
      messages: MessageLike[];
    };
    expect(listed.messages).toHaveLength(2);
    const user = listed.messages[0];
    const assistant = listed.messages[1];
    expect(user?.role).toBe('user');
    expect(user?.text).toBe('Primer mensaje de prueba');
    expect(assistant?.role).toBe('assistant');
    expect(assistant?.text).toBe(REPLY_TEXT);
    expect(assistant?.tokenCount).toBe(5);
    expect(assistant?.tokenCountKind).toBe('exact');
    expect(assistant?.modelRef?.modelId).toBe('fake-model-a');
    expect(assistant?.reasoning).toBeNull();

    // Reopening the thread re-renders the history from persistence
    // (navigate away via a primary nav item; "Más" items need the menu open).
    await page.getByTestId('nav-projects').click();
    await page.getByTestId(`thread-${threadId}`).click();
    await expect(page.locator('.msg')).toHaveCount(2);
    await expect(page.locator('.msg').last()).toContainText(REPLY_TEXT);
  });

  test('cancellation preserves the stopped generation across sends, navigation and restart', async () => {
    fake.state.chunkDelayMs = 300;
    fake.state.chunks = Array.from({ length: 8 }, (_, index) => `chunk-${String(index)} `);
    await newThreadViaSidebar();
    await selectFirstModel();
    await typeAndSend('Mensaje que voy a cancelar');
    const threadId = await activeThreadId();
    // Wait until the first delta is on screen: the stream is provably in
    // flight on the wire before cancelling (no "cancelled before start" race).
    await expect(page.getByTestId('chat-streaming')).toContainText('chunk-0', {
      timeout: 10_000,
    });
    await page.getByTestId('cmp-stop').click();
    await expect(page.getByTestId('chat-cancelled')).toBeVisible();

    // The run ended cancelled and the partial produced before the stop is
    // persisted as a cancelled assistant message (R1-UX1-D7): the stopped
    // generation stays part of the visual history of the original turn.
    const runs = (await callViaBridge(page, 'runs.list', { threadId })) as { runs: RunLike[] };
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]?.status).toBe('cancelled');
    const listed = (await callViaBridge(page, 'messages.list', { threadId })) as {
      messages: MessageLike[];
    };
    expect(listed.messages).toHaveLength(2);
    expect(listed.messages[0]?.role).toBe('user');
    const stoppedId = listed.messages[1]?.id ?? '';
    expect(listed.messages[1]?.role).toBe('assistant');
    expect(listed.messages[1]?.status).toBe('cancelled');
    expect(listed.messages[1]?.text).toContain('chunk-0');
    expect(listed.messages[1]?.tokenCount).toBeNull();
    // The visual history shows the partial text and the stopped badge.
    await expect(page.getByTestId(`stopped-${stoppedId}`)).toBeVisible();
    await expect(page.locator('.msg').nth(1)).toContainText('chunk-0');

    // The provider server observed the client disconnect (H06: cancellation
    // reaches the provider, not just the local runtime).
    await expect.poll(() => fake.state.clientAborts, { timeout: 5_000 }).toBeGreaterThan(0);

    // A new send works on the same thread: the cancelled partial stays in the
    // history and never re-enters the inference context (R1-UX1-D7).
    fake.state.chunkDelayMs = 0;
    fake.state.chunks = ['Hola', ' desde', ' el', ' servidor', ' fake.'];
    await typeAndSend('Segundo mensaje tras cancelar');
    await expect(page.locator('.msg')).toHaveCount(4);
    await expect(page.locator('.msg').last()).toContainText(REPLY_TEXT);
    await expect(page.getByTestId(`stopped-${stoppedId}`)).toBeVisible();
    const afterSecond = (await callViaBridge(page, 'messages.list', { threadId })) as {
      messages: MessageLike[];
    };
    expect(afterSecond.messages.map((message) => message.status)).toEqual([
      'complete',
      'cancelled',
      'complete',
      'complete',
    ]);
    // The second completion request carries both user messages and no
    // assistant message: the cancelled partial was excluded from context.
    // (The fake's log is shared across tests, so requests are identified by
    // their message content, not by the model.)
    const followUp = fake.state.requests.filter((entry) =>
      entry.body?.messages?.some(
        (message) =>
          (typeof message.content === 'string'
            ? message.content
            : message.content.map((part) => part.text).join('')) === 'Segundo mensaje tras cancelar',
      ),
    );
    expect(followUp).toHaveLength(1);
    const secondRoles = followUp[0]?.body?.messages?.map((message) => message.role) ?? [];
    expect(secondRoles).not.toContain('assistant');
    expect(secondRoles.filter((role) => role === 'user')).toHaveLength(2);

    // Navigating away and back (R1-UX1-D9 thread identity) keeps the stopped
    // generation visible in the persisted history of the original thread.
    await newThreadViaSidebar();
    await page.getByTestId(`thread-${threadId}`).click();
    await expect(page.locator('.msg')).toHaveCount(4);
    await expect(page.getByTestId(`stopped-${stoppedId}`)).toBeVisible();

    // Closing and reopening the app with the same profile keeps the stopped
    // generation and the selected model (R1-UX1-D8 persistence).
    await app.close();
    app = await launchApp(USER_DATA_DIR);
    page = await app.firstWindow();
    await waitForReady(page);
    await page.getByTestId(`thread-${threadId}`).click();
    await expect(page.locator('.msg')).toHaveCount(4);
    await expect(page.locator('.msg').nth(1)).toContainText('chunk-0');
    await expect(page.getByTestId(`stopped-${stoppedId}`)).toBeVisible();
    const modelPill = page.getByTestId('cmp-model');
    await expect(modelPill).toBeEnabled({ timeout: 15_000 });
    await expect(modelPill.locator('.pl')).toHaveText('fake-model-a');
  });

  test('an active run survives renderer reconnection and a stop without output survives restart', async () => {
    await newThreadViaSidebar();
    await selectFirstModel();
    const sends = fake.state.requests.length;
    fake.state.holdBeforeOutput = true;
    let threadId: string;
    try {
      await typeAndSend('Detener antes del primer fragmento');
      threadId = await activeThreadId();
      await expect.poll(() => fake.state.requests.length).toBe(sends + 1);
      await newThreadViaSidebar();
      await expect(page.getByTestId('cmp-stop')).toHaveCount(0);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.reload());
      await waitForReady(page);
      await page.getByTestId('thread-' + threadId).click();
      await expect(page.getByTestId('cmp-stop')).toBeVisible();
      await page.getByTestId('cmp-stop').click();
      await expect(page.locator('[data-testid^="stopped-run-"]')).toBeVisible();
      expect(fake.state.requests).toHaveLength(sends + 1);
    } finally {
      fake.state.holdBeforeOutput = false;
    }
    await app.close();
    app = await launchApp(USER_DATA_DIR);
    page = await app.firstWindow();
    await waitForReady(page);
    await page.getByTestId('thread-' + threadId).click();
    await expect(page.locator('[data-testid^="stopped-run-"]')).toBeVisible();
    const history = (await callViaBridge(page, 'messages.list', { threadId })) as { messages: MessageLike[] };
    expect(history.messages.map((message) => message.role)).toEqual(['user']);
  });

  test('the UI reconciles a terminal write and compensation blocked by SQLite without another inference', async () => {
    await newThreadViaSidebar();
    await selectFirstModel();
    const requestsBefore = fake.state.requests.length;
    const previousChunks = fake.state.chunks;
    fake.state.holdBeforeOutput = true;
    fake.state.chunks = [];
    try {
      await typeAndSend('Resultado sin confirmar');
      const threadId = await activeThreadId();
      await expect.poll(() => fake.state.requests.length).toBe(requestsBefore + 1);
      const lock = new DatabaseSync(join(USER_DATA_DIR, 'studio.db'));
      try {
        lock.exec('BEGIN IMMEDIATE');
        fake.state.holdBeforeOutput = false;
        await expect(page.getByTestId('chat-reconcile-run')).toBeVisible({ timeout: 25_000 });
        lock.exec('ROLLBACK');
      } finally {
        lock.close();
      }
      await page.getByTestId('chat-reconcile-run').click();
      await expect(page.getByTestId('chat-reconcile-run')).toHaveCount(0);
      const result = (await callViaBridge(page, 'runs.list', { threadId })) as { runs: RunLike[] };
      expect(result.runs.map((run) => run.status)).toEqual(['failed']);
      expect(fake.state.requests).toHaveLength(requestsBefore + 1);
      await expect(page.locator('.msg')).toHaveCount(1);
    } finally {
      fake.state.holdBeforeOutput = false;
      fake.state.chunks = previousChunks;
    }
  });

  test('domain errors offer the matching action', async () => {
    // AUTH_INVALID offers the provider settings action.
    fake.state.failStatus = 401;
    const secretMarker = 'CAS_FAKE_HTTP_ERROR_MARKER';
    fake.state.failDetail = secretMarker;
    await newThreadViaSidebar();
    await selectFirstModel();
    await typeAndSend('Mensaje que falla con autenticación');
    await expect(page.getByTestId('chat-error')).toBeVisible();
    await expect(page.getByTestId('chat-error')).toContainText('AUTH_INVALID');
    await expect(page.getByTestId('chat-error')).not.toContainText(secretMarker);
    await page.getByTestId('chat-error-settings').click();
    await expect(page.getByTestId('settings-modal')).toBeVisible();
    await page.getByTestId('settings-close').click();
    await expect(page.getByTestId('settings-modal')).toHaveCount(0);

    // A rate limit that asks for too long a wait pauses the run, which can be continued.
    fake.state.failStatus = 429;
    fake.state.failDetail = 'Slow down';
    fake.state.failRetryAfter = '600';
    await newThreadViaSidebar();
    await selectFirstModel();
    await typeAndSend('Mensaje que falla con límite de tasa');
    const paused = page.getByTestId('chat-interrupted');
    await expect(paused).toContainText('pide esperar');
    await expect(paused).not.toContainText('Slow down');

    // Continuing is not offered before that time.
    await expect(paused.locator('[data-testid^="resume-run-"]')).toBeDisabled();
    await expect(paused).toHaveCount(1);

    // Cleanup: the fake server answers normally again.
    fake.state.failStatus = null;
    fake.state.failDetail = '';
    fake.state.failRetryAfter = null;
  });

  test('a retry is shown with its wait, and a paused run is still paused after a restart', async () => {
    fake.state.failStatus = 503;
    fake.state.failDetail = 'busy';
    fake.state.failRetryAfter = '4';
    await newThreadViaSidebar();
    await selectFirstModel();
    await typeAndSend('Mensaje que se reintenta');
    const threadId = await activeThreadId();
    try {
      const status = page.getByTestId('run-status');
      await expect(status).toContainText('El proveedor pide esperar (reintento 1 de 3)');
      await expect(status).toContainText(/en \d s/);
    } finally {
      fake.state.failStatus = null;
      fake.state.failDetail = '';
      fake.state.failRetryAfter = null;
    }
    await expect
      .poll(async () => {
        const { runs } = (await callViaBridge(page, 'runs.list', { threadId })) as { runs: RunLike[] };
        return runs.map((run) => run.status);
      })
      .toEqual(['completed']);

    fake.state.failStatus = 429;
    fake.state.failRetryAfter = '600';
    try {
      await typeAndSend('Mensaje que queda en pausa');
      await expect(page.getByTestId('chat-interrupted')).toContainText('pide esperar');
      await expect
        .poll(async () => {
          const { runs } = (await callViaBridge(page, 'runs.list', { threadId })) as { runs: RunLike[] };
          return runs.find((run) => run.status === 'interrupted');
        })
        .toMatchObject({ stopReason: 'provider_wait' });
    } finally {
      fake.state.failStatus = null;
      fake.state.failRetryAfter = null;
    }
    await app.close();
    app = await launchApp(USER_DATA_DIR);
    page = await app.firstWindow();
    await waitForReady(page);
    await page.getByTestId(`thread-${threadId}`).click();
    const paused = page.getByTestId('chat-interrupted');
    await expect(paused).toContainText('pide esperar');
    await expect(paused.locator('[data-testid^="resume-run-"]')).toBeDisabled();
    await expect(paused.locator('[data-testid^="discard-run-"]')).toBeEnabled();
  });

  test('the title menu confirms deletion during a run and history cannot reopen the deleted thread', async () => {
    await newThreadViaSidebar();
    await selectFirstModel();
    fake.state.holdBeforeOutput = true;
    try {
      await typeAndSend('Conversación descartable');
      const threadId = await activeThreadId();
      await expect(page.getByTestId('cmp-stop')).toBeVisible();
      await page.getByTestId('h1-title-btn').click();
      const deleteItem = page.getByTestId('menu-item-delete');
      await expect(deleteItem).toBeVisible();
      await deleteItem.click();
      const dialog = page.getByRole('alertdialog');
      await captureReviewState(page, 'eliminar-con-generacion');
      await expect(dialog).toContainText('Se detendrá la generación');
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('h1-title-btn')).toBeFocused();
      await expect(page.getByTestId(`thread-${threadId}`)).toBeVisible();
      await expect(page.getByTestId('cmp-stop')).toBeVisible();
      await page.getByTestId('h1-title-btn').click();
      await deleteItem.click();
      await dialog.getByTestId('conversation-dialog-submit').click();
      await expect(page.getByTestId('home')).toBeVisible();
      await expect(page.getByTestId(`thread-${threadId}`)).toHaveCount(0);
      await page.keyboard.press('Alt+ArrowLeft');
      await page.keyboard.press('Alt+ArrowRight');
      await expect(page.getByTestId('h1-title-btn')).toHaveCount(0);
    } finally {
      fake.state.holdBeforeOutput = false;
    }
  });

  test('renames through a dialog and restores focus on cancel and save', async () => {
    const created = (await callViaBridge(page, 'threads.create', {
      title: 'Nombre anterior',
      mode: 'chat',
    })) as { thread: ThreadLike };
    await page.getByTestId(`thread-${created.thread.id}`).click();
    const title = page.getByTestId('h1-title-btn');
    await title.click();
    await page.getByTestId('menu-item-rename').click();
    const dialog = page.getByTestId('conversation-rename-dialog');
    const field = dialog.getByTestId('conversation-rename-input');
    await captureReviewState(page, 'renombrar');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Nombre anterior');
    await field.fill('   ');
    await expect(dialog.getByTestId('conversation-dialog-submit')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(title).toBeFocused();
    const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    await page.setViewportSize({ width: 500, height: 540 });
    await title.click();
    await page.getByTestId('menu-item-rename').click();
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(500);
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(540);
    await captureReviewState(page, 'renombrar-compacto');
    await field.fill('Nombre actualizado');
    await field.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(title).toContainText('Nombre actualizado');
    await expect(title).toBeFocused();
    await page.setViewportSize(viewport);
  });

  test('the global search modal opens with Ctrl+K, finds threads and opens them (B.4)', async () => {
    // A conversation with a distinctive title, created through the bridge.
    const created = (await callViaBridge(page, 'threads.create', {
      title: 'Plan de migración B4',
      mode: 'chat',
    })) as { thread: ThreadLike };
    expect(created.thread.id).toBeTruthy();

    // Ctrl+K opens the modal over the current screen and focuses the input.
    await page.keyboard.press('Control+k');
    const modal = page.getByTestId('search-modal');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('search-input')).toBeFocused();

    // Without a query the modal shows recents and quick actions.
    await expect(modal.getByText('Recientes')).toBeVisible();
    await expect(modal.getByText('Acciones rápidas')).toBeVisible();

    // A real threads.search query: the row highlights the match in the title
    // and the category chip carries the hit count.
    await page.getByTestId('search-input').fill('migración');
    await expect(modal.getByTestId('search-row-0')).toContainText('Plan de migración B4');
    await expect(modal.getByTestId('search-row-0').locator('mark')).toHaveText('migración');
    await expect(modal.getByTestId('search-cat-count')).toHaveText('1');

    // Enter opens the conversation and records it as recent.
    await page.keyboard.press('Enter');
    await expect(modal).toHaveCount(0);
    await expect(page.getByTestId('chat')).toBeVisible();
    await expect(page.getByTestId(`thread-${created.thread.id}`)).toHaveAttribute('aria-current', 'true');

    // Reopening shows the opened thread first (recents), Escape closes.
    await page.keyboard.press('Control+k');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('search-row-0')).toContainText('Plan de migración B4');
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });
});
