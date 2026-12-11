import { DomainError, isAbortError } from '@cas/protocol';
import type {
  CompactionDTO,
  CompactionSummary,
  ContextPlanDTO,
  MemoryDTO,
  MessageDTO,
  ModelInfo,
  ModelMessage,
  ModelProvider,
  ModelRef,
} from '@cas/protocol';
import type { StudioEventBus } from '../event-bus';
import {
  EMPTY_CONTEXT_SOURCES,
  NULL_LOGGER,
  type CompactionStorePort,
  type ContextSourcePort,
  type ContextSources,
  type LoggerPort,
  type MessageStorePort,
} from '../ports';
import {
  COMPACTION_THRESHOLD_RATIO,
  DEFAULT_OUTPUT_RESERVATION,
  exceedsCompactionThreshold,
  HEURISTIC_INFLATION,
  planReservation,
  safetyMargin,
} from './budget';
import { frameSummary, mergeSummaries, parseSummary, renderSummary, SUMMARIZER_INSTRUCTIONS } from './summary';
import { estimateMessagesTokens, estimateTokens } from './tokens';

/** Share of the input budget kept verbatim after a compaction. */
const RECENT_TAIL_RATIO = 0.4;
/** Share of the window available to non-pinned memory. */
const MEMORY_RATIO = 0.1;
const MEMORY_TOKENS_UNKNOWN_WINDOW = 2_000;
/** Window assumed to size summarizer requests when the model declares none. */
const ASSUMED_SUMMARIZER_WINDOW = 8_192;
/** Room for reasoning models, whose thinking counts against the output limit. */
const MAX_SUMMARY_OUTPUT_TOKENS = 8_192;
/** Conservative characters per token used to cut the transcript in chunks. */
const CHUNK_CHARS_PER_TOKEN = 2.2;
const MAX_SUGGESTIONS_PER_COMPACTION = 5;

export interface ContextModel {
  readonly modelRef: ModelRef;
  readonly provider: ModelProvider;
  readonly modelInfo: ModelInfo | null;
}

export interface ContextPlanInput {
  readonly threadId: string;
  readonly model: ContextModel;
  /** User text of the turn being sent, when it is not persisted yet. */
  readonly pendingText?: string;
  readonly userMaxOutput?: number | undefined;
  /**
   * R3: the tools offered to the model. The preamble goes in the system message
   * and `specTokens` stands for the JSON definitions the provider receives, so
   * the budget counts what is really sent.
   */
  readonly tools?: { readonly preamble: string; readonly specTokens: number } | undefined;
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
}

export interface CompactInput extends ContextPlanInput {
  readonly signal: AbortSignal;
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
}

interface Assembled {
  readonly sources: ContextSources;
  readonly compaction: CompactionDTO | null;
  /** History not covered by the compaction, cancelled partials excluded. */
  readonly tail: MessageDTO[];
}

function textMessage(role: ModelMessage['role'], text: string): ModelMessage {
  return { role, parts: [{ type: 'text', text }] };
}

