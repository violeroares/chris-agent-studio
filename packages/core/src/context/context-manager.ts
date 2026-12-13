import { DomainError, isAbortError, messageText } from '@cas/protocol';
import type {
  CompactionDTO,
  CompactionSummary,
  ContextPlanDTO,
  ModelInfo,
  ModelMessage,
  ModelProvider,
  ModelRef,
  TranscriptAccess,
  TranscriptScope,
} from '@cas/protocol';
import type { StudioEventBus } from '../event-bus';
import {
  EMPTY_CONTEXT_SOURCES,
  NULL_LOGGER,
  type CompactionStorePort,
  type ContextMemory,
  type ContextSourcePort,
  type ContextSources,
  type LoggerPort,
  type MessageStorePort,
  type SummaryUsage,
  type AttachmentPart,
} from '../ports';
import {
  compactionInputThreshold,
  clampThresholdPercent,
  DEFAULT_OUTPUT_RESERVATION,
  exceedsCompactionThreshold,
  HEURISTIC_INFLATION,
  planReservation,
  safetyMargin,
} from './budget';
import { applyRetention, retentionBudget, type Omission } from './retention';
import { frameSummary, mergeSummaries, parseSummary, renderSummary, SUMMARIZER_INSTRUCTIONS } from './summary';
import { filesTouched, summaryChunks } from './summary-input';
import { estimateMessagesTokens, estimateTokens } from './tokens';
import { transportFailure } from '../transport-failure';
import { accessAllows, buildHistory, historyMessages, mergeWithin, scopeAllows, withinOf, type HistoryBlock } from './history';
import type { RunTranscript, TranscriptPort } from './transcript';
import { toModelParts } from './attachments';
import { factsAccess, hasUnsettled, renderFacts, type OperationRecord } from './facts';
import type { ModelMessagePart } from '@cas/protocol';

/** Share of the input budget kept verbatim after a compaction. */
const RECENT_TAIL_RATIO = 0.4;
/** Share of the window available to non-pinned memory. */
const MEMORY_RATIO = 0.1;
const MEMORY_TOKENS_UNKNOWN_WINDOW = 2_000;
/** Window assumed to size summarizer requests when the model declares none. */
const ASSUMED_SUMMARIZER_WINDOW = 8_192;
/** Room for reasoning models, whose thinking counts against the output limit. */
const MAX_SUMMARY_OUTPUT_TOKENS = 8_192;
/** Output asked for when the model declares no window: the input is sized small, the reply is not. */
const UNKNOWN_WINDOW_SUMMARY_OUTPUT = 4_096;
/** Requests one compaction may be split into; beyond it the cost is no longer what was asked for. */
const MAX_SUMMARY_PARTS = 32;
const SHORTER_SUMMARY =
  'Your previous summary was cut off at the output limit. Write it again much shorter: a brief narrative and only the essential items.';
/** Conservative characters per token used to cut the transcript in chunks. */
const CHUNK_CHARS_PER_TOKEN = 2.2;
const MAX_SUGGESTIONS_PER_COMPACTION = 5;
/** Tool turns that stay word for word when a run is compacted from the inside. */
const KEPT_TOOL_TURNS = 2;
/** Conversations whose transcript entries are kept in memory between inferences. */
const CACHED_THREADS = 4;
/** Conversations whose omissions are remembered between inferences and across a pause. */
const REMEMBERED_THREADS = 32;
/**
 * A measured count corrects the estimate only within these bounds, with a little room on top:
 * outside them the figure is more likely another way of counting than a better one.
 */
const CALIBRATION_MIN = 0.75;
const CALIBRATION_MAX = 2;
const CALIBRATION_IMPLAUSIBLE = 0.4;
const CALIBRATION_HEADROOM = 1.03;
/** Requests the tool content of one compaction should fit in before any of it is cut. */
const SUMMARY_CHUNKS = 6;
const MAX_SUMMARY_FILES = 60;

export interface ContextModel {
  readonly modelRef: ModelRef;
  readonly provider: ModelProvider;
  readonly modelInfo: ModelInfo | null;
}

export interface ContextPlanInput {
  readonly threadId: string;
  readonly model: ContextModel;
  /** User text of the turn being sent, when it is not persisted yet. */
  readonly pendingText?: string | undefined;
  /**
   * The full parts of the pending turn (0.0.8): images as multimodal parts,
   * documents as extracted text. When present they replace `pendingText` in
   * the request the plan builds; the estimate counts the text of every part
   * and an approximation for images (E6).
   */
  readonly pendingParts?: readonly ModelMessagePart[] | undefined;
  /**
   * The persisted message the pending parts belong to. While it is in the history they take its
   * place, so the request is sent once and the same way on every inference of the run.
   */
  readonly pendingMessageId?: string | undefined;
  readonly userMaxOutput?: number | undefined;
  /**
   * R3: the tools offered to the model. The preamble goes in the system message
   * and `specTokens` stands for the JSON definitions the provider receives, so
   * the budget counts what is really sent.
   */
  readonly tools?:
    | {
        readonly preamble: string;
        readonly specTokens: number;
        /** A short note of the app added to the last user message, never to the instructions. */
        readonly note?: string | null | undefined;
      }
    | undefined;
  /** What the provider counted for the last request plus what was added since: a lower bound. */
  readonly floorInputTokens?: number | undefined;
  /** Tokens already left out of the last request: what the floor was counted without. */
  readonly trimmedTokensBefore?: number | undefined;
  /** A summary was tried and the request still does not fit: recent results may give way. */
  readonly lastResort?: boolean | undefined;
}

export interface ContextPlan {
  readonly messages: ModelMessage[];
  readonly maxOutputTokens: number | undefined;
  readonly fits: boolean;
  /** Over the preventive threshold and with something old enough to summarize. */
  readonly needsCompaction: boolean;
  /**
   * Instructions and pinned memory alone do not leave room for the
   * conversation. No compaction can fix that: only the user can, by shortening
   * them (pinned memory is never dropped silently).
   */
  readonly fixedOverflow: boolean;
  /** Tokens of the parts that never shrink, for the error shown to the user. */
  readonly fixedTokens: { readonly instructions: number; readonly pinnedMemory: number };
  readonly dto: ContextPlanDTO;
  /** What the request holds that came from granted folders and tool groups. */
  readonly access: TranscriptAccess;
  /** The parts of an unfinished reply that close the request, in order. */
  readonly continued: readonly string[];
  /** Old results left out of the request, and the tokens that saved. */
  readonly omissions: readonly Omission[];
  readonly trimmedTokens: number;
  /** The heuristic size of the request before any correction: what a measured count is compared with. */
  readonly rawInputTokens: number;
  /** What a later request has to repeat exactly; kept by `commit`. */
  readonly stable: StableContext;
}

