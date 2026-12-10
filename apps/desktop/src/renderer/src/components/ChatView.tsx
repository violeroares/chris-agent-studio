import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHAT_SEND_METHOD,
  MESSAGES_LIST_METHOD,
  MODELS_LIST_METHOD,
  PROVIDERS_LIST_METHOD,
  RUN_CANCEL_METHOD,
  RUN_DISCARD_METHOD,
  RUN_RESUME_METHOD,
  RUNS_LIST_METHOD,
  chatSendResultSchema,
  messagesListResultSchema,
  modelsListResultSchema,
  providersListResultSchema,
  runCompletedPayloadSchema,
  runCancelResultSchema,
  runCreatedPayloadSchema,
  runDeltaPayloadSchema,
  runFailedPayloadSchema,
  runStatePayloadSchema,
  runsListResultSchema,
  type ChatWidth,
  type ModelRef,
  type MessageDTO,
  type ProviderDTO,
  type ProviderModel,
  type RunDTO,
  type ThreadMode,
  type ThreadSummary,
} from '@cas/protocol';
import { appendLiveDelta, type LiveRunState } from '../live-runs';
import { MarkdownBody } from '../markdown';
import { Icon } from './icons';

/**
 * Real conversation screen (R1 block 5). One thread = one ChatView instance
 * (App keys it by thread id, so every switch remounts and resets state).
 *
 * Data flow: messages/providers come from the core host request methods; the
 * live reply streams through Studio Protocol bus events (run.created /
 * run.delta / run.completed / run.failed), every payload validated with its
 * Zod schema before use. `chat.send` is fire-and-forget (R1-D4): it returns
 * ids immediately while the assistant text streams. Cancellation goes through
 * run.cancel and finalizes via the run.completed(cancelled) event. A stopped
 * generation is preserved in the visual history as a cancelled message kept
 * outside the inference context (R1-D6 as amended by R1-UX1-D7), and a run
 * still streaming is re-adopted across thread switches from the App-level
 * live-run cache (R1-UX1-D9).
 *
 * Honesty rules: no simulated replies, no fake suggestions. When no provider
 * has discoverable models the composer says so and offers the settings modal.
 * Token metrics come from the persisted message (exact vs estimate, R1-D10).
 */

export interface ChatClient {
  request(method: string, params?: unknown): Promise<unknown>;
  onEvent(event: string, handler: (payload: unknown, seq?: number) => void): () => void;
}

interface ChatViewProps {
  readonly client: ChatClient | null;
  readonly thread: ThreadSummary;
  readonly chatWidth: ChatWidth;
  readonly modelRef: ModelRef | null;
  readonly onModelRefChange: (ref: ModelRef) => void;
  /**
   * Live-run cache lookup (R1-UX1-D9): when a run is still streaming on this
   * thread, ChatView adopts its identity, partial text and stop control on
   * mount instead of losing them with the previously unmounted view.
   */
  readonly getLiveRun?: ((threadId: string) => LiveRunState | null) | undefined;
  readonly onOpenSettings: () => void;
  /** false while a modal/overlay owns the keyboard (settings, sidebar overlay). */
  readonly interactive: boolean;
}

type Phase = 'idle' | 'sending' | 'streaming' | 'cancelling';

interface StreamBuffer {
  readonly runId: string;
  readonly ref: ModelRef | null;
  text: string;
  reasoning: string;
}

interface Notice {
  readonly kind: 'cancelled' | 'error';
  readonly code?: string;
  readonly message?: string;
}

interface FlatModel {
  readonly provider: ProviderDTO;
  readonly model: ProviderModel;
}

const PLACEHOLDER_KEYS: Record<ThreadMode, string> = {
  chat: 'placeholderChat',
  work: 'placeholderWork',
  code: 'placeholderCode',
};

/** Domain/transport errors whose appropriate action is the provider settings (R1 block 6). */
const SETTINGS_ERROR_CODES: ReadonlySet<string> = new Set(['AUTH_INVALID', 'AUTH_EXPIRED']);

/** Transient failures where resending the last user message is the action (R1 block 6). */
const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  'CONNECTIVITY',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'TIMEOUT',
  'E_TIMEOUT',
  'E_TRANSPORT',
]);

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  if (typeof cause === 'object' && cause !== null && 'message' in cause) {
    const message = (cause as { message: unknown }).message;
    if (typeof message === 'string') {
      return message;
    }
  }
  return String(cause);
}

