import { ARTIFACTS_SAVE_METHOD } from '@cas/protocol';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  effortLevels,
  ATTACHMENTS_MAX_FILES,
  ATTACHMENTS_PICK_METHOD,
  ATTACHMENTS_REMOVE_METHOD,
  ATTACHMENTS_STAGE_METHOD,
  CHAT_SEND_METHOD,
  MESSAGES_LIST_METHOD,
  DELEGATIONS_LIST_METHOD,
  delegationsListResultSchema,
  delegationUpdatedPayloadSchema,
  type DelegationActivity,
  MODELS_LIST_METHOD,
  PROVIDERS_LIST_METHOD,
  RUN_CANCEL_METHOD,
  RUN_DISCARD_METHOD,
  RUN_RESUME_METHOD,
  RUN_YIELD_METHOD,
  RUNS_LIST_METHOD,
  chatSendResultSchema,
  messagesListResultSchema,
  modelsListResultSchema,
  providersListResultSchema,
  runCompletedPayloadSchema,
  runCancelResultSchema,
  runCreatedPayloadSchema,
  runDeltaPayloadSchema,
  toolCallDtoSchema,
  runUsagePayloadSchema,
  runProgressPayloadSchema,
  runRetryingPayloadSchema,
  runFailedPayloadSchema,
  runStatePayloadSchema,
  runsListResultSchema,
  type ChatWidth,
  type ModelRef,
  type MessageDTO,
  type ReplyBoundary,
  type ProviderDTO,
  type ProviderModel,
  type RunActivity,
  type RunDTO,
  type ThreadMode,
  type ThreadSummary,
  THREADS_ASSIGN_METHOD,
  compactionStatePayloadSchema,
  type AgentDTO,
  type ProjectDTO,
  type ToolCallDTO,
  PLAN_TOOLS,
  type PlanDTO,
  type AttachmentDTO,
  attachmentsStageResultSchema,
  attachmentsPickResultSchema,
} from '@cas/protocol';
import { AttachmentChips, AttachmentPreviewChips, ImageLightbox, MessageAttachments } from './AttachmentViews';
import { fileToBase64, type StagedAttachment } from './attachment-helpers';
import { formatContextWindow, formatCount, formatMoment } from '../chat-format';
import { appendBoundary, keepBoundaries, appendLiveDelta, type LiveRunState } from '../live-runs';
import { MarkdownBody } from '../markdown';
import type { SettingsCategoryId } from '../settingsCategories';
import type { Mode } from '../routes';
import { Home } from './Home';
import { ApprovalCard } from './tools/ApprovalCard';
import { useApprovals, useToolCalls, useToolsStatus } from './tools/data';
import { summarize, ToolCallGroup } from './tools/ToolCallGroup';
import { DelegationBlock } from './tools/DelegationBlock';
import { splitStretches, timeline } from './tools/timeline';
import { runStatusLine } from '../run-activity';
import { RunStatus } from './RunStatus';
import { CompactionProgress } from './CompactionProgress';
import { FileChanges } from './tools/FileChanges';
import { useModelLoading } from './model-loading';
import { suggestionsFor } from '../suggestions';
import { usePlans } from './plan/data';
import { PlanCard } from './plan/PlanCard';
import { PlanIndicator } from './plan/PlanIndicator';
import { openTasks, type RunFacts } from './plan/status';
import { MessageQueue, useMessageQueue, type QueuedMessage } from './message-queue';
import { ConversationTools, type ConversationToolsProps } from './WorkspaceControls';
import { AssignmentPills } from './workspace/composer';
import { RepositoryPills } from './workspace/git-panel';
import { ContextPopover } from './workspace/context-popover';
import { LegacyAccessNotice } from './permissions/LegacyAccessNotice';
import { ModePill } from './permissions/ModePill';
import { ReturnArrow } from './ReturnArrow';
import { useAgents, useContextPlan, useContextRefresh, useProjects, useRemote } from './workspace/data';
import { Icon } from './icons';
import { Menu, type MenuEntry } from './Menu';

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
 * Token metrics come from the persisted message (exact vs estimate, R1-D10);
 * metrics the contract does not carry (tok/s, duration) are omitted.
 *
 * Visual structure: V2.4 conversation surface (HANDOFF-R1-UX.md §4). The
 * model selector is a pill opening a provider-grouped menu (`.mdl-h`/
 * `.mdl-sub`); reasoning renders as the `.rsn` fold (open while streaming);
 * failures render as the `.card.errc` alert with the honest action per code
 * (§5.3). There is no per-message reasoning control: `chat.send` carries no
 * reasoning parameter (registered as a B.3 deviation).
 */

export interface ChatClient {
  request(method: string, params?: unknown): Promise<unknown>;
  onEvent(event: string, handler: (payload: unknown, seq?: number) => void): () => void;
}

interface ChatViewProps {
  readonly embeddedProject?: boolean;
  readonly client: ChatClient | null;
  readonly thread: ThreadSummary | null;
  /** The mode of the home/draft surface (E1: Chat or Code). The embedded
   * project view ignores it: there the composer and the development controls
   * follow the kind of conversation that is open, so the project view stays
   * identical while Chat and Code switch underneath it. */
  readonly draftMode?: Mode;
  readonly focusDraft?: boolean;
  readonly settingsOpen?: boolean;
  readonly onCreateThread?: () => Promise<ThreadSummary>;
  readonly onOpenProvider?: (id: string) => void;
  readonly chatWidth: ChatWidth;
  readonly modelRef: ModelRef | null;
  readonly onModelRefChange: (ref: ModelRef) => void;
  /** Text to start the composer with: the message being rewritten in a fork. */
  readonly initialDraft?: string | undefined;
  readonly greetingName?: string | null;
  readonly onFork?: ((messageId: string, include: boolean, text: string) => void) | undefined;
  /**
   * Live-run cache lookup (R1-UX1-D9): when a run is still streaming on this
   * thread, ChatView adopts its identity, partial text and stop control on
   * mount instead of losing them with the previously unmounted view.
   */
  readonly getLiveRun?: ((threadId: string) => LiveRunState | null) | undefined;
  readonly onOpenSettings: (category?: SettingsCategoryId) => void;
  /** false while a modal/overlay owns the keyboard (settings, sidebar overlay). */
  readonly interactive: boolean;
  /** Panel actions offered by the Code conversation header. */
  readonly toolActions?: Omit<ConversationToolsProps, 'mode' | 'repository'>;
  readonly draftAssignment?: DraftAssignment;
  readonly onDraftAssignmentChange?: (assignment: DraftAssignment) => void;
}

type Phase = 'idle' | 'sending' | 'streaming' | 'cancelling';

/** Why a run stopped, as stored; an unknown reason reads as a plain interruption. */
const STOP_KEYS: Readonly<Record<string, string>> = {
  app_restart: 'stop_app_restart',
  round_fuse: 'stop_round_fuse',
  loop_detected: 'stop_loop_detected',
  storage_limit: 'stop_storage_limit',
  provider_transient: 'stop_provider_transient',
  provider_wait: 'stop_provider_wait',
  engine_oom: 'stop_engine_oom',
  output_truncated: 'stop_output_truncated',
  abnormal_end: 'stop_abnormal_end',
  content_filtered: 'stop_content_filtered',
  context_overflow: 'stop_context_overflow',
  persistence_error: 'stop_persistence_error',
};

/** Choice for a conversation that does not exist yet. */
export interface DraftAssignment {
  readonly projectId: string | null;
  /** undefined = the project's default agent; null = no agent. */
  readonly agentId: string | null | undefined;
}

const NO_ASSIGNMENT: DraftAssignment = { projectId: null, agentId: undefined };

interface StreamBuffer {
  readonly runId: string;
  readonly ref: ModelRef | null;
  text: string;
  reasoning: string;
  boundaries?: ReplyBoundary[] | undefined;
}