/** Text the application adds to a request, remembered so that it is not rewritten later. */
export interface StableContext {
  readonly facts: FactsSnapshot | null;
  /** The note each request message was sent with (empty: sent without one). */
  readonly notes: Notes | null;
}

interface FactsSnapshot {
  /** The summary and the scope it was rendered for. */
  readonly basis: string;
  /** The unsettled operations it names: a change in them has to be shown. */
  readonly unsettled: string;
  readonly text: string;
  readonly access: TranscriptAccess;
}

interface Notes {
  readonly basis: string;
  readonly byMessage: ReadonlyMap<string, string>;
}

/** Follows a plan note once there is no plan: taking it back would rewrite what was sent. */
const NO_PLAN_NOTE = '[Note from the app, not from the user: there is no active work plan now; disregard the earlier notes about one.]';

/** Attaches to each request message the note it was, or is now being, sent with. */
function annotate(blocks: readonly HistoryBlock[], notes: ReadonlyMap<string, string>): HistoryBlock[] {
  return blocks.map((block) => {
    const note = block.kind === 'message' && block.messageId !== null ? notes.get(block.messageId) : undefined;
    return note === undefined || note === '' || block.messages[0]?.role !== 'user'
      ? block
      : { ...block, messages: withNote(block.messages, note) };
  });
}

export interface CompactInput extends ContextPlanInput {
  readonly signal: AbortSignal;
  /** Called before each model call a summary needs. */
  readonly onInference?: () => void;
  /** What each of those calls cost, as the provider reported it. */
  readonly onUsage?: (usage: SummaryUsage & { readonly cachedInputTokens: number | null }) => void;
  /** Manual request or overflow recovery: compact even below the threshold. */
  readonly force?: boolean;
}

export interface ContextManagerOptions {
  readonly messages: Pick<MessageStorePort, 'list'>;
  /** Without a store, compaction is disabled. */
  readonly compactions?: CompactionStorePort | undefined;
  readonly sources?: ContextSourcePort | undefined;
  readonly bus: StudioEventBus;
  readonly logger?: LoggerPort;
  /** Without it the history holds the visible messages only. */
  /** What a past request of the person was sent with, besides its text. */
  readonly attachments?: ((messageId: string, modelRef: ModelRef) => readonly AttachmentPart[]) | undefined;
  readonly transcripts?: Pick<TranscriptPort, 'load' | 'answerAccess' | 'cleanUntil'> | undefined;
  /** What the host recorded about operations that change things. */
  readonly operations?: ((threadId: string) => readonly OperationRecord[]) | undefined;
  /** The scope a thread is in right now; content from another one is not sent. */
  readonly scope?: ((threadId: string) => TranscriptScope) | undefined;
  /** The threshold the user chose, read on every plan; undefined = the policy value. */
  readonly thresholdPercent?: (() => number | undefined) | undefined;
}

const NO_SCOPE: TranscriptScope = { projectId: null, agentId: null, folderIds: [], toolGroups: [] };

interface Assembled {
  readonly sources: ContextSources;
  /** Every memory, including those not sent: what is not proposed again. */
  readonly known: ContextSources['memories'];
  /** The compaction in force, or null when there is none usable in this scope. */
  readonly compaction: CompactionDTO | null;
  /** History not covered by it; partials of unfinished answers excluded. */
  readonly blocks: HistoryBlock[];
  readonly scope: TranscriptScope;
  /** Why older content is being left out, if any is. */
  readonly excluded: ContextPlanDTO['excluded'];
}

function textMessage(role: ModelMessage['role'], text: string): ModelMessage {
  return { role, parts: [{ type: 'text', text }] };
}

function withNote(messages: ModelMessage[], note: string | null): ModelMessage[] {
  const at = note === null ? -1 : messages.findLastIndex((message) => message.role === 'user');
  if (at < 0) return messages;
  return messages.map((message, index) => (index === at ? { ...message, parts: [...message.parts, { type: 'text' as const, text: `\n\n${note!}` }] } : message));
}

/** A call or its result as plain text, for a request without tool definitions. */
function asText(message: ModelMessage): ModelMessage {
  if (message.parts.every((part) => part.type !== 'tool_call' && part.type !== 'tool_result')) return message;
  return {
    role: message.role === 'tool' ? 'user' : message.role,
    parts: message.parts.map((part) => {
      if (part.type === 'tool_call') return { type: 'text' as const, text: `[Tool call: ${part.name}] ${part.arguments}` };
      if (part.type === 'tool_result') return { type: 'text' as const, text: `[Tool result: ${part.name}]\n${part.text}` };
      return part;
    }),
  };
}

function inflate(tokens: number): number {
  return Math.ceil(tokens * HEURISTIC_INFLATION);
}

/**
 * Trims the rows of the breakdown so they never add up to more than `limit`,
 * largest first and never below zero. Mutates and returns the given rows.
 */
export function fitSections<T extends { tokens: number }>(sections: T[], limit: number): T[] {
  let excess = sections.reduce((total, section) => total + section.tokens, 0) - limit;
  for (const section of [...sections].sort((a, b) => b.tokens - a.tokens)) {
    if (excess <= 0) break;
    const given = Math.min(section.tokens, excess);
    section.tokens -= given;
    excess -= given;
  }
  return sections;
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\p{N}]{3,}/gu) ?? [],
  );
}

function memoryLine(memory: ContextMemory): string {
  return `- ${memory.title === memory.content ? memory.content : `${memory.title}: ${memory.content}`}`;
}

/**
 * Pinned memory always goes in; the rest competes for a bounded share, by
 * word overlap with the latest user text and then by recency. The chosen
 * entries keep a stable order so prefix caches survive between turns.
 */
function pinnedMemories(memories: readonly ContextMemory[]): ContextMemory[] {
  return memories.filter((memory) => memory.status === 'active' && memory.pinned);
}

