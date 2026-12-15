import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type {
  AttachmentDTO,
  ChatWidth,
  MessageDTO,
  ModelRef,
  ProviderDTO,
  ProviderModel,
  RunDTO,
  ThreadSummary,
} from '@cas/protocol';
import type { LiveRunState } from '../live-runs';
import { ChatView, type ChatClient } from './ChatView';

const TS = '2026-01-01T00:00:00.000Z';
const THREAD_ID = `thr_${'0'.repeat(25)}1`;
const RUN_ID = `run_${'0'.repeat(25)}1`;
const OTHER_RUN_ID = `run_${'0'.repeat(25)}2`;
const OTHER_THREAD_ID = `thr_${'0'.repeat(25)}2`;
const MSG_USER = `msg_${'0'.repeat(25)}1`;
const MSG_ASSISTANT = `msg_${'0'.repeat(25)}2`;
const PROV_ID = `prv_${'0'.repeat(25)}1`;
const ATT_ID = `att_${'0'.repeat(25)}1`;

/** A stored image attachment of a sent message (CAS 0.0.8 E3). */
const imageAttachment: AttachmentDTO = {
  id: ATT_ID,
  messageId: MSG_USER,
  threadId: THREAD_ID,
  name: 'foto.png',
  mimeType: 'image/png',
  kind: 'image',
  sizeBytes: 2048,
  sha256: 'a'.repeat(64),
  status: 'ready',
  extractedChars: null,
  createdAt: TS,
};

const thread: ThreadSummary = {
  id: THREAD_ID,
  title: 'Charla de pruebas',
  mode: 'chat',
  status: 'active',
  createdAt: TS,
  updatedAt: TS,
  lastMessageAt: null,
};

const provider: ProviderDTO = {
  id: PROV_ID,
  kind: 'openai-compatible',
  name: 'Basalt',
  location: 'local',
  baseUrl: 'http://127.0.0.1:8080/v1',
  credentialId: null,
  credentialHint: null,
  settings: {},
  enabled: true,
  createdAt: TS,
  updatedAt: TS,
};

const model: ProviderModel = {
  id: 'Qwen4-35B-A3B',
  providerId: PROV_ID,
  displayName: 'Qwen4 35B',
  contextWindow: 196608,
  maxOutputTokens: 32000,
  capabilities: ['streaming'],
  source: 'provider_api',
  contextWindowOverride: null,
  maxOutputTokensOverride: null,
  toolCallingOverride: null,
};

const MODEL_REF: ModelRef = { providerId: PROV_ID, modelId: model.id };

const PLACEMENT = {
  runtime: { location: 'local' as const },
  inference: {
    kind: 'model' as const,
    location: 'local-engine' as const,
    providerId: PROV_ID,
    modelId: model.id,
  },
};

function message(overrides: Partial<MessageDTO> = {}): MessageDTO {
  return {
    id: MSG_USER,
    threadId: THREAD_ID,
    role: 'user',
    text: 'Hola',
    reasoning: null,
    modelRef: null,
    runId: null,
    tokenCount: null,
    tokenCountKind: null,
    status: 'complete',
    createdAt: TS,
    ...overrides,
  };
}

interface FakeClientOptions {
  messages?: MessageDTO[];
  /** Staged attachments `attachments.stage` answers with; derived from the request by default. */
  staged?: AttachmentDTO[];
  /** Forces `attachments.stage` to answer with nothing (rejected files). */
  stageEmpty?: boolean;
  active?: { runId: string; ref: ModelRef; text: string; reasoning: string; needsReconciliation: boolean };
  cancellations?: { runId: string; triggerMessageId: string }[];
  failures?: { runId: string; triggerMessageId: string; error: unknown }[];
  providers?: ProviderDTO[];
  models?: ProviderModel[];
  failMessages?: boolean;
  /** Forces `chat.send` to fail: the queue must keep the whole unit. */
  failSend?: boolean;
  unconfirmed?: { runId: string; stillRunning: boolean }[];
  interruptedRuns?: RunDTO[];
  toolCalls?: unknown[];
  agents?: unknown[];
  projects?: unknown[];
  plan?: unknown;
  plans?: unknown[];
}

function interruptedRun(overrides: Partial<RunDTO> = {}): RunDTO {
  return {
    id: RUN_ID,
    threadId: THREAD_ID,
    triggerMessageId: MSG_USER,
    modelRef: MODEL_REF,
    placement: PLACEMENT,
    status: 'interrupted',
    startedAt: TS,
    endedAt: TS,
    error: null,
    usage: null,
    durationMs: null,
    ...overrides,
  };
}

interface FakeClient extends ChatClient {
  readonly requests: { method: string; params: unknown }[];
  emit(event: string, payload: unknown): void;
}

function fakeClient(options: FakeClientOptions = {}): FakeClient {
  const handlers = new Map<string, Set<(payload: unknown, seq?: number) => void>>();
  const requests: { method: string; params: unknown }[] = [];
  const client: FakeClient = {
    requests,
    request: vi.fn(async (method: string, params?: unknown) => {
      requests.push({ method, params });
      switch (method) {
        case 'messages.list':
          if (options.failMessages === true) {
            throw new Error('db offline');
          }
          return { messages: options.messages ?? [], active: options.active ?? null, cancellations: options.cancellations ?? [], failures: options.failures ?? [], unconfirmed: options.unconfirmed ?? [] };
        case 'providers.list':
          return { providers: options.providers ?? [provider] };
        case 'models.list':
          return { models: options.models ?? [model] };
        case 'chat.send':
          if (options.failSend === true) {
            throw new Error('provider offline');
          }
          return { threadId: THREAD_ID, runId: RUN_ID, userMessageId: MSG_USER };
        case 'run.cancel':
          delete options.active;
          return { runId: RUN_ID, status: 'cancelled' };
        case 'runs.list':
          return { runs: options.interruptedRuns ?? [] };
        case 'run.resume':
          return { runId: RUN_ID, status: 'streaming' };
        case 'toolCalls.list':
          return { toolCalls: options.toolCalls ?? [] };
        case 'run.discard':
          return { ok: true };
        case 'agents.list':
          return { agents: options.agents ?? [] };
        case 'projects.list':
          return { projects: options.projects ?? [] };
        case 'context.get':
          return { plan: options.plan, usage: { runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: true } };
        case 'plan.list':
          return { plans: options.plans ?? [] };
        case 'threads.assign':
          return { thread };
        case 'attachments.stage': {
          const stageParams = params as { files: { name: string; sizeBytes: number; data?: string }[] };
          // No base64 arrived: the renderer could not read the file bytes.
          if (stageParams.files.some((file) => typeof file.data !== 'string' || file.data === '')) {
            throw new Error('the file could not be read');
          }
          return {
            staged:
              options.stageEmpty === true
                ? []
                : options.staged ??
                  stageParams.files.map((file, index) => ({
                    ...imageAttachment,
                    id: `${ATT_ID.slice(0, -1)}${String(index + 2)}`,
                    name: file.name,
                    sizeBytes: file.sizeBytes,
                    messageId: null,
                  })),
          };
        }
        case 'attachments.pick':
          return { staged: [], skipped: 0 };
        case 'attachments.remove':
          return { ok: true };
        case 'attachments.image':
          return { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
        default:
          throw new Error(`unexpected method ${method}`);
      }
    }),
    onEvent: (event, handler) => {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
      return () => {
        set.delete(handler);
      };
    },
    emit: (event, payload) => {
      act(() => {
        for (const handler of [...(handlers.get(event) ?? [])]) {
          handler(payload);
        }
      });
    },
  };
  return client;
}

function renderChat(
  client: FakeClient,
  overrides: {
    modelRef?: ModelRef | null;
    interactive?: boolean;
    chatWidth?: ChatWidth;
    threadOverride?: ThreadSummary;
    embeddedProject?: boolean;
    getLiveRun?: (threadId: string) => LiveRunState | null;
    onFork?: ((messageId: string, include: boolean, text: string) => void) | undefined;
  } = {},
) {
  const onModelRefChange = vi.fn();
  const onOpenSettings = vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <ChatView
        client={client}
        thread={overrides.threadOverride ?? thread}
        chatWidth={overrides.chatWidth ?? 'normal'}
        modelRef={overrides.modelRef ?? null}
        onModelRefChange={onModelRefChange}
        getLiveRun={overrides.getLiveRun}
        onOpenSettings={onOpenSettings}
        interactive={overrides.interactive ?? true}
        embeddedProject={overrides.embeddedProject ?? false}
        onFork={overrides.onFork}
      />
    </I18nextProvider>,
  );
  return { ...result, onModelRefChange, onOpenSettings };
}

async function loadChat(): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByTestId('chat-loading')).toBeNull();
  });
}

it.each([false, true])('reserves the measured overlay height inside the conversation scrollport (project: %s)', async (embeddedProject) => {
  let dockHeight = 120.3;
  const observe = vi.fn();
  const disconnect = vi.fn();
  let resize: ResizeObserverCallback | undefined;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this.classList.contains('composer-dock') ? dockHeight : 0;
    return { top: 0, left: 0, right: 0, bottom: height, x: 0, y: 0, width: 0, height, toJSON: () => ({}) };
  });
  const view = renderChat(fakeClient({ messages: [message()] }), { embeddedProject });
  try {
    await loadChat();
    const scroll = screen.getByTestId('chat-scroll');
    const dock = scroll.parentElement?.querySelector<HTMLElement>('.composer-dock');
    expect(scroll.parentElement?.classList.contains('chat-viewport-overlay')).toBe(true);
    expect(observe).toHaveBeenCalledWith(dock);
    expect(scroll.style.getPropertyValue('--composer-clearance')).toBe('121px');
    dockHeight = 207;
    Object.defineProperty(scroll, 'offsetWidth', { value: 650 });
    Object.defineProperty(scroll, 'clientWidth', { value: 642 });
    act(() => resize?.([], {} as ResizeObserver));
    expect(scroll.style.getPropertyValue('--composer-clearance')).toBe('207px');
    expect(dock?.style.getPropertyValue('--scrollbar-gutter')).toBe('8px');
  } finally {
    view.unmount();
    rect.mockRestore();
    vi.unstubAllGlobals();
  }
});

/** Types a draft and sends it; the model must already be selected (prop). */
async function sendDraft(client: FakeClient, text = 'Cuentame algo'): Promise<void> {
  fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: text } });
  fireEvent.click(screen.getByTestId('cmp-send'));
  await waitFor(() => {
    expect(client.requests.some((entry) => entry.method === 'chat.send')).toBe(true);
  });
}

/** Sends and emits run.created so the live bubble is open. */
async function startStreaming(client: FakeClient): Promise<void> {
  await sendDraft(client);
  client.emit('run.created', {
    runId: RUN_ID,
    threadId: THREAD_ID,
    modelRef: MODEL_REF,
    placement: PLACEMENT,
    at: TS,
  });
  await waitFor(() => {
    expect(screen.getByTestId('chat-streaming')).toBeTruthy();
  });
}