function inflate(tokens: number): number {
  return Math.ceil(tokens * HEURISTIC_INFLATION);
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

function memoryLine(memory: MemoryDTO): string {
  return `- ${memory.title === memory.content ? memory.content : `${memory.title}: ${memory.content}`}`;
}

/**
 * Pinned memory always goes in; the rest competes for a bounded share, by
 * word overlap with the latest user text and then by recency. The chosen
 * entries keep a stable order so prefix caches survive between turns.
 */
function pinnedMemories(memories: readonly MemoryDTO[]): MemoryDTO[] {
  return memories.filter((memory) => memory.status === 'active' && memory.pinned);
}

function selectMemories(memories: readonly MemoryDTO[], query: string, budget: number): MemoryDTO[] {
  const active = memories.filter((memory) => memory.status === 'active');
  const pinned = pinnedMemories(memories);
  const others = active.filter((memory) => !memory.pinned);
  const queryWords = words(query);
  const score = (memory: MemoryDTO) =>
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
  private readonly running = new Map<string, Promise<unknown>>();

  constructor(options: ContextManagerOptions) {
    this.messages = options.messages;
    this.compactions = options.compactions;
    this.sources = options.sources ?? EMPTY_CONTEXT_SOURCES;
    this.bus = options.bus;
    this.logger = options.logger ?? NULL_LOGGER;
  }

  plan(input: ContextPlanInput): ContextPlan {
    const { sources, compaction, tail } = this.assemble(input.threadId);
    const window = input.model.modelInfo?.contextWindow ?? null;
    const history = tail.map((message) => textMessage(message.role, message.text));
    if (input.pendingText !== undefined) {
      history.push(textMessage('user', input.pendingText));
    }
    const query = input.pendingText ?? tail.findLast((message) => message.role === 'user')?.text ?? '';
    const instructions = instructionsText(sources);
    const summaryText = compaction === null ? '' : frameSummary(compaction.summary);
    const wantedReservation = planReservation({
      inputTokens: 0,
      contextWindow: window,
      userLimit: input.userMaxOutput,
      modelMaxOutput: input.model.modelInfo?.maxOutputTokens,
    }).reservation;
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
    const conversation = withSummary(history, summaryText);
    const messages = system === '' ? conversation : [textMessage('system', system), ...conversation];

    const inputTokens = inflate(estimateMessagesTokens(messages));
    const reservation = planReservation({
      inputTokens,
      contextWindow: window,
      userLimit: input.userMaxOutput,
      modelMaxOutput: input.model.modelInfo?.maxOutputTokens,
    });
    const wanted = wantedReservation;
    const needsCompaction =
      this.compactions !== undefined &&
      this.hasOlderTurn(tail, input.pendingText) &&
      exceedsCompactionThreshold({
        inputTokens,
        reservation: wanted ?? DEFAULT_OUTPUT_RESERVATION,
        contextWindow: window,
      });

    const sections: ContextPlanDTO['sections'] = (
      [
        ['instructions', estimateTokens(instructions)],
        ['tools', toolsTokens],
        ['memory', estimateTokens(memoryText)],
        ['summary', estimateTokens(summaryText)],
        ['history', estimateMessagesTokens(history)],
      ] as const
    )
      .filter(([, tokens]) => tokens > 0)
      .map(([kind, tokens]) => ({ kind, tokens: inflate(tokens) }));
    return {
      messages,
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
        sections,
        compactionId: compaction?.id ?? null,
        needsCompaction,
        compactionThresholdPercent: window === null ? null : Math.round(COMPACTION_THRESHOLD_RATIO * 100),
        lastCompactionAt: compaction?.createdAt ?? null,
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
    return this.compactions !== undefined && this.hasOlderTurn(this.assemble(threadId).tail, pendingText);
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

  private assemble(threadId: string): Assembled {
    const sources = this.sources.load(threadId);
    const compaction = this.compactions?.latest(threadId) ?? null;
    const all = this.messages.list(threadId);
    const covered =
      compaction === null ? -1 : all.findIndex((message) => message.id === compaction.coversToMessageId);
    const tail = all.slice(covered + 1).filter((message) => message.status !== 'cancelled');
    return { sources, compaction, tail };
  }

  private hasOlderTurn(tail: readonly MessageDTO[], pendingText: string | undefined): boolean {
    const lastUser = tail.findLastIndex((message) => message.role === 'user');
    return pendingText === undefined ? lastUser > 0 : tail.length > 0;
  }

  /** Index where the verbatim tail starts: a user turn, as old as fits `keep`. */
  private cutIndex(tail: readonly MessageDTO[], keep: number): number {
    let cut = tail.findLastIndex((message) => message.role === 'user');
    let tokens = 0;
    for (let index = tail.length - 1; index >= 0; index -= 1) {
      const message = tail[index]!;
      tokens += estimateTokens(message.text);
      if (tokens > keep) {
        break;
      }
      if (message.role === 'user' && index < cut) {
        cut = index;
      }
    }
    return cut;
  }

  private async runCompaction(input: CompactInput): Promise<CompactionDTO | null> {
    const store = this.compactions;
    if (store === undefined) {
      return null;
    }
    if (input.signal.aborted) {
      throw cancelled();
    }
    const before = this.plan(input);
    const { sources, compaction, tail } = this.assemble(input.threadId);
    const historyTokens = tail.reduce((total, message) => total + estimateTokens(message.text), 0);
    const budget = before.dto.availableInputTokens ?? historyTokens;
    let keep = Math.floor(budget * RECENT_TAIL_RATIO);
    if (input.force === true) {
      keep = Math.min(keep, Math.floor(historyTokens / 2));
    }
    const cut = this.cutIndex(tail, keep);
    if (cut <= 0) {
      return null;
    }
    const old = tail.slice(0, cut);
    this.bus.emit('compaction.state', { threadId: input.threadId, status: 'started' });
    try {
      const summary = await this.summarize(input, old, compaction?.summary ?? null);
      const replaced = estimateTokens(renderSummary(summary));
      const removed =
        old.reduce((total, message) => total + estimateTokens(message.text), 0) +
        (compaction === null ? 0 : estimateTokens(renderSummary(compaction.summary)));
      if (replaced >= removed) {
        this.bus.emit('compaction.state', { threadId: input.threadId, status: 'finished' });
        return null;
      }
      const tokensBefore = before.dto.estimatedInputTokens;
      const created = store.create({
        threadId: input.threadId,
        coversFromMessageId: compaction?.coversFromMessageId ?? old[0]!.id,
        coversToMessageId: old.at(-1)!.id,
        summary,
        modelRef: input.model.modelRef,
        tokensBefore,
        tokensAfter: Math.max(0, tokensBefore - inflate(removed - replaced)),
      });
      this.suggest(input.threadId, sources, summary);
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
    old: readonly MessageDTO[],
    previous: CompactionSummary | null,
  ): Promise<CompactionSummary> {
    const window = input.model.modelInfo?.contextWindow ?? ASSUMED_SUMMARIZER_WINDOW;
    const output = Math.min(MAX_SUMMARY_OUTPUT_TOKENS, Math.floor(window / 4));
    const room = Math.max(256, window - output - safetyMargin(window) - estimateTokens(SUMMARIZER_INSTRUCTIONS));
    const previousCap = Math.floor(room * 0.4 * CHUNK_CHARS_PER_TOKEN);
    const chunkChars = Math.floor(room * 0.6 * CHUNK_CHARS_PER_TOKEN);

    const chunks: string[] = [];
    let chunk = '';
    for (const message of old) {
      const line = `${message.role}: ${message.text}\n`;
      for (let start = 0; start < line.length; start += chunkChars) {
        const piece = line.slice(start, start + chunkChars);
        if (chunk.length + piece.length > chunkChars) {
          chunks.push(chunk);
          chunk = '';
        }
        chunk += piece;
      }
    }
    chunks.push(chunk);

    let summary = previous;
    for (const transcript of chunks.filter((text) => text !== '')) {
      const earlier =
        summary === null ? '' : `Previous summary:\n${renderSummary(summary).slice(0, previousCap)}\n\n`;
      let reply = '';
      for await (const event of input.model.provider.stream(
        {
          model: input.model.modelRef.modelId,
          messages: [
            textMessage('system', SUMMARIZER_INSTRUCTIONS),
            textMessage('user', `${earlier}Conversation to summarize:\n${transcript}`),
          ],
          maxOutputTokens: output,
        },
        input.signal,
      )) {
        if (event.type === 'text_delta') {
          reply += event.text;
        }
      }
      if (input.signal.aborted) {
        throw cancelled();
      }
      if (reply.trim() === '') {
        throw new DomainError('PROVIDER_UNAVAILABLE', 'the summarizer returned no text');
      }
      const next = parseSummary(reply);
      summary = summary === null ? next : mergeSummaries(summary, next);
    }
    return summary!;
  }

  /** R2-D6: decisions and constraints of a project become memory proposals. */
  private suggest(threadId: string, sources: ContextSources, summary: CompactionSummary): void {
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
      this.sources.suggestMemories(threadId, items);
    } catch {
      // A proposal is optional: it never invalidates a persisted compaction.
      this.logger.log('warn', 'memory suggestions could not be stored', { threadId });
    }
  }
}