function selectMemories(memories: readonly ContextMemory[], query: string, budget: number): ContextMemory[] {
  const active = memories.filter((memory) => memory.status === 'active');
  const pinned = pinnedMemories(memories);
  const others = active.filter((memory) => !memory.pinned);
  const queryWords = words(query);
  const score = (memory: ContextMemory) =>
    [...words(`${memory.title} ${memory.content}`)].filter((word) => queryWords.has(word)).length;
  const ranked = others
    .map((memory, index) => ({ memory, index, score: score(memory) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  let used = 0;
  const chosen = new Set<string>();
  for (const { memory } of ranked) {
    const tokens = estimateTokens(memoryLine(memory));
    if (used + tokens <= budget) {
      used += tokens;
      chosen.add(memory.id);
    }
  }
  return [...pinned, ...others.filter((memory) => chosen.has(memory.id))];
}

/**
 * Puts the framed summary in front of the conversation. It joins the first user
 * message when there is one, so providers that require alternating roles keep
 * seeing a single user turn.
 */
function withSummary(history: readonly ModelMessage[], summaryText: string): ModelMessage[] {
  if (summaryText === '') {
    return [...history];
  }
  const [first, ...rest] = history;
  if (first !== undefined && first.role === 'user') {
    return [{ role: 'user', parts: [{ type: 'text', text: `${summaryText}\n\n`  }, ...first.parts] }, ...rest];
  }
  return [textMessage('user', summaryText), ...history];
}

function instructionsText(sources: ContextSources): string {
  const parts: string[] = [];
  if (sources.globalInstructions.trim() !== '') {
    parts.push(sources.globalInstructions.trim());
  }
  const agent = sources.agent;
  if (agent !== null) {
    const identity = agent.role === '' ? agent.name : `${agent.name} (${agent.role})`;
    parts.push(`You are ${identity}.\n${agent.instructions}`.trim());
  }
  const project = sources.project;
  if (project !== null && project.instructions.trim() !== '') {
    parts.push(`Instructions of the project "${project.name}":\n${project.instructions.trim()}`);
  }
  return parts.join('\n\n');
}

function cancelled(): DomainError {
  return new DomainError('CANCELLED', 'compaction cancelled', { retryable: false });
}

function isRequest(block: HistoryBlock): boolean {
  return block.kind === 'message' && block.messages[0]?.role === 'user';
}

function blockTokens(block: HistoryBlock): number {
  return estimateMessagesTokens(block.messages);
}

function withPending(
  blocks: readonly HistoryBlock[],
  pendingText: string | undefined,
  pendingParts?: readonly ModelMessagePart[],
): readonly HistoryBlock[] {
  if (pendingParts !== undefined && pendingParts.length > 0) {
    return [
      ...blocks,
      {
        kind: 'message',
        messages: [{ role: 'user', parts: [...pendingParts] }],
        messageId: null,
        runId: null,
        seq: -1,
        pinned: false,
        folderIds: [],
        toolGroups: [],
      },
    ];
  }
  return pendingText === undefined
    ? blocks
    : [
        ...blocks,
        {
          kind: 'message',
          messages: [textMessage('user', pendingText)],
          messageId: null,
          runId: null,
          seq: -1,
          pinned: false,
          folderIds: [],
          toolGroups: [],
        },
      ];
}

/**
 * Where the verbatim tail may start: at a request of the user, or between two turns of a run while
 * the last ${KEPT_TOOL_TURNS} tool turns stay whole. Never between a call and its result.
 */
export function cutCandidates(blocks: readonly HistoryBlock[]): number[] {
  let turnsAfter = 0;
  const found: number[] = [];
  for (let index = blocks.length - 1; index > 0; index -= 1) {
    const block = blocks[index]!;
    if (block.kind === 'turn') {
      // Parts of a reply are not tool rounds.
      if (block.fragment === undefined) turnsAfter += 1;
      const previous = blocks[index - 1]!;
      if (turnsAfter >= KEPT_TOOL_TURNS && previous.kind === 'turn' && previous.runId === block.runId) {
        found.push(index);
      }
    } else if (isRequest(block) && blocks.slice(0, index).some((earlier) => !earlier.pinned)) {
      found.push(index);
    }
  }
  return found;
}

/** The latest valid cut, moved back while what stays still fits `keep`. */
function cutIndex(blocks: readonly HistoryBlock[], keep: number): number {
  const candidates = cutCandidates(blocks);
  let cut = candidates[0] ?? -1;
  for (const index of candidates.slice(1)) {
    if (blocks.slice(index).reduce((total, block) => total + blockTokens(block), 0) <= keep) {
      cut = index;
    }
  }
  return cut;
}

/** How a cut at `cut` is recorded. */
function coverage(
  blocks: readonly HistoryBlock[],
  cut: number,
): { coversToMessageId: string; coversRunId?: string; coversToEntrySeq?: number } {
  const first = blocks[cut]!;
  if (first.kind === 'turn') {
    return { coversToMessageId: first.messageId!, coversRunId: first.runId!, coversToEntrySeq: blocks[cut - 1]!.seq };
  }
  return { coversToMessageId: blocks.slice(0, cut).findLast((block) => block.kind === 'message')!.messageId! };
}

/**
 * Context Manager (CONTRATOS-TECNICOS §7), adapted from E5. The persisted
 * history is the single source and is never modified; the plan is rebuilt
 * deterministically from messages, the latest compaction and memory. Audit
 * fixes: bounded summarizer requests (A-02), adaptive reservation (A-03),
 * checkpoints by message id (A-04), state saved in one transaction (A-07) and
 * no per-thread state retained after a compaction ends (A-08).
 */
export class ContextManager {
  private readonly messages: Pick<MessageStorePort, 'list'>;
  private readonly compactions: CompactionStorePort | undefined;
  private readonly sources: ContextSourcePort;
  private readonly bus: StudioEventBus;
  private readonly logger: LoggerPort;
  private readonly transcripts: Pick<TranscriptPort, 'load' | 'answerAccess' | 'cleanUntil'> | undefined;
  private readonly operations: (threadId: string) => readonly OperationRecord[];
  private readonly attachments: ContextManagerOptions['attachments'];
  /**
   * Entries already read, per conversation. They are never changed once written, and every run's
   * scope and every permission is still read and applied on each request.
   */
  private readonly entries = new Map<string, Map<string, RunTranscript['entries']>>();
  private readonly scope: (threadId: string) => TranscriptScope;
  private readonly thresholdPercent: () => number;
  private readonly running = new Map<string, Promise<unknown>>();
  /** Results left out of the last request sent, per conversation. */
  private readonly omitted = new Map<string, ReadonlyMap<string, boolean>>();
  /** The host record and the notes as last sent, per conversation. */
  private readonly stable = new Map<string, StableContext>();
  /** Factor from estimated to counted tokens, per model. */
  private readonly factors = new Map<string, number>();

  constructor(options: ContextManagerOptions) {
    this.messages = options.messages;
    this.compactions = options.compactions;
    this.sources = options.sources ?? EMPTY_CONTEXT_SOURCES;
    this.bus = options.bus;
    this.logger = options.logger ?? NULL_LOGGER;
    this.transcripts = options.transcripts;
    this.attachments = options.attachments;
    this.operations = options.operations ?? (() => []);
    this.scope = options.scope ?? (() => NO_SCOPE);
    this.thresholdPercent = () => clampThresholdPercent(options.thresholdPercent?.());
  }

  /** Forgets what was read of a conversation, once nothing is running in it. */
  release(threadId: string): void {
    this.entries.delete(threadId);
  }

  /** A request with what it was sent with, as it went the first time. */
  private attached(block: HistoryBlock, texts: ReadonlyMap<string, string>, modelRef: ModelRef): HistoryBlock {
    if (block.kind !== 'message' || block.messageId === null || block.messages[0]?.role !== 'user') return block;
    const text = texts.get(block.messageId);
    if (text === undefined) return block;
    const parts = this.attachments!(block.messageId, modelRef);
    return parts.length === 0 ? block : { ...block, messages: [{ role: 'user', parts: toModelParts(text, parts) }] };
  }

  private loadTranscripts(threadId: string, triggers: readonly string[]): readonly RunTranscript[] {
    if (this.transcripts === undefined) return [];
    const known = this.entries.get(threadId) ?? new Map<string, RunTranscript['entries']>();
    const after = new Map([...known].map(([runId, entries]) => [runId, entries.at(-1)?.seq ?? -1]));
    const next = new Map<string, RunTranscript['entries']>();
    const runs = this.transcripts.load(threadId, triggers, after).map((run) => {
      const entries = [...(known.get(run.runId) ?? []), ...run.entries];
      next.set(run.runId, entries);
      return { ...run, entries };
    });
    this.entries.delete(threadId);
    this.entries.set(threadId, next);
    if (this.entries.size > CACHED_THREADS) this.entries.delete(this.entries.keys().next().value!);
    return runs;
  }

  /** Takes a plan as sent. Returns what it left out for the first time and is nowhere else in it. */
  commit(threadId: string, plan: ContextPlan): readonly Omission[] {
    this.stable.delete(threadId);
    this.stable.set(threadId, plan.stable);
    if (this.stable.size > REMEMBERED_THREADS) this.stable.delete(this.stable.keys().next().value!);
    const before = this.omitted.get(threadId);
    this.omitted.delete(threadId);
    if (plan.omissions.length === 0) return [];
    this.omitted.set(threadId, new Map(plan.omissions.map((omission) => [omission.key, omission.superseded])));
    if (this.omitted.size > REMEMBERED_THREADS) this.omitted.delete(this.omitted.keys().next().value!);
    return plan.omissions.filter((omission) => !omission.superseded && before?.has(omission.key) !== true);
  }

  /** What a provider counted for a request whose heuristic size is known. */
  calibrate(model: ContextModel, rawTokens: number, countedTokens: number): void {
    if (rawTokens <= 0 || countedTokens < rawTokens * CALIBRATION_IMPLAUSIBLE) return;
    const ratio = Math.min(CALIBRATION_MAX, Math.max(CALIBRATION_MIN, countedTokens / rawTokens));
    this.factors.set(`${model.modelRef.providerId}:${model.modelRef.modelId}`, ratio * CALIBRATION_HEADROOM);
  }

  /**
   * An interrupted run is going on: if its request went without a note, or saying there was no
   * plan, it takes the one that holds now, which rereads from there once.
   */
  resumed(threadId: string, messageId: string): void {
    const state = this.stable.get(threadId);
    const sent = state?.notes?.byMessage.get(messageId);
    if (state?.notes == null || (sent !== '' && sent !== NO_PLAN_NOTE)) return;
    const byMessage = new Map(state.notes.byMessage);
    byMessage.delete(messageId);
    this.stable.set(threadId, { ...state, notes: { ...state.notes, byMessage } });
  }

  plan(input: ContextPlanInput): ContextPlan {
    const assembled = this.assemble(input.threadId, input.model.modelRef);
    const { sources, compaction, scope, excluded } = assembled;
    let whole: HistoryBlock[] = assembled.blocks;
    // Parts of a request already in the history take its place.
    const parts = input.pendingParts;
    if (parts !== undefined && parts.length > 0 && whole.some((block) => block.kind === 'message' && block.messageId === input.pendingMessageId)) {
      whole = whole.map((block) =>
        block.kind === 'message' && block.messageId === input.pendingMessageId
          ? { ...block, messages: [{ role: 'user' as const, parts: [...parts] }] }
          : block,
      );
      input = { ...input, pendingParts: undefined, pendingText: undefined };
    }
    const basis = JSON.stringify([compaction?.id ?? null, scope]);
    const previous = this.stable.get(input.threadId);
    // The note goes with the request it was first sent with and stays there.
    const noteBasis = JSON.stringify(scope);
    const notes = new Map(previous?.notes?.basis === noteBasis ? previous.notes.byMessage : []);
    const note = input.tools?.note ?? '';
    const pendingNote = input.pendingText !== undefined || (input.pendingParts?.length ?? 0) > 0;
    const lastRequestId = whole.findLast(isRequest)?.messageId ?? null;
    if (!pendingNote && input.tools !== undefined && lastRequestId !== null && !notes.has(lastRequestId)) {
      // The last note the model can still read says what it believes about the plan.
      const believed = whole.map((block) => (block.kind === 'message' && block.messageId !== null ? notes.get(block.messageId) : undefined)).findLast((sent) => sent !== undefined && sent !== '');
      notes.set(lastRequestId, note === '' && believed !== undefined && believed !== NO_PLAN_NOTE ? NO_PLAN_NOTE : note);
    }
    // Without tools there is no plan to read: the notes wait for a request that has them.
    if (input.tools !== undefined) whole = annotate(whole, notes);
    const window = input.model.modelInfo?.contextWindow ?? null;
    const records = this.operations(input.threadId);
    // Without a summary the turns themselves show what happened, unless something is unsettled.
    // It stands at the start of the request, so it is rendered once per summary and scope: later
    // operations are in the turns that follow. A change in what is unsettled renews it.
    const unsettled = JSON.stringify(records.filter((record) => hasUnsettled([record])));
    const kept = previous?.facts;
    const facts: FactsSnapshot | null =
      compaction === null && !hasUnsettled(records)
        ? null
        : kept != null && kept.basis === basis && kept.unsettled === unsettled && kept.text !== ''
          ? kept
          : { basis, unsettled, text: renderFacts(records, scope), access: factsAccess(records, scope) };
    const factsText = facts?.text ?? '';
    const userLimit = planReservation({
      inputTokens: 0,
      contextWindow: window,
      userLimit: input.userMaxOutput,
      modelMaxOutput: input.model.modelInfo?.maxOutputTokens,
    }).reservation;
    const instructions = instructionsText(sources);
    const summaryText = compaction === null ? '' : frameSummary(compaction.summary);
    const wantedReservation = userLimit;
    const lastRequest = assembled.blocks.findLast(isRequest)?.messages[0];
    const query = input.pendingText ?? (lastRequest === undefined ? '' : messageText(lastRequest));
    // Pinned memory always goes in and is counted first; the rest of the memory
    // only gets what is left of the window, so it never crowds out the turn.
    const pinned = pinnedMemories(sources.memories);
    const toolsText = input.tools?.preamble ?? '';
    const toolsTokens = input.tools === undefined ? 0 : estimateTokens(toolsText) + input.tools.specTokens;
    const instructionsTokens = inflate(estimateTokens(instructions) + toolsTokens);
    const pinnedTokens = inflate(
      pinned.length === 0 ? 0 : estimateTokens(`Memory saved by the user:\n${pinned.map(memoryLine).join('\n')}`),
    );
    const availableInput =
      window === null ? null : Math.max(0, window - (wantedReservation ?? 0) - safetyMargin(window));
    const fixedOverflow = availableInput !== null && instructionsTokens + pinnedTokens >= availableInput;
    const memoryBudget =
      window === null
        ? MEMORY_TOKENS_UNKNOWN_WINDOW
        : Math.max(
            0,
            Math.min(
              Math.floor(window * MEMORY_RATIO),
              (availableInput ?? 0) - instructionsTokens - pinnedTokens - inflate(estimateTokens(summaryText)),
            ),
          );
    const memories = selectMemories(sources.memories, query, memoryBudget);
    const memoryText =
      memories.length === 0 ? '' : `Memory saved by the user:\n${memories.map(memoryLine).join('\n')}`;
    // Only the user's own configuration is a system instruction; the model-written
    // summary goes with the conversation, in the user role (H5.2).
    const system = [instructions, toolsText, memoryText].filter((part) => part !== '').join('\n\n');
    const prefaceText = [summaryText, factsText].filter((part) => part !== '').join('\n\n');

    // The estimate of a whole request: everything but the history does not change with what is left out.
    const factor =
      this.factors.get(`${input.model.modelRef.providerId}:${input.model.modelRef.modelId}`) ?? HEURISTIC_INFLATION;
    const fixed =
      estimateMessagesTokens([
        ...(system === '' ? [] : [textMessage('system', system)]),
        ...(input.pendingParts !== undefined && input.pendingParts.length > 0
          ? [{ role: 'user' as const, parts: [...input.pendingParts] }]
          : input.pendingText === undefined
            ? []
            : [textMessage('user', input.pendingText)]),
      ]) +
      estimateTokens(prefaceText) +
      // The tool definitions travel outside the messages and count too.
      (input.tools?.specTokens ?? 0) +
      (pendingNote ? estimateTokens(note) : 0);
    const raw = (blocks: readonly HistoryBlock[]): number => fixed + estimateMessagesTokens(historyMessages(blocks));
    const wholeTokens = raw(whole);
    const committed = this.omitted.get(input.threadId) ?? new Map<string, boolean>();
    const savedBy = (blocks: readonly HistoryBlock[]): number => Math.ceil((wholeTokens - raw(blocks)) * factor);
    // What the provider counted included what is being left out for the first time, and nothing else.
    const floorFor = (blocks: readonly HistoryBlock[]): number =>
      Math.max(0, (input.floorInputTokens ?? 0) - Math.max(0, savedBy(blocks) - (input.trimmedTokensBefore ?? 0)));
    const measure = (blocks: readonly HistoryBlock[]): number =>
      Math.max(Math.ceil(raw(blocks) * factor), floorFor(blocks));

    const pendingBlocks = withPending(whole, input.pendingText, input.pendingParts);
    const requests = pendingBlocks.flatMap((block, index) => (isRequest(block) ? [index] : []));
    const summarizable = this.compactions !== undefined && cutCandidates(pendingBlocks).length > 0;
    const { blocks, omissions } = applyRetention({
      blocks: whole,
      protectedFrom: requests.at(-2) ?? requests.at(-1) ?? 0,
      committed,
      budget: window === null ? null : retentionBudget(window, userLimit ?? DEFAULT_OUTPUT_RESERVATION, this.thresholdPercent()),
      measure,
      factor,
      lastResort: input.lastResort === true || !summarizable,
    });
    const rawInputTokens = raw(blocks);
    const trimmedTokens = savedBy(blocks);
    // Anthropic rejects calls and results in a request that defines no tool; the others take them.
    const flat = input.tools === undefined && input.model.provider.kind === 'anthropic';
    const history = flat ? historyMessages(blocks).map(asText) : historyMessages(blocks);
    if (input.pendingParts !== undefined && input.pendingParts.length > 0) {
      history.push({ role: 'user', parts: [...input.pendingParts] });
    } else if (input.pendingText !== undefined) {
      history.push(textMessage('user', input.pendingText));
    }
    const conversation = withSummary(history, prefaceText);
    // A request that is not stored yet takes its note here; stored ones carry theirs already.
    const noted = pendingNote ? withNote(conversation, input.tools?.note ?? null) : conversation;
    const messages = system === '' ? noted : [textMessage('system', system), ...noted];
    const inputTokens = measure(blocks);
    const reservation = planReservation({
      inputTokens,
      contextWindow: window,
      userLimit: input.userMaxOutput,
      modelMaxOutput: input.model.modelInfo?.maxOutputTokens,
    });
    const wanted = wantedReservation;
    const needsCompaction =
      this.compactions !== undefined &&
      cutCandidates(withPending(blocks, input.pendingText)).length > 0 &&
      exceedsCompactionThreshold({
        inputTokens,
        reservation: wanted ?? DEFAULT_OUTPUT_RESERVATION,
        contextWindow: window,
        percent: this.thresholdPercent(),
      });

    // The breakdown, each row its own figure scaled by the factor the total
    // already carries (`inflate` of the calibrated remainder of the heuristic
    // inflation). 0 ≤ S ≤ C ≤ T holds by construction, C being
    // `ceil(raw × factor)`, the global estimate before the counted floor.
    // The rows can overshoot C (per-row rounding, or tool turns flattened into
    // text), so `fitSections` gives the excess back.
    const sections: ContextPlanDTO['sections'] = (
      [
        ['instructions', estimateTokens(instructions)],
        ['tools', toolsTokens],
        ['memory', estimateTokens(memoryText)],
        ['summary', estimateTokens(summaryText) + estimateTokens(factsText)],
        ['history', estimateMessagesTokens(history)],
      ] as const
    )
      .filter(([, tokens]) => tokens > 0)
      .map(([kind, tokens]) => ({ kind, tokens: inflate(tokens * (factor / HEURISTIC_INFLATION)) }));
    const calibratedInputTokens = Math.ceil(rawInputTokens * factor);
    fitSections(sections, calibratedInputTokens);
    // Everything restricted the request holds: what is answered from it depends on all of it.
    const named = facts === null || facts.text === '' ? [] : [facts.access];
    // A project's memory, written or derived, keeps what was answered with it in that project.
    const remembered = memories.map((memory) => ({
      folderIds: memory.access?.folderIds ?? [],
      toolGroups: memory.access?.toolGroups ?? [],
      projectIds: [...(memory.access?.projectIds ?? []), ...(memory.projectId === null ? [] : [memory.projectId])],
      ...withinOf(memory.access?.within),
    }));
    // A summary without a record passed as clean, but its project's memory may have been in front of it.
    const unrecorded =
      compaction !== null && compaction.scope == null && scope.projectId !== null ? [scope.projectId] : [];
    const used = [...blocks, ...named, ...remembered];
    const projectIds = [...new Set([...(compaction?.scope?.projectIds ?? []), ...unrecorded, ...used.flatMap((item) => ('projectIds' in item ? (item.projectIds ?? []) : []))])];
    const within = mergeWithin(compaction?.scope?.within, ...used.map((item) => ('within' in item ? item.within : undefined)));
    const continued: string[] = [];
    for (let index = blocks.length - 1; index >= 0 && blocks[index]!.fragment !== undefined; index -= 1) {
      continued.unshift(blocks[index]!.fragment!);
    }
    return {
      messages,
      continued,
      access: {
        // The system preamble discloses every granted path even before any tool runs.
        folderIds: [
          ...new Set([
            ...(input.tools ? scope.folderIds : []),
            ...(compaction?.scope?.folderIds ?? []),
            ...used.flatMap((item) => item.folderIds),
          ]),
        ],
        toolGroups: [
          ...new Set([
            ...(compaction?.scope?.toolGroups ?? []),
            ...used.flatMap((item) => item.toolGroups ?? []),
          ]),
        ],
        ...(projectIds.length === 0 ? {} : { projectIds }),
        ...withinOf(within),
      },
      omissions,
      trimmedTokens,
      rawInputTokens,
      stable: { facts, notes: notes.size === 0 ? null : { basis: noteBasis, byMessage: notes } },
      maxOutputTokens: reservation.reservation,
      fits: reservation.fits && !fixedOverflow,
      needsCompaction,
      fixedOverflow,
      fixedTokens: { instructions: instructionsTokens, pinnedMemory: pinnedTokens },
      dto: {
        contextWindow: window,
        estimatedInputTokens: inputTokens,
        reservedOutputTokens: reservation.reservation ?? null,
        availableInputTokens: availableInput,
        estimateKind: 'heuristic',
        calibratedTokens: calibratedInputTokens,
        sections,
        compactionId: compaction?.id ?? null,
        needsCompaction,
        compactionThresholdPercent: window === null ? null : this.thresholdPercent(),
        compactionThresholdTokens:
          window === null
            ? null
            : Math.max(0, Math.floor(compactionInputThreshold(window, wanted ?? DEFAULT_OUTPUT_RESERVATION, this.thresholdPercent()))),
        safetyMarginTokens: window === null ? null : safetyMargin(window),
        lastCompactionAt: compaction?.createdAt ?? null,
        excluded,
      },
    };
  }

  /** The error to raise when a plan does not fit and cannot be compacted. */
  overflowError(plan: ContextPlan, modelId: string): DomainError {
    const window = plan.dto.contextWindow;
    if (plan.fixedOverflow) {
      const { instructions, pinnedMemory } = plan.fixedTokens;
      return new DomainError(
        'CONTEXT_OVERFLOW',
        `instructions (~${String(instructions)} tokens) and pinned memory (~${String(pinnedMemory)} tokens) leave no room in the context window ${String(window)} of model "${modelId}"; shorten them or unpin some memory`,
        {
          retryable: false,
          details: { cause: 'fixed_context', instructionsTokens: instructions, pinnedMemoryTokens: pinnedMemory, contextWindow: window, modelId },
        },
      );
    }
    return new DomainError(
      'CONTEXT_OVERFLOW',
      `estimated input ~${String(plan.dto.estimatedInputTokens)} tokens do not fit the context window ${String(window)} of model "${modelId}"`,
      {
        retryable: false,
        details: { estimatedInputTokens: plan.dto.estimatedInputTokens, contextWindow: window, modelId },
      },
    );
  }

  canCompact(threadId: string, pendingText?: string): boolean {
    return this.compactions !== undefined && cutCandidates(withPending(this.assemble(threadId).blocks, pendingText)).length > 0;
  }

  /**
   * Summarizes the oldest turns. Resolves null when there is nothing to
   * summarize or the summary would not shrink the context. Compactions of the
   * same thread run one after another.
   */
  async compact(input: CompactInput): Promise<CompactionDTO | null> {
    const previous = this.running.get(input.threadId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => this.runCompaction(input));
    this.running.set(input.threadId, current);
    try {
      return await current;
    } finally {
      if (this.running.get(input.threadId) === current) {
        this.running.delete(input.threadId);
      }
    }
  }

  private assemble(threadId: string, modelRef?: ModelRef): Assembled {
    const loaded = this.sources.load(threadId);
    const scope = this.scope(threadId);
    // Only what the user wrote is sent regardless of the folders and tool groups granted now.
    const sources = {
      ...loaded,
      memories: loaded.memories.filter(
        (memory) => memory.source === 'user' || (memory.access != null && accessAllows(memory.access, scope)),
      ),
    };
    const excluded = { access: false, unknown: false };
    for (const memory of loaded.memories) {
      if (!sources.memories.includes(memory)) excluded[memory.access == null ? 'unknown' : 'access'] = true;
    }
    const latest = this.compactions?.latest(threadId) ?? null;
    // A summary is only usable where all it was built from could be sent. One without a record of
    // that needs evidence that there was nothing to record.
    const usable =
      latest === null ||
      (latest.scope == null
        ? (this.transcripts?.cleanUntil(threadId, latest.createdAt) ?? true)
        : latest.scope.complete === true &&
          // What tools read stays with the agent and project that read it; memory, with its project.
          (latest.scope.folderIds.length + (latest.scope.toolGroups?.length ?? 0) === 0
            ? accessAllows({ folderIds: [], toolGroups: [], projectIds: latest.scope.projectIds, within: latest.scope.within }, scope)
            : scopeAllows(latest.scope, scope)));
    const compaction = usable ? latest : null;
    if (!usable) excluded[latest?.scope == null ? 'unknown' : 'access'] = true;
    const all = this.messages.list(threadId);
    const covered =
      compaction === null ? -1 : all.findIndex((message) => message.id === compaction.coversToMessageId);
    const tail = all.slice(covered + 1).filter((message) => message.status === 'complete');
    const resumed = compaction?.coversRunId == null || covered < 0 ? undefined : all[covered];
    // What a summary covers was summarized without what could not be sent: it is still left out.
    const answers = covered < 0 ? undefined : this.transcripts?.answerAccess(threadId);
    for (const message of answers === undefined ? [] : all.slice(0, covered + 1)) {
      if (message.role !== 'assistant' || message.status !== 'complete' || message.text === '') continue;
      const access = answers!.get(message.runId ?? '') ?? null;
      if (access === null) excluded.unknown = true;
      else if (!accessAllows(access, scope)) excluded.access = true;
    }
    // An answer can outlive its request in a summary: its run is still needed to know what of it
    // may be sent. A run is always started by the request before its answer.
    const requests = tail.map((message) => {
      if (message.role === 'user') return message.id;
      const at = all.indexOf(message);
      return message.runId == null ? undefined : all.slice(0, at).findLast((earlier) => earlier.role === 'user')?.id;
    });
    const triggers = [...new Set([resumed?.role === 'user' ? resumed.id : undefined, ...requests].filter((id) => id !== undefined))];
    let blocks = buildHistory({
      messages: tail,
      transcripts: this.loadTranscripts(threadId, triggers),
      scope,
      ...(this.transcripts === undefined ? {} : { answers: this.transcripts.answerAccess(threadId) }),
      ...(resumed === undefined ? {} : { resume: { trigger: resumed, afterSeq: compaction?.coversToEntrySeq ?? -1 } }),
    });
    if (modelRef !== undefined && this.attachments !== undefined) {
      const texts = new Map(tail.filter((message) => message.role === 'user').map((message) => [message.id, message.text]));
      blocks = blocks.map((block) => this.attached(block, texts, modelRef));
    }
    for (const block of blocks) {
      if (block.excluded !== undefined) excluded[block.excluded] = true;
    }
    return { sources, known: loaded.memories, compaction, blocks, scope, excluded };
  }

  private async runCompaction(input: CompactInput): Promise<CompactionDTO | null> {
    const store = this.compactions;
    if (store === undefined) {
      return null;
    }
    if (input.signal.aborted) {
      throw cancelled();
    }
    const before = this.plan({ ...input, floorInputTokens: undefined });
    const { sources, known, compaction, blocks, scope } = this.assemble(input.threadId, input.model.modelRef);
    const all = withPending(blocks, input.pendingText);
    const historyTokens = blocks.reduce((total, block) => total + blockTokens(block), 0);
    const budget = before.dto.availableInputTokens ?? historyTokens;
    let keep = Math.floor(budget * RECENT_TAIL_RATIO);
    if (input.force === true) {
      keep = Math.min(keep, Math.floor(historyTokens / 2));
    }
    const cut = cutIndex(all, keep);
    if (cut <= 0) {
      return null;
    }
    const old = all.slice(0, cut).filter((block) => !block.pinned);
    if (old.length === 0) {
      return null;
    }
    this.bus.emit('compaction.state', { threadId: input.threadId, status: 'started' });
    try {
      // A long history takes several requests: a permission lost on the way stops the rest.
      const read = [
        ...old,
        ...(compaction?.scope == null
          ? []
          : [{ folderIds: compaction.scope.folderIds, toolGroups: compaction.scope.toolGroups ?? [], projectIds: compaction.scope.projectIds ?? [], ...withinOf(compaction.scope.within) }]),
      ];
      const stillAllowed = (): boolean => {
        const now = this.scope(input.threadId);
        return (
          now.projectId === scope.projectId &&
          now.agentId === scope.agentId &&
          read.every((item) =>
            accessAllows(
              {
                folderIds: [...item.folderIds],
                toolGroups: [...(item.toolGroups ?? [])],
                projectIds: [...(item.projectIds ?? [])],
                ...withinOf('within' in item ? item.within : undefined),
              },
              now,
            ),
          )
        );
      };
      const summary = await this.summarize(input, old, compaction?.summary ?? null, stillAllowed);
      if (!stillAllowed())
        throw new DomainError('CONTEXT_OVERFLOW', 'Summary permissions changed', {
          retryable: false,
          details: { cause: 'access_changed' },
        });
      const replaced = estimateTokens(renderSummary(summary));
      const removed =
        old.reduce((total, block) => total + blockTokens(block), 0) +
        (compaction === null ? 0 : estimateTokens(renderSummary(compaction.summary)));
      if (replaced >= removed) {
        this.bus.emit('compaction.state', { threadId: input.threadId, status: 'finished' });
        return null;
      }
      // Measured without the trimming, like what the summary removes.
      const tokensBefore = before.dto.estimatedInputTokens + before.trimmedTokens;
      const covers = coverage(all, cut);
      const projectIds = [
        ...new Set([
          ...(compaction?.scope?.projectIds ?? []),
          ...(compaction !== null && compaction.scope == null && scope.projectId !== null ? [scope.projectId] : []),
          ...old.flatMap((block) => block.projectIds ?? []),
        ]),
      ];
      const folderIds = new Set([...(compaction?.scope?.folderIds ?? []), ...old.flatMap((block) => block.folderIds)]);
      const toolGroups = new Set([...(compaction?.scope?.toolGroups ?? []), ...old.flatMap((block) => block.toolGroups)]);
      const within = mergeWithin(compaction?.scope?.within, ...old.map((block) => block.within));
      const created = store.create({
        threadId: input.threadId,
        coversFromMessageId: compaction?.coversFromMessageId ?? old.find((block) => block.messageId !== null)!.messageId!,
        ...covers,
        scope: { projectId: scope.projectId, agentId: scope.agentId, folderIds: [...folderIds], toolGroups: [...toolGroups], ...(projectIds.length === 0 ? {} : { projectIds }), ...withinOf(within), complete: true as const },
        summary,
        modelRef: input.model.modelRef,
        tokensBefore,
        tokensAfter: Math.max(0, tokensBefore - inflate(removed - replaced)),
      });
      // What was left out is now summarized: the rest is measured afresh.
      this.omitted.delete(input.threadId);
      this.stable.delete(input.threadId);
      this.suggest(input.threadId, { ...sources, memories: known }, summary, {
        folderIds: [...folderIds],
        toolGroups: [...toolGroups],
        projectIds,
        ...withinOf(within),
      });
      this.bus.emit('compaction.created', {
        compactionId: created.id,
        threadId: input.threadId,
        tokensBefore: created.tokensBefore,
        tokensAfter: created.tokensAfter,
      });
      this.bus.emit('compaction.state', { threadId: input.threadId, status: 'finished' });
      return created;
    } catch (error) {
      this.bus.emit('compaction.state', { threadId: input.threadId, status: 'failed' });
      if (input.signal.aborted || isAbortError(error)) {
        throw cancelled();
      }
      throw error;
    }
  }

  /** Folds the old turns into the summary, one window-sized chunk at a time. */
  private async summarize(
    input: CompactInput,
    old: readonly HistoryBlock[],
    previous: CompactionSummary | null,
    stillAllowed: () => boolean,
  ): Promise<CompactionSummary> {
    const declared = input.model.modelInfo?.contextWindow ?? null;
    const window = declared ?? ASSUMED_SUMMARIZER_WINDOW;
    const reserve = Math.min(MAX_SUMMARY_OUTPUT_TOKENS, Math.floor(window / 4));
    // An unknown window says nothing about how much the model may write: a reply limit derived
    // from the assumed one cut every summary of a model that thinks before answering.
    const output = declared === null ? Math.min(MAX_SUMMARY_OUTPUT_TOKENS, input.userMaxOutput ?? UNKNOWN_WINDOW_SUMMARY_OUTPUT) : reserve;
    const retryOutput = Math.max(output, Math.min(MAX_SUMMARY_OUTPUT_TOKENS, declared === null ? output * 2 : Math.floor(window / 2)));
    const room = Math.max(256, window - reserve - safetyMargin(window) - estimateTokens(SUMMARIZER_INSTRUCTIONS));
    const instructions = `${SUMMARIZER_INSTRUCTIONS}\nKeep the whole reply under ${String(Math.max(120, Math.floor(output / 6)))} words.`;
    const previousCap = Math.floor(room * 0.4 * CHUNK_CHARS_PER_TOKEN);
    const messages = historyMessages(old);
    // Dense text (code, CJK) holds fewer characters per token: the chunk shrinks with it.
    const length = messages.reduce((total, message) => total + JSON.stringify(message.parts).length, 0);
    const tokens = estimateMessagesTokens(messages);
    const charsPerToken = Math.min(CHUNK_CHARS_PER_TOKEN, tokens === 0 ? CHUNK_CHARS_PER_TOKEN : length / tokens);
    const chunks = summaryChunks(messages, {
      chunkChars: Math.floor(room * 0.6 * charsPerToken),
      maxChunks: SUMMARY_CHUNKS,
    });
    if (chunks.length > MAX_SUMMARY_PARTS) {
      throw new DomainError('CONTEXT_OVERFLOW', 'the conversation is too long to summarize with the window of this model', {
        retryable: false,
        details: { cause: 'summary_too_long', parts: chunks.length },
      });
    }
    let summary = previous;
    for (const [index, transcript] of chunks.entries()) {
      this.bus.emit('compaction.state', { threadId: input.threadId, status: 'started', part: index + 1, parts: chunks.length });
      const earlier =
        summary === null ? '' : `Previous summary:\n${renderSummary(summary).slice(0, previousCap)}\n\n`;
      const request = `${earlier}Conversation to summarize:\n${transcript}`;
      const ask = (system: string, limit: number): Promise<{ reply: string; ended: string | null }> => {
        if (!stillAllowed()) {
          throw new DomainError('CONTEXT_OVERFLOW', 'what was being summarized may no longer be sent', {
            retryable: false,
            details: { cause: 'access_changed' },
          });
        }
        return this.askSummary(input, system, request, limit);
      };
      let answer = await ask(instructions, output);
      // Cut at its output limit: asked once more for a shorter one. Half a summary never replaces history.
      if (answer.ended === 'max_tokens') {
        answer = await ask(`${instructions}\n${SHORTER_SUMMARY}`, retryOutput);
      }
      const { reply, ended } = answer;
      // Only a finished summary may replace history.
      if (ended === null) {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'the summary was cut before its end');
      }
      if (ended === 'max_tokens') {
        // The history is intact: the run pauses as for a context that does not fit, and can be continued.
        throw new DomainError('CONTEXT_OVERFLOW', 'the summary does not fit the output limit of the model', {
          retryable: false,
          details: { cause: 'summary_truncated' },
        });
      }
      if (ended !== 'end_turn') {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'the summary was not finished', { retryable: false });
      }
      if (reply.trim() === '') {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'the summarizer returned no text');
      }
      const next = parseSummary(reply);
      summary = summary === null ? next : mergeSummaries(summary, next);
    }
    // What the calls named is known exactly: it does not depend on the model repeating it.
    const files = [...new Set([...summary!.files, ...filesTouched(messages)])].slice(-MAX_SUMMARY_FILES);
    return { ...summary!, files };
  }

  /** One request to the summarizer: what it said and why it stopped, null if it never said. */
  private async askSummary(
    input: CompactInput,
    instructions: string,
    request: string,
    maxOutputTokens: number,
  ): Promise<{ reply: string; ended: string | null }> {
    let reply = '';
    let ended: string | null = null;
    let usage: SummaryUsage = { inputTokens: null, outputTokens: null, exact: false };
    let cachedInputTokens: number | null = null;
    input.onInference?.();
    try {
      for await (const event of input.model.provider.stream(
        {
          model: input.model.modelRef.modelId,
          messages: [textMessage('system', instructions), textMessage('user', request)],
          maxOutputTokens,
        },
        input.signal,
      )) {
        if (event.type === 'text_delta') {
          reply += event.text;
        } else if (event.type === 'usage') {
          usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens, exact: event.exact };
          cachedInputTokens = event.cachedInputTokens ?? null;
        } else if (event.type === 'stop') {
          ended = event.reason;
          if (ended === 'content_filter' || ended === 'other') break;
        }
      }
    } catch (error) {
      throw transportFailure(error);
    } finally {
      // Spent whether or not it ends in a summary.
      input.onUsage?.({ ...usage, cachedInputTokens });
      try {
        this.compactions?.recordUsage?.(input.threadId, usage);
      } catch {
        this.logger.log('warn', 'summarizer usage could not be stored', { threadId: input.threadId });
      }
    }
    if (input.signal.aborted) {
      throw cancelled();
    }
    return { reply, ended };
  }

  /** R2-D6: decisions and constraints of a project become memory proposals. */
  private suggest(threadId: string, sources: ContextSources, summary: CompactionSummary, access: TranscriptAccess): void {
    if (sources.project === null) {
      return;
    }
    const known = new Set(sources.memories.map((memory) => memory.content.toLowerCase()));
    const items = [...new Set([...summary.decisions, ...summary.constraints])]
      .filter((item) => item.trim() !== '' && !known.has(item.toLowerCase()))
      .slice(0, MAX_SUGGESTIONS_PER_COMPACTION);
    if (items.length === 0) {
      return;
    }
    try {
      this.sources.suggestMemories(threadId, items, access);
    } catch {
      // A proposal is optional: it never invalidates a persisted compaction.
      this.logger.log('warn', 'memory suggestions could not be stored', { threadId });
    }
  }
}