interface Notice {
  readonly kind: 'cancelled' | 'error';
  readonly code?: string;
  readonly message?: string;
  readonly details?: Record<string, unknown> | undefined;
  /** Ref of the failed run/cancel attempt: resolves the provider name (B.3). */
  readonly modelRef?: ModelRef | null;
  /** Run of a voluntary stop: the transient notice yields to the history note of that run. */
  readonly runId?: string | undefined;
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

/**
 * Error title per code (HANDOFF-R1-UX.md §5.3). Codes outside the table keep
 * the generic title with the code always visible in the card.
 */
const ERROR_TITLE_KEYS: Readonly<Record<string, string>> = {
  AUTH_INVALID: 'errTitleAuthInvalid',
  CONNECTIVITY: 'errTitleConnectivity',
  RATE_LIMITED: 'errTitleRateLimited',
  PROVIDER_UNAVAILABLE: 'errTitleProviderUnavailable',
};

/** Failures the app itself caused are named by their origin, never as the provider's. */
const ORIGIN_TITLE_KEYS: Readonly<Record<string, string>> = {
  runtime: 'errTitleRuntime',
  context: 'errTitleContext',
  tool: 'errTitleTool',
  storage: 'errTitleStorage',
};

function errorTitleKeyFor(code: string | undefined, details: Record<string, unknown> | undefined): string | undefined {
  if (details?.['reason'] === 'tool_round_limit') return 'errTitleToolRoundLimit';
  if (details?.['reason'] === 'operation_still_running') return 'errTitleOperationRunning';
  const source = details?.['source'];
  if (typeof source === 'string' && ORIGIN_TITLE_KEYS[source] !== undefined && code !== 'CONTEXT_OVERFLOW') {
    return ORIGIN_TITLE_KEYS[source];
  }
  return code === undefined ? undefined : ERROR_TITLE_KEYS[code];
}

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

/**
 * Reasoning fold (V2.4 `.rsn`): collapsed by default, also while it streams
 * (shimmer label); a cancelled run keeps its
 * partial reasoning labelled as interrupted. The contract carries no
 * reasoning duration, so no seconds are rendered (registered deviation).
 */
function ReasoningFold({
  text,
  children,
  live = false,
  stopped = false,
  summary,
}: {
  readonly text?: string;
  readonly children?: ReactNode;
  readonly live?: boolean | undefined;
  readonly stopped?: boolean | undefined;
  /**
   * Dynamic description of the tool operations of the group (`summarize`, ToolCallGroup.tsx).
   * When present the header is that description with the chevron right after it (Claude Desktop
   * parity): no bulb, no card. Pure reasoning keeps the bulb label.
   */
  readonly summary?: string | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const regionId = useId();
  // Collapsed unless the person opens it (UX-13); what they open stays open.
  const [open, setOpen] = useState(false);
  const described = summary !== undefined && summary !== '';
  const label = described
    ? summary
    : live
      ? t('reasoningLive')
      : stopped
        ? t('reasoningInterrupted')
        : t(children ? 'reasoningToolActivity' : 'reasoningLabel');
  return (
    <div className={`rsn${open ? ' open' : ''}${children ? ' rsn-group' : ''}`}>
      <button
        type="button"
        className={live ? (described ? 'sum live' : 'live') : described ? 'sum' : undefined}
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((current) => !current)}
      >
        {described ? (
          <>
            <span>{label}</span>
            <Icon name="chevR" size="xs" />
          </>
        ) : (
          <>
            <Icon name="chevR" size="xs" />
            <Icon name="bulb" size="sm" />
            {live ? <span className="shimmer">{label}</span> : <span>{label}</span>}
          </>
        )}
      </button>
      <div
        id={regionId}
        className="rsn-b"
        role="region"
        aria-label={t('reasoningRegion')}
        aria-live={live ? 'off' : undefined}
      >
        {text}
        {children}
        {live ? <span className="cursor" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}

/** The answer, the tool activity of its run and the plans created in it, in the order they happened (UX-10). */
function TimelineBody({
  text,
  calls,
  reasoning,
  boundaries,
  thinking,
  plans,
  facts,
  delegationMarks = [],
  allDelegations = [],
}: {
  readonly text: string;
  readonly calls: readonly ToolCallDTO[];
  readonly reasoning?: string | null | undefined;
  readonly boundaries?: ReplyBoundary[] | undefined;
  readonly thinking?: boolean | undefined;
  readonly plans: readonly PlanDTO[];
  readonly facts: RunFacts;
  readonly delegationMarks?: readonly { row: DelegationActivity; node: ReactNode }[];
  readonly allDelegations?: readonly DelegationActivity[];
}): ReactElement {
  const { t } = useTranslation();
  const marks = [
    ...delegationMarks.map(({ row }) => ({
      id: row.id, offset: row.textOffset ?? 0, afterCallId: row.parentCallId ?? undefined,
      at: row.createdAt != null ? new Date(row.createdAt).toISOString() : '',
    })),
    ...plans.map((plan) => ({ id: plan.id, offset: plan.anchor.textOffset })),
    ...(boundaries ?? []).map((boundary, index) => ({ id: 'part-' + index, offset: boundary.textOffset, at: boundary.at, afterCallId: boundary.afterCallId })),
  ];
  const boundaryList = boundaries ?? [];
  const reasoningSlice = (id: string): string | null => {
    if (!id.startsWith('part-')) return null;
    const index = Number(id.slice(5));
    const boundary = boundaryList[index];
    if (boundary?.part !== 'reasoning' || !reasoning) return null;
    const next = boundaryList.slice(index + 1).find((item) => item.part === 'reasoning');
    return reasoning.slice(boundary.offset, next?.offset);
  };
  const renderMark = (id: string) => {
    const child = delegationMarks.find(({ row }) => row.id === id);
    if (child) return child.node;
    const plan = plans.find((item) => item.id === id);
    if (plan) return <PlanCard key={id} plan={plan} facts={facts} delegations={allDelegations} />;
    const slice = reasoningSlice(id);
    if (slice === null) return null;
    const index = Number(id.slice(5));
    return <ReasoningFold key={id} text={slice} live={thinking && index === boundaryList.length - 1} />;
  };
  // Text and product cards delimit activity. Tool calls and reasoning in between
  // share a fold, in the order reported by Pi.
  const segments = timeline(text, calls, marks);
  const realSegments = segments.filter((segment) => segment.kind !== 'mark' ||
    !segment.id.startsWith('part-') || reasoningSlice(segment.id) !== null);
  const isActivity = (segment: (typeof realSegments)[number]) =>
    segment.kind === 'calls' || (segment.kind === 'mark' && reasoningSlice(segment.id) !== null);
  const drawn: ReactNode[] = [];
  for (let index = 0; index < realSegments.length; ) {
    const segment = realSegments[index]!;
    if (isActivity(segment)) {
      let cursor = index;
      while (cursor < realSegments.length && isActivity(realSegments[cursor]!)) cursor += 1;
      const activity = realSegments.slice(index, cursor);
      const reasoningParts = activity.flatMap((item) => item.kind === 'mark' ? [item.id] : []);
      const live = thinking === true && reasoningParts.includes('part-' + (boundaryList.length - 1));
      const tools = activity.some((item) => item.kind === 'calls');
      if (reasoningParts.length === 0) {
        for (const item of activity) {
          if (item.kind === 'calls') drawn.push(<ToolCallGroup key={item.calls[0]!.id} calls={item.calls} />);
        }
      } else if (tools) {
        // The collapsed header describes the real operations (summarize), not a generic label;
        // the nested groups would repeat that line, so they open straight into their rows.
        const groupCalls = activity.flatMap((item) => (item.kind === 'calls' ? item.calls : []));
        drawn.push(<ReasoningFold key={`rsn-${reasoningParts[0]}`} live={live} summary={summarize(t, groupCalls)}>
          {activity.map((item) => item.kind === 'calls'
            ? <ToolCallGroup key={item.calls[0]!.id} calls={item.calls} hideSummary />
            : item.kind === 'mark' ? <div className="rsn-text" key={item.id}>{reasoningSlice(item.id)}</div> : null)}
        </ReasoningFold>);
      } else {
        drawn.push(<ReasoningFold key={`rsn-${reasoningParts[0]}`}
          text={reasoningParts.map((id) => reasoningSlice(id)).join('')} live={live} />);
      }
      index = cursor;
    } else {
      if (segment.kind === 'text') drawn.push(<MarkdownBody key={`text-${segment.from}`} text={segment.text} />);
      else if (segment.kind === 'mark') drawn.push(renderMark(segment.id));
      else drawn.push(<ToolCallGroup key={`calls-${segment.calls[0]!.id}`} calls={segment.calls} />);
      index += 1;
    }
  }
  return <>{drawn}</>;
}

/**
 * Honest token metric of a persisted assistant message (R1-D10): the exact
 * count, or an estimate marked with `≈`. Only the output count exists in
 * `MessageDTO`; tok/s and duration are omitted (no data in the contract).
 */
/** When a message was written: the time, and the whole date on hover. */
function SentAt({ at }: { at: string }) {
  const { i18n } = useTranslation();
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <time className="meta" dateTime={at} title={new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full', timeStyle: 'short' }).format(date)}>
      {new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(date)}
    </time>
  );
}

/**
 * A long message of the person starts folded; its attachments go above the text.
 *
 * The text renders through the shared Markdown renderer (0.0.16): the person
 * sees the same safe subset as the answers, while the stored text stays
 * untouched for the model, persistence, editing and copying. The fold keeps
 * its «Mostrar más/menos» mechanism adapted to the rendered content: the raw
 * length heuristic decides when the fold appears, and the rendered overflow
 * (measured, since merged Markdown lines can be shorter than the raw text)
 * decides whether the folded end fades out (Claude Desktop reference) instead
 * of the old line-clamp ellipsis.
 */
function UserText({
  text,
  attachments,
  client,
  onOpenImage,
}: {
  text: string;
  attachments?: readonly AttachmentDTO[];
  client?: ChatClient | null;
  onOpenImage?: ((attachment: AttachmentDTO) => void) | undefined;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const long = text.length > 700 || text.split('\n').length > 10;
  const hasText = text !== '';
  const clampRef = useRef<HTMLDivElement | null>(null);
  const [clipped, setClipped] = useState(false);
  useEffect(() => {
    const el = clampRef.current;
    if (el === null || !long || open) return undefined;
    const measure = (): void => setClipped(el.scrollHeight > el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [long, open, text]);
  return (
    <>
      {attachments !== undefined && attachments.length > 0 && (
        <MessageAttachments client={client ?? null} attachments={attachments} onOpenImage={onOpenImage} />
      )}
      {hasText && (
        <div className="bubble">
          <div
            ref={clampRef}
            className={long && !open ? `bubble-clamp${clipped ? ' bubble-fade' : ''}` : undefined}
          >
            <MarkdownBody text={text} />
          </div>
          {long && (
            <button type="button" className="bubble-more" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
              {t(open ? 'conv_showLess' : 'conv_showMore')}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function MessageMetrics({
  id,
  tokenCount,
  kind,
}: {
  readonly id: string;
  readonly tokenCount: number;
  readonly kind: MessageDTO['tokenCountKind'];
}): ReactElement {
  const { t, i18n } = useTranslation();
  const exact = kind === 'exact';
  const n = formatCount(tokenCount, i18n.language);
  const detail = t(exact ? 'metricDetailExact' : 'metricDetailEstimate', { n });
  return (
    <span
      className="gen-met"
      data-testid={`tokens-${id}`}
      tabIndex={0}
      title={detail}
      aria-label={t('metricsAria', { detail })}
    >
      {t(exact ? 'metricTokens' : 'metricTokensEstimate', { n })}
    </span>
  );
}

export function ChatView({
  embeddedProject = false,
  client,
  thread,
  draftMode = 'chat',
  focusDraft = false,
  settingsOpen = false,
  onCreateThread,
  onOpenProvider,
  chatWidth,
  modelRef,
  onModelRefChange,
  initialDraft = '',
  greetingName = null,
  onFork,
  getLiveRun,
  onOpenSettings,
  interactive,
  toolActions,
  draftAssignment = NO_ASSIGNMENT,
  onDraftAssignmentChange,
}: ChatViewProps) {
  const { t, i18n } = useTranslation();
  const [messages, setMessages] = useState<MessageDTO[] | null>(null);
  const [cancellations, setCancellations] = useState<ReturnType<typeof messagesListResultSchema.parse>['cancellations']>([]);
  const [failures, setFailures] = useState<ReturnType<typeof messagesListResultSchema.parse>['failures']>([]);
  const [unconfirmedRun, setUnconfirmedRun] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [providers, setProviders] = useState<ProviderDTO[] | null>(null);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, ProviderModel[]>>({});
  const [stream, setStream] = useState<StreamBuffer | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<Notice | null>(null);
  // Cancellations whose operation was not seen to end; the snapshot keeps them across reloads.
  const [unconfirmed, setUnconfirmed] = useState<{ runId: string; stillRunning: boolean }[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  // What the host last said the live run was doing.
  const [outputUsage, setOutputUsage] = useState<{ runId: string; tokens: number; exact: boolean } | null>(null);
  const [activity, setActivity] = useState<RunActivity | null>(null);
  const [reasoningNow, setReasoningNow] = useState(false);
  // Moves only when a wait the provider asked for ends, so that continuing is offered then.
  const [now, setNow] = useState(() => Date.now());
  const [draft, setDraft] = useState(initialDraft);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  // Attachments staged in the composer (0.0.8, E2): local key + stored record.
  const [staged, setStaged] = useState<StagedAttachment[]>([]);
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [lightbox, setLightbox] = useState<AttachmentDTO | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageSeq = useRef(0);
  // Interrupted runs of this thread (recovery after a crash, R1 block 6 /
  // H03): null while the initial discovery is in flight.
  const [interrupted, setInterrupted] = useState<RunDTO[] | null>(null);
  const [runActionError, setRunActionError] = useState<string | null>(null);
  const [modelMenuAnchor, setModelMenuAnchor] = useState<HTMLElement | null>(null);
  // Ref of the adopted/last run: `run.failed` carries no modelRef, so the
  // error card resolves the provider name from here (B.3).
  const activeRefRef = useRef<ModelRef | null>(null);

  const threadId = thread?.id ?? null;
  const workingThreadId = useRef(threadId);
  const sendPending = useRef(false);
  const runIdRef = useRef<string | null>(null);
  const released = useRef(false);
  // "Send now" was requested: the queued message must follow even if the live
  // run does not settle with a `completed` status (e.g. it yields at a boundary).
  const sendNowRequested = useRef(false);
  const terminalRunId = useRef<string | null>(null);
  // Guards message ordering (R1-UX1-D9): only the latest issued load may
  // write `messages`, so a terminal-event refresh racing the mount fetch
  // can never be overwritten by the stale initial response.
  const loadSeqRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const atBottomRef = useRef(true);
  const lastTopRef = useRef(0);
  const [away, setAway] = useState(false);

  useEffect(() => {
    if (focusDraft && threadId === null) textareaRef.current?.focus();
  }, [focusDraft, threadId]);

  // R2: agent and project of the conversation, and its context use.
  const agents = useAgents(client).data?.agents ?? [];
  const projects = useProjects(client).data?.projects ?? [];
  const { data: contextData, reload: reloadContext } = useContextPlan(client, threadId, modelRef);
  // The ring follows a run while it goes, not only when it ends.
  useContextRefresh(client, threadId, reloadContext);
  const [compacting, setCompacting] = useState(false);
  // R3: tool activity of the conversation, pending approvals and tool availability.
  const toolCalls = useToolCalls(client, threadId);
  const { data: delegationData, reload: reloadDelegations, updatedAt: delegationObservedAt } = useRemote(
    client, DELEGATIONS_LIST_METHOD, threadId ? { threadId } : null, delegationsListResultSchema,
  );
  const hasLiveRun = stream !== null;
  useEffect(() => {
    if (!client || !threadId) return undefined;
    reloadDelegations();
    if (!hasLiveRun) return undefined;
    const timer = setInterval(reloadDelegations, 500);
    return () => clearInterval(timer);
  }, [client, threadId, hasLiveRun, reloadDelegations]);
  useEffect(() => {
    if (!client || !threadId) return undefined;
    const off = client.onEvent('run.state', (raw) => {
      const state = runStatePayloadSchema.safeParse(raw);
      if (state.success && state.data.threadId === threadId) reloadDelegations();
    });
    const offDelegations = client.onEvent('delegation.updated', (raw) => {
      const event = delegationUpdatedPayloadSchema.safeParse(raw);
      if (event.success && event.data.threadId === threadId) reloadDelegations();
    });
    return () => { off(); offDelegations(); };
  }, [client, threadId, reloadDelegations]);
  const delegations = delegationData?.delegations ?? [];
  const delegationsOf = (runId: string) => delegations.filter((row) => row.parentRunId === runId).map((row) => {
    const call = toolCalls.find((entry) => entry.runId === runId && entry.providerCallId === row.parentCallId);
    const positioned = { ...row, textOffset: row.textOffset ?? call?.textOffset ?? 0 };
    return { row: positioned, node: <DelegationBlock key={row.id} row={row} observedAt={delegationObservedAt}
      calls={toolCalls.filter((child) => child.providerCallId?.startsWith(`${row.id}:`))} /> };
  });
  const pendingApprovals = useApprovals(threadId === null ? null : client, { status: 'pending', ...(threadId !== null ? { threadId } : {}) });
  const toolsStatus = useToolsStatus(client, thread?.projectId ? threadId : null, modelRef, settingsOpen);
  const callsByRun = useMemo(() => {
    const grouped = new Map<string, typeof toolCalls[number][]>();
    for (const call of toolCalls) {
      // Plans show as their card, not as operations of their own.
      if (PLAN_TOOLS.includes(call.toolName) || call.toolName === 'delegate' ||
          /^[0-9a-f-]{36}:/.test(call.providerCallId ?? '')) continue;
      grouped.set(call.runId, [...(grouped.get(call.runId) ?? []), call]);
    }
    return grouped;
  }, [toolCalls]);

  useEffect(() => {
    if (client === null) return undefined;
    const offs = [
      client.onEvent('compaction.state', (raw) => {
        const parsed = compactionStatePayloadSchema.safeParse(raw);
        if (!parsed.success || parsed.data.threadId !== workingThreadId.current) return;
        setCompacting(parsed.data.status === 'started');
        if (parsed.data.status === 'finished') reloadContext();
      }),
      client.onEvent('run.completed', () => reloadContext()),
      client.onEvent('run.failed', () => reloadContext()),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [client, reloadContext]);

  const draftProject = projects.find((project) => project.id === draftAssignment.projectId);
  const agentId =
    thread !== null
      ? (thread.agentId ?? null)
      : draftAssignment.agentId === undefined
        ? (draftProject?.defaultAgentId ?? null)
        : draftAssignment.agentId;
  // Welcome suggestions follow the specialty of the selected agent (Chat mode).
  const selectedAgent = agents.find((candidate) => candidate.id === agentId);

  const pickAgent = (agent: AgentDTO | null) => {
    if (thread === null) {
      onDraftAssignmentChange?.({ projectId: draftAssignment.projectId, agentId: agent?.id ?? null });
    } else {
      void client
        ?.request(THREADS_ASSIGN_METHOD, { threadId: thread.id, agentId: agent?.id ?? null })
        .then(reloadContext, (cause: unknown) => setRunActionError(cause instanceof Error ? cause.message : String(cause)));
    }
    if (agent?.modelRef) onModelRefChange(agent.modelRef);
  };

  const pickProject = (project: ProjectDTO | null) => {
    const agent = agents.find((candidate) => candidate.id === project?.defaultAgentId);
    onDraftAssignmentChange?.({ projectId: project?.id ?? null, agentId: agent?.id });
    const model = agent?.modelRef ?? project?.defaultModelRef;
    if (model) onModelRefChange(model);
  };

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
  const loadingModel = useModelLoading(
    client,
    phase === 'streaming' && stream !== null && stream.text === '' && stream.reasoning === '' && !toolCalls.some((call) => call.runId === stream.runId) ? stream.ref : null,
  );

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

  // V2.4 model menu (HANDOFF-R1-UX.md §4.3): provider-grouped entries with
  // honest context details. Providers without usable models get one disabled
  // explanatory item. The contract carries no connection status, so no status
  // dot is rendered (registered deviation).
  const modelEntries = useMemo<MenuEntry[]>(() => {
    const entries: MenuEntry[] = [];
    for (const provider of providers ?? []) {
      const models = modelsByProvider[provider.id] ?? [];
      entries.push({
        kind: 'header',
        id: `provider-${provider.id}`,
        label: provider.name,
        icon: provider.location === 'local' ? 'laptop' : 'cloud',
      });
      if (!provider.enabled) {
        entries.push({
          kind: 'item',
          id: `provider-${provider.id}-unavailable`,
          label: models.length > 0 ? t('noModelsEnabled') : t('noModelsDiscovered'),
          disabled: true,
        });
        continue;
      }
      if (models.length === 0) {
        entries.push({
          kind: 'item',
          id: `provider-${provider.id}-empty`,
          label: t('noModelsDiscovered'),
          disabled: true,
        });
        continue;
      }
      for (const model of models) {
        const isSelected =
          modelRef !== null &&
          model.providerId === modelRef.providerId &&
          model.id === modelRef.modelId;
        const details: string[] = [];
        const context = formatContextWindow(model.contextWindow, i18n.language);
        if (context !== null) {
          details.push(t('contextMetric', { v: context }));
        }
        if (model.capabilities.includes('reasoning')) {
          details.push(t('reasoningCap'));
        }
        entries.push({
          kind: 'item',
          id: `model-${provider.id}-${model.id}`,
          label: model.displayName,
          sub: details.length > 0 ? details.join(' · ') : undefined,
          checked: isSelected,
          onSelect: () => onModelRefChange({ providerId: provider.id, modelId: model.id }),
        });
      }
    }
    entries.push({ kind: 'divider', id: 'div-models' });
    entries.push({
      kind: 'item',
      id: 'providers-settings',
      label: `${t('providersAndModels')}…`,
      icon: 'sliders',
      onSelect: () => onOpenSettings('providers'),
    });
    return entries;
  }, [i18n.language, modelRef, modelsByProvider, onModelRefChange, onOpenSettings, providers, t]);

  // Fetch-only helper (no setState): the mount effect calls it inside an async
  // IIFE with a cancellation guard (the App.tsx / ProvidersCategory pattern).
  const fetchData = useCallback(
    async (activeClient: ChatClient, receiveSnapshot: (snapshot: ReturnType<typeof messagesListResultSchema.parse>) => void) => {
      const [, providersResult, runsResult] = await Promise.all([
        threadId === null ? null : activeClient.request(MESSAGES_LIST_METHOD, { threadId }).then((result) => {
          receiveSnapshot(messagesListResultSchema.parse(result));
        }),
        providersListResultSchema.parse(await activeClient.request(PROVIDERS_LIST_METHOD, {})),
        // Recovery discovery (R1 block 6): interrupted runs of this thread —
        // the resume/discard UI input after an unexpected shutdown (H03).
        threadId === null ? null : runsListResultSchema.parse(
          await activeClient.request(RUNS_LIST_METHOD, { threadId, status: 'interrupted' }),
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
        interrupted: runsResult?.runs ?? [],
      };
    },
    [threadId],
  );

  const applySnapshot = useCallback((result: ReturnType<typeof messagesListResultSchema.parse>) => {
    setMessages(result.messages);
    setCancellations(result.cancellations);
    setFailures(result.failures);
    setUnconfirmed(result.unconfirmed);
    const active = result.active;
    setUnconfirmedRun(active?.needsReconciliation === true ? active.runId : null);
    if (active !== null && !active.needsReconciliation &&
        (runIdRef.current === null || runIdRef.current === active.runId) && terminalRunId.current !== active.runId) {
      if (runIdRef.current === null) {
        runIdRef.current = active.runId;
        setPhase(active.cancelling === true ? 'cancelling' : 'streaming');
        setStartedAt(active.startedAt === undefined ? Date.now() : Date.parse(active.startedAt));
      }
      setActivity((previous) => previous ?? active.activity ?? null);
      setStream((previous) => ({
        runId: active.runId,
        ref: active.ref,
        text: previous?.runId === active.runId && previous.text.length > active.text.length ? previous.text : active.text,
        boundaries: previous?.runId === active.runId && (previous.boundaries?.length ?? 0) > (active.boundaries?.length ?? 0) ? previous.boundaries : active.boundaries,
        reasoning: previous?.runId === active.runId && previous.reasoning.length > active.reasoning.length ? previous.reasoning : active.reasoning,
      }));
    }
  }, []);

  const reloadMessages = useCallback(async () => {
    const id = workingThreadId.current;
    if (client === null || id === null) {
      return;
    }
    const seq = ++loadSeqRef.current;
    try {
      const result = messagesListResultSchema.parse(
        await client.request(MESSAGES_LIST_METHOD, { threadId: id }),
      );
      if (seq === loadSeqRef.current) {
        applySnapshot(result);
      }
    } catch {
      // The next terminal event refreshes again; keep the current view.
    }
  }, [applySnapshot, client]);

  const reloadInterrupted = useCallback(async () => {
    const id = workingThreadId.current;
    if (client === null || id === null) return;
    try {
      const result = runsListResultSchema.parse(await client.request(RUNS_LIST_METHOD, { threadId: id, status: 'interrupted' }));
      if (id === workingThreadId.current) setInterrupted(result.runs);
    } catch {
      // The next load of the conversation discovers it.
    }
  }, [client]);

  useEffect(() => {
    if (client === null || settingsOpen) {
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
        const live = threadId === null ? null : getLiveRun?.(threadId) ?? null;
        if (live !== null && runIdRef.current === null && live.runId !== terminalRunId.current) {
          runIdRef.current = live.runId;
          activeRefRef.current = live.ref;
          setStream({
            runId: live.runId,
            ref: live.ref,
            text: live.text,
            reasoning: live.reasoning,
            boundaries: live.boundaries,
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
  }, [applySnapshot, client, fetchData, getLiveRun, settingsOpen, t, threadId]);

  // Bus events for this thread. Handlers only run asynchronously (never in the
  // effect body), so the react-hooks state rules do not apply to them.
  useEffect(() => {
    if (client === null) {
      return undefined;
    }
    const matches = (id: string): boolean => id === workingThreadId.current;
    const offs: (() => void)[] = [
      client.onEvent('run.created', (raw) => {
        const parsed = runCreatedPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        runIdRef.current = parsed.data.runId;
        activeRefRef.current = parsed.data.modelRef;
        setStream({ runId: parsed.data.runId, ref: parsed.data.modelRef, text: '', reasoning: '' });
        setActivity(null);
        setReasoningNow(false);
        setPhase('streaming');
        setNotice(null);
        setUnconfirmed([]);
        setStartedAt(Date.now());
      }),
      client.onEvent('run.state', (raw) => {
        const parsed = runStatePayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        const status = parsed.data.status;
        if (status === 'interrupted') {
          terminalRunId.current = parsed.data.runId;
          if (runIdRef.current === parsed.data.runId) {
            runIdRef.current = null;
            setReasoningNow(false);
            setStream(null);
            setPhase('idle');
          }
          void reloadMessages();
          void reloadInterrupted();
          return;
        }
        if (status === 'cancelled' && runIdRef.current === null) {
          // Possibly an operation that just confirmed it ended.
          void reloadMessages();
          return;
        }
        if (status !== 'queued' && status !== 'streaming') {
          return;
        }
        // A run re-entered the active set without a run.created (resume of an
        // interrupted run, R1 block 6): adopt it so its deltas and terminal
        // events land in this view.
        if (runIdRef.current === parsed.data.runId) {
          if (parsed.data.cancelling === true) setPhase('cancelling');
          return;
        }
        terminalRunId.current = null;
        // The event says when the run started: coming back to a run at work does not count from zero.
        setStartedAt(Date.parse(parsed.data.at));
        setActivity(null);
        setReasoningNow(false);
        runIdRef.current = parsed.data.runId;
        activeRefRef.current = parsed.data.modelRef ?? null;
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
        const { part, text, offset, boundary } = parsed.data;
        setReasoningNow(part === 'reasoning' && parsed.data.settled !== true);
        setStream((current) => {
          if (current === null || (text === '' && boundary === undefined)) return current;
          return {
            ...current,
            boundaries: appendBoundary(current.boundaries, boundary),
            [part]: appendLiveDelta(current[part], text, offset),
          };
        });
      }),
      client.onEvent('run.usage', (raw) => {
        const parsed = runUsagePayloadSchema.safeParse(raw);
        if (!parsed.success || parsed.data.runId !== runIdRef.current || parsed.data.usage.outputTokens === null) return;
        setOutputUsage({ runId: parsed.data.runId, tokens: parsed.data.usage.outputTokens, exact: parsed.data.usage.exact && parsed.data.usage.complete !== false });
      }),
      client.onEvent('tool.call', (raw) => {
        const parsed = toolCallDtoSchema.safeParse(raw);
        if (parsed.success && matches(parsed.data.threadId) && parsed.data.runId === runIdRef.current &&
             ['planned', 'pending_approval', 'running'].includes(parsed.data.status)) setReasoningNow(false);
      }),
      client.onEvent('run.progress', (raw) => {
        const parsed = runProgressPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId) || parsed.data.runId !== runIdRef.current) {
          return;
        }
        setActivity(parsed.data.activity);
        setReasoningNow(false);
      }),
      client.onEvent('run.retrying', (raw) => {
        const parsed = runRetryingPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId) || parsed.data.runId !== runIdRef.current) {
          return;
        }
        const { textOffset, reasoningOffset, attempt, maxRetries, code, providerAsked, delayMs, at } = parsed.data;
        setReasoningNow(false);
        setActivity({
          kind: 'retry_wait',
          attempt,
          maxRetries,
          code,
          providerAsked,
          retryAt: new Date(Date.parse(at) + delayMs).toISOString(),
        });
        setStream((current) =>
          current === null
            ? current
            : { ...current, text: current.text.slice(0, textOffset), reasoning: current.reasoning.slice(0, reasoningOffset), boundaries: keepBoundaries(current.boundaries, textOffset, reasoningOffset) },
        );
      }),
      client.onEvent('run.completed', (raw) => {
        const parsed = runCompletedPayloadSchema.safeParse(raw);
        if (!parsed.success || !matches(parsed.data.threadId)) {
          return;
        }
        if (parsed.data.runId === runIdRef.current && parsed.data.status === 'completed') released.current = true;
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
        setReasoningNow(false);
        setStream(null);
        setPhase('idle');
        if (parsed.data.status === 'cancelled') {
          if (parsed.data.unconfirmed === true) setUnconfirmed([{ runId: parsed.data.runId, stillRunning: true }]);
          else setNotice({ kind: 'cancelled', runId: parsed.data.runId });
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
        setReasoningNow(false);
        setStream(null);
        setPhase('idle');
        setNotice({
          kind: 'error',
          code: parsed.data.error.code,
          message: parsed.data.error.message,
          details: parsed.data.error.details,
          modelRef: activeRefRef.current,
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
  }, [client, reloadInterrupted, reloadMessages]);

  // Auto-scroll: follow new content while the user stays near the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (el !== null && atBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, stream, phase, notice]);

  const hasMessages = (messages?.length ?? 0) > 0;
  // Composer textarea auto-height (bounded by CSS max-height).
  useEffect(() => {
    const el = textareaRef.current;
    if (el === null) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
    // Visual only: once the text outgrows the single compact line, the shell
    // docks the controls to the bottom row instead of centring them.
    shellRef.current?.classList.toggle('cmp-tall', el.scrollHeight > 44);
  }, [draft, hasMessages]);

  const { items: queuedMessages, add: enqueue, remove: dequeue, prioritize, update: updateQueue } = useMessageQueue(thread?.id ?? null);
  /** The queued row whose send is in flight: the UI says it instead of freezing silently. */
  const [queueInFlight, setQueueInFlight] = useState<string | null>(null);
  const threadProject = thread?.projectId ?? null;

  /** "Send now": the live run closes after its current step and the queue's first message follows. */
  const yieldRun = useCallback((withdraw = false) => {
    const runId = runIdRef.current;
    if (client !== null && runId !== null) void client.request(RUN_YIELD_METHOD, withdraw ? { runId, withdraw } : { runId }).catch(() => undefined);
  }, [client]);

  /**
   * Stages the picked/pasted/dropped files of the composer (0.0.8, E2). The
   * Core Host decides everything about the content (mime, kind, bounds); this
   * only sends real bytes and shows the honest result. Files the bounds
   * reject are reported and never stored.
   */
  const stageFiles = useCallback(
    async (files: readonly File[], source: 'picker' | 'files'): Promise<void> => {
      if (client === null || files.length === 0) return;
      setAttachError(null);
      const roomId = ATTACHMENTS_MAX_FILES - staged.filter((item) => item.record !== null).length;
      if (roomId <= 0) {
        setAttachError(t('attachMax', { count: ATTACHMENTS_MAX_FILES }));
        return;
      }
      const chosen = files.slice(0, roomId);
      const overLimit = files.length - chosen.length;
      if (source === 'picker') {
        setAttachBusy(true);
        try {
          if (workingThreadId.current === null) {
            if (onCreateThread === undefined) throw new Error(t('noClient'));
            workingThreadId.current = (await onCreateThread()).id;
          }
          const result = attachmentsPickResultSchema.parse(
            await client.request(ATTACHMENTS_PICK_METHOD, { threadId: workingThreadId.current }),
          );
          setStaged((current) => [
            ...current,
            ...result.staged.map((record) => ({
              key: record.id,
              name: record.name,
              sizeBytes: record.sizeBytes,
              mimeType: record.mimeType,
              record,
            })),
          ]);
          if (result.staged.length === 0 && result.skipped > 0) {
            setAttachError(t('attachUnsupported'));
          } else if (result.skipped > 0 || overLimit > 0) {
            setAttachError(t('attachTooMany', { count: ATTACHMENTS_MAX_FILES }));
          }
        } catch (cause) {
          setAttachError(cause instanceof Error && cause.message !== '' ? cause.message : t('attachPickFailed'));
        } finally {
          setAttachBusy(false);
        }
        return;
      }
      // Clipboard/drop path: the renderer reads the bytes and sends them; the
      // Core Host re-validates every limit against the real content.
      setAttachBusy(true);
      try {
        const prepared: { key: string; file: File; data: string }[] = [];
        for (const file of chosen) {
          const data = await fileToBase64(file);
          prepared.push({ key: `att_${String(++stageSeq.current)}_${Date.now()}`, file, data });
        }
        if (workingThreadId.current === null) {
          if (onCreateThread === undefined) throw new Error(t('noClient'));
          workingThreadId.current = (await onCreateThread()).id;
        }
        const result = attachmentsStageResultSchema.parse(
          await client.request(ATTACHMENTS_STAGE_METHOD, {
            threadId: workingThreadId.current,
            files: prepared.map((item) => ({
              name: item.file.name.slice(0, 255),
              sizeBytes: item.file.size,
              data: item.data,
            })),
          }),
        );
        setStaged((current) => [
          ...current,
          ...prepared.map((item, index) => {
            const record = result.staged[index] ?? null;
            return {
              key: record?.id ?? item.key,
              name: record?.name ?? item.file.name,
              sizeBytes: record?.sizeBytes ?? item.file.size,
              mimeType: record?.mimeType ?? item.file.type,
              record,
            };
          }),
        ]);
        if (overLimit > 0) setAttachError(t('attachTooMany', { count: ATTACHMENTS_MAX_FILES }));
      } catch (cause) {
        setAttachError(cause instanceof Error && cause.message !== '' ? cause.message : t('attachPickFailed'));
      } finally {
        setAttachBusy(false);
      }
    },
    [client, staged, onCreateThread, t],
  );

  const removeStaged = useCallback((key: string) => {
    setStaged((current) => current.filter((item) => item.key !== key));
    void client?.request(ATTACHMENTS_REMOVE_METHOD, { id: key }).catch(() => undefined);
  }, [client]);

  const onComposerPaste = useCallback(
    (event: React.ClipboardEvent): void => {
      // Plain text pasting is untouched; only image files are attached (E2).
      const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
      if (files.length === 0) return;
      event.preventDefault();
      void stageFiles(files, 'files');
    },
    [stageFiles],
  );

  const onComposerDragOver = useCallback((event: DragEvent): void => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setDragOver(true);
  }, []);

  // The drop outline lives on the composer shell; the effect only reads the ref.
  const shellRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    shellRef.current?.setAttribute('data-dragging', dragOver ? 'true' : 'false');
  }, [dragOver]);

  const onComposerDragLeave = useCallback((event: DragEvent): void => {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    setDragOver(false);
  }, []);

  const onComposerDrop = useCallback(
    (event: DragEvent): void => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setDragOver(false);
      void stageFiles(Array.from(event.dataTransfer.files), 'files');
    },
    [stageFiles],
  );

  // UX-02 (CAS 0.0.9): the reasoning level chosen in the composer, remembered
  // per model and applied to sends made from now on. A run already in flight
  // keeps the setting it was started with; a resumed run keeps its own unless
  // a new choice is made.
  const reasoningKey = selected === undefined ? '' : `${selected.provider.id}/${selected.model.id}`;
  // The remembered choice lives in localStorage under a per-model key; the
  // selector reads it while rendering, so changing the model always reflects
  // that model's choice (no effect, no cascading renders).
  const readReasoningChoice = (key: string): string => {
    if (key === '') return '';
    try {
      return window.localStorage.getItem(`cas.reasoning.${key}`) ?? '';
    } catch {
      return '';
    }
  };
  const [draftReasoning, setDraftReasoning] = useState<{ key: string; value: string } | null>(null);
  const effortOptions = selected?.provider.kind === 'openai-compatible' ? effortLevels(selected.model.capabilities) : [];
  const savedEffort = draftReasoning !== null && draftReasoning.key === reasoningKey ? draftReasoning.value : readReasoningChoice(reasoningKey);
  const reasoningChoice = effortOptions.some((item) => item === savedEffort) ? savedEffort : '';
  const pickReasoning = useCallback((level: string): void => {
    setDraftReasoning({ key: reasoningKey, value: level });
    if (reasoningKey === '') return;
    try {
      if (level === '') window.localStorage.removeItem(`cas.reasoning.${reasoningKey}`);
      else window.localStorage.setItem(`cas.reasoning.${reasoningKey}`, level);
    } catch {
      // Storage unavailable: the choice applies to this session only.
    }
  }, [reasoningKey]);

  const send = useCallback(async (queued?: QueuedMessage, when: 'now' | 'later' = 'now') => {
    if (queued === undefined && attachBusy) return;
    const text = (queued?.text ?? draft).trim();
    // Text and attachments are one inseparable unit: a queued message carries
    // the attachments that were staged with it, exactly like a fresh send.
    const attachmentIds =
      queued !== undefined
        ? (queued.attachments ?? []).map((item) => item.id)
        : staged.flatMap((item) => (item.record !== null ? [item.record.id] : []));
    if (text === '' && attachmentIds.length === 0) {
      return;
    }
    // While the agent works, what is written waits its turn instead of starting a second run.
    if (queued === undefined && (phase === 'streaming' || phase === 'cancelling')) {
      const travel = staged.flatMap((item) =>
        item.record === null
          ? []
          : [{ id: item.record.id, name: item.name, sizeBytes: item.sizeBytes, mimeType: item.record.mimeType }],
      );
      if (enqueue(text, threadProject, travel, when === 'now')) {
        setDraft('');
        // The attachments travel with the message: only what was stored moves;
        // what is still preparing keeps waiting in the composer.
        setStaged((current) => current.filter((item) => item.record === null));
        if (when === 'now' && phase === 'streaming') yieldRun();
      }
      return;
    }
    if (client === null || sendPending.current || phase !== 'idle' || selected === undefined || unconfirmedRun !== null) {
      return;
    }
    sendPending.current = true;
    if (queued !== undefined) setQueueInFlight(queued.id);
    setPhase('sending');
    setNotice(null);
    try {
      if (workingThreadId.current === null) {
        if (onCreateThread === undefined) throw new Error(t('noClient'));
        workingThreadId.current = (await onCreateThread()).id;
      }
      const result = chatSendResultSchema.parse(
        await client.request(CHAT_SEND_METHOD, {
          threadId: workingThreadId.current,
          text,
          modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
          ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
          // UX-02: only a level the model really admits is sent (MOD-01).
          ...(reasoningChoice !== '' ? { reasoningSettings: { effort: reasoningChoice } } : {}),
        }),
      );
      // Sent once: it leaves the queue as soon as the host accepts it.
      if (queued === undefined) {
        setDraft('');
        setStaged([]);
      } else dequeue(queued.id);
      // The host discards whatever was paused when a new request arrives.
      setInterrupted([]);
      if (terminalRunId.current === result.runId) {
        await reloadMessages();
        return;
      }
      runIdRef.current = result.runId;
      activeRefRef.current = { providerId: selected.provider.id, modelId: selected.model.id };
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
      setNotice({
        kind: 'error',
        code: codeOf(cause),
        message: errorMessage(cause),
        modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
      });
    } finally {
      sendPending.current = false;
      if (queued !== undefined) setQueueInFlight((current) => (current === queued.id ? null : current));
    }
  }, [client, phase, selected, draft, onCreateThread, reloadMessages, t, unconfirmedRun, enqueue, dequeue, threadProject, yieldRun, staged, attachBusy, reasoningChoice]);

  // The next message is released when the live run settles to idle after a well-finished run
  // (`released`) or after an explicit "send now" that yielded the run (`sendNowRequested`).
  // After a stop, a pause, a failure or a restart the queue stays until the person sends it.
  useEffect(() => {
    if (phase !== 'idle') return;
    if (!released.current && !sendNowRequested.current) return;
    released.current = false;
    sendNowRequested.current = false;
    const next = queuedMessages[0];
    if (next !== undefined && next.projectId === threadProject) {
      void Promise.resolve().then(async () => {
        try {
          await send(next);
        } finally {
          setQueueInFlight((current) => current === next.id ? null : current);
        }
      });
    }
  }, [phase, queuedMessages, send, threadProject]);

  const cancelRun = useCallback(async () => {
    if (client === null) {
      return;
    }
    const runId = runIdRef.current;
    if (runId === null || (phase !== 'streaming' && phase !== 'sending')) {
      return;
    }
    // A cancel leaves the queue in place: drop any pending "send now" request.
    sendNowRequested.current = false;
    setQueueInFlight(null);
    setPhase('cancelling');
    try {
      const result = runCancelResultSchema.parse(await client.request(RUN_CANCEL_METHOD, { runId }));
      // An operation is still finishing: the run ends with its own event.
      if (result.cancelling === true) return;
      if (runIdRef.current === runId) {
        runIdRef.current = null;
        setStream(null);
        setPhase('idle');
        if (result.status === 'cancelled') {
          setNotice({ kind: 'cancelled', runId });
        }
      }
      await reloadMessages();
    } catch (cause) {
      setPhase('idle');
      setNotice({
        kind: 'error',
        code: codeOf(cause),
        message: errorMessage(cause),
        modelRef: activeRefRef.current,
      });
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

  // Why the host refused to act on a paused run, in the language of the app.
  const runActionText = useCallback(
    (cause: unknown, run: RunDTO): string => {
      const details = typeof cause === 'object' && cause !== null && 'details' in cause ? (cause as { details?: Record<string, unknown> }).details : undefined;
      const reason = details?.['reason'];
      if (reason === 'provider_wait' && run.stopDetail) return t('stop_provider_wait', { time: formatMoment(run.stopDetail, i18n.language) });
      if (reason === 'operation_still_running') return t('errTitleOperationRunning');
      if (reason === 'model_incompatible') return t('resumeIncompatible');
      if (typeof reason === 'string' && i18n.exists(`resumeBlocked_${reason}`)) return t(`resumeBlocked_${reason}`);
      return t('runActionFailed', { code: codeOf(cause) });
    },
    [i18n, t],
  );

  useEffect(() => {
    const waits = (interrupted ?? []).flatMap((run) =>
      run.stopReason === 'provider_wait' && run.stopDetail && Date.parse(run.stopDetail) > now ? [Date.parse(run.stopDetail)] : [],
    );
    if (waits.length === 0) return undefined;
    // setTimeout overflows past 2^31 ms and would fire at once.
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, Math.min(...waits) - Date.now()), 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [interrupted, now]);

  // Resume of an interrupted run (R1 block 6): the runtime re-executes the
  // same run id from the persisted history (no duplicated user message).
  const resumeInterrupted = useCallback(
    async (run: RunDTO, ref: ModelRef = run.modelRef) => {
      if (client === null) {
        return;
      }
      setRunActionError(null);
      try {
        terminalRunId.current = null;
        // MOD-01: a resumed run keeps its stored reasoning setting; the
        // composer choice travels only when it is not the default.
        await client.request(RUN_RESUME_METHOD, {
          runId: run.id,
          ...(ref === run.modelRef ? {} : { modelRef: ref }),
          ...(reasoningChoice === '' ? {} : { reasoningSettings: { effort: reasoningChoice } }),
        });
        setInterrupted((current) => (current ?? []).filter((candidate) => candidate.id !== run.id));
        // The resumed run streams under its original id; adopt it with the
        // known model reference (run.state carries no modelRef).
        if (terminalRunId.current === run.id || runIdRef.current === run.id) {
          return;
        }
        runIdRef.current = run.id;
        activeRefRef.current = ref;
        setStream({ runId: run.id, ref, text: '', reasoning: '' });
        setStartedAt(Date.now() - (run.stopReason === 'app_restart' ? 0 : (run.durationMs ?? 0)));
        setActivity(null);
        setReasoningNow(false);
        setPhase('streaming');
        setNotice(null);
      } catch (cause) {
        setRunActionError(runActionText(cause, run));
      }
    },
    [client, runActionText, reasoningChoice],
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
        setRunActionError(t('runActionFailed', { code: codeOf(cause) }));
      }
    },
    [client, t],
  );

  // Retry of a failed run (R1 block 6): resends the last user message as a
  // new turn with the currently selected model. There is no silent
  // regeneration — the resent user message is visible in the history
  // (decision R1-B6-2, docs/desarrollo/R1-PROGRESO.md).
  const retryLastUser = useCallback(async () => {
    if (client === null || threadId === null || selected === undefined || phase !== 'idle' || unconfirmedRun !== null) {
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
          threadId,
          text: lastUser.text,
          modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
        }),
      );
      setInterrupted([]);
      if (terminalRunId.current === result.runId) {
        await reloadMessages();
        return;
      }
      runIdRef.current = result.runId;
      activeRefRef.current = { providerId: selected.provider.id, modelId: selected.model.id };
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
      setNotice({
        kind: 'error',
        code: codeOf(cause),
        message: errorMessage(cause),
        modelRef: { providerId: selected.provider.id, modelId: selected.model.id },
      });
    }
  }, [client, messages, phase, reloadMessages, selected, threadId, unconfirmedRun]);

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
      // While it works: Enter sends now, Ctrl+Enter leaves it in the queue.
      void send(undefined, event.ctrlKey || event.metaKey ? 'later' : 'now');
    },
    [send],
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

  const [savedId, setSavedId] = useState<string | null>(null);
  /** Keeps a reply as a document: its first line names it. */
  const saveArtifact = useCallback(
    (message: MessageDTO) => {
      if (client === null || thread === null || message.text.trim() === '') return;
      const title = message.text.trim().split('\n')[0]!.replace(/^#+\s*/, '').slice(0, 80) || thread.title;
      void client.request(ARTIFACTS_SAVE_METHOD, { threadId: thread.id, title, kind: 'document', content: message.text }).then(
        () => setSavedId(message.id),
        (cause: unknown) => setNotice({ kind: 'error', code: codeOf(cause), message: errorMessage(cause), modelRef: message.modelRef ?? null }),
      );
    },
    [client, thread],
  );

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) {
      return;
    }
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    // Only going up lets go of the end: a card arriving or leaving must not.
    if (near) atBottomRef.current = true;
    else if (el.scrollTop < lastTopRef.current) atBottomRef.current = false;
    lastTopRef.current = el.scrollTop;
    setAway(!atBottomRef.current);
  }, []);
  const toBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el === null) return;
    atBottomRef.current = true;
    setAway(false);
    el.scrollTop = el.scrollHeight;
  }, []);
  const loaded = messages !== null;
  // The dock grows and shrinks with approvals and the queue, and content with its cards.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const dock = dockRef.current;
    if (!el || !dock) return undefined;
    const update = () => {
      el.style.setProperty('--composer-clearance', `${Math.ceil(dock.getBoundingClientRect().height)}px`);
      dock.style.setProperty('--scrollbar-gutter', `${el.offsetWidth - el.clientWidth}px`);
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
    };
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    observer.observe(el);
    if (el.firstElementChild !== null) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [threadId, loaded]);

  const hasStaged = staged.some((item) => item.record !== null);
  const canSend =
    phase === 'idle' &&
    unconfirmedRun === null &&
    (draft.trim() !== '' || hasStaged) &&
    !attachBusy &&
    selected !== undefined &&
    client !== null;
  const modelsLoaded = providers !== null;
  const streaming = phase === 'streaming' || phase === 'cancelling';

  // V2.4 composer pill + honest placeholders (HANDOFF-R1-UX.md §4.2).
  const pillLabel = selected !== undefined ? selected.model.displayName : t('selectModel');
  const pillUnusable = modelsLoaded && modelRef !== null && selected === undefined;
  const pillTitle =
    selected !== undefined
      ? `${selected.model.displayName} · ${selected.provider.name} · ${t(selected.provider.location === 'local' ? 'locationLocal' : 'locationCloud')}`
      : t('selectModel');
  const placeholder =
    phase === 'streaming' || phase === 'cancelling'
      ? t('queue_placeholder')
      : modelsLoaded && modelRef !== null && selected === undefined
      ? t('placeholderModelUnavailable')
      : // The composer text follows the kind of view (E1 fix): an open
        // conversation uses its own session type, a draft inside a project is
        // the general project view in both modes, and only the home draft
        // follows the selected mode.
        t(PLACEHOLDER_KEYS[thread === null ? (embeddedProject ? 'chat' : draftMode) : thread.mode]);

  // Message list derivations (acts-row visibility, regenerate, meta lines).
  const messageList = messages ?? [];
  const lastIndex = messageList.length - 1;
  const canRegenerate =
    phase === 'idle' &&
    unconfirmedRun === null &&
    selected !== undefined &&
    messageList.some((entry) => entry.role === 'user');
  const metaFor = (ref: ModelRef | null): string | undefined => {
    if (ref === null) {
      return undefined;
    }
    const name = modelLabel(ref);
    const providerName = (providers ?? []).find((entry) => entry.id === ref.providerId)?.name;
    return providerName !== undefined && providerName !== '' ? `${name} · ${providerName}` : name;
  };
  const activeStreamRef: ModelRef | null = stream?.ref ?? null;
  const streamProviderName =
    activeStreamRef !== null
      ? (providers ?? []).find((entry) => entry.id === activeStreamRef.providerId)?.name
      : undefined;
  const errorRef: ModelRef | null = notice?.modelRef ?? null;
  const errorProviderName =
    errorRef !== null
      ? (providers ?? []).find((entry) => entry.id === errorRef.providerId)?.name
      : undefined;
  const errorTitleKey = notice === null ? undefined : errorTitleKeyFor(notice.code, notice.details);
  const errorSource = notice?.details?.['source'];
  const fromProvider = errorSource === undefined || errorSource === 'provider';
  const isRoundLimit = notice?.details?.['reason'] === 'tool_round_limit';
  const stoppedKey = (runId: string | null): string =>
    unconfirmed.some((entry) => entry.runId === runId) ? 'generationStopUnconfirmed' : 'generationStopped';
  // One notice per voluntary stop (E1 presentation fix): the history note of the
  // cancelled message outranks the cancellations record of the same run, and the
  // transient notice yields to both; an execution error keeps its own notes.
  const stoppedInHistory = (runId: string): boolean =>
    messageList.some((entry) => entry.runId === runId && entry.status === 'cancelled');
  const failureNote = (entry: (typeof failures)[number]) => (
    <div className="stopnote" role="status" data-testid={`failed-run-${entry.runId}`} key={entry.runId}>
      <Icon name="alert" size="xs" />
      <span className="grow">
        {t('runFailedNote')} {t(errorTitleKeyFor(entry.error.code, entry.error.details) ?? 'errTitleGeneric')}
        {(callsByRun.get(entry.runId) ?? []).some(
          (call) => call.status !== 'denied' && call.effects.some((effect) => effect !== 'read_fs'),
        ) && `. ${t('resendAfterEffects')}`}
      </span>
    </div>
  );
  // A failed run without any output has no message of its own: its note follows the user turn.
  const failedSilently = failures.filter((entry) => !(messages ?? []).some((item) => item.runId === entry.runId));

  // Read again when a run or an operation ends: what was run for each task changes then too.
  const plans = usePlans(client, threadId, `${String(toolCalls.filter((call) => call.endedAt !== null).length)}:${phase}`);
  const facts: RunFacts = {
    liveRunId: streaming ? (stream?.runId ?? null) : null,
    awaiting: new Set((pendingApprovals.approvals ?? []).map((approval) => approval.runId)),
    interrupted: new Set((interrupted ?? []).map((run) => run.id)),
    cancelled: new Set([
      ...cancellations.map((entry) => entry.runId),
      ...messageList.flatMap((entry) => (entry.status === 'cancelled' && entry.runId !== null ? [entry.runId] : [])),
    ]),
    failed: new Set(failures.map((entry) => entry.runId)),
  };
  // A plan in force follows the work: at the end of the conversation while something is left to do, and at
  // the end of the run that last changed it once there is not. One that was replaced or dropped is history
  // and stays where it was made. UX-05 (0.0.9): while no run goes on, an
  // already-completed plan leaves the end of the conversation — the card it
  // drew stays in the history, folded, with its data intact.
  const latestRunId = stream?.runId ?? messageList.findLast((entry) => entry.role === 'assistant')?.runId ?? null;
  const follows = (plan: PlanDTO) => (plan.state === 'active' || plan.state === 'closed') && plan.lastRunId !== null;
  const planDone = (plan: PlanDTO) => plan.tasks.length > 0 && plan.tasks.every((task) => task.status === 'completed');
  // UX-05 (0.0.9): a completed plan that no longer sits at the end of the
  // conversation while nothing is running. One drawn inside its own run's
  // message is history and is never touched. The person can bring it back.
  const [revealedPlans, setRevealedPlans] = useState<Record<string, boolean>>({});
  const [retiredPlan, setRetiredPlan] = useState<{ planId: string; runId: string } | null>(null);
  // Pi publishes text as it streams. Completion of the plan gives us a concrete
  // signal to retire it at the start of the answer, without guessing from prose.
  const onlyComplementaryWorkRemains = (plan: PlanDTO) =>
    plan.tasks.some((task) => task.origin === 'initial') &&
    plan.tasks.every((task) => task.status === 'completed' || task.origin === 'added');
  const draftingWithCompletedPlan = stream !== null && stream.text.trim() !== ''
    ? plans.find((plan) => follows(plan) && plan.lastRunId === stream.runId &&
      (planDone(plan) || onlyComplementaryWorkRemains(plan)))
    : undefined;
  if (draftingWithCompletedPlan && stream && retiredPlan?.runId !== stream.runId) {
    setRetiredPlan({ planId: draftingWithCompletedPlan.id, runId: stream.runId });
  }
  const retiredId = draftingWithCompletedPlan?.id ??
    (retiredPlan && (stream === null || retiredPlan.runId === stream.runId) ? retiredPlan.planId : null);
  const retired = (plan: PlanDTO) => plan.id === retiredId &&
    (openTasks(plan) === 0 ? stream !== null : !revealedPlans[plan.id]);
  const atTail = (plan: PlanDTO) =>
    follows(plan) && !retired(plan) && !(stream === null && planDone(plan)) &&
    ((plan.state === 'active' && openTasks(plan) > 0) || plan.lastRunId === latestRunId);
  const tailPlans = messages === null ? [] : plans.filter(atTail);
  const endingIn = (runId: string) => plans.filter((plan) => follows(plan) && !atTail(plan) && !retired(plan) && plan.lastRunId === runId);
  const plansOf = (runId: string) => plans.filter((plan) => !follows(plan) && plan.anchor.runId === runId);
  const compactPlanId = plans.find((plan) => retired(plan) && openTasks(plan) > 0)?.id;
  const showPlan = (planId: string) => setRevealedPlans((current) => ({ ...current, [planId]: true }));
  // Only when the conversation is at rest and the person has not started saying something else.
  const last = messageList.at(-1);
  const suggestions =
    phase === 'idle' && notice === null && draft === '' && queuedMessages.length === 0 && (pendingApprovals.approvals?.length ?? 0) === 0 &&
    last?.role === 'assistant' && last.status === 'complete' && last.runId !== null
      ? suggestionsFor({ answer: last.text, calls: callsByRun.get(last.runId) ?? [], plan: plans.findLast((plan) => plan.lastRunId === last.runId) })
      : [];
  // A continued run has several answers: each keeps the operations and plans of its own stretch.
  const stretchesOf = <T,>(runId: string, items: readonly T[], at: (item: T) => string) =>
    splitStretches(
      items,
      at,
      messageList.flatMap((entry) => (entry.runId === runId && entry.role === 'assistant' ? [{ until: entry.createdAt }] : [])),
      stream?.runId === runId,
    );
  const placedIn = (message: MessageDTO) => {
    if (message.runId === null) return { calls: [], plans: [], delegationMarks: [] };
    const answers = messageList.filter((entry) => entry.runId === message.runId && entry.role === 'assistant');
    const index = answers.findIndex((entry) => entry.id === message.id);
    return {
      calls: stretchesOf(message.runId, callsByRun.get(message.runId) ?? [], (call) => call.startedAt).saved[index] ?? [],
      plans: stretchesOf(message.runId, plansOf(message.runId), (plan) => plan.createdAt).saved[index] ?? [],
      delegationMarks: stretchesOf(message.runId, delegationsOf(message.runId), ({ row }) =>
        new Date(row.createdAt ?? row.startedAt ?? 0).toISOString()).saved[index] ?? [],
    };
  };
  const liveCalls = stream === null ? [] : stretchesOf(stream.runId, callsByRun.get(stream.runId) ?? [], (call) => call.startedAt).rest;
  const livePlans = stream === null ? [] : stretchesOf(stream.runId, plansOf(stream.runId), (plan) => plan.createdAt).rest;
  const drawnRuns = new Set([...messageList.flatMap((entry) => (entry.runId === null ? [] : [entry.runId])), ...(stream === null ? [] : [stream.runId])]);
  // Runs that left operations or a plan and no message of their own.
  const planRuns = plans.flatMap((plan) => {
    const runId = !follows(plan) ? plan.anchor.runId : atTail(plan) || retired(plan) ? null : plan.lastRunId;
    return runId === null ? [] : [runId];
  });
  const bareRuns = [...new Set([...callsByRun.keys(), ...planRuns, ...delegations.map(({ parentRunId }) => parentRunId)])]
    .filter((runId) => !drawnRuns.has(runId));
  const unplaced = messages === null ? [] : plans.filter((plan) => !follows(plan) && plan.anchor.runId === null);

  // What the run is doing right now. It closes the live answer, or goes under the plan when there is one.
  // A single indicator for the whole run: while the provider has not answered yet the same
  // line says so, with the clock and the counters going on (E1 presentation fix).
  const statusLine = runStatusLine({
    cancelling: phase === 'cancelling',
    calls: stream === null ? [] : callsByRun.get(stream.runId) ?? [],
    compacting: false,
    activity,
    reasoning: reasoningNow,
    loadingModel,
  });
  const waitingFirst =
    statusLine.key === 'runStatusRunning' && stream !== null && stream.text === '' && stream.reasoning === '' &&
    !callsByRun.has(stream.runId) && plansOf(stream.runId).length === 0;
  const activityLine =
    stream === null || compacting ? null : (
      <RunStatus
        line={statusLine}
        tokens={outputUsage?.runId === stream.runId ? outputUsage.tokens : 0}
        exactTokens={outputUsage?.runId === stream.runId && outputUsage.exact}
        operations={(callsByRun.get(stream.runId) ?? []).length}
        startedAt={startedAt}
        waitingLabel={waitingFirst
          ? (streamProviderName !== undefined
            ? t('waitingFirstResponse', { provider: streamProviderName })
            : t('generating'))
          : undefined}
      />
    );

  const draftView = thread === null;
  // The conversation composer is compact once it has content; the welcome composer is always the tall one.
  const compact = thread !== null && (messageList.length > 0 || stream !== null);
  const pills = (
    <>
      <AssignmentPills
        agents={agents}
        projects={projects}
        agentId={agentId}
        projectId={thread === null ? draftAssignment.projectId : (thread.projectId ?? null)}
        inThread={thread !== null || embeddedProject}
        onAgent={pickAgent}
        onProject={pickProject}
      />
      <ModePill
        client={client}
        projectId={thread === null ? draftAssignment.projectId : (thread.projectId ?? null)}
        agentId={agentId}
      />
      <button
        type="button"
        className="pill cmp-model"
        data-testid="cmp-model"
        aria-haspopup="menu"
        aria-expanded={modelMenuAnchor !== null}
        aria-label={t('modelAria', { name: pillLabel })}
        title={pillTitle}
        onClick={(event) => setModelMenuAnchor(event.currentTarget)}
      >
        <Icon name={selected?.provider.location === 'local' ? 'laptop' : 'cloud'} size="sm" />
        <span className="pl">{pillLabel}</span>
        {pillUnusable && (
          <span className="pv-st err" aria-hidden="true">
            <i />
          </span>
        )}
        <Icon name="chevD" size="xs" />
      </button>
      {contextData !== undefined && (
        <ContextPopover
          plan={contextData.plan}
          usage={contextData.usage}
          compactionCount={contextData.compactionCount}
          modelLabel={pillLabel}
          onOpenPanel={toolActions?.onOpenPanel === undefined ? undefined : () => toolActions.onOpenPanel?.('ctx')}
        />
      )}
      {phase === 'sending' && !compacting && (
        <span className="cmp-phase muted" role="status" data-testid="chat-sending">
          {t('sending')}
        </span>
      )}
    </>
  );
  const conversation = (
    <div className={`chat chat-w-${chatWidth}${draftView ? ' chat-draft' : ''}`} data-testid="chat">
      {/* Development controls belong to Code sessions and stay outside the
       * project space (E1 fix): inside the embedded project view the strip
       * never renders, whatever session is open, while Code conversations
       * outside projects keep it. It never keys off the selected mode, so a
       * project view stays identical while Chat and Code switch. */}
      {thread !== null && thread.mode === 'code' && !embeddedProject && (
        <ConversationTools {...toolActions} mode="code" repository={<RepositoryPills client={client} projectId={thread.projectId ?? null} />} />
      )}
      <div className={`chat-viewport${!draftView || embeddedProject ? ' chat-viewport-overlay' : ''}`}>
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll} data-testid="chat-scroll" hidden={draftView && notice === null && loadError === null}>
        <div className="chat-col">
          {!draftView && messages === null && (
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
          <div className="chat-messages" role="log" aria-label={thread?.title ?? t('newChat')}>
            {messageList.map((message, index) =>
              message.role === 'user' ? (
                <article key={message.id} className="msg msg-user" data-testid={`msg-${message.id}`}>
                  <UserText text={message.text} attachments={message.attachments ?? []} client={client} onOpenImage={(item) => setLightbox(item)} />
                  {cancellations
                    .filter((entry) => entry.triggerMessageId === message.id && !stoppedInHistory(entry.runId))
                    .map((entry) => (
                      <div
                        className="stopnote"
                        role="status"
                        data-testid={'stopped-run-' + entry.runId}
                        key={entry.runId}
                      >
                        <Icon name="stop" size="xs" />
                        <span className="grow">{t(stoppedKey(entry.runId))}</span>
                      </div>
                    ))}
                  {failedSilently.filter((entry) => entry.triggerMessageId === message.id).map(failureNote)}
                  <div className="acts-row">
                    <button
                      type="button"
                      className="ib"
                      data-testid={`copy-${message.id}`}
                      aria-label={t('copyMessage')}
                      title={copiedId === message.id ? t('copied') : t('copyMessage')}
                      onClick={() => copyMessage(message)}
                    >
                      <Icon name={copiedId === message.id ? 'check' : 'copy'} />
                    </button>
                    {/* Editing starts a new conversation from here: nothing sent or done is rewritten. */}
                    <button
                      type="button"
                      className="ib"
                      data-testid={`edit-${message.id}`}
                      disabled={onFork === undefined || streaming}
                      title={t('conv_editInFork')}
                      aria-label={t('conv_editInFork')}
                      onClick={() => onFork?.(message.id, false, message.text)}
                    >
                      <Icon name="edit" />
                    </button>
                    <SentAt at={message.createdAt} />
                  </div>
                </article>
              ) : (
                <article
                  key={message.id}
                  className="msg msg-assistant"
                  data-testid={`msg-${message.id}`}
                >
                  {!message.boundaries?.length && message.reasoning !== null && message.reasoning !== '' && (
                    <ReasoningFold
                      text={message.reasoning}
                      stopped={message.status === 'cancelled'}
                    />
                  )}
                  {/* The calls of a run go between the pieces of text they happened between. */}
                  <TimelineBody text={message.text} reasoning={message.reasoning} boundaries={message.boundaries} {...placedIn(message)} facts={facts} allDelegations={delegations} />
                  {message.runId !== null && stream?.runId !== message.runId && messageList.findLast((other) => other.runId === message.runId)?.id === message.id &&
                    endingIn(message.runId).map((plan) => <PlanCard key={plan.id} plan={plan} facts={facts} delegations={delegations} consultingHistory={planDone(plan)} />)}
                  {/* Once, at the end of the answer: what it created or changed. */}
                  {message.runId !== null && stream?.runId !== message.runId && messageList.findLast((other) => other.runId === message.runId)?.id === message.id && (
                    <FileChanges calls={callsByRun.get(message.runId) ?? []} />
                  )}
                  {/* Not for a run closed to let the next message in. */}
                  {message.status === 'complete' && message.text.trim() === '' && message.runId !== null && message.id === messageList.at(-1)?.id && (
                    <p className="stopnote" role="status" data-testid={`empty-answer-${message.id}`}>
                      <Icon name="alert" size="xs" />
                      <span className="grow">{t('emptyAnswer')}</span>
                    </p>
                  )}
                  {message.status === 'cancelled' && (
                    <div className="stopnote" role="status" data-testid={`stopped-${message.id}`}>
                      <Icon name="stop" size="xs" />
                      <span className="grow">{t(stoppedKey(message.runId))}</span>
                    </div>
                  )}
                  {message.status === 'incomplete' &&
                    failures.filter((entry) => entry.runId === message.runId).map(failureNote)}
                  {!streaming && (
                    <div className={`acts-row${index === lastIndex ? ' show' : ''}`}>
                      <button
                        type="button"
                        className="ib"
                        data-testid={`copy-${message.id}`}
                        aria-label={t('copyResponse')}
                        title={copiedId === message.id ? t('copied') : t('copyResponse')}
                        onClick={() => copyMessage(message)}
                      >
                        <Icon name={copiedId === message.id ? 'check' : 'copy'} />
                      </button>
                      {index === lastIndex && canRegenerate && (
                        <button
                          type="button"
                          className="ib"
                          data-testid={`regenerate-${message.id}`}
                          aria-label={t('regenerate')}
                          title={t('regenerate')}
                          onClick={() => void retryLastUser()}
                        >
                          <Icon name="refresh" />
                        </button>
                      )}
                      {thread !== null && (
                        <button
                          type="button"
                          className="ib"
                          data-testid={`artifact-${message.id}`}
                          aria-label={t('artifact_saveReply')}
                          title={savedId === message.id ? t('profile_saved') : t('artifact_saveReply')}
                          onClick={() => saveArtifact(message)}
                        >
                          <Icon name={savedId === message.id ? 'check' : 'artifacts'} />
                        </button>
                      )}
                      {onFork !== undefined && (
                        <button
                          type="button"
                          className="ib"
                          data-testid={`fork-${message.id}`}
                          aria-label={t('conv_fork')}
                          title={t('conv_fork')}
                          onClick={() => onFork(message.id, true, '')}
                        >
                          <Icon name="branch" />
                        </button>
                      )}
                      <SentAt at={message.createdAt} />
                      {metaFor(message.modelRef) !== undefined && (
                        <span className="meta">{metaFor(message.modelRef)}</span>
                      )}
                      {message.tokenCount !== null && (
                        <MessageMetrics
                          id={message.id}
                          tokenCount={message.tokenCount}
                          kind={message.tokenCountKind}
                        />
                      )}
                    </div>
                  )}
                </article>
              ),
            )}
            {bareRuns.map((runId) => (
              <article key={runId} className="msg msg-assistant" data-testid={`tool-only-${runId}`}>
                <TimelineBody text="" calls={callsByRun.get(runId) ?? []} plans={plansOf(runId)} facts={facts} delegationMarks={delegationsOf(runId)} allDelegations={delegations} />
                {endingIn(runId).map((plan) => (
                  <PlanCard key={plan.id} plan={plan} facts={facts} delegations={delegations} consultingHistory={planDone(plan)} />
                ))}
              </article>
            ))}
            {unplaced.map((plan) => (
              <PlanCard key={plan.id} plan={plan} facts={facts} delegations={delegations} />
            ))}
            {stream !== null && (
              <article
                className="msg msg-assistant msg-streaming"
                data-testid="chat-streaming"
                aria-label={t('assistantResponse', { model: modelLabel(stream.ref) })}
                aria-busy="true"
              >
                {!stream.boundaries?.length && stream.reasoning !== '' && <ReasoningFold text={stream.reasoning} live={phase === 'streaming' && reasoningNow} />}
                <TimelineBody text={stream.text} reasoning={stream.reasoning} boundaries={stream.boundaries} thinking={phase === 'streaming' && reasoningNow} calls={liveCalls} plans={livePlans} facts={facts} allDelegations={delegations} delegationMarks={
                  stretchesOf(stream.runId, delegationsOf(stream.runId), ({ row }) =>
                    new Date(row.createdAt ?? row.startedAt ?? 0).toISOString()).rest
                } />
              </article>
            )}
            {/* One element whether a run is going or not: the plan in force is never drawn anew. */}
            {tailPlans.map((plan) => (
              <PlanCard key={plan.id} plan={plan} facts={facts} delegations={delegations}
                keepOpenDuringRun={stream !== null} />
            ))}
            {/* Compaction travels with the conversation too: its notice and its cancel
             * button live in the scrollable tail, integrated with the activity slot,
             * never under the composer (E1 presentation fix). */}
            {compacting && (
              <div className="run-dock" role="status" data-testid="chat-compacting">
                {client !== null && threadId !== null ? <CompactionProgress client={client} threadId={threadId} /> : t('r2_compacting')}
              </div>
            )}
            {/* The activity line and the plan mini close the tail of the scrollable
             * content (Claude Desktop parity): they travel with the conversation
             * instead of floating over messages scrolled up; the composer dock keeps
             * its approved floating shape. */}
            {activityLine !== null && <div className="run-dock">{activityLine}</div>}
            <PlanIndicator plans={plans} facts={facts} scrollRoot={scrollRef} compactPlanId={compactPlanId} onReveal={showPlan}
              drawn={`${String(messageList.length)}:${stream?.runId ?? ''}:${plans.map((plan) => plan.lastRunId ?? '').join()}`} />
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
          {notice !== null && notice.kind === 'cancelled' &&
            (notice.runId === undefined ||
              (!stoppedInHistory(notice.runId) && !cancellations.some((entry) => entry.runId === notice.runId))) && (
            <p className="chat-notice" role="status" data-testid="chat-cancelled">
              {t('stoppedNotice')}
            </p>
          )}
          {notice !== null && notice.kind === 'error' && (
            <div className="card errc" role="alert" data-testid="chat-error">
              <div className="row">
                <Icon name="alert" size="sm" />
                <b>
                  {fromProvider && errorProviderName !== undefined ? `${errorProviderName}: ` : ''}
                  {errorTitleKey !== undefined ? t(errorTitleKey) : t('errTitleGeneric')}
                </b>
                {notice.code !== undefined && <span className="tag mono">{notice.code}</span>}
              </div>
              <p>
                {isRoundLimit ? `${t('toolRoundLimitHint')} ` : notice.message !== undefined && `${notice.message} `}
                {t('messageSaved')}
              </p>
              {notice.code === 'CONTEXT_OVERFLOW' && (
                <p className="chat-notice-hint muted">{t('contextOverflowHint')}</p>
              )}
              <div className="row actions">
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
                      <Icon name="refresh" size="xs" />
                      <span>{t('retry')}</span>
                    </button>
                  )}
                <button
                  type="button"
                  className="btn ghost sm"
                  data-testid="chat-error-change-model"
                  onClick={(event) => setModelMenuAnchor(event.currentTarget)}
                >
                  <span>{t('changeModel')}</span>
                </button>
                {notice.code !== undefined && SETTINGS_ERROR_CODES.has(notice.code) && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    data-testid="chat-error-settings"
                    onClick={() => {
                      if (errorRef !== null && onOpenProvider !== undefined) onOpenProvider(errorRef.providerId);
                      else onOpenSettings('providers');
                    }}
                  >
                    <Icon name="sliders" size="xs" />
                    <span>{t('reviewProvider')}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="composer-dock" ref={dockRef}>
        <div className="dock-col">
          {suggestions.length > 0 && (
            <div className="suggestions" role="group" aria-label={t('suggestionsLabel')} data-testid="suggestions">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion.id}
                  type="button"
                  className="suggestion"
                  data-testid={`suggestion-${suggestion.id}`}
                  title={t(`${suggestion.key}_message`, suggestion.values ?? {})}
                  onClick={() => void send({ id: suggestion.id, text: t(`${suggestion.key}_message`, suggestion.values ?? {}) } as QueuedMessage)}
                >
                  {t(suggestion.key, suggestion.values ?? {})}
                </button>
              ))}
            </div>
          )}
          {away && !draftView && (
            <button type="button" className="to-bottom" data-testid="chat-to-bottom" aria-label={t('chatToBottom')} title={t('chatToBottom')} onClick={toBottom}>
              <Icon name="chevD" size="sm" />
            </button>
          )}
          <LegacyAccessNotice
            client={client}
            projectId={thread === null ? draftAssignment.projectId : (thread.projectId ?? null)}
            agentId={agentId}
          />
          {client !== null && (pendingApprovals.approvals?.length ?? 0) > 0 && (
            <div className="chat-approvals" role="region" aria-label={t('r3_approvalWaiting')} data-testid="chat-approvals">
              {pendingApprovals.approvals?.map((approval) => (
                <ApprovalCard
                  key={approval.id}
                  client={client}
                  approval={approval}
                  projectName={projects.find((project) => project.id === approval.projectId)?.name}
                  onDecided={pendingApprovals.reload}
                />
              ))}
            </div>
          )}
          {toolsStatus !== undefined && (
            <p className={compact && toolsStatus.available ? 'sr' : 'tools-status'} role="status" aria-label={t('r3_toolsStatusLabel')} data-testid="tools-status">
              <Icon name={toolsStatus.available ? 'tools' : 'info'} size="xs" />
              {toolsStatus.available
                ? `${t('r3_toolsAvailable')}: ${[toolsStatus.files ? t('r3_toolsAvailableFiles') : null, toolsStatus.terminal ? t('r3_toolsAvailableTerminal') : null].filter((part) => part !== null).join(' · ')}`
                : toolsStatus.reasons.map((reason) => t(`r3_unavailable_${reason}`)).join(' ')}
            </p>
          )}
          {(contextData?.plan.excluded.access === true || contextData?.plan.excluded.unknown === true) && (
            <p className="tools-status" role="status" data-testid="context-excluded">
              <Icon name="info" size="xs" />
              {[
                contextData.plan.excluded.access ? t('contextExcludedAccess') : null,
                contextData.plan.excluded.unknown ? t('contextExcludedUnknown') : null,
              ].filter((part) => part !== null).join(' ')}
            </p>
          )}
          {unconfirmed[0] !== undefined && (
            <div className="chat-interrupted" role="status" data-testid="cancel-unconfirmed">
              <span className="chat-interrupted-text">
                <Icon name="alert" size="sm" />
                <span>{t(unconfirmed[0].stillRunning ? 'runCancelUnconfirmed' : 'runCancelUnconfirmedClosed')}</span>
              </span>
            </div>
          )}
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
                    <span>
                      {t(STOP_KEYS[run.stopReason ?? ''] ?? 'stop_unknown', {
                        tool: run.stopDetail ?? '',
                        time: run.stopReason === 'provider_wait' && run.stopDetail ? formatMoment(run.stopDetail, i18n.language) : '',
                      })}{' '}
                      {t(run.resumeBlocked === undefined ? 'interruptedKept' : `resumeBlocked_${run.resumeBlocked}`)}{' '}
                      <span data-testid={`interrupted-model-${run.id}`}>{t('pausedWith', { model: metaFor(run.modelRef) })}</span>
                      {(run.stopReason === 'provider_transient' || run.stopReason === 'engine_oom') && run.stopDetail ? (
                        <details className="chat-interrupted-detail">
                          <summary>{t('technicalDetails')}</summary>
                          <code>{run.stopDetail}</code>
                        </details>
                      ) : null}
                    </span>
                  </span>
                  <span className="chat-interrupted-actions">
                    {/* A different model in the composer is offered by name, next to the paused one: neither is used unless chosen. */}
                    {run.resumeBlocked === undefined &&
                      selected !== undefined &&
                      modelRef !== null &&
                      (modelRef.providerId !== run.modelRef.providerId || modelRef.modelId !== run.modelRef.modelId) && (
                        <button
                          type="button"
                          className="btn sec sm"
                          data-testid={`resume-run-selected-${run.id}`}
                          onClick={() => void resumeInterrupted(run, modelRef)}
                        >
                          {t('resumeWith', { model: metaFor(modelRef) })}
                        </button>
                      )}
                    {run.resumeBlocked === undefined && (
                      <button
                        type="button"
                        className="btn sec sm"
                        data-testid={`resume-run-${run.id}`}
                        disabled={run.stopReason === 'provider_wait' && Date.parse(run.stopDetail ?? '') > now}
                        onClick={() => void resumeInterrupted(run, run.modelRef)}
                      >
                        {t('resumeRun')}
                      </button>
                    )}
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
          {!draftView && modelsLoaded && flatModels.length === 0 && (
            <div className="chat-nomodels" role="status" data-testid="chat-no-models">
              <span>{t('noModelsConfigured')}</span>
              <button
                type="button"
                className="btn sec sm"
                data-testid="chat-open-settings"
                onClick={() => onOpenSettings('providers')}
              >
                <Icon name="sliders" size="sm" />
                <span>{t('openProviderSettings')}</span>
              </button>
            </div>
          )}
          <MessageQueue
            items={queuedMessages}
            canSend={(phase === 'idle' || phase === 'streaming') && unconfirmedRun === null && selected !== undefined && client !== null}
            pendingId={queueInFlight}
            attachments={(item) => <AttachmentPreviewChips client={client} attachments={item.attachments ?? []} />}
            onSend={(item) => {
              if (phase !== 'streaming') return void send(item);
              const runId = runIdRef.current;
              if (client === null || runId === null) return;
              prioritize(item.id);
              // The request waits for Pi's next safe point: the live run yields
              // and the message follows; the row says it is in flight while so.
              sendNowRequested.current = true;
              setQueueInFlight(item.id);
              void client.request(RUN_YIELD_METHOD, { runId }).catch(() => {
                sendNowRequested.current = false;
                setQueueInFlight((current) => current === item.id ? null : current);
              });
            }}
            // Editing happens inside the row: the draft of the composer is never touched.
            onEdit={(item) => updateQueue(item.id, { text: item.text })}
            onRemove={(item) => {
              // Nothing left waiting for the floor: the answer goes on.
              if (phase === 'streaming' && queuedMessages.length === 1) yieldRun(true);
              // What was staged with it goes with it: a deleted row leaves no
              // pending attachment behind in the store.
              for (const attachment of item.attachments ?? []) {
                void client?.request(ATTACHMENTS_REMOVE_METHOD, { id: attachment.id }).catch(() => undefined);
              }
              dequeue(item.id);
            }}
          />
          {compact ? (
            // In a conversation: one line to write, and the choices underneath (E8).
            <div className="composer-footer-surface">
              <div className="cmp compact" data-testid="chat-composer" ref={shellRef}>
            <AttachmentChips client={client} items={staged} onRemove={removeStaged} onOpenImage={(item) => setLightbox(item)} />
            {attachError !== null && (
              <p className="cmp-atts-error" role="alert" data-testid="cmp-atts-error">
                <Icon name="alert" size="xs" />
                <span className="grow">{attachError}</span>
                <button type="button" className="ib sm" aria-label={t('delete')} title={t('delete')} onClick={() => setAttachError(null)}>
                  <Icon name="x" size="xs" />
                </button>
              </p>
            )}
            <label className="sr" htmlFor="cmp-input">
              {t('message')}
            </label>
            <textarea
              ref={textareaRef}
              id="cmp-input"
              className="cmp-input"
              data-testid="cmp-input"
              rows={1}
              value={draft}
              placeholder={placeholder}
              aria-label={placeholder}
              disabled={client === null}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
              onPaste={onComposerPaste}
              onDragOver={onComposerDragOver}
              onDragLeave={onComposerDragLeave}
              onDrop={onComposerDrop}
            />
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="sr"
                  data-testid="cmp-add-input"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.target.value = '';
                    void stageFiles(files, 'files');
                  }}
                />
                <button
                  type="button"
                  className="ib sm cmp-add"
                  data-testid="cmp-add"
                  disabled={client === null || attachBusy}
                  title={t('projectedAttach')}
                  aria-label={t('projectedAttach')}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="plus" />
                </button>
              {/* Mic always sits immediately left of send/stop (Claude parity);
               * flex `order` keeps the DOM stable while the control shown
               * changes between send and stop. */}
              <button type="button" className="ib sm cmp-mic" data-testid="cmp-mic" disabled title={t('projectedDictation')} aria-label={t('projectedDictation')}>
                <Icon name="mic" />
              </button>
              {streaming ? (
                <button
                  type="button"
                  className="send stop"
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
                  className={`send${canSend ? ' ready' : ''}`}
                  data-testid="cmp-send"
                  data-icon-kind="return"
                  aria-label={t('send')}
                  title={t('send')}
                  disabled={!canSend}
                  onClick={() => void send()}
                >
                  <ReturnArrow />
                </button>
              )}
              </div>
              <div className="cmp-under in-thread">
                {pills}
              </div>
            </div>
          ) : (
            <>
            <div className="cmp" data-testid="chat-composer" ref={shellRef}>
            <AttachmentChips client={client} items={staged} onRemove={removeStaged} onOpenImage={(item) => setLightbox(item)} />
            {attachError !== null && (
              <p className="cmp-atts-error" role="alert" data-testid="cmp-atts-error">
                <Icon name="alert" size="xs" />
                <span className="grow">{attachError}</span>
                <button type="button" className="ib sm" aria-label={t('delete')} title={t('delete')} onClick={() => setAttachError(null)}>
                  <Icon name="x" size="xs" />
                </button>
              </p>
            )}
            <label className="sr" htmlFor="cmp-input">
              {t('message')}
            </label>
            <textarea
              ref={textareaRef}
              id="cmp-input"
              className="cmp-input"
              data-testid="cmp-input"
              rows={1}
              value={draft}
              placeholder={placeholder}
              aria-label={placeholder}
              disabled={client === null}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={onComposerKeyDown}
              onPaste={onComposerPaste}
              onDragOver={onComposerDragOver}
              onDragLeave={onComposerDragLeave}
              onDrop={onComposerDrop}
            />
              <div className="cmp-bar">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="sr"
                  data-testid="cmp-add-input"
                  aria-hidden="true"
                  tabIndex={-1}
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? []);
                    event.target.value = '';
                    void stageFiles(files, 'files');
                  }}
                />
                <button
                  type="button"
                  className="ib sm cmp-add"
                  data-testid="cmp-add"
                  disabled={client === null || attachBusy}
                  title={t('projectedAttach')}
                  aria-label={t('projectedAttach')}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="plus" />
                </button>
                <button type="button" className="ib sm" disabled title={t('projectedTools')} aria-label={t('projectedTools')}>
                  <Icon name="tools" />
                </button>
                <span className="grow" />
              {/* Mic always sits immediately left of send/stop (Claude parity). */}
              <button type="button" className="ib sm" data-testid="cmp-mic" disabled title={t('projectedDictation')} aria-label={t('projectedDictation')}>
                <Icon name="mic" />
              </button>
              {streaming ? (
                <button
                  type="button"
                  className="send stop"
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
                  className={`send${canSend ? ' ready' : ''}`}
                  data-testid="cmp-send"
                  data-icon-kind="up"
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
            <div className="cmp-under">
              {pills}
            </div>
            </>
          )}
          {!compact && <p className="dock-note">{t('dockNote')}</p>}
        </div>
      </div>
      </div>
      <Menu
        anchorEl={modelMenuAnchor}
        entries={[...reasoningEntries(effortOptions, reasoningChoice, pickReasoning, t), ...modelEntries]}
        width={320}
        ariaLabel={t('model')}
        onClose={() => setModelMenuAnchor(null)}
      />
      {lightbox !== null && <ImageLightbox client={client} attachment={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
  return draftView && !embeddedProject ? (
    <Home mode={draftMode} noUsableModels={modelsLoaded && flatModels.length === 0}
      onOpenProviders={() => onOpenSettings('providers')}
      greetingName={greetingName}
      agentRole={selectedAgent?.role ?? ''}
      repository={<RepositoryPills client={client} projectId={draftAssignment?.projectId ?? null} />}
      onSuggest={(message) => { setDraft(message); textareaRef.current?.focus(); }}>
      {conversation}
    </Home>
  ) : conversation;
}

function reasoningEntries(
  levels: ReturnType<typeof effortLevels>,
  choice: string,
  onPick: (level: string) => void,
  t: (key: string) => string,
): MenuEntry[] {
  if (!levels.length) return [];
  const current = levels.some((level) => level === choice) ? choice : '';
  return [
    { kind: 'header', id: 'reasoning', label: t('reasoningEffort') },
    { id: 'reasoning-default', label: t('reasoningDefault'), checked: current === '', onSelect: () => onPick('') },
    ...levels.map((level): MenuEntry => ({
      id: `reasoning-${level}`,
      label: t(`reasoningEffort${level.charAt(0).toUpperCase()}${level.slice(1)}`),
      checked: level === current,
      onSelect: () => onPick(level),
    })),
    { kind: 'divider', id: 'reasoning-divider' },
  ];
}