beforeAll(async () => {
  await initI18n('es');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ChatView', () => {
  it('shows a draft composer and creates one conversation only on its first valid send', async () => {
    const client = fakeClient();
    const create = vi.fn(async () => thread);
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={client} thread={null} draftMode="chat" chatWidth="normal"
          modelRef={MODEL_REF} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()}
          onCreateThread={create} interactive />
      </I18nextProvider>,
    );
    expect(screen.getByTestId('home')).toBeTruthy();
    // E1: the Work home note is gone; Work features live in Chat and projects.
    expect(screen.queryByTestId('home-work-note')).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(client.requests.some(({ method }) => method === 'messages.list' || method === 'runs.list')).toBe(false);

    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'Primer mensaje' } });
    await waitFor(() => expect(screen.getByTestId('cmp-send')).not.toHaveProperty('disabled', true));
    fireEvent.click(screen.getByTestId('cmp-send'));
    await waitFor(() => expect(client.requests).toContainEqual({
      method: 'chat.send',
      params: { threadId: thread.id, text: 'Primer mensaje', modelRef: MODEL_REF },
    }));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('renders the persisted history with metrics, reasoning fold and model meta', async () => {
    const client = fakeClient({
      messages: [
        message(),
        message({
          id: MSG_ASSISTANT,
          role: 'assistant',
          text: '**Listo**',
          reasoning: 'pensando un poco',
          modelRef: MODEL_REF,
          tokenCount: 42,
          tokenCountKind: 'exact',
        }),
      ],
    });
    renderChat(client);
    await loadChat();
    expect(screen.getByText('Hola')).toBeTruthy();
    expect(screen.getByText('Listo')).toBeTruthy();
    expect(screen.getByText('Razonamiento completado')).toBeTruthy();
    expect(screen.getByText('pensando un poco')).toBeTruthy();
    const metrics = screen.getByTestId(`tokens-${MSG_ASSISTANT}`);
    expect(metrics.textContent).toContain('42 tokens');
    expect(metrics.getAttribute('aria-label')).toContain('exactos');
    expect(screen.getByText(/Qwen4 35B · Basalt/)).toBeTruthy();
  });

  it('distinguishes estimated token counts from exact ones', async () => {
    const client = fakeClient({
      messages: [
        message({
          id: MSG_ASSISTANT,
          role: 'assistant',
          text: 'x',
          tokenCount: 7,
          tokenCountKind: 'estimate',
        }),
      ],
    });
    renderChat(client);
    await loadChat();
    const metrics = screen.getByTestId(`tokens-${MSG_ASSISTANT}`);
    expect(metrics.textContent).toContain('≈');
    expect(metrics.getAttribute('aria-label')).toContain('estimado');
  });

  it('marks cancelled partial messages with the stopped-generation badge', async () => {
    const client = fakeClient({
      messages: [
        message({
          id: MSG_ASSISTANT,
          role: 'assistant',
          text: 'respuesta parcial',
          status: 'cancelled',
        }),
      ],
    });
    renderChat(client);
    await loadChat();
    expect(screen.getByText('respuesta parcial')).toBeTruthy();
    expect(screen.getByTestId(`stopped-${MSG_ASSISTANT}`).textContent).toBe(
      'Generación detenida',
    );
  });

  it('does not show the stopped badge for complete messages', async () => {
    const client = fakeClient({
      messages: [message({ id: MSG_ASSISTANT, role: 'assistant', text: 'listo' })],
    });
    renderChat(client);
    await loadChat();
    expect(screen.getByText('listo')).toBeTruthy();
    expect(screen.queryByTestId(`stopped-${MSG_ASSISTANT}`)).toBeNull();
  });

  it('streams deltas into the live bubble and finalizes on completion', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'Par' });
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'cial' });
    expect(screen.getByTestId('chat-streaming').textContent).toContain('Parcial');
    client.emit('run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'completed',
      assistantMessageId: MSG_ASSISTANT,
      usage: null,
      durationMs: 12,
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-streaming')).toBeNull();
    });
    expect(client.requests.filter((entry) => entry.method === 'messages.list').length).toBeGreaterThan(1);
  });

  it('splits reasoning deltas from text deltas', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'reasoning', text: 'pienso' });
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'respondo' });
    const streaming = screen.getByTestId('chat-streaming');
    expect(streaming.textContent).toContain('respondo');
    expect(streaming.querySelector('.rsn-b')?.textContent).toBe('pienso');
  });

  it('groups successive reasoning and tool calls, preserves a text break and stops the bulb on Pi settlement', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    const streaming = screen.getByTestId('chat-streaming');
    const delta = (part: 'reasoning' | 'text', text: string, offset: number, textOffset: number, afterCallId?: string) =>
      client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part, text, offset,
        boundary: { part, offset, textOffset, afterCallId, at: TS } });
    delta('reasoning', 'Primer análisis', 0, 0);
    expect(streaming.querySelector('.rsn > button.live [data-icon="bulb"]')).toBeTruthy();
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'reasoning', text: '', settled: true });
    expect(streaming.querySelector('.rsn > button.live')).toBeNull();
    client.emit('tool.call', {
      id: `tcl_${'0'.repeat(25)}1`, runId: RUN_ID, threadId: THREAD_ID, seq: 0,
      providerCallId: 'read-one', textOffset: 0, toolName: 'fs.read_file', toolVersion: '1',
      trustLevel: 'N1', effects: ['read_fs'], status: 'succeeded', inputSummary: '{}', view: null,
      resultText: null, resultTruncated: false, errorCode: null, approvalId: null, operationDigest: null,
      checkpointId: null, startedAt: TS, endedAt: TS, durationMs: 1,
    });
    delta('reasoning', 'Segundo análisis', 15, 0, 'read-one');
    const block = streaming.querySelector('.rsn-group')!;
    expect(block.querySelector('button.live')).toBeTruthy();
    // The collapsed header describes the real operations (Claude Desktop parity), not a generic label.
    const header = block.querySelector('button')!;
    expect(header.textContent).toContain('Leyó 1 archivo');
    expect(header.textContent).not.toContain('Razonamiento y herramientas');
    expect(header.querySelector('[data-icon="bulb"]')).toBeNull();
    // The nested group opens straight into its rows: no line repeats the header.
    expect(block.querySelector('.rsn-b')?.querySelector('.tool-summary')).toBeNull();
    expect(block.querySelector('.rsn-b')?.textContent).toMatch(/Primer análisis.*Segundo análisis/);
    delta('text', 'Mensaje intermedio', 0, 0, 'read-one');
    delta('reasoning', 'Análisis posterior', 31, 18, 'read-one');
    expect(streaming.querySelectorAll('.rsn')).toHaveLength(2);
    expect(streaming.querySelector('.rsn-group')).toBe(block);
    expect(block.querySelector('button.live')).toBeNull();
  });

  it('hides the reasoning selector when the model admits no configurable reasoning (UX-02)', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    // The shared fixture model has no `reasoning` capability.
    expect(screen.queryByTestId('cmp-reasoning')).toBeNull();
    fireEvent.click(screen.getByTestId('cmp-model'));
    expect(screen.queryByTestId('menu-item-reasoning-default')).toBeNull();
  });

  it('selects the supported effort inside the model menu and uses it for the request', async () => {
    const client = fakeClient({ models: [{ ...model, capabilities: ['streaming', 'reasoning_effort'] }] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    fireEvent.click(screen.getByTestId('cmp-model'));
    fireEvent.click(await screen.findByTestId('menu-item-reasoning-high'));
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'Check an edge case' } });
    fireEvent.click(screen.getByTestId('cmp-send'));
    await waitFor(() => expect(client.requests.find((entry) => entry.method === 'chat.send')?.params).toMatchObject({
      modelRef: MODEL_REF, reasoningSettings: { effort: 'high' },
    }));
  });

  it('cancels the run and shows the stopped notice without consolidating text', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'medio' });
    fireEvent.click(screen.getByTestId('cmp-stop'));
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'run.cancel')).toBe(true);
    });
    client.emit('run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'cancelled',
      assistantMessageId: null,
      usage: null,
      durationMs: 9,
    });
    expect(screen.getByTestId('chat-cancelled').textContent).toContain('Generación detenida.');
    expect(screen.queryByText('medio')).toBeNull();
  });

  it('stops generation with Escape only while interactive', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF, interactive: false });
    await loadChat();
    await startStreaming(client);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(client.requests.some((entry) => entry.method === 'run.cancel')).toBe(false);
    cleanup();
    const client2 = fakeClient();
    renderChat(client2, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client2);
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(client2.requests.some((entry) => entry.method === 'run.cancel')).toBe(true);
    });
  });

  it('shows the error notice with the domain code when the run fails', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.failed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      error: { code: 'AUTH_INVALID', message: 'clave invalida', retryable: false },
    });
    const notice = screen.getByTestId('chat-error');
    expect(notice.textContent).toContain('AUTH_INVALID');
    expect(notice.textContent).toContain('La clave de API fue rechazada');
    expect(notice.textContent).toContain('Basalt');
    expect(notice.textContent).toContain('clave invalida');
    expect(screen.queryByTestId('chat-streaming')).toBeNull();
  });

  it('ignores events from other runs and threads', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.created', {
      runId: OTHER_RUN_ID,
      threadId: OTHER_THREAD_ID,
      modelRef: MODEL_REF,
      placement: PLACEMENT,
      at: TS,
    });
    client.emit('run.delta', {
      runId: OTHER_RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'ajeno',
    });
    expect(screen.getByTestId('chat-streaming').textContent).not.toContain('ajeno');
  });

  it('adopts the live run of the thread across navigation (R1-UX1-D9)', async () => {
    const client = fakeClient();
    const live: LiveRunState = {
      runId: RUN_ID,
      threadId: THREAD_ID,
      ref: MODEL_REF,
      text: 'parcial ',
      reasoning: '',
    };
    renderChat(client, { getLiveRun: () => live });
    await loadChat();
    expect(screen.getByTestId('chat-streaming')).toBeTruthy();
    expect(screen.getByTestId('chat-streaming').textContent).toContain('parcial');
    expect(screen.getByTestId('cmp-stop')).toBeTruthy();
    client.emit('run.delta', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      part: 'text',
      text: 'texto',
    });
    expect(screen.getByTestId('chat-streaming').textContent).toContain('parcial texto');
    fireEvent.click(screen.getByTestId('cmp-stop'));
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'run.cancel')).toBe(true);
    });
  });

  it('does not adopt a live run belonging to another thread', async () => {
    const client = fakeClient();
    const live: LiveRunState = {
      runId: RUN_ID,
      threadId: THREAD_ID,
      ref: MODEL_REF,
      text: 'ajeno',
      reasoning: '',
    };
    renderChat(client, {
      threadOverride: { ...thread, id: OTHER_THREAD_ID },
      getLiveRun: (threadId) => (threadId === THREAD_ID ? live : null),
    });
    await loadChat();
    expect(screen.queryByTestId('chat-streaming')).toBeNull();
  });

  it('reconciles a fast terminal reply that raced the mount fetch', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client);
    await loadChat();
    const listCalls = (): number =>
      client.requests.filter((entry) => entry.method === 'messages.list').length;
    const before = listCalls();
    client.emit('run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'completed',
      assistantMessageId: MSG_ASSISTANT,
      usage: null,
      durationMs: 5,
    });
    await waitFor(() => {
      expect(listCalls()).toBe(before + 1);
    });
  });

  it('clears the adopted stream when its terminal event lands', async () => {
    const client = fakeClient();
    const live: LiveRunState = {
      runId: RUN_ID,
      threadId: THREAD_ID,
      ref: MODEL_REF,
      text: 'parcial',
      reasoning: '',
    };
    renderChat(client, { getLiveRun: () => live });
    await loadChat();
    expect(screen.getByTestId('chat-streaming')).toBeTruthy();
    client.emit('run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'cancelled',
      assistantMessageId: MSG_ASSISTANT,
      usage: null,
      durationMs: 5,
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-streaming')).toBeNull();
    });
    expect(screen.getByTestId('chat-cancelled')).toBeTruthy();
  });

  it('offers the provider settings when no model is configured', async () => {
    const client = fakeClient({ providers: [], models: [] });
    const { onOpenSettings } = renderChat(client);
    await loadChat();
    expect(screen.getByTestId('chat-no-models')).toBeTruthy();
    expect(screen.getByTestId('cmp-model').textContent).toContain('Selecciona un modelo');
    expect((screen.getByTestId('cmp-send') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('chat-open-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('reports a failed history load honestly', async () => {
    const client = fakeClient({ failMessages: true });
    renderChat(client);
    await waitFor(() => {
      expect(screen.getByTestId('chat-load-error')).toBeTruthy();
    });
    expect(screen.getByTestId('chat-load-error').textContent).toContain('db offline');
  });

  it('notifies the parent when the model selection changes', async () => {
    const client = fakeClient();
    const { onModelRefChange } = renderChat(client);
    await loadChat();
    fireEvent.click(screen.getByTestId('cmp-model'));
    fireEvent.click(screen.getByTestId(`menu-item-model-${PROV_ID}-${model.id}`));
    expect(onModelRefChange).toHaveBeenCalledWith(MODEL_REF);
  });

  it('keeps a restored selection unusable when its provider is disabled', async () => {
    const client = fakeClient({ providers: [{ ...provider, enabled: false }] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const pill = screen.getByTestId('cmp-model');
    expect(pill.textContent).toContain('Selecciona un modelo');
    expect(pill.querySelector('.pv-st.err')).toBeTruthy();
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'hola' } });
    expect((screen.getByTestId('cmp-send') as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps a restored selection unusable when its model was removed', async () => {
    const client = fakeClient({ models: [] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    expect(screen.getByTestId('cmp-model').querySelector('.pv-st.err')).toBeTruthy();
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'hola' } });
    expect((screen.getByTestId('cmp-send') as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the draft with the selected model and clears the input', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    expect((screen.getByTestId('cmp-send') as HTMLButtonElement).disabled).toBe(true);
    await sendDraft(client, 'primer mensaje');
    const send = client.requests.find((entry) => entry.method === 'chat.send');
    expect(send?.params).toEqual({
      threadId: THREAD_ID,
      text: 'primer mensaje',
      modelRef: MODEL_REF,
    });
    await waitFor(() => {
      expect((screen.getByTestId('cmp-input') as HTMLTextAreaElement).value).toBe('');
    });
  });

  it('Enter sends and Shift+Enter does not', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const input = screen.getByTestId('cmp-input');
    fireEvent.change(input, { target: { value: 'hola' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(client.requests.some((entry) => entry.method === 'chat.send')).toBe(false);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'chat.send')).toBe(true);
    });
  });

  it('applies the chat width preference to the root element', async () => {
    const client = fakeClient();
    const { container } = renderChat(client, { chatWidth: 'wide' });
    await loadChat();
    expect(container.querySelector('.chat')?.classList.contains('chat-w-wide')).toBe(true);
  });

  it('shows the interrupted-run banner and resumes the run into the live bubble', async () => {
    const client = fakeClient({
      messages: [message()],
      interruptedRuns: [interruptedRun()],
    });
    renderChat(client);
    await loadChat();
    expect(screen.getByTestId('chat-interrupted')).toBeTruthy();
    expect(screen.getByTestId(`interrupted-run-${RUN_ID}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId(`resume-run-${RUN_ID}`));
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'run.resume')).toBe(true);
    });
    expect(client.requests.find((entry) => entry.method === 'run.resume')?.params).toEqual({
      runId: RUN_ID,
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-interrupted')).toBeNull();
    });
    // The resumed run streams under its original id: deltas land in the bubble.
    expect(screen.getByTestId('chat-streaming')).toBeTruthy();
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'reanudado' });
    expect(screen.getByTestId('chat-streaming').textContent).toContain('reanudado');
    client.emit('run.completed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      status: 'completed',
      assistantMessageId: MSG_ASSISTANT,
      usage: null,
      durationMs: 12,
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-streaming')).toBeNull();
    });
  });

  it('discards the interrupted run without resuming it', async () => {
    const client = fakeClient({
      messages: [message()],
      interruptedRuns: [interruptedRun()],
    });
    renderChat(client);
    await loadChat();
    fireEvent.click(screen.getByTestId(`discard-run-${RUN_ID}`));
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'run.discard')).toBe(true);
    });
    expect(client.requests.find((entry) => entry.method === 'run.discard')?.params).toEqual({
      runId: RUN_ID,
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-interrupted')).toBeNull();
    });
    expect(client.requests.some((entry) => entry.method === 'run.resume')).toBe(false);
    expect(screen.queryByTestId('chat-streaming')).toBeNull();
  });

  it('adopts a run that re-enters the active set via run.state (no run.created)', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client);
    await loadChat();
    client.emit('run.state', { runId: RUN_ID, threadId: THREAD_ID, status: 'streaming', at: TS });
    await waitFor(() => {
      expect(screen.getByTestId('chat-streaming')).toBeTruthy();
    });
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'vivo' });
    expect(screen.getByTestId('chat-streaming').textContent).toContain('vivo');
    // Terminal statuses do not re-adopt the run.
    client.emit('run.state', { runId: OTHER_RUN_ID, threadId: THREAD_ID, status: 'completed', at: TS });
    expect(screen.getByTestId('chat-streaming').textContent).toContain('vivo');
  });

  it('ignores run.state events from other threads', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client);
    await loadChat();
    client.emit('run.state', { runId: RUN_ID, threadId: OTHER_THREAD_ID, status: 'streaming', at: TS });
    expect(screen.queryByTestId('chat-streaming')).toBeNull();
  });

  it('offers the provider settings for auth failures', async () => {
    const client = fakeClient({ messages: [message()] });
    const { onOpenSettings } = renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.failed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      error: { code: 'AUTH_INVALID', message: 'clave invalida', retryable: false },
    });
    const settingsButton = screen.getByTestId('chat-error-settings');
    expect(settingsButton.textContent).toContain('Revisar proveedor');
    expect(screen.queryByTestId('chat-error-retry')).toBeNull();
    fireEvent.click(settingsButton);
    expect(onOpenSettings).toHaveBeenCalledWith('providers');
  });

  it('offers a retry that resends the last user message for transient failures', async () => {
    const client = fakeClient({ messages: [message({ text: 'mensaje original' })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.failed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      error: { code: 'CONNECTIVITY', message: 'sin conexión', retryable: true },
    });
    const retryButton = screen.getByTestId('chat-error-retry');
    expect(retryButton.textContent).toContain('Reintentar');
    expect(screen.queryByTestId('chat-error-settings')).toBeNull();
    fireEvent.click(retryButton);
    await waitFor(() => {
      expect(client.requests.filter((entry) => entry.method === 'chat.send')).toHaveLength(2);
    });
    // The retry is the last chat.send: it resends the persisted user message.
    const sends = client.requests.filter((entry) => entry.method === 'chat.send');
    expect(sends[sends.length - 1]?.params).toEqual({
      threadId: THREAD_ID,
      text: 'mensaje original',
      modelRef: MODEL_REF,
    });
  });

  it('hints at a new conversation for context overflow without retry or settings', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.failed', {
      runId: RUN_ID,
      threadId: THREAD_ID,
      error: { code: 'CONTEXT_OVERFLOW', message: 'demasiado contexto', retryable: false },
    });
    expect(screen.getByTestId('chat-error').textContent).toContain('ventana del modelo');
    expect(screen.queryByTestId('chat-error-retry')).toBeNull();
    expect(screen.queryByTestId('chat-error-settings')).toBeNull();
  });

  it('hides the recovery banner when the thread has no interrupted runs', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client);
    await loadChat();
    expect(screen.queryByTestId('chat-interrupted')).toBeNull();
    const listCalls = client.requests.filter((entry) => entry.method === 'runs.list');
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0]?.params).toEqual({ threadId: THREAD_ID, status: 'interrupted' });
  });
});
describe('R1-UX.1 A.2 conversation recovery', () => {
  it('reconciles an unconfirmed storage outcome without sending another request to the model', async () => {
    const client = fakeClient({ active: { runId: RUN_ID, ref: MODEL_REF, text: '', reasoning: '', needsReconciliation: true } });
    renderChat(client, { modelRef: MODEL_REF });
    fireEvent.click(await screen.findByTestId('chat-reconcile-run'));
    await waitFor(() => expect(screen.queryByTestId('chat-reconcile-run')).toBeNull());
    expect(client.requests.filter((call) => call.method === 'run.cancel')).toEqual([{ method: 'run.cancel', params: { runId: RUN_ID } }]);
    expect(client.requests.some((call) => call.method === 'chat.send' || call.method === 'run.resume')).toBe(false);
  });

  it('can stop a live run recovered from a snapshot on a new client', async () => {
    const client = fakeClient({ active: { runId: RUN_ID, ref: MODEL_REF, text: 'Texto recuperado', reasoning: '', needsReconciliation: false } });
    renderChat(client);
    expect(await screen.findByText('Texto recuperado')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cmp-stop'));
    expect(client.requests.some((call) => call.method === 'run.cancel')).toBe(true);
  });

  it('hydrates a cancelled run marker from the triggering message without creating an assistant message', async () => {
    const client = fakeClient({ messages: [message({ id: MSG_USER, role: 'user', text: 'hola' })], cancellations: [{ runId: RUN_ID, triggerMessageId: MSG_USER }] });
    renderChat(client);
    const marker = await screen.findByTestId('stopped-run-' + RUN_ID);
    expect(screen.getByTestId('msg-' + MSG_USER).contains(marker)).toBe(true);
    expect(screen.queryByTestId('msg-' + MSG_ASSISTANT)).toBeNull();
  });

  it('shows a single voluntary-stop notice when the history carries the stop', async () => {
    const client = fakeClient({
      messages: [
        message({ id: MSG_USER, role: 'user', text: 'hola' }),
        message({ id: MSG_ASSISTANT, role: 'assistant', text: 'parcial', status: 'cancelled', runId: RUN_ID }),
      ],
      cancellations: [{ runId: RUN_ID, triggerMessageId: MSG_USER }],
    });
    renderChat(client);
    await loadChat();
    // The cancelled message keeps its note; the duplicate record and the transient
    // notice step aside so the conversation shows one «Generación detenida».
    expect(screen.getByTestId(`stopped-${MSG_ASSISTANT}`)).toBeTruthy();
    expect(screen.queryByTestId(`stopped-run-${RUN_ID}`)).toBeNull();
    expect(screen.queryByTestId('chat-cancelled')).toBeNull();
  });
});

describe('R1-UX1-B.3 V2.4 conversation surface', () => {
  it('opens the provider-grouped model menu from the pill and selects a model', async () => {
    const client = fakeClient();
    const { onModelRefChange, onOpenSettings } = renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    fireEvent.click(screen.getByTestId('cmp-model'));
    const pop = screen.getByTestId('menu-pop');
    expect(pop.querySelector('.mh')?.textContent).toBe('Basalt');
    expect(pop.querySelector('.mh svg.ic')).toBeTruthy();
    const item = screen.getByTestId(`menu-item-model-${PROV_ID}-${model.id}`);
    expect(item.getAttribute('aria-checked')).toBe('true');
    expect(item.querySelector('.mdl-sub')?.textContent).toBe('contexto 192K');
    fireEvent.click(screen.getByTestId('menu-item-providers-settings'));
    expect(onOpenSettings).toHaveBeenCalledWith('providers');
    fireEvent.click(screen.getByTestId('cmp-model'));
    fireEvent.click(screen.getByTestId(`menu-item-model-${PROV_ID}-${model.id}`));
    expect(onModelRefChange).toHaveBeenCalledWith(MODEL_REF);
  });

  it('marks an unavailable restored selection with the error dot and the explanatory placeholder', async () => {
    const client = fakeClient({ models: [] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const pill = screen.getByTestId('cmp-model');
    expect(pill.querySelector('.pv-st.err')).toBeTruthy();
    expect((screen.getByTestId('cmp-input') as HTMLTextAreaElement).placeholder).toBe(
      'El modelo no está disponible. Elige otro o revisa el proveedor.',
    );
    fireEvent.click(pill);
    expect(screen.getByText('Sin modelos descubiertos')).toBeTruthy();
  });

  it('says so when a finished run answered nothing', async () => {
    renderChat(fakeClient({ messages: [message(), message({ id: MSG_ASSISTANT, role: 'assistant', text: '', runId: RUN_ID })] }), { modelRef: MODEL_REF });
    await loadChat();
    expect(screen.getByTestId(`empty-answer-${MSG_ASSISTANT}`)).toBeTruthy();
  });

  it('offers the next step of a finished answer and sends it only when chosen', async () => {
    const client = fakeClient({
      messages: [message(), message({ id: MSG_ASSISTANT, role: 'assistant', text: 'No pude.', runId: RUN_ID })],
      toolCalls: [{
        id: `tcl_${'0'.repeat(25)}1`, runId: RUN_ID, threadId: THREAD_ID, seq: 0, toolName: 'terminal.run', toolVersion: '1', trustLevel: 'N2', effects: ['exec'], status: 'failed',
        inputSummary: 'npm test', view: null, resultText: null, resultTruncated: false, errorCode: null, approvalId: null, operationDigest: null, checkpointId: null, startedAt: TS, endedAt: TS, durationMs: 1,
      }],
    });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const chip = await screen.findByTestId('suggestion-retry');
    expect(client.requests.filter((entry) => entry.method === 'chat.send')).toHaveLength(0);
    fireEvent.click(chip);
    await waitFor(() => expect(client.requests.filter((entry) => entry.method === 'chat.send')).toHaveLength(1));
  });

  it('regenerates the last user message from the last assistant response', async () => {
    const client = fakeClient({
      messages: [
        message({ text: 'mensaje original' }),
        message({ id: MSG_ASSISTANT, role: 'assistant', text: 'respuesta', modelRef: MODEL_REF }),
      ],
    });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    fireEvent.click(screen.getByTestId(`regenerate-${MSG_ASSISTANT}`));
    await waitFor(() => {
      const sends = client.requests.filter((entry) => entry.method === 'chat.send');
      expect(sends).toHaveLength(1);
      expect(sends[0]?.params).toMatchObject({ text: 'mensaje original', modelRef: MODEL_REF });
    });
  });

  it('shows the waiting state with the provider name while the run has no output yet', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    // The activity line closes the tail of the scrollable conversation, not the dock.
    expect(document.querySelector('.chat-messages .run-dock')?.textContent).toContain(
      'Esperando la primera respuesta de Basalt…',
    );
    // A single animated indicator: the waiting state shares the line and the clock.
    expect(screen.getAllByTestId('run-status')).toHaveLength(1);
    expect(document.querySelectorAll('.gen-live')).toHaveLength(1);
  });

  it('toggles the reasoning fold of a persisted message', async () => {
    const client = fakeClient({
      messages: [
        message({
          id: MSG_ASSISTANT,
          role: 'assistant',
          text: 'listo',
          reasoning: 'pensando',
          modelRef: MODEL_REF,
        }),
      ],
    });
    renderChat(client);
    await loadChat();
    const label = screen.getByText('Razonamiento completado');
    const fold = label.closest('.rsn');
    const button = label.closest('button');
    expect(fold?.classList.contains('open')).toBe(false);
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(label as HTMLElement);
    expect(fold?.classList.contains('open')).toBe(true);
    expect(button?.getAttribute('aria-expanded')).toBe('true');
  });

  it('renders the honest dock note under the composer', async () => {
    const client = fakeClient();
    renderChat(client);
    await loadChat();
    expect(
      screen.getByText('Los agentes pueden equivocarse. Revisa los cambios antes de aceptarlos.'),
    ).toBeTruthy();
  });
});

describe('ChatView — agent, project and context (R2)', () => {
  const agent = {
    id: `agt_${'0'.repeat(25)}1`,
    kind: 'own',
    name: 'Atlas',
    role: 'Analista',
    instructions: '',
    modelRef: MODEL_REF,
    toolPolicy: { files: true, terminal: true },
    createdAt: TS,
    updatedAt: TS,
  };
  const project = {
    id: `prj_${'0'.repeat(25)}1`,
    name: 'Melodya',
    description: '',
    instructions: '',
    defaultAgentId: agent.id,
    defaultModelRef: null,
    folders: [],
    createdAt: TS,
    updatedAt: TS,
  };

  it('assigns the picked agent to the conversation and adopts its model', async () => {
    const client = fakeClient({ agents: [agent] });
    const { onModelRefChange } = renderChat(client);
    fireEvent.click(await screen.findByTestId('cmp-agent'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Atlas/ }));
    await waitFor(() =>
      expect(client.requests).toContainEqual({
        method: 'threads.assign',
        params: { threadId: THREAD_ID, agentId: agent.id },
      }),
    );
    expect(onModelRefChange).toHaveBeenCalledWith(MODEL_REF);
  });

  it('keeps the project of a new conversation, with its default agent', async () => {
    const onDraftAssignmentChange = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView
          client={fakeClient({ agents: [agent], projects: [project] })}
          thread={null}
          chatWidth="normal"
          modelRef={null}
          onModelRefChange={vi.fn()}
          onOpenSettings={vi.fn()}
          interactive
          draftAssignment={{ projectId: null, agentId: null }}
          onDraftAssignmentChange={onDraftAssignmentChange}
        />
      </I18nextProvider>,
    );
    // The agent pill proves the agents are loaded too.
    await screen.findByTestId('cmp-agent');
    fireEvent.click(await screen.findByTestId('cmp-project'));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Melodya' }));
    expect(onDraftAssignmentChange).toHaveBeenCalledWith({ projectId: project.id, agentId: agent.id });
  });

  it('offers the suggestions of the selected agent on the welcome screen', async () => {
    const devAgent = { ...agent, id: `agt_${'0'.repeat(25)}2`, name: 'Devon', role: 'Desarrollador de software' };
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ChatView
          client={fakeClient({ agents: [devAgent] })}
          thread={null}
          chatWidth="normal"
          modelRef={null}
          onModelRefChange={vi.fn()}
          onOpenSettings={vi.fn()}
          interactive
          draftAssignment={{ projectId: null, agentId: devAgent.id }}
        />
      </I18nextProvider>,
    );
    await screen.findByTestId('home-suggestions');
    expect(screen.getByTestId('home-suggestions').textContent).toContain('Implementar una funcionalidad');
    expect(screen.queryByText('Resumir un documento')).toBeNull();

    rerender(
      <I18nextProvider i18n={i18n}>
        <ChatView
          client={fakeClient({ agents: [devAgent] })}
          thread={null}
          chatWidth="normal"
          modelRef={null}
          onModelRefChange={vi.fn()}
          onOpenSettings={vi.fn()}
          interactive
          draftAssignment={{ projectId: null, agentId: null }}
        />
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('home-suggestions').textContent).toContain('Resumir un documento'));
  });

  it('shows how much of the context window the conversation uses', async () => {
    const plan = {
      contextWindow: 1000,
      estimatedInputTokens: 600,
      reservedOutputTokens: 250,
      availableInputTokens: 700,
      estimateKind: 'heuristic',
      sections: [],
      compactionId: null,
      needsCompaction: true,
    };
    renderChat(fakeClient({ plan }), { modelRef: MODEL_REF });
    expect((await screen.findByTestId('context-ring')).getAttribute('aria-label')).toBe('Uso del contexto: 85 % de la ventana del modelo');
  });

  it('says when the context is being compacted', async () => {
    const client = fakeClient();
    renderChat(client);
    await screen.findByTestId('cmp-input');
    client.emit('compaction.state', { threadId: THREAD_ID, status: 'started' });
    expect(screen.getByTestId('chat-compacting')).toBeTruthy();
    // The notice and its cancel button travel with the conversation, not under the composer.
    expect(screen.getByTestId('chat-compacting').closest('[data-testid="chat-scroll"]')).toBeTruthy();
    client.emit('compaction.state', { threadId: THREAD_ID, status: 'finished' });
    expect(screen.queryByTestId('chat-compacting')).toBeNull();
  });
});

describe('ChatView — failed runs (R3.1)', () => {
  const ROUND_LIMIT = {
    code: 'INTERNAL',
    message: 'Tool round limit reached',
    retryable: false,
    details: { source: 'runtime', reason: 'tool_round_limit' },
  };

  it('keeps the partial answer of a failed run with its cause after a reload', async () => {
    renderChat(fakeClient({
      messages: [message(), message({ id: MSG_ASSISTANT, role: 'assistant', text: 'trabajo parcial', runId: RUN_ID, status: 'incomplete' })],
      failures: [{ runId: RUN_ID, triggerMessageId: MSG_USER, error: ROUND_LIMIT }],
    }));
    await loadChat();
    expect(screen.getByTestId(`msg-${MSG_ASSISTANT}`).textContent).toContain('trabajo parcial');
    expect(screen.getByTestId(`failed-run-${RUN_ID}`).textContent).toContain('límite de pasos');
  });

  it('shows the cause after the user turn when a failed run produced no text', async () => {
    renderChat(fakeClient({ messages: [message()], failures: [{ runId: RUN_ID, triggerMessageId: MSG_USER, error: ROUND_LIMIT }] }));
    await loadChat();
    expect(screen.getByTestId(`failed-run-${RUN_ID}`).textContent).toContain('límite de pasos');
  });

  it('does not blame the provider for a runtime limit', async () => {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await sendDraft(client);
    client.emit('run.created', { runId: RUN_ID, threadId: THREAD_ID, modelRef: MODEL_REF, placement: PLACEMENT, at: TS });
    client.emit('run.failed', { runId: RUN_ID, threadId: THREAD_ID, error: ROUND_LIMIT });
    const card = await screen.findByTestId('chat-error');
    expect(card.textContent).toContain('límite de pasos');
    expect(card.textContent).not.toContain('Basalt');
    expect(screen.queryByTestId('chat-error-retry')).toBeNull();
  });
});

describe('ChatView — provisional resume guard (R3.1)', () => {
  it('offers only discard when the interrupted run had effects, and says why', async () => {
    renderChat(fakeClient({ messages: [message()], interruptedRuns: [interruptedRun({ resumeBlocked: 'side_effects' })] }));
    await loadChat();
    const banner = screen.getByTestId('chat-interrupted');
    expect(screen.queryByTestId(`resume-run-${RUN_ID}`)).toBeNull();
    expect(screen.getByTestId(`discard-run-${RUN_ID}`)).toBeTruthy();
    expect(banner.textContent).toContain('ejecución nueva');
  });
});

describe('ChatView — resending after a failed run with effects (R3.1)', () => {
  const failed = {
    messages: [message()],
    failures: [{ runId: RUN_ID, triggerMessageId: MSG_USER, error: { code: 'CONNECTIVITY', message: 'x', retryable: true } }],
  };
  const call = (effects: string[]) => ({
    id: `tcl_${'0'.repeat(25)}1`, runId: RUN_ID, threadId: THREAD_ID, seq: 0, toolName: 'fs.write_file',
    toolVersion: '1.0.0', trustLevel: 'N1', effects, status: 'succeeded', inputSummary: '{}', view: null,
    resultText: null, resultTruncated: false, errorCode: null, approvalId: null, operationDigest: null,
    checkpointId: null, startedAt: TS, endedAt: TS, durationMs: 1,
  });

  it('warns that sending again is a new run that does not know what was already done', async () => {
    renderChat(fakeClient({ ...failed, toolCalls: [call(['write_fs'])] }));
    await loadChat();
    await waitFor(() => {
      expect(screen.getByTestId(`failed-run-${RUN_ID}`).textContent).toContain('ejecución nueva');
    });
  });

  it('adds no warning when the failed run only read', async () => {
    renderChat(fakeClient({ ...failed, toolCalls: [call(['read_fs'])] }));
    await loadChat();
    await screen.findByTestId(`tool-only-${RUN_ID}`);
    expect(screen.getByTestId(`failed-run-${RUN_ID}`).textContent).not.toContain('ejecución nueva');
  });
});

describe('ChatView — run status and recoverable stops (R3.1 E3)', () => {
  const at = { runId: RUN_ID, threadId: THREAD_ID, at: TS };

  async function streaming(client: FakeClient) {
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
  }

  it('shows what the run is doing, how many operations and for how long', async () => {
    const call = (status: string) => ({
      id: `tcl_${'0'.repeat(25)}1`, runId: RUN_ID, threadId: THREAD_ID, seq: 0, toolName: 'fs.write_file',
      toolVersion: '1.0.0', trustLevel: 'N1', effects: ['write_fs'], status, inputSummary: '{}', view: null,
      resultText: null, resultTruncated: false, errorCode: null, approvalId: null, operationDigest: null,
      checkpointId: null, startedAt: TS, endedAt: null, durationMs: null,
    });
    await streaming(fakeClient({ toolCalls: [call('pending_approval')] }));
    await waitFor(() => expect(screen.getByTestId('run-status').textContent).toContain('Esperando aprobación'));
    expect(screen.getByTestId('run-status').textContent).toContain('1 operación');
    expect(screen.getByTestId('run-status').textContent).toMatch(/\d+s/);
  });

  it('keeps saying it is cancelling until the operation ends', async () => {
    const snapshot: { unconfirmed: { runId: string; stillRunning: boolean }[] } = { unconfirmed: [] };
    const client = fakeClient(snapshot);
    await streaming(client);
    expect(screen.getByTestId('run-status').textContent).toContain('Esperando la primera respuesta de Basalt');
    client.emit('run.state', { ...at, status: 'streaming', cancelling: true });
    expect(screen.getByTestId('run-status').textContent).toContain('Cancelando');
    snapshot.unconfirmed = [{ runId: RUN_ID, stillRunning: true }];
    client.emit('run.completed', { runId: RUN_ID, threadId: THREAD_ID, status: 'cancelled', assistantMessageId: null, usage: null, durationMs: 5, unconfirmed: true });
    expect(screen.queryByTestId('run-status')).toBeNull();
    expect(screen.getByTestId('cancel-unconfirmed').textContent).toContain('puede seguir');
  });

  it('closes the live answer on an interruption and offers to continue, with the reason', async () => {
    const runs: RunDTO[] = [];
    const client = fakeClient({ interruptedRuns: runs });
    await streaming(client);
    runs.push(interruptedRun({ stopReason: 'loop_detected', stopDetail: 'fs.read_file' }));
    client.emit('run.state', { ...at, status: 'interrupted', stopReason: 'loop_detected' });
    const banner = await screen.findByTestId('chat-interrupted');
    expect(screen.queryByTestId('chat-streaming')).toBeNull();
    expect(banner.textContent).toContain('repetía');
    expect(banner.textContent).toContain('fs.read_file');
    expect(screen.getByTestId(`resume-run-${RUN_ID}`)).toBeTruthy();
  });

  it.each([
    ['abnormal_end', 'final inesperado'],
    ['content_filtered', 'filtro de contenido'],
  ])('explains %s after reloading', async (stopReason, text) => {
    renderChat(fakeClient({ messages: [message()], interruptedRuns: [interruptedRun({ stopReason })] }));
    await loadChat();
    expect(screen.getByTestId('chat-interrupted').textContent).toContain(text);
    expect(screen.getByTestId(`resume-run-${RUN_ID}`)).toBeTruthy();
  });

  it.each([
    ['unreconciled', 'resultado registrado'],
    ['uncertain', 'incierto'],
  ] as const)('explains why a %s run cannot continue', async (resumeBlocked, text) => {
    renderChat(fakeClient({ messages: [message()], interruptedRuns: [interruptedRun({ stopReason: 'persistence_error', resumeBlocked })] }));
    await loadChat();
    expect(screen.getByTestId('chat-interrupted').textContent).toContain(text);
    expect(screen.queryByTestId(`resume-run-${RUN_ID}`)).toBeNull();
  });
});

describe('ChatView — unconfirmed cancellation after a reload (R3.1 E3)', () => {
  it.each([
    [true, 'puede seguir'],
    [false, 'cerrar o reiniciar'],
  ])('warns and never says it stopped (still running: %s)', async (stillRunning, text) => {
    renderChat(fakeClient({
      messages: [message()],
      cancellations: [{ runId: RUN_ID, triggerMessageId: MSG_USER }],
      unconfirmed: [{ runId: RUN_ID, stillRunning }],
    }));
    await loadChat();
    expect(screen.getByTestId('cancel-unconfirmed').textContent).toContain(text);
    expect(screen.getByTestId('stopped-run-' + RUN_ID).textContent).toBe('Detención sin confirmar');
    expect(screen.queryByText('Generación detenida')).toBeNull();
  });
});

describe('ChatView: states of a run (R3.1 E6)', () => {
  const retrying = (overrides: Record<string, unknown> = {}) => ({
    runId: RUN_ID,
    threadId: THREAD_ID,
    attempt: 1,
    maxRetries: 3,
    delayMs: 8_000,
    code: 'CONNECTIVITY',
    providerAsked: false,
    textOffset: 0,
    reasoningOffset: 0,
    at: new Date().toISOString(),
    ...overrides,
  });
  const status = (): string => screen.getByTestId('run-status').textContent ?? '';
  const open = async (options: FakeClientOptions = {}): Promise<FakeClient> => {
    const client = fakeClient(options);
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    return client;
  };
  const progress = (client: FakeClient, kind: string): void =>
    client.emit('run.progress', { runId: RUN_ID, threadId: THREAD_ID, activity: { kind } });
  const delta = (client: FakeClient, part: string): void =>
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part, text: 'x' });

  it('tells generating, reasoning and continuing apart, only as reported', async () => {
    const client = await open({ providers: [provider], models: [model] });
    progress(client, 'generating');
    expect(status()).toContain('Generando');
    delta(client, 'reasoning');
    expect(status()).toContain('Razonando');
    delta(client, 'text');
    expect(status()).toContain('Generando');
    progress(client, 'continuing');
    expect(status()).toContain('Continuando');
  });

  it('shows the retry, its attempt and the wait until the next inference starts', async () => {
    const client = await open({ providers: [provider], models: [model] });
    client.emit('run.retrying', retrying());
    expect(status()).toContain('Reintentando (1 de 3)');
    expect(status()).toContain('no se pudo conectar');
    expect(status()).toContain('en 8 s');
    client.emit('run.retrying', retrying({ attempt: 2, providerAsked: true, code: 'RATE_LIMITED' }));
    expect(status()).toContain('El proveedor pide esperar');
    expect(status()).toContain('2 de 3');
    progress(client, 'generating');
    expect(status()).not.toContain('Reintentando');
  });

  it('restores a wait in progress from the snapshot', async () => {
    const client = fakeClient({
      providers: [provider],
      models: [model],
      messages: [message()],
      active: {
        runId: RUN_ID, ref: MODEL_REF, text: '', reasoning: '', needsReconciliation: false,
        activity: { kind: 'retry_wait', attempt: 2, maxRetries: 3, retryAt: new Date(Date.now() + 5_000).toISOString(), code: 'TIMEOUT', providerAsked: false },
      } as never,
    });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    expect(status()).toContain('Reintentando (2 de 3)');
  });

  it('shows running tools', async () => {
    await open({
      providers: [provider],
      models: [model],
      toolCalls: [{
        id: `tcl_${'0'.repeat(25)}1`, runId: RUN_ID, threadId: THREAD_ID, projectId: `prj_${'0'.repeat(25)}1`,
        seq: 0, toolName: 'fs.read_file', toolVersion: '1', trustLevel: 'N1', effects: ['read_fs'], status: 'running',
        inputSummary: 'a.txt', view: null, resultText: null, resultTruncated: false, errorCode: null, approvalId: null,
        operationDigest: null, checkpointId: null, startedAt: TS, endedAt: null, durationMs: null,
      }],
    });
    await waitFor(() => expect(status()).toContain('Leyendo archivos'));
  });

  it('does not offer to continue before the wait is over, and dates it in the app language', async () => {
    const until = new Date(Date.now() + 36 * 3_600_000);
    const client = fakeClient({
      messages: [message()],
      interruptedRuns: [interruptedRun({ stopReason: 'provider_wait', stopDetail: until.toISOString() })],
    });
    renderChat(client);
    await loadChat();
    expect((screen.getByTestId(`resume-run-${RUN_ID}`) as HTMLButtonElement).disabled).toBe(true);
    const day = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long' }).format(until);
    expect(screen.getByTestId(`interrupted-run-${RUN_ID}`).textContent).toContain(day);
  });

  it('translates why a run could not be continued', async () => {
    const client = fakeClient({ messages: [message()], interruptedRuns: [interruptedRun()] });
    const request = client.request.bind(client);
    client.request = (async (method: string, params?: unknown) => {
      if (method === 'run.resume') {
        throw Object.assign(new Error('a later message exists'), { code: 'INVALID_REQUEST', details: { reason: 'superseded' } });
      }
      return request(method, params);
    }) as FakeClient['request'];
    renderChat(client);
    await loadChat();
    fireEvent.click(screen.getByTestId(`resume-run-${RUN_ID}`));
    await waitFor(() => expect(screen.getByTestId('run-action-error').textContent).toContain('hay mensajes posteriores'));
    expect(screen.getByTestId('run-action-error').textContent).not.toContain('later message');
  });

  it.each([
    [{ access: false, unknown: false }, null],
    [{ access: true, unknown: false }, 'permisos'],
    [{ access: false, unknown: true }, 'origen'],
  ])('notes history kept out of the request (%o)', async (excluded, expected) => {
    const client = fakeClient({
      providers: [provider],
      models: [model],
      messages: [message()],
      plan: {
        contextWindow: 1_000, estimatedInputTokens: 10, reservedOutputTokens: null, availableInputTokens: null,
        estimateKind: 'heuristic', sections: [], compactionId: null, needsCompaction: false,
        compactionThresholdPercent: null, lastCompactionAt: null, excluded,
      },
    });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await waitFor(() => expect(client.requests.some((entry) => entry.method === 'context.get')).toBe(true));
    if (expected === null) {
      expect(screen.queryByTestId('context-excluded')).toBeNull();
    } else {
      await waitFor(() => expect(screen.getByTestId('context-excluded').textContent).toContain(expected));
    }
  });
});

describe('ChatView: message queue (V2.5 E11)', () => {
  beforeEach(() => window.localStorage.clear());

  const sent = (client: FakeClient): number => client.requests.filter((entry) => entry.method === 'chat.send').length;
  const finish = (client: FakeClient, status: 'completed' | 'cancelled'): void =>
    client.emit('run.completed', { runId: RUN_ID, threadId: THREAD_ID, status, assistantMessageId: null, usage: null, durationMs: 1 });

  async function queueWhileStreaming(): Promise<FakeClient> {
    const client = fakeClient();
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    const input = screen.getByTestId('cmp-input');
    fireEvent.change(input, { target: { value: 'después' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    expect(screen.getByTestId('message-queue').textContent).toContain('después');
    expect(sent(client)).toBe(1);
    return client;
  }

  it('queues what is written during a run and sends it once when the run completes', async () => {
    const client = await queueWhileStreaming();
    finish(client, 'completed');
    await waitFor(() => expect(sent(client)).toBe(2));
    expect(screen.queryByTestId('message-queue')).toBeNull();
    expect(client.requests.filter((entry) => entry.method === 'chat.send')[1]!.params).toMatchObject({ text: 'después' });
  });

  it('keeps the queue after a stopped run', async () => {
    const client = await queueWhileStreaming();
    finish(client, 'cancelled');
    await waitFor(() => expect(screen.queryByTestId('chat-streaming')).toBeNull());
    expect(screen.getByTestId('message-queue').textContent).toContain('después');
    expect(sent(client)).toBe(1);
  });

  /** Stages one image in the composer of the current render. */
  async function stageImage(): Promise<void> {
    const input = screen.getByTestId('cmp-input');
    const file = new File([new Uint8Array([1, 2, 3])], 'captura.png', { type: 'image/png' });
    // jsdom's File does not implement arrayBuffer, so the test stubs it.
    const bytes = new Uint8Array([1, 2, 3]);
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
    fireEvent.paste(input, { clipboardData: { files: [file], types: ['Files'] } });
    await waitFor(() => expect(screen.getByTestId('cmp-atts')).toBeTruthy());
  }

  async function queueWithImage(client: FakeClient): Promise<void> {
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    await stageImage();
    const input = screen.getByTestId('cmp-input');
    fireEvent.change(input, { target: { value: 'revisa la captura' } });
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(screen.getByTestId('message-queue')).toBeTruthy());
  }

  it('moves the staged attachments with the queued text and sends the unit', async () => {
    const client = fakeClient({ staged: [{ ...imageAttachment, messageId: null, name: 'captura.png', sizeBytes: 3 }] });
    await queueWithImage(client);
    // Text and attachments are one inseparable unit: they leave the composer together.
    await waitFor(() => expect(screen.queryByTestId('cmp-atts')).toBeNull());
    expect(screen.getByTestId('queue-atts').textContent).toContain('captura.png');
    finish(client, 'completed');
    await waitFor(() => expect(sent(client)).toBe(2));
    const second = client.requests.filter((entry) => entry.method === 'chat.send')[1]!.params as {
      text: string;
      attachmentIds?: string[];
    };
    expect(second.text).toBe('revisa la captura');
    expect(second.attachmentIds).toEqual([ATT_ID]);
    expect(screen.queryByTestId('message-queue')).toBeNull();
  });

  it('keeps the whole unit recoverable when the send fails', async () => {
    const client = fakeClient({
      staged: [{ ...imageAttachment, messageId: null, name: 'captura.png', sizeBytes: 3 }],
      failSend: true,
    });
    await queueWithImage(client);
    finish(client, 'cancelled');
    await waitFor(() => expect(screen.queryByTestId('chat-streaming')).toBeNull());
    fireEvent.click(screen.getByTestId('queue-send'));
    await waitFor(() => expect(sent(client)).toBe(2));
    // The failure leaves the recoverable message: text and attachments together.
    expect(screen.getByTestId('message-queue').textContent).toContain('revisa la captura');
    expect(screen.getByTestId('queue-atts').textContent).toContain('captura.png');
    expect(screen.queryByTestId('cmp-atts')).toBeNull();
  });

  it('edits and removes a queued row without touching the composer draft', async () => {
    const client = fakeClient({ staged: [{ ...imageAttachment, messageId: null, name: 'captura.png', sizeBytes: 3 }] });
    await queueWithImage(client);
    // The draft of the composer keeps what was written after queuing.
    const input = screen.getByTestId('cmp-input');
    fireEvent.change(input, { target: { value: 'borrador nuevo' } });
    fireEvent.click(screen.getByTestId('queue-edit'));
    fireEvent.change(screen.getByTestId('queue-editor'), { target: { value: 'texto editado' } });
    fireEvent.click(screen.getByTestId('queue-edit-save'));
    expect(screen.getByTestId('message-queue').textContent).toContain('texto editado');
    expect((screen.getByTestId('cmp-input') as HTMLTextAreaElement).value).toBe('borrador nuevo');
    fireEvent.click(screen.getByTestId('queue-remove'));
    await waitFor(() => expect(screen.queryByTestId('message-queue')).toBeNull());
    // What was staged with the row goes with it; the draft stays as it is.
    expect(client.requests.some((entry) => entry.method === 'attachments.remove')).toBe(true);
    expect((screen.getByTestId('cmp-input') as HTMLTextAreaElement).value).toBe('borrador nuevo');
  });
});

describe('ChatView: composer states (Claude Code Desktop parity)', () => {
  /** The send button in a thread: visible, with its glyph kind and readiness. */
  const sendState = () => {
    const send = screen.getByTestId('cmp-send');
    return {
      kind: send.getAttribute('data-icon-kind'),
      ready: send.classList.contains('ready'),
      disabled: (send as HTMLButtonElement).disabled,
    };
  };

  it('welcome composer: up arrow, disabled and visible without text, solid with text', async () => {
    const client = fakeClient();
    const create = vi.fn(async () => thread);
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={client} thread={null} draftMode="chat" chatWidth="normal"
          modelRef={MODEL_REF} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()}
          onCreateThread={create} interactive />
      </I18nextProvider>,
    );
    // Without text: the up arrow stays visible, disabled, with no solid fill.
    const empty = screen.getByTestId('cmp-send');
    expect(empty.getAttribute('data-icon-kind')).toBe('up');
    expect(empty.querySelector('svg[data-icon="up"]')).toBeTruthy();
    expect((empty as HTMLButtonElement).disabled).toBe(true);
    expect(empty.classList.contains('ready')).toBe(false);
    // With text: same up arrow, now a solid ready button and enabled.
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'hola' } });
    await waitFor(() => {
      const state = sendState();
      expect(state.kind).toBe('up');
      expect(state.ready).toBe(true);
      expect(state.disabled).toBe(false);
    });
    // The mic always sits immediately left of the send button (visual order,
    // which flex `order` may define independently of the DOM order).
    const composer = screen.getByTestId('chat-composer');
    const visual = (a: HTMLElement, b: HTMLElement): number =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    const ordered = [...composer.querySelectorAll('[data-testid="cmp-input"],[data-testid="cmp-mic"],[data-testid="cmp-send"]')]
      .sort((a, b) => visual(a as HTMLElement, b as HTMLElement));
    expect(ordered.map((node) => node.getAttribute('data-testid'))).toEqual(['cmp-input', 'cmp-mic', 'cmp-send']);
  });

  it('conversation composer: return arrow, disabled and visible without text, solid with text', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    // Without text: the corner-down-left arrow stays visible, disabled.
    const empty = screen.getByTestId('cmp-send');
    expect(empty.getAttribute('data-icon-kind')).toBe('return');
    expect(empty.querySelector('svg[data-icon="return"]')).toBeTruthy();
    expect((empty as HTMLButtonElement).disabled).toBe(true);
    expect(empty.classList.contains('ready')).toBe(false);
    // With text: same return arrow inside the solid ready button.
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'hola' } });
    await waitFor(() => {
      const state = sendState();
      expect(state.kind).toBe('return');
      expect(state.ready).toBe(true);
      expect(state.disabled).toBe(false);
    });
    expect(screen.getByTestId('chat-composer').querySelector('svg[data-icon="return"]')).toBeTruthy();
  });

  it('running: the bare stop square replaces the send button, mic stays at its left', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    expect(screen.queryByTestId('cmp-send')).toBeNull();
    const stop = screen.getByTestId('cmp-stop');
    expect(stop.classList.contains('stop')).toBe(true);
    // No solid container: the control itself is the square, on a plain surface.
    expect(stop.classList.contains('ready')).toBe(false);
    const composer = screen.getByTestId('chat-composer');
    const visual = (a: HTMLElement, b: HTMLElement): number =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    const order = [...composer.querySelectorAll('[data-testid]')]
      .filter((node) => node.hasAttribute('data-testid'))
      .sort((a, b) => visual(a as HTMLElement, b as HTMLElement))
      .map((node) => node.getAttribute('data-testid'));
    expect(order).toEqual(['cmp-input', 'cmp-add-input', 'cmp-add', 'cmp-mic', 'cmp-stop']);
    // Stopping still works and the send button returns when idle.
    fireEvent.click(screen.getByTestId('cmp-stop'));
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'run.cancel')).toBe(true);
    });
    await waitFor(() => expect(screen.queryByTestId('cmp-stop')).toBeNull());
    expect(screen.getByTestId('cmp-send')).toBeTruthy();
  });

  it('the layout does not jump between empty and filled drafts', async () => {
    const client = fakeClient();
    const create = vi.fn(async () => thread);
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={client} thread={null} draftMode="chat" chatWidth="normal"
          modelRef={MODEL_REF} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()}
          onCreateThread={create} interactive />
      </I18nextProvider>,
    );
    const composer = screen.getByTestId('chat-composer');
    const before = [...composer.children]
      .filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-testid'))
      .map((child) => child.getAttribute('data-testid'));
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: 'hola' } });
    await waitFor(() => expect(sendState().ready).toBe(true));
    fireEvent.change(screen.getByTestId('cmp-input'), { target: { value: '' } });
    await waitFor(() => expect(sendState().ready).toBe(false));
    const after = [...composer.children]
      .filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-testid'))
      .map((child) => child.getAttribute('data-testid'));
    // Same controls, same positions, same count: nothing moves while typing.
    expect(after).toEqual(before);
  });

  it('Enter sends and Shift+Enter does not in the compact composer', async () => {
    const client = fakeClient({ messages: [message()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const input = screen.getByTestId('cmp-input');
    fireEvent.change(input, { target: { value: 'hola' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(client.requests.some((entry) => entry.method === 'chat.send')).toBe(false);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => {
      expect(client.requests.some((entry) => entry.method === 'chat.send')).toBe(true);
    });
  });
});

describe('where the work plan is drawn', () => {
  beforeAll(async () => {
    await initI18n('es');
  });
  afterEach(cleanup);
  // Each plan keeps its fold in localStorage: the memory starts empty.
  beforeEach(() => globalThis.localStorage.clear());

  const PLAN_ID = `pln_${'0'.repeat(25)}1`;
  const plan = (over: Record<string, unknown> = {}) => ({
    id: PLAN_ID,
    threadId: THREAD_ID,
    number: 1,
    title: 'Informe',
    state: 'active',
    version: 1,
    anchor: { runId: OTHER_RUN_ID, textOffset: 0 },
    lastRunId: OTHER_RUN_ID,
    createdAt: TS,
    updatedAt: TS,
    tasks: [{ key: 't1', parent: null, title: 'Revisar', status: 'pending', reason: null, after: [], declared: [], observed: [] }],
    ...over,
  });
  const earlier = [
    message({ text: 'planifica' }),
    message({ id: MSG_ASSISTANT, role: 'assistant', text: 'Primera respuesta.', runId: OTHER_RUN_ID }),
  ];
  const follows = (first: Element, second: Element): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const card = () => screen.findByTestId('plan-card-1');

  it('keeps the active plan under everything the run produces, above the activity line, as one element', async () => {
    const client = fakeClient({ messages: earlier, plans: [plan()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const atRest = await card();
    expect(follows(screen.getByTestId(`msg-${MSG_ASSISTANT}`), atRest)).toBe(true);

    await startStreaming(client);
    // A later run that has not touched the plan yet: what it writes still goes above it.
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'Respuesta parcial' });
    await waitFor(() => expect(screen.getByTestId('chat-streaming').textContent).toContain('parcial'));
    expect(follows(screen.getByTestId('chat-streaming'), atRest)).toBe(true);
    expect(follows(atRest, screen.getByTestId('run-status'))).toBe(true);

    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 2, lastRunId: RUN_ID, title: 'Informe revisado' }) });
    await waitFor(() => expect(screen.getByTestId('plan-card-1').textContent).toContain('Informe revisado'));
    expect(screen.getAllByTestId('plan-card-1')).toHaveLength(1);
    expect(screen.getByTestId('plan-card-1')).toBe(atRest);
    expect(follows(atRest, screen.getByTestId('run-status'))).toBe(true);
  });

  it('keeps what the person folded while the run goes on', async () => {
    const client = fakeClient({ messages: earlier, plans: [plan()] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    fireEvent.click((await card()).querySelector('.plan-head')!);
    await startStreaming(client);
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 2, lastRunId: RUN_ID }) });
    expect(screen.getByTestId('plan-card-1').querySelector('.plan-head')!.getAttribute('aria-expanded')).toBe('false');
    globalThis.localStorage.clear();
  });

  it('keeps the task list and the original row mounted while streaming and adding complementary work', async () => {
    const first = { key: 't1', parent: null, title: 'Original', status: 'pending', reason: null, after: [], declared: [], observed: [], origin: 'initial' };
    const client = fakeClient({ messages: earlier, plans: [plan({ tasks: [first] })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const element = await card();
    const row = element.querySelector('li');
    await startStreaming(client);
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 2, lastRunId: RUN_ID, tasks: [{ ...first, status: 'completed' }] }) });
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'reasoning', text: 'Planificando' });
    expect(await card()).toBe(element);
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 3, lastRunId: RUN_ID, tasks: [
      { ...first, status: 'completed' }, { ...first, key: 't2', title: 'Complementaria', origin: 'added' },
    ] }) });
    expect((await card()).querySelector('li')).toBe(row);
    expect(screen.getAllByText('Añadida después')).toHaveLength(1);
  });

  it('retires a completed plan as the answer starts and shows a compact indicator for later pending tasks', async () => {
    const original = { key: 't1', parent: null, title: 'Original', status: 'pending', reason: null, after: [], declared: [], observed: [] };
    const client = fakeClient({ messages: earlier, plans: [plan({ tasks: [original], lastRunId: RUN_ID })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await card();
    await startStreaming(client);
    const done = { ...original, status: 'completed' };
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 2, lastRunId: RUN_ID, tasks: [done] }) });
    expect(screen.getByTestId('plan-card-1')).toBeTruthy();
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'Resumen final' });
    expect(screen.queryByTestId('plan-card-1')).toBeNull();
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 3, lastRunId: RUN_ID, tasks: [
      done, { ...original, key: 't2', title: 'Complementaria' },
    ] }) });
    expect(screen.queryByTestId('plan-card-1')).toBeNull();
    fireEvent.click(screen.getByTestId('plan-indicator'));
    expect((await card()).textContent).toContain('Complementaria');
  });

  it('compacts complementary work already pending before the answer starts', async () => {
    const original = { key: 't1', parent: null, title: 'Original', status: 'completed', reason: null, after: [], declared: [], observed: [], origin: 'initial' };
    const client = fakeClient({ messages: earlier, plans: [plan({ lastRunId: RUN_ID, tasks: [
      original, { ...original, key: 't2', title: 'Complementaria', status: 'pending', origin: 'added' },
    ] })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await card();
    await startStreaming(client);
    client.emit('run.delta', { runId: RUN_ID, threadId: THREAD_ID, part: 'text', text: 'Resumen final' });
    expect(screen.queryByTestId('plan-card-1')).toBeNull();
    expect(screen.getByTestId('plan-indicator')).toBeTruthy();
  });

  it('attaches an image from the clipboard, removes it and sends without text', async () => {
    const client = fakeClient({ staged: [{ ...imageAttachment, messageId: null, name: 'captura.png', sizeBytes: 3 }] });
    const create = vi.fn(async () => thread);
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={client} thread={null} chatWidth="normal"
          modelRef={MODEL_REF} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()}
          onCreateThread={create} interactive />
      </I18nextProvider>,
    );
    await loadChat();
    const input = screen.getByTestId('cmp-input');
    // Sanity: the component under test is the current one (the + button is live).
    expect((screen.getByTestId('cmp-add') as HTMLButtonElement).disabled).toBe(false);
    // An image file pasted with Ctrl+V is staged; the chip shows its name.
    const file = new File([new Uint8Array([1, 2, 3])], 'captura.png', { type: 'image/png' });
    // jsdom's File does not implement arrayBuffer, so the test stubs it.
    const bytes = new Uint8Array([1, 2, 3]);
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
    fireEvent.paste(input, { clipboardData: { files: [file], types: ['Files'] } });
    await waitFor(() => {
      const request = client.requests.find((entry) => entry.method === 'attachments.stage');
      expect(request).toBeTruthy();
    });
    await waitFor(() => expect(screen.getByTestId('cmp-atts')).toBeTruthy());
    expect(screen.getByTestId('cmp-atts').textContent).toContain('captura.png');
    // The send button is enabled with attachments and no text (E2).
    const send = screen.getByTestId('cmp-send');
    expect(send.classList.contains('ready')).toBe(true);
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => {
      const sent = client.requests.find((entry) => entry.method === 'chat.send');
      expect(sent).toBeTruthy();
      expect((sent?.params as { attachmentIds?: string[] }).attachmentIds).toEqual([ATT_ID]);
      expect((sent?.params as { text: string }).text).toBe('');
    });
  });

  it('removes a staged attachment before sending', async () => {
    const client = fakeClient({ staged: [{ ...imageAttachment, messageId: null, name: 'notas.txt', mimeType: 'text/plain', kind: 'document', sizeBytes: 1 }] });
    const create = vi.fn(async () => thread);
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={client} thread={null} chatWidth="normal"
          modelRef={MODEL_REF} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()}
          onCreateThread={create} interactive />
      </I18nextProvider>,
    );
    await loadChat();
    const file = new File([new Uint8Array([1, 2, 3])], 'notas.txt', { type: 'image/png' });
    const bytes = new Uint8Array([1, 2, 3]);
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
    fireEvent.paste(screen.getByTestId('cmp-input'), { clipboardData: { files: [file], types: ['Files'] } });
    await waitFor(() => {
      const request = client.requests.find((entry) => entry.method === 'attachments.stage');
      expect(request).toBeTruthy();
    });
    await waitFor(() => expect(screen.getByTestId('cmp-atts')).toBeTruthy());
    const remove = screen.getByTestId(/^cmp-att-remove-/);
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByTestId('cmp-atts')).toBeNull());
    expect(client.requests.some((entry) => entry.method === 'attachments.remove')).toBe(true);
    // With nothing staged and no text, sending is disabled again (E2).
    await waitFor(() => expect((screen.getByTestId('cmp-send') as HTMLButtonElement).disabled).toBe(true));
  });

  it('shows the image attachments of a sent message and opens the lightbox', async () => {
    const client = fakeClient({ messages: [message({ attachments: [imageAttachment] })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await waitFor(() => expect(screen.getByTestId(`att-img-${ATT_ID}`)).toBeTruthy());
    expect(screen.getByTestId(`att-img-${ATT_ID}`).querySelector('img')?.getAttribute('alt')).toBe('foto.png');
    fireEvent.click(screen.getByTestId(`att-img-${ATT_ID}`));
    await waitFor(() => expect(screen.getByTestId('att-lightbox')).toBeTruthy());
    const dialog = screen.getByTestId('att-lightbox');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.querySelector('img')?.getAttribute('alt')).toBe('foto.png');
    // Escape closes it (E3).
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('att-lightbox')).toBeNull());
  });

  it('leaves a finished plan with the run that finished it and a replaced one where it was made', async () => {
    const done = [{ key: 't1', parent: null, title: 'Revisar', status: 'completed', reason: null, after: [], declared: [], observed: [] }];
    const client = fakeClient({
      messages: [
        ...earlier,
        message({ id: `msg_${'0'.repeat(25)}3`, text: 'otra cosa' }),
        message({ id: `msg_${'0'.repeat(25)}4`, role: 'assistant', text: 'Segunda respuesta.', runId: RUN_ID }),
      ],
      plans: [plan({ state: 'closed', tasks: done })],
    });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    const finished = await card();
    expect(finished.querySelector('.plan-head')?.getAttribute('aria-expanded')).toBe('false');
    expect(follows(finished, screen.getByTestId(`msg-msg_${'0'.repeat(25)}3`))).toBe(true);
    expect(screen.getByTestId(`msg-${MSG_ASSISTANT}`).contains(finished)).toBe(true);
  });

  it('shows the collapsed completed plan after its run and toggles it directly', async () => {
    globalThis.localStorage.setItem(`cas.plan.open.${PLAN_ID}`, '1');
    const done = [{ key: 't1', parent: null, title: 'Revisar', status: 'completed', reason: null, after: [], declared: [], observed: [] }];
    const open = [{ key: 't1', parent: null, title: 'Revisar', status: 'pending', reason: null, after: [], declared: [], observed: [] }];
    const options: FakeClientOptions = { messages: earlier, plans: [plan({ lastRunId: RUN_ID, tasks: open })] };
    const client = fakeClient(options);
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    // The plan of the run that answers: it stays open at the end while it goes on.
    client.emit('plan.updated', { threadId: THREAD_ID, plan: plan({ version: 2, lastRunId: RUN_ID, tasks: done }) });
    await waitFor(() => expect(screen.getByTestId('plan-card-1').querySelector('.plan-head')!.getAttribute('aria-expanded')).toBe('true'));
    // The remembered active fold does not open the historical card.
    client.emit('run.completed', { runId: RUN_ID, threadId: THREAD_ID, status: 'completed', assistantMessageId: null, usage: null, durationMs: 10 });
    await waitFor(() => expect(screen.getByTestId('plan-card-1').querySelector('.plan-head')!.getAttribute('aria-expanded')).toBe('false'));
    expect(follows(screen.getByTestId('chat-scroll').querySelector('.chat-messages')!, screen.getByTestId('plan-card-1'))).toBe(true);
    const header = screen.getByTestId('plan-card-1').querySelector('.plan-head')!;
    expect(screen.queryByText('Revisar')).toBeNull();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Revisar')).toBeTruthy();
    fireEvent.click(header);
    expect(header.getAttribute('aria-expanded')).toBe('false');
    globalThis.localStorage.clear();
  });

  it('keeps a plan with open tasks at the end of the conversation once the run stopped', async () => {
    const open = [{ key: 't1', parent: null, title: 'Revisar', status: 'pending', reason: null, after: [], declared: [], observed: [] }];
    // The plan of the run that answers: it stays at the end while it goes on.
    const client = fakeClient({ messages: earlier, plans: [plan({ lastRunId: RUN_ID, tasks: open })] });
    renderChat(client, { modelRef: MODEL_REF });
    await loadChat();
    await startStreaming(client);
    client.emit('run.completed', { runId: RUN_ID, threadId: THREAD_ID, status: 'cancelled', assistantMessageId: null, usage: null, durationMs: 10 });
    await waitFor(() => expect(screen.queryByTestId('chat-streaming')).toBeNull());
    const tail = await card();
    const messages = screen.getByTestId('chat-scroll').querySelector('.chat-messages')!;
    // The plan stays the last element that follows the conversation: there is
    // work left to do. (The run's own answer may close above it.)
    const followers = [...messages.children].filter((child) => (tail.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
    expect(followers.every((child) => child.className.includes('msg-'))).toBe(true);
    expect(tail.querySelector('.plan-head')!.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByTestId('plan-ended')).toBeNull();
    globalThis.localStorage.clear();
  });
});

describe('the embedded project view stays identical across Chat and Code (E1 fix)', () => {
  const codeThread: ThreadSummary = { ...thread, id: OTHER_THREAD_ID, title: 'Sesión de código', mode: 'code' };

  async function projectView(draftMode: 'chat' | 'code', current: ThreadSummary | null, embedded = true) {
    cleanup();
    render(
      <I18nextProvider i18n={i18n}>
        <ChatView client={fakeClient({ messages: [] })} thread={current} draftMode={draftMode} chatWidth="normal"
          modelRef={null} onModelRefChange={vi.fn()} onOpenSettings={vi.fn()} interactive
          embeddedProject={embedded} />
      </I18nextProvider>,
    );
    await loadChat();
    return {
      controls: screen.queryByTestId('code-conversation-controls') !== null,
      placeholder: (screen.getByTestId('cmp-input') as HTMLTextAreaElement).placeholder,
    };
  }

  it('keeps the coding controls out of the embedded project view and in Code conversations outside it', async () => {
    // Inside the project space the strip never renders, whatever the session.
    const codeInChat = await projectView('chat', codeThread);
    const codeInCode = await projectView('code', codeThread);
    expect(codeInChat).toEqual(codeInCode);
    expect(codeInChat.controls).toBe(false);
    expect(codeInChat.placeholder).toBe('Pide un cambio, una revisión o una prueba en el repositorio');
    // The general project view (a new conversation inside the project) keeps
    // the general composer text in both modes.
    const generalInChat = await projectView('chat', null);
    const generalInCode = await projectView('code', null);
    expect(generalInChat).toEqual(generalInCode);
    expect(generalInChat.controls).toBe(false);
    expect(generalInChat.placeholder).toBe('Escribe un mensaje…');
    // Outside the project space a Code session keeps its controls and text.
    const outsideCode = await projectView('code', codeThread, false);
    expect(outsideCode.controls).toBe(true);
    expect(outsideCode.placeholder).toBe('Pide un cambio, una revisión o una prueba en el repositorio');
    // A chat conversation outside grows no coding controls.
    expect(await projectView('code', thread, false)).toEqual({ controls: false, placeholder: 'Escribe un mensaje…' });
  });
});

describe('user bubbles render Markdown (0.0.16)', () => {
  const longText = Array.from({ length: 12 }, (_, i) => `línea ${i + 1}`).join('\n');

  /** The clamp div of a user bubble (the element that folds a long message). */
  const clampOf = (): HTMLElement | null =>
    screen.getByTestId(`msg-${MSG_USER}`).querySelector('.bubble > div');

  it('renders the Markdown subset in the user bubble, in Chat, Code and project views', async () => {
    const text = [
      '# Título',
      '',
      'Párrafo con **negrita**, *cursiva* y `código`.',
      '',
      '- uno',
      '- dos',
      '',
      '> cita',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      'Un [enlace](https://example.com) final.',
      '',
      '```ts',
      'const x = 1;',
      '```',
    ].join('\n');
    for (const view of ['chat', 'code', 'project'] as const) {
      cleanup();
      renderChat(
        fakeClient({ messages: [message({ text })] }),
        view === 'project'
          ? { modelRef: MODEL_REF, embeddedProject: true }
          : { modelRef: MODEL_REF, threadOverride: view === 'code' ? { ...thread, mode: 'code' } : thread },
      );
      await loadChat();
      const bubble = screen.getByTestId(`msg-${MSG_USER}`).querySelector('.bubble') as HTMLElement;
      // The same safe subset the answers use, with its shared classes.
      expect(bubble.querySelector('h1.md-h1')?.textContent).toBe('Título');
      expect(bubble.querySelector('strong')?.textContent).toBe('negrita');
      expect(bubble.querySelector('em')?.textContent).toBe('cursiva');
      expect(bubble.querySelector('code.md-code')?.textContent).toBe('código');
      expect(bubble.querySelectorAll('ul.md-list li')).toHaveLength(2);
      expect(bubble.querySelector('blockquote.md-quote')?.textContent).toBe('cita');
      expect(bubble.querySelectorAll('table.md-table td')).toHaveLength(2);
      expect(bubble.querySelector('.md-table-wrap')?.querySelector('table')).toBeTruthy();
      expect(bubble.textContent).toContain('enlace');
      expect(bubble.textContent).not.toContain('https://example.com');
      expect(bubble.querySelector('[data-testid="md-code-block"] pre code')?.textContent).toBe('const x = 1;');
    }
  });

  it('keeps markup inert in the user bubble: tags stay literal text', async () => {
    renderChat(fakeClient({ messages: [message({ text: '<script>alert(1)</script> y <img src=x onerror=alert(2)>' })] }), {
      modelRef: MODEL_REF,
    });
    await loadChat();
    const bubble = screen.getByTestId(`msg-${MSG_USER}`).querySelector('.bubble') as HTMLElement;
    expect(bubble.querySelector('script')).toBeNull();
    expect(bubble.querySelector('img')).toBeNull();
    expect(bubble.textContent).toContain('<script>alert(1)</script>');
    expect(bubble.textContent).toContain('<img src=x onerror=alert(2)>');
  });

  it('folds a long user message with «Mostrar más/menos» over the rendered Markdown', async () => {
    renderChat(fakeClient({ messages: [message({ text: longText })] }), { modelRef: MODEL_REF });
    await loadChat();
    const article = screen.getByTestId(`msg-${MSG_USER}`);
    const more = screen.getByRole('button', { name: 'Mostrar más' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(clampOf()?.classList.contains('bubble-clamp')).toBe(true);
    // The fold wraps the rendered Markdown, not the raw text.
    expect(article.querySelector('.bubble .chat-md')?.textContent).toContain('línea 1');
    fireEvent.click(more);
    expect(screen.getByRole('button', { name: 'Mostrar menos' }).getAttribute('aria-expanded')).toBe('true');
    expect(clampOf()?.classList.contains('bubble-clamp')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar menos' }));
    expect(clampOf()?.classList.contains('bubble-clamp')).toBe(true);
  });

  it('leaves a short user message unfolded', async () => {
    renderChat(fakeClient({ messages: [message({ text: 'hola **mundo**' })] }), { modelRef: MODEL_REF });
    await loadChat();
    expect(screen.queryByRole('button', { name: 'Mostrar más' })).toBeNull();
    expect(clampOf()?.classList.contains('bubble-clamp')).toBe(false);
    expect(clampOf()?.querySelector('strong')?.textContent).toBe('mundo');
  });

  it('fades the folded end only when the rendered content overflows the fold', async () => {
    renderChat(fakeClient({ messages: [message({ text: longText })] }), { modelRef: MODEL_REF });
    await loadChat();
    const clamp = clampOf() as HTMLElement;
    // jsdom measures nothing: without a real overflow the fade stays off.
    expect(clamp.classList.contains('bubble-fade')).toBe(false);
    // The fold re-measures each time it closes: a real overflow brings the fade.
    Object.defineProperty(clamp, 'scrollHeight', { value: 400, configurable: true });
    Object.defineProperty(clamp, 'clientHeight', { value: 186, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar más' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar menos' }));
    await waitFor(() => expect(clamp.classList.contains('bubble-fade')).toBe(true));
    // Opening removes the fold and, with it, the fade.
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar más' }));
    await waitFor(() => expect(clamp.classList.contains('bubble-fade')).toBe(false));
    expect(clamp.classList.contains('bubble-clamp')).toBe(false);
  });

  it('keeps the stored text for copying and forking, not the rendered one', async () => {
    const text = '# Título **negrita** `código`';
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const onFork = vi.fn();
    try {
      renderChat(fakeClient({ messages: [message({ text })] }), { modelRef: MODEL_REF, onFork });
      await loadChat();
      fireEvent.click(screen.getByTestId(`copy-${MSG_USER}`));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(text));
      fireEvent.click(screen.getByTestId(`edit-${MSG_USER}`));
      expect(onFork).toHaveBeenCalledWith(MSG_USER, false, text);
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});