function codeOf(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    const code = (cause as { code: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
  }
  return 'E_INTERNAL';
}

export function ChatView({
  client,
  thread,
  chatWidth,
  modelRef,
  onModelRefChange,
  getLiveRun,
  onOpenSettings,
  interactive,
}: ChatViewProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<MessageDTO[] | null>(null);
  const [cancellations, setCancellations] = useState<ReturnType<typeof messagesListResultSchema.parse>['cancellations']>([]);
  const [unconfirmedRun, setUnconfirmedRun] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderDTO[] | null>(null);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ProviderModel[]>>({});
  const [stream, setStream] = useState<StreamBuffer | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Interrupted runs of this thread (recovery after a crash, R1 block 6 /
  // H03): null while the initial discovery is in flight.
  const [interrupted, setInterrupted] = useState<RunDTO[] | null>(null);
  const [runActionError, setRunActionError] = useState<string | null>(null);

  const runIdRef = useRef<string | null>(null);
  const terminalRunId = useRef<string | null>(null);
  // Guards message ordering (R1-UX1-D9): only the latest issued load may
  // write `messages`, so a terminal-event refresh racing the mount fetch
  // can never be overwritten by the stale initial response.
  const loadSeqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const atBottomRef = useRef(true);

  const placeholderKey = PLACEHOLDER_KEYS[thread.mode];

  const flatModels = useMemo<FlatModel[]>(() => {
    const out: FlatModel[] = [];
    for (const provider of providers ?? []) {
      if (!provider.enabled) {
        continue;
      }
      for (const model of modelsByProvider[provider.id] ?? []) {
        out.push({ provider, model });
      }
    }
    return out;
  }, [providers, modelsByProvider]);

  const selectedIndex = useMemo(() => {
    if (modelRef === null) {
      return -1;
    }
    return flatModels.findIndex(
      (entry) =>
        entry.model.providerId === modelRef.providerId && entry.model.id === modelRef.modelId,
    );
  }, [flatModels, modelRef]);

  const selected = selectedIndex >= 0 ? flatModels[selectedIndex] : undefined;

  const modelLabel = useCallback(
    (ref: ModelRef | null): string => {
      if (ref === null) {
        return '';
      }
      const entry = flatModels.find(
        (candidate) =>
          candidate.model.providerId === ref.providerId && candidate.model.id === ref.modelId,
      );
      return entry?.model.displayName ?? ref.modelId;
    },
    [flatModels],
  );

  // Fetch-only helper (no setState): the mount effect calls it inside an async
  // IIFE with a cancellation guard (the App.tsx / ProvidersCategory pattern).
  const fetchData = useCallback(
    async (activeClient: ChatClient, receiveSnapshot: (snapshot: ReturnType<typeof messagesListResultSchema.parse>) => void) => {
      const [, providersResult, runsResult] = await Promise.all([
        activeClient.request(MESSAGES_LIST_METHOD, { threadId: thread.id }).then((result) => {
          receiveSnapshot(messagesListResultSchema.parse(result));
        }),
        providersListResultSchema.parse(await activeClient.request(PROVIDERS_LIST_METHOD, {})),
        // Recovery discovery (R1 block 6): interrupted runs of this thread —
        // the resume/discard UI input after an unexpected shutdown (H03).
        runsListResultSchema.parse(
          await activeClient.request(RUNS_LIST_METHOD, { threadId: thread.id, status: 'interrupted' }),
        ),
      ]);
      const models: Record<string, ProviderModel[]> = {};
      await Promise.all(
        providersResult.providers.map(async (provider) => {
          try {
            const result = modelsListResultSchema.parse(
              await activeClient.request(MODELS_LIST_METHOD, { providerId: provider.id }),
            );
            models[provider.id] = result.models;
          } catch {
            models[provider.id] = [];
          }
        }),
      );
      return {
        providers: providersResult.providers,
        models,
        interrupted: runsResult.runs,
      };
    },
    [thread.id],
  );

  const applySnapshot = useCallback((result: ReturnType<typeof messagesListResultSchema.parse>) => {
    setMessages(result.messages);
    setCancellations(result.cancellations);
    const active = result.active;
    setUnconfirmedRun(active?.needsReconciliation === true ? active.runId : null);
    if (active !== null && !active.needsReconciliation &&
        (runIdRef.current === null || runIdRef.current === active.runId) && terminalRunId.current !== active.runId) {
      if (runIdRef.current === null) {
        runIdRef.current = active.runId;
        setPhase('streaming');
      }
      setStream((previous) => ({
        runId: active.runId,
        ref: active.ref,
        text: previous?.runId === active.runId && previous.text.length > active.text.length ? previous.text : active.text,
        reasoning: previous?.runId === active.runId && previous.reasoning.length > active.reasoning.length ? previous.reasoning : active.reasoning,
      }));
    }
  }, []);

  const reloadMessages = useCallback(async () => {
    if (client === null) {
      return;
    }
    const seq = ++loadSeqRef.current;
    try {
      const result = messagesListResultSchema.parse(
        await client.request(MESSAGES_LIST_METHOD, { threadId: thread.id }),
      );
      if (seq === loadSeqRef.current) {
        applySnapshot(result);
      }
    } catch {
      // The next terminal event refreshes again; keep the current view.
    }
  }, [applySnapshot, client, thread.id]);

  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const seq = ++loadSeqRef.current;
        const data = await fetchData(client, (snapshot) => {
          if (!cancelled && seq === loadSeqRef.current) {
            applySnapshot(snapshot);
          }
        });
        if (cancelled) {
          return;
        }
        setProviders(data.providers);
        setModelsByProvider(data.models);
        setInterrupted(data.interrupted);
        // Adoption (R1-UX1-D9): a run still streaming on this thread keeps
        // its identity, partial text and stop control across navigation.
        const live = getLiveRun?.(thread.id) ?? null;
        if (live !== null && runIdRef.current === null && live.runId !== terminalRunId.current) {
          runIdRef.current = live.runId;
          setStream({
            runId: live.runId,
            ref: live.ref,
            text: live.text,
            reasoning: live.reasoning,
          });
          setPhase('streaming');
          setNotice(null);
        }
      } catch (cause) {
        if (!cancelled) {
          setMessages([]);
          setInterrupted([]);
          setLoadError(t('messagesLoadFailed', { detail: errorMessage(cause) }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applySnapshot, client, fetchData, getLiveRun, t, thread.id]);

  // Bus events for this thread. Handlers only run asynchronously (never in the
  // effect body), so the react-hooks state rules do not apply to them.
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    const matches = (threadId: string): boolean => threadId === thread.id;
    const offs: (() => void)[] = [
      client.onEvent('run.created', (raw) => {
        const parsed = runCreatedPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        runIdRef.current = parsed.data.runId;
        setStream({ runId: parsed.data.runId, ref: parsed.data.modelRef, text: '', reasoning: '' });
        setPhase('streaming');
        setNotice(null);
      }),
      client.onEvent('run.state', (raw) => {
        const parsed = runStatePayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        const status = parsed.data.status;
        if (status !== 'queued' && status !== 'streaming') {
          return;
        }
        // A run re-entered the active set without a run.created (resume of an
        // interrupted run, R1 block 6): adopt it so its deltas and terminal
        // events land in this view.
        if (runIdRef.current === parsed.data.runId) {
          return;
        }
        terminalRunId.current = null;
        runIdRef.current = parsed.data.runId;
        setStream((current) =>
          current !== null && current.runId === parsed.data.runId
            ? current
            : { runId: parsed.data.runId, ref: parsed.data.modelRef ?? null, text: '', reasoning: '' },
        );
        setPhase('streaming');
        setNotice(null);
      }),
      client.onEvent('run.delta', (raw) => {
        const parsed = runDeltaPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        if (parsed.data.runId !== runIdRef.current) {
          return;
        }
        const { part, text, offset } = parsed.data;
        setStream((current) =>
          current === null
            ? current
            : {
                ...current,
                [part]: appendLiveDelta(current[part], text, offset),
              },
        );
      }),
      client.onEvent('run.completed', (raw) => {
        const parsed = runCompletedPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        terminalRunId.current = parsed.data.runId;
        if (parsed.data.runId !== runIdRef.current) {
          // A fast terminal reply racing the mount fetch (R1-UX1-D9): this
          // view never adopted the run, but the persisted history changed.
          if (runIdRef.current === null) {
            void reloadMessages();
          }
          return;
        }
        runIdRef.current = null;
        setStream(null);
        setPhase('idle');
        if (parsed.data.status === 'cancelled') {
          setNotice({ kind: 'cancelled' });
        }
        void reloadMessages();
      }),
      client.onEvent('run.failed', (raw) => {
        const parsed = runFailedPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        terminalRunId.current = parsed.data.runId;
        if (parsed.data.runId !== runIdRef.current) {
          // A fast terminal reply racing the mount fetch (R1-UX1-D9): this
          // view never adopted the run, but the persisted history changed.
          if (runIdRef.current === null) {
            void reloadMessages();
          }
          return;
        }
        runIdRef.current = null;
        setStream(null);
        setPhase('idle');
        setNotice({
          kind: 'error',
          code: parsed.data.error.code,
          message: parsed.data.error.message,
        });
        if (parsed.data.persistenceUnconfirmed === true) {
          setUnconfirmedRun(parsed.data.runId);
        }
        void reloadMessages();
      }),
    ];
    return () => {
      for (const off of offs) {
        off();
      }
    };
  }, [client, thread.id, reloadMessages]);

  // Auto-scroll: follow new content while the user stays near the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, stream, phase, notice]);

  // Composer textarea auto-height (bounded by CSS max-height).
  useEffect(() => {
    const el = textareaRef.current;
    if (el === null) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [draft]);

  const send = useCallback(async () => {
    if (client === null || phase !== 'idle' || selected === undefined || unconfirmedRun !== null) {
      return;
    }
    const text = draft.trim();
    if (text === '') {
      return;
    }
    setPhase('sending');
    setNotice(null);
    try {
      const result = chatSendResultSchema.parse(
        await client.request(CHAT_SEND_METHOD, {
          threadId: thread.id,
          text,
          modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
        }),
      );
      setDraft('');
      if (terminalRunId.current === result.runId) {
        await reloadMessages();
        return;
      }
      runIdRef.current = result.runId;
      // The run.created event normally already moved the phase forward; the
      // functional updates below only fill gaps (event raced or was missed).
      setPhase((current) => (current === 'cancelling' ? current : 'streaming'));
      setStream((current) =>
        current ?? {
          runId: result.runId,
          ref: { providerId: selected.provider.id, modelId: selected.model.id },
          text: '',
          reasoning: '',
        },
      );
      await reloadMessages();
    } catch (cause) {
      setPhase('idle');
      setNotice({ kind: 'error', code: codeOf(cause), message: errorMessage(cause) });
    }
  }, [client, phase, selected, draft, thread.id, reloadMessages, unconfirmedRun]);

  const cancelRun = useCallback(async () => {
    if (client === null) {
      return;
    }
    const runId = runIdRef.current;
    if (runId === null || (phase !== 'streaming' && phase !== 'sending')) {
      return;
    }
    setPhase('cancelling');
    try {
      const result = runCancelResultSchema.parse(await client.request(RUN_CANCEL_METHOD, { runId }));
      if (runIdRef.current === runId) {
        runIdRef.current = null;
        setStream(null);
        setPhase('idle');
        if (result.status === 'cancelled') {
          setNotice({ kind: 'cancelled' });
        }
      }
      await reloadMessages();
    } catch (cause) {
      setPhase('idle');
      setNotice({ kind: 'error', code: codeOf(cause), message: errorMessage(cause) });
    }
  }, [client, phase, reloadMessages]);

  const reconcileRun = useCallback(async () => {
    if (client === null || unconfirmedRun === null) {
      return;
    }
    setRunActionError(null);
    try {
      runCancelResultSchema.parse(await client.request(RUN_CANCEL_METHOD, { runId: unconfirmedRun }));
      await reloadMessages();
    } catch {
      setRunActionError(t('runReconcileFailed'));
    }
  }, [client, reloadMessages, t, unconfirmedRun]);

  // Resume of an interrupted run (R1 block 6): the runtime re-executes the
  // same run id from the persisted history (no duplicated user message).
  const resumeInterrupted = useCallback(
    async (run: RunDTO) => {
      if (client === null) {
        return;
      }
      setRunActionError(null);
      try {
        terminalRunId.current = null;
        await client.request(RUN_RESUME_METHOD, { runId: run.id });
        setInterrupted((current) => (current ?? []).filter((candidate) => candidate.id !== run.id));
        // The resumed run streams under its original id; adopt it with the
        // known model reference (run.state carries no modelRef).
        if (terminalRunId.current === run.id || runIdRef.current === run.id) {
          return;
        }
        runIdRef.current = run.id;
        setStream({ runId: run.id, ref: run.modelRef, text: '', reasoning: '' });
        setPhase('streaming');
        setNotice(null);
      } catch (cause) {
        setRunActionError(errorMessage(cause));
      }
    },
    [client],
  );

  // Discard of an interrupted run (R1 block 6): terminal history stays
  // immutable; the run is marked discarded and leaves the recovery banner.
  const discardInterrupted = useCallback(
    async (run: RunDTO) => {
      if (client === null) {
        return;
      }
      setRunActionError(null);
      try {
        await client.request(RUN_DISCARD_METHOD, { runId: run.id });
        setInterrupted((current) => (current ?? []).filter((candidate) => candidate.id !== run.id));
      } catch (cause) {
        setRunActionError(errorMessage(cause));
      }
    },
    [client],
  );

  // Retry of a failed run (R1 block 6): resends the last user message as a
  // new turn with the currently selected model. There is no silent
  // regeneration — the resent user message is visible in the history
  // (decision R1-B6-2, docs/desarrollo/R1-PROGRESO.md).
  const retryLastUser = useCallback(async () => {
    if (client === null || selected === undefined || phase !== 'idle' || unconfirmedRun !== null) {
      return;
    }
    const lastUser = [...(messages ?? [])].reverse().find((entry) => entry.role === 'user');
    if (lastUser === undefined) {
      return;
    }
    setPhase('sending');
    setNotice(null);
    try {
      const result = chatSendResultSchema.parse(
        await client.request(CHAT_SEND_METHOD, {
          threadId: thread.id,
          text: lastUser.text,
          modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
        }),
      );
      if (terminalRunId.current === result.runId) {
        await reloadMessages();
        return;
      }
      runIdRef.current = result.runId;
      setPhase((current) => (current === 'cancelling' ? current : 'streaming'));
      setStream((current) =>
        current ?? {
          runId: result.runId,
          ref: { providerId: selected.provider.id, modelId: selected.model.id },
          text: '',
          reasoning: '',
        },
      );
      await reloadMessages();
    } catch (cause) {
      setPhase('idle');
      setNotice({ kind: 'error', code: codeOf(cause), message: errorMessage(cause) });
    }
  }, [client, messages, phase, reloadMessages, selected, thread.id, unconfirmedRun]);

  // Esc stops the generation of the open conversation (NAVEGACION.md §109);
  // inert while a modal/overlay owns the keyboard (App passes `interactive`).
  useEffect(() => {
    if (!interactive) {
      return undefined;
    }
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      if (phase !== 'streaming' && phase !== 'sending') {
        return;
      }
      event.preventDefault();
      void cancelRun();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [interactive, phase, cancelRun]);

  const onComposerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Enter' || event.shiftKey) {
        return;
      }
      if (event.nativeEvent.isComposing) {
        return;
      }
      event.preventDefault();
      void send();
    },
    [send],
  );

  const onModelChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>) => {
      const entry = flatModels[Number(event.target.value)];
      if (entry !== undefined) {
        onModelRefChange({ providerId: entry.provider.id, modelId: entry.model.id });
      }
    },
    [flatModels, onModelRefChange],
  );

  const copyMessage = useCallback((message: MessageDTO) => {
    void navigator.clipboard
      ?.writeText(message.text)
      .then(() => {
        setCopiedId(message.id);
        window.setTimeout(() => setCopiedId(null), 1500);
      })
      .catch(() => undefined);
  }, []);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) {
      return;
    }
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  const canSend = phase === 'idle' && unconfirmedRun === null && draft.trim() !== '' && selected !== undefined && client !== null;
  const modelsLoaded = providers !== null;
  const streaming = phase === 'streaming' || phase === 'cancelling';

  return (
    <div className={`chat chat-w-${chatWidth}`} data-testid="chat">
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll} data-testid="chat-scroll">
        <div className="chat-col">
          {messages === null && (
            <p className="chat-status muted" role="status" data-testid="chat-loading">
              {t('threadLoading')}
            </p>
          )}
          {loadError !== null && (
            <div className="chat-notice err" role="alert" data-testid="chat-load-error">
              <Icon name="alert" size="sm" />
              <span>{loadError}</span>
            </div>
          )}
          <div className="chat-messages" role="log" aria-label={thread.title}>
            {(messages ?? []).map((message) =>
              message.role === 'user' ? (
                <article key={message.id} className="msg msg-user" data-testid={`msg-${message.id}`}>
                  <div className="bubble">{message.text}</div>
                  {cancellations.filter((entry) => entry.triggerMessageId === message.id).map((entry) => (
                    <p className="msg-stopped muted" data-testid={'stopped-run-' + entry.runId} key={entry.runId}>
                      {t('generationStopped')}
                    </p>
                  ))}
                </article>
              ) : (
                <article
                  key={message.id}
                  className="msg msg-assistant"
                  data-testid={`msg-${message.id}`}
                >
                  {message.reasoning !== null && message.reasoning !== '' && (
                    <details className="fold">
                      <summary>
                        <Icon name="bulb" size="sm" />
                        <span>{t('reasoningLabel')}</span>
                      </summary>
                      <div className="fold-body">{message.reasoning}</div>
                    </details>
                  )}
                  <MarkdownBody text={message.text} />
                  <footer className="msg-foot">
                    {message.status === 'cancelled' && (
                      <span className="msg-stopped muted" data-testid={`stopped-${message.id}`}>
                        {t('generationStopped')}
                      </span>
                    )}
                    <span className="msg-model muted">{modelLabel(message.modelRef)}</span>
                    {message.tokenCount !== null && (
                      <span className="msg-tokens muted" data-testid={`tokens-${message.id}`}>
                        {message.tokenCountKind === 'exact'
                          ? t('tokensExact', { n: message.tokenCount })
                          : t('tokensEstimate', { n: message.tokenCount })}
                      </span>
                    )}
                    <button
                      type="button"
                      className="ib sm"
                      data-testid={`copy-${message.id}`}
                      aria-label={t('copyMessage')}
                      title={copiedId === message.id ? t('copied') : t('copyMessage')}
                      onClick={() => copyMessage(message)}
                    >
                      <Icon name={copiedId === message.id ? 'check' : 'copy'} size="sm" />
                    </button>
                  </footer>
                </article>
              ),
            )}
            {stream !== null && (
              <article
                className="msg msg-assistant msg-streaming"
                data-testid="chat-streaming"
                aria-busy="true"
              >
                {stream.reasoning !== '' && (
                  <details className="fold">
                    <summary>
                      <Icon name="bulb" size="sm" />
                      <span>{t('reasoningLabel')}</span>
                    </summary>
                    <div className="fold-body">{stream.reasoning}</div>
                  </details>
                )}
                {stream.text !== '' ? (
                  <MarkdownBody text={stream.text} />
                ) : (
                  <p className="muted chat-generating" role="status">
                    {t('generating')}
                    <span className="caret" aria-hidden="true" />
                  </p>
                )}
                <footer className="msg-foot">
                  <span className="msg-model muted">{modelLabel(stream.ref)}</span>
                </footer>
              </article>
            )}
          </div>
          {unconfirmedRun !== null && (
            <div className="chat-notice" role="status">
              <p>{t('runUnconfirmed')}</p>
              <button type="button" data-testid="chat-reconcile-run" onClick={() => void reconcileRun()}>
                {t('runReconcile')}
              </button>
              {runActionError !== null && <p role="alert">{runActionError}</p>}
            </div>
          )}
          {notice !== null && notice.kind === 'cancelled' && (
            <p className="chat-notice" role="status" data-testid="chat-cancelled">
              {t('stoppedNotice')}
            </p>
          )}
          {notice !== null && notice.kind === 'error' && (
            <div className="chat-notice err" role="alert" data-testid="chat-error">
              <Icon name="alert" size="sm" />
              <span>
                {t('runFailed', { code: notice.code ?? '', message: notice.message ?? '' })}
              </span>
              {notice.code === 'CONTEXT_OVERFLOW' && (
                <span className="chat-notice-hint muted">{t('contextOverflowHint')}</span>
              )}
              <span className="chat-notice-actions">
                {notice.code !== undefined &&
                  RETRYABLE_ERROR_CODES.has(notice.code) &&
                  selected !== undefined && (
                    <button
                      type="button"
                      className="btn sec sm"
                      data-testid="chat-error-retry"
                      disabled={phase !== 'idle'}
                      onClick={() => void retryLastUser()}
                    >
                      {t('retry')}
                    </button>
                  )}
                {notice.code !== undefined && SETTINGS_ERROR_CODES.has(notice.code) && (
                  <button
                    type="button"
                    className="btn sec sm"
                    data-testid="chat-error-settings"
                    onClick={onOpenSettings}
                  >
                    <Icon name="sliders" size="sm" />
                    <span>{t('openProviderSettings')}</span>
                  </button>
                )}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="chat-composer-wrap">
        <div className="chat-col">
          {interrupted !== null && interrupted.length > 0 && (
            <div className="chat-interrupted" role="status" data-testid="chat-interrupted">
              {interrupted.map((run) => (
                <div
                  className="chat-interrupted-row"
                  key={run.id}
                  data-testid={`interrupted-run-${run.id}`}
                >
                  <span className="chat-interrupted-text">
                    <Icon name="alert" size="sm" />
                    <span>{t('interruptedRunNotice')}</span>
                  </span>
                  <span className="chat-interrupted-actions">
                    <button
                      type="button"
                      className="btn sec sm"
                      data-testid={`resume-run-${run.id}`}
                      onClick={() => void resumeInterrupted(run)}
                    >
                      {t('resumeRun')}
                    </button>
                    <button
                      type="button"
                      className="btn sec sm danger"
                      data-testid={`discard-run-${run.id}`}
                      onClick={() => void discardInterrupted(run)}
                    >
                      {t('discardRun')}
                    </button>
                  </span>
                </div>
              ))}
              {runActionError !== null && (
                <span className="chat-interrupted-error muted" data-testid="run-action-error">
                  {runActionError}
                </span>
              )}
            </div>
          )}
          {modelsLoaded && flatModels.length === 0 && (
            <div className="chat-nomodels" role="status" data-testid="chat-no-models">
              <span>{t('noModelsConfigured')}</span>
              <button type="button" className="btn sec sm" data-testid="chat-open-settings" onClick={onOpenSettings}>
                <Icon name="sliders" size="sm" />
                <span>{t('openProviderSettings')}</span>
              </button>
            </div>
          )}
          <div className="cmp" data-testid="chat-composer">
            <textarea
              ref={textareaRef}
              className="cmp-input"
              data-testid="cmp-input"
              rows={1}
              value={draft}
              placeholder={t(placeholderKey)}
              aria-label={t(placeholderKey)}
              disabled={client === null}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
            />
            <div className="cmp-bar">
              <div className="cmp-model">
                <label className="cmp-model-label muted" htmlFor="cmp-model">
                  {t('model')}
                </label>
                <select
                  id="cmp-model"
                  className="sel sm"
                  data-testid="cmp-model"
                  value={selectedIndex}
                  disabled={flatModels.length === 0}
                  onChange={onModelChange}
                >
                  {selectedIndex === -1 && (
                    <option value={-1} disabled hidden>
                      {t('selectModel')}
                    </option>
                  )}
                  {flatModels.map((entry, index) => (
                    <option key={`${entry.model.providerId}:${entry.model.id}`} value={index}>
                      {entry.provider.name} — {entry.model.displayName}
                    </option>
                  ))}
                </select>
              </div>
              {phase === 'sending' && (
                <span className="cmp-phase muted" role="status" data-testid="chat-sending">
                  {t('sending')}
                </span>
              )}
              {streaming ? (
                <button
                  type="button"
                  className="ib cmp-stop"
                  data-testid="cmp-stop"
                  aria-label={t('stopGeneration')}
                  title={t('stopGeneration')}
                  disabled={phase === 'cancelling'}
                  onClick={() => void cancelRun()}
                >
                  <Icon name="stop" />
                </button>
              ) : (
                <button
                  type="button"
                  className="ib cmp-send"
                  data-testid="cmp-send"
                  aria-label={t('send')}
                  title={t('send')}
                  disabled={!canSend}
                  onClick={() => void send()}
                >
                  <Icon name="up" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}