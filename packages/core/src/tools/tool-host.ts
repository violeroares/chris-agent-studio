import {
  operationViewSchema,
  ARTIFACT_TOOL,
  artifactToolInputSchema,
  type ArtifactInput,
  type AccessOwner,
  type TranscriptAccess,
  type TranscriptScope,
  PLAN_GET_TOOL,
} from '@cas/protocol';
import {
  DomainError,
  fromWireToolName,
  isAbortError,
  toWireToolName,
  toolJsonSchema,
  type ApprovalDTO,
  type ApprovalDecision,
  type PermissionRuleDTO,
  type JsonValue,
  type ModelToolSpec,
  type OperationClassification,
  type PermissionLayers,
  type PreparedOperation,
  type ToolCallDTO,
  type ToolDefinition,
  type ToolErrorCode,
  type ToolInfo,
} from '@cas/protocol';
import type { StudioEventBus } from '../event-bus';
import { withinOf } from '../context/history';
import { effectivePermissions } from '../policy/permissions';
import { evaluatePolicy, type PolicyDecision } from '../policy/policy-engine';
import { restricting } from '../policy/rules';
import { NULL_LOGGER, SYSTEM_CLOCK, type ClockPort, type LoggerPort, type UnitOfWorkPort } from '../ports';
import { persisting } from '../persistence-failure';
import { canonicalJson, operationDigest, summarizeArguments, type HashPort } from './canonical';
import { SessionRules } from './session-rules';
import type {
  ApprovalStorePort,
  CheckpointPort,
  JournalStorePort,
  RuleStorePort,
  ToolCallStorePort,
  ToolScope,
  ToolScopePort,
} from './ports';
import type { PlanService } from '../plan/plan-service';
import { PLAN_INSTRUCTIONS, PLAN_TOOL_LIST, invalidArguments, leanSpec, type PlanTool } from './plan-tools';
import { buildAppToolsPreamble, buildToolsPreamble, frameToolResult, newBoundaryToken } from './result-framing';

export const APPROVAL_TTL_MS = 10 * 60 * 1000;
/** Largest argument document accepted from a model. */
export const MAX_ARGUMENT_BYTES = 256 * 1024;
/** What the audit row keeps of a result (the DTO cap). */
const STORED_RESULT_CHARS = 8_000;

export interface ToolHostOptions {
  readonly tools: readonly ToolDefinition[];
  readonly scopes: ToolScopePort;
  readonly toolCalls: ToolCallStorePort;
  readonly approvals: ApprovalStorePort;
  readonly journal: JournalStorePort;
  readonly ruleStore: RuleStorePort;
  readonly checkpoints: CheckpointPort | null;
  readonly hash: HashPort;
  readonly bus: StudioEventBus;
  readonly logger?: LoggerPort;
  readonly clock?: ClockPort;
  readonly approvalTtlMs?: number;
  /** The agent's work plans; without it the plan tools are not offered. */
  readonly plans?: PlanService;
  /** Where saved results go; without it the artifact tool is not offered. */
  readonly artifacts?: ArtifactSinkPort;
  /** Makes an outcome, its audit row and its transcript entry commit together. */
  readonly uow?: UnitOfWorkPort;
}

export interface InvokeParams {
  readonly runId: string;
  readonly threadId: string;
  /** The call as the model produced it. */
  readonly call: { readonly id: string; readonly name: string; readonly arguments: string };
  readonly signal: AbortSignal;
  /** The row recorded from the model turn; without it one is created. */
  readonly toolCallId?: string;
  /** Runs inside the transaction that records the outcome. */
  readonly onRecord?: (result: InvokeResult) => void;
  /** A note of the host to add after the result the model receives. */
  readonly annotate?: (outcome: CallOutcome) => string | null;
  /** What the request that produced the call held. */
  readonly access?: TranscriptAccess;
  /** What that request was offered. The call never does more than it allowed, whatever changed since. */
  readonly offered?: OfferGrant;
  /** The tool is about to run: from here on it may change things until `invoke` returns. */
  readonly onExecute?: (access: { readonly folderIds: string[]; readonly toolGroups: string[] }) => void;
}

/** What a finished call was, for spotting repetitions. */
export interface CallOutcome {
  readonly callKey: string;
  readonly fingerprint: string;
  readonly mutated: boolean;
}

/** What goes back to the model. */
export interface InvokeResult {
  readonly text: string;
  readonly isError: boolean;
  /** Granted folder the content came from, and the tool group that obtained it. */
  readonly folderId?: string;
  readonly toolGroup?: string;
  /** When no single folder can be named: every folder the content may have come from. */
  readonly folderIds?: readonly string[];
  /** Every tool group the content depends on, when it is not the one group of the tool. */
  readonly toolGroups?: readonly string[];
  /** The project and agent the content may only be sent back to. */
  readonly within?: AccessOwner[];
  /** A successful read that can be asked for again. */
  readonly replayable?: boolean;
}

interface Extra {
  /** What the content depends on when the tool itself has no folder. */
  readonly access?: TranscriptAccess;
  readonly view?: ToolCallDTO['view'];
  readonly checkpointId?: string | null;
  readonly replayable?: boolean;
  /** Journal outcome recorded together with the call's final state. */
  readonly journal?: 'succeeded' | 'failed' | 'unknown';
}

type Finish = (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string, isError: boolean, extra?: Extra) => InvokeResult;

/** Why a call recorded from a model turn was not started. */
export type SkipReason = 'cancelled' | 'too_many' | 'paused' | 'storage' | 'truncated' | 'filtered' | 'abnormal';

const SKIPPED: Record<SkipReason, readonly [ToolCallDTO['status'], ToolErrorCode, string]> = {
  cancelled: ['cancelled', 'CANCELLED', 'The run was cancelled.'],
  too_many: ['not_executed', 'NOT_EXECUTED', 'Too many tool calls in one step; this call was not executed.'],
  paused: ['not_executed', 'NOT_EXECUTED', 'The run paused; this call was not executed.'],
  storage: ['not_executed', 'NOT_EXECUTED', 'The run reached its storage limit; this call was not executed.'],
  truncated: ['not_executed', 'NOT_EXECUTED', 'The reply was not finished, so this call was not executed. Send it again, complete, if it is still needed.'],
  abnormal: ['not_executed', 'NOT_EXECUTED', 'The reply ended abnormally. This call was not executed.'],
  filtered: ['not_executed', 'NOT_EXECUTED', 'The reply was stopped by the provider content filter, so this call was not executed.'],
};

/** What one request offered the model, and the scope it was offered in. */
export interface OfferGrant {
  readonly names: readonly string[];
  readonly scope: ToolScope;
}

const MOVED_TEXT = 'The project or agent of this conversation changed after this call was requested; nothing was executed.';

/** The current scope without anything the earlier one did not have. */
function restrictScope(current: ToolScope, offered: ToolScope): ToolScope {
  const granted = new Map(offered.folders.map((folder) => [folder.id, folder]));
  return {
    ...current,
    folders: current.folders.flatMap((folder) => {
      const before = granted.get(folder.id);
      if (before === undefined || before.path !== folder.path) return [];
      return [before.access === 'write' ? folder : { ...folder, access: 'read' as const }];
    }),
    policy: {
      files: current.policy.files && offered.policy.files,
      terminal: current.policy.terminal && offered.policy.terminal,
      planning: current.policy.planning && offered.policy.planning,
    },
  };
}

export interface OfferedTools {
  readonly grant: OfferGrant;
  readonly specs: ModelToolSpec[];
  readonly preamble: string;
  /** Rough token weight of the specs (JSON length / 4). */
  readonly specTokens: number;
  readonly note?: string | null;
}

const MAX_PREPARE_ATTEMPTS = 3;

type StablePrepare =
  | { readonly kind: 'ok'; readonly scope: ToolScope; readonly basis: string; readonly prepared: PreparedOperation }
  | { readonly kind: 'moved' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'unstable' };

/** Everything in a scope that can make an operation lawful or not; compared, never trusted stale. */
export function scopeFingerprint(scope: ToolScope): string {
  const folders = [...scope.folders].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify([scope.projectId, scope.agentId, scope.policy, folders, scope.permissions ?? null]);
}

interface Waiter {
  readonly settle: () => void;
}

function toInfo(tool: ToolDefinition): ToolInfo {
  return {
    name: tool.name,
    version: tool.version,
    description: tool.description,
    trustLevel: tool.trustLevel,
    effects: [...tool.effects],
    idempotent: tool.idempotent,
    group: tool.group,
    source: tool.source,
  };
}

function transcriptScope(scope: ToolScope): TranscriptScope {
  return {
    projectId: scope.projectId,
    agentId: scope.agentId,
    folderIds: scope.folders.map((folder) => folder.id),
    // Planning obtains no data, so content never depends on it.
    toolGroups: Object.entries(scope.policy).flatMap(([group, allowed]) => (allowed && group !== 'planning' ? [group] : [])),
  };
}

export interface ArtifactSinkPort {
  /** `null` when nothing was kept. */
  save(threadId: string, input: ArtifactInput): string | null;
}

const ARTIFACT_DESCRIPTION =
  'Save a finished result the user asked to keep (a report, a script, a dataset) to their artifacts library. It does not write any file. Saving again with the same title replaces it.';

/**
 * The tool host: the single path a model's request takes to become a real
 * operation (CONTRATOS §6, SEGURIDAD §5–§10). For each call:
 *
 *   resolve tool → agent policy → parse (size/shape) → prepare (PathGuard)
 *   → digest → PolicyEngine → [approval] → re-prepare + digest check +
 *   re-evaluate policy → consume approval → checkpoint → journal intent →
 *   execute → journal outcome → framed, capped result.
 *
 * Every refusal is a recorded tool call with a stable error code; nothing
 * here trusts the renderer (it only sends a decision) or the model (it only
 * sends a name and arguments).
 */
export class ToolHost {
  private readonly tools = new Map<string, ToolDefinition>();
  private readonly scopes: ToolScopePort;
  private readonly toolCalls: ToolCallStorePort;
  private readonly approvals: ApprovalStorePort;
  private readonly journal: JournalStorePort;
  private readonly checkpoints: CheckpointPort | null;
  private readonly hash: HashPort;
  private readonly bus: StudioEventBus;
  private readonly logger: LoggerPort;
  private readonly clock: ClockPort;
  private readonly ttlMs: number;
  private readonly uow: UnitOfWorkPort;
  private readonly plans: PlanService | null;
  private readonly artifacts: ArtifactSinkPort | null;
  private readonly waiters = new Map<string, Waiter>();
  /** Whole changes of the waiting approvals whose view is cut. */
  private readonly fullChanges = new Map<string, string>();
  /** The allow rules the user made from approvals. */
  readonly rules: {
    list(projectId?: string): PermissionRuleDTO[];
    revoke(rule: PermissionRuleDTO): boolean;
    forgetThread(threadId: string): void;
  };
  private readonly sessionRules = new SessionRules();
  private readonly ruleStore: RuleStorePort;
  /** Commands the model was already told may have happened. */
  private readonly warned = new Set<string>();

  constructor(options: ToolHostOptions) {
    for (const tool of options.tools) {
      this.tools.set(tool.name, tool);
    }
    this.scopes = options.scopes;
    this.toolCalls = options.toolCalls;
    this.approvals = options.approvals;
    this.journal = options.journal;
    this.checkpoints = options.checkpoints;
    this.hash = options.hash;
    this.bus = options.bus;
    this.logger = options.logger ?? NULL_LOGGER;
    this.clock = options.clock ?? SYSTEM_CLOCK;
    this.ttlMs = options.approvalTtlMs ?? APPROVAL_TTL_MS;
    this.uow = options.uow ?? { transaction: <T>(work: () => T): T => work() };
    this.ruleStore = options.ruleStore;
    this.rules = {
      list: (projectId) =>
        [
          ...this.sessionRules.list(),
          ...this.ruleStore.allowRules().map(({ projectId: project, rule }): PermissionRuleDTO => ({ scope: 'always', projectId: project, rule })),
        ].filter((entry) => projectId === undefined || entry.projectId === projectId),
      revoke: ({ scope, projectId, rule }) =>
        scope === 'session' ? this.sessionRules.revoke(projectId, rule) : this.ruleStore.removeAllow(projectId, rule),
      forgetThread: (threadId) => this.sessionRules.forget(threadId),
    };
    this.plans = options.plans ?? null;
    this.artifacts = options.artifacts ?? null;
  }

  list(): ToolInfo[] {
    return [...this.tools.values()].map(toInfo);
  }

  /** Fresh scope of a thread (grants and agent policy are never cached). */
  scopeFor(threadId: string): ToolScope {
    return this.scopes.resolve(threadId);
  }

  /**
   * The specs and system preamble for a thread, from its current scope. File and terminal tools
   * need a granted folder; the app's own (plans, artifacts) do not and grant nothing (E11.1 §4.1).
   */
  offer(scope: ToolScope): OfferedTools | null {
    const spec = (name: string, description: string, schema: Parameters<typeof toolJsonSchema>[0]): ModelToolSpec => ({
      name: toWireToolName(name),
      description,
      inputSchema: toolJsonSchema(schema),
    });
    const specs =
      scope.folders.length === 0
        ? []
        : [...this.tools.values()].filter((tool) => scope.policy[tool.group]).map((tool) => spec(tool.name, tool.description, tool.inputSchema));
    const folderTools = specs.length > 0;
    const planning = this.plans !== null && scope.policy.planning;
    if (planning) specs.push(...PLAN_TOOL_LIST.map((tool) => leanSpec(spec(tool.name, tool.description, tool.inputSchema))));
    if (this.artifacts !== null) specs.push(spec(ARTIFACT_TOOL, ARTIFACT_DESCRIPTION, artifactToolInputSchema));
    if (specs.length === 0) {
      return null;
    }
    const preamble = [
      folderTools ? buildToolsPreamble(scope.folders, scope.policy) : buildAppToolsPreamble(),
      ...(planning ? [PLAN_INSTRUCTIONS] : []),
    ].join('\n\n');
    return {
      grant: { names: specs.map((entry) => fromWireToolName(entry.name)), scope },
      specs,
      preamble,
      specTokens: Math.ceil(JSON.stringify(specs).length / 4),
    };
  }

  /** Keys and states of the active plan, to put in front of the model after a gap. No texts. */
  planNote(threadId: string): string | null {
    if (this.plans === null) return null;
    const scope = this.scopes.resolve(threadId);
    const summary = scope.policy.planning ? this.plans.summary(threadId, transcriptScope(scope)) : null;
    return summary === null
      ? null
      : `[Note from the app, not from the user: there is an active work ${summary}. Read it with ${toWireToolName(PLAN_GET_TOOL)} before going on with it.]`;
  }

  /** The whole change of a waiting approval whose view is cut; null otherwise. */
  approvalContent(approvalId: string): string | null {
    return this.fullChanges.get(approvalId) ?? null;
  }

  // ------------------------------------------------------------------ invoke

  /** The scope in force, never wider than the one the call was requested under. */
  private scopeOfCall(params: InvokeParams): ToolScope {
    const current = this.scopes.resolve(params.threadId);
    return params.offered === undefined ? current : restrictScope(current, params.offered.scope);
  }

  /** Whether the conversation left the project or agent the call was requested in. */
  private moved(params: InvokeParams): boolean {
    if (params.offered === undefined) return false;
    const current = this.scopes.resolve(params.threadId);
    return current.projectId !== params.offered.scope.projectId || current.agentId !== params.offered.scope.agentId;
  }

  /** The stricter of the permissions in force and the ones the call was requested under. */
  private decide(params: InvokeParams, scope: ToolScope, classification: OperationClassification): PolicyDecision {
    const under = (layers: PermissionLayers | undefined): PolicyDecision =>
      evaluatePolicy({
        classification,
        folders: scope.folders,
        sessionAllow: this.sessionRules.of(params.threadId, scope.projectId),
        ...(layers === undefined ? {} : { layers }),
      });
    const now = under(scope.permissions);
    if (params.offered === undefined || now.kind === 'deny') return now;
    const then = under(params.offered.scope.permissions);
    return then.kind === 'deny' || (then.kind === 'ask' && now.kind === 'allow') ? then : now;
  }

  /** Parses what the model sent; a failure is recorded on the call, not thrown. */
  private parse(args: string): { raw: unknown; error: string | null } {
    if (args.length > MAX_ARGUMENT_BYTES) {
      return { raw: null, error: 'arguments are too large' };
    }
    let raw: unknown;
    try {
      raw = args.trim() === '' ? {} : JSON.parse(args);
    } catch {
      return { raw: null, error: 'arguments are not valid JSON' };
    }
    return raw === null || typeof raw !== 'object' || Array.isArray(raw)
      ? { raw, error: 'arguments must be a JSON object' }
      : { raw, error: null };
  }

  private createRow(
    params: Pick<InvokeParams, 'runId' | 'threadId' | 'call'>,
    status: 'planned' | 'running',
    turn?: number,
    textOffset?: number,
  ): ToolCallDTO {
    const name = fromWireToolName(params.call.name);
    const tool = this.tools.get(name);
    const { raw, error } = this.parse(params.call.arguments);
    const summary = error === null ? summarizeArguments(this.hash, raw) : '<unparsed>';
    return this.toolCalls.create({
      runId: params.runId,
      threadId: params.threadId,
      providerCallId: params.call.id,
      toolName: tool?.name ?? name.slice(0, 64),
      toolVersion: tool?.version ?? '0',
      trustLevel: tool?.trustLevel ?? 'N1',
      effects: tool === undefined ? [] : [...tool.effects],
      status,
      inputSummary: summary,
      ...(turn === undefined ? {} : { turn }),
      ...(textOffset === undefined ? {} : { textOffset }),
      callKey: this.callKey(params.call),
    });
  }

  /** What identifies a call for the loop guard. */
  callKeyFor(name: string, args: string): string {
    return this.callKey({ id: '', name, arguments: args });
  }

  /** Tool and normalized arguments. */
  private callKey(call: InvokeParams['call']): string {
    const { raw, error } = this.parse(call.arguments);
    const args = error === null ? canonicalJson(raw as Parameters<typeof canonicalJson>[0]) : call.arguments.slice(0, 4_000);
    return this.hash.sha256Hex(`${fromWireToolName(call.name)}\n${args}`);
  }

  /**
   * Records a call of a model turn before anything runs (R3.1-DISENO §4, T2). The caller publishes
   * it once its transaction commits, so a rolled back turn leaves nothing on screen.
   */
  plan(
    params: Pick<InvokeParams, 'runId' | 'threadId' | 'call'> & { readonly turn: number; readonly textOffset?: number },
  ): { readonly id: string; publish(): void } {
    const row = this.createRow(params, 'planned', params.turn, params.textOffset);
    return { id: row.id, publish: () => this.publish(row) };
  }

  /** Closes a recorded call that will not start. */
  skip(toolCallId: string, name: string, reason: SkipReason, onRecord?: (result: InvokeResult) => void): InvokeResult {
    const [status, code, message] = SKIPPED[reason];
    return this.finisher(toolCallId, fromWireToolName(name), () => undefined, onRecord)(status, code, message, true);
  }

  /** Tools whose calls can change things: what the host record lists. */
  writeToolNames(): string[] {
    return [...this.tools.values()].filter((tool) => !tool.idempotent).map((tool) => tool.name);
  }

  /**
   * Records an outcome: journal, audit row and the caller's transcript entry in one transaction
   * (T4). A failure to save is not swallowed: the run must stop before doing anything else.
   */
  private finisher(
    rowId: string,
    name: string,
    folderId: () => string | undefined,
    onRecord: InvokeParams['onRecord'],
    note?: (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string) => string | null,
    /** Folders the content may have come from when none can be named, and whether it is a read. */
    origin?: () => { readonly folderIds: readonly string[]; readonly everywhere: boolean; readonly read: boolean },
  ): Finish {
    const token = newBoundaryToken();
    return (status, code, message, isError, extra = {}) => {
      const framed = frameToolResult(name, message, isError, token);
      const stored = message.length > STORED_RESULT_CHARS ? `${message.slice(0, STORED_RESULT_CHARS - 1)}…` : message;
      const folder = folderId();
      const group = this.tools.get(name)?.group;
      const from = origin?.();
      const several = from !== undefined && (folder === undefined || from.everywhere) ? from.folderIds : [];
      // The note is the host's own text: it goes outside the frame and is not part of the outcome.
      const added = note?.(status, code, message) ?? null;
      const result: InvokeResult = {
        text: added === null ? framed.text : `${framed.text}\n${added}`,
        isError,
        ...(folder === undefined ? {} : { folderId: folder }),
        ...(several.length === 0 ? {} : { folderIds: several }),
        ...(extra.access === undefined ? {} : { folderIds: extra.access.folderIds, toolGroups: extra.access.toolGroups, ...withinOf(extra.access.within) }),
        ...((folder === undefined && from === undefined) || group === undefined ? {} : { toolGroup: group }),
        ...((status === 'succeeded' && from?.read === true) || extra.replayable === true ? { replayable: true } : {}),
      };
      const row = persisting(() =>
        this.uow.transaction(() => {
          if (extra.journal !== undefined) this.journal.appendOutcome(rowId, extra.journal);
          const updated = this.toolCalls.update(rowId, {
            status,
            errorCode: code,
            resultText: stored,
            resultTruncated: framed.truncated || message.length > STORED_RESULT_CHARS,
            endedAt: this.clock.now(),
            ...(extra.view !== undefined ? { view: extra.view } : {}),
            ...(extra.checkpointId !== undefined ? { checkpointId: extra.checkpointId } : {}),
          });
          onRecord?.(result);
          return updated;
        }),
      );
      this.publish(row);
      return result;
    };
  }

  /** An operation run while one task is in progress is what the app saw done for it. */
  private attributeToTask(threadId: string, toolCallId: string): void {
    const active = this.plans?.activeTask(threadId) ?? null;
    if (active !== null) this.update(toolCallId, { planId: active.planId, planTask: active.task });
  }

  private invokePlan(tool: PlanTool, params: InvokeParams, row: ToolCallDTO, parseError: string | null, raw: unknown, finish: Finish): InvokeResult {
    if (parseError !== null) return finish('failed', 'INVALID_ARGUMENTS', `Invalid arguments: ${parseError}.`, true);
    const input = tool.inputSchema.safeParse(raw);
    if (!input.success) return finish('failed', 'INVALID_ARGUMENTS', invalidArguments(input.error, tool.description), true);
    const current = transcriptScope(this.scopeOfCall(params));
    const result = persisting(() =>
      tool.run(
        this.plans!,
        {
          threadId: params.threadId,
          runId: params.runId,
          toolCallId: row.id,
          textOffset: row.textOffset ?? null,
          scope: current,
          // What the request held, not only what is granted now: a text may repeat any of it.
          written: {
            ...current,
            folderIds: [...(params.access?.folderIds ?? current.folderIds)],
            toolGroups: [...(params.access?.toolGroups ?? current.toolGroups ?? [])],
            ...(params.access?.projectIds === undefined ? {} : { projectIds: [...params.access.projectIds] }),
          },
        },
        input.data,
      ),
    );
    const outcome = finish(result.ok ? 'succeeded' : 'failed', result.ok ? null : 'INVALID_ARGUMENTS', result.text, !result.ok, {
      ...(result.access === undefined ? {} : { access: result.access }),
      replayable: tool.read && result.ok,
    });
    for (const plan of result.changed ?? []) this.bus.emit('plan.updated', { threadId: params.threadId, plan });
    return outcome;
  }

  async invoke(params: InvokeParams): Promise<InvokeResult> {
    const name = fromWireToolName(params.call.name);
    const tool = this.tools.get(name);
    const { raw, error: parseError } = this.parse(params.call.arguments);
    const row =
      params.toolCallId === undefined
        ? persisting(() => this.createRow(params, 'running'))
        : persisting(() => this.toolCalls.update(params.toolCallId!, { status: 'running' }));
    this.publish(row);
    const touched: { folderId?: string; writes?: boolean; everywhere?: boolean } = {};
    // Every folder that could be reached while the call was handled.
    const reachable = new Set<string>(tool === undefined ? [] : this.scopeOfCall(params).folders.map((folder) => folder.id));
    const annotate = params.annotate;
    const finish = this.finisher(
      row.id,
      name,
      () => touched.folderId,
      params.onRecord,
      annotate === undefined
        ? undefined
        : (status, code, message) =>
            annotate({
              callKey: this.callKey(params.call),
              fingerprint: this.hash.sha256Hex(`${status}\n${code ?? ''}\n${message}`),
              mutated: status === 'succeeded' && touched.writes === true,
            }),
      tool === undefined
        ? undefined
        : () => ({
            folderIds: [...reachable],
            everywhere: touched.everywhere === true,
            read: tool.idempotent && touched.writes !== true,
          }),
    );

    // Plans touch only the app's own state: no folder, no permission to ask.
    const planTool = this.plans === null ? undefined : PLAN_TOOL_LIST.find((candidate) => candidate.name === name);
    const known = tool !== undefined || planTool !== undefined || (name === ARTIFACT_TOOL && this.artifacts !== null);
    if (known && params.offered !== undefined) {
      if (!params.offered.names.includes(name)) {
        return tool !== undefined && params.offered.scope.folders.length === 0
          ? finish('denied', 'ACCESS_NOT_GRANTED', 'No folder was granted when this call was requested.', true)
          : finish('denied', 'TOOL_DISABLED', 'This tool was not offered in the request that called it.', true);
      }
      if (this.moved(params)) return finish('failed', 'OPERATION_CHANGED', MOVED_TEXT, true);
    }
    if (planTool !== undefined) {
      return this.scopeOfCall(params).policy.planning
        ? this.invokePlan(planTool, params, row, parseError, raw, finish)
        : finish('denied', 'TOOL_DISABLED', 'This tool is disabled for the current agent.', true);
    }
    this.attributeToTask(params.threadId, row.id);
    if (name === ARTIFACT_TOOL && this.artifacts !== null) {
      const input = parseError === null ? artifactToolInputSchema.safeParse(raw) : null;
      if (input === null || !input.success) {
        return finish('failed', 'INVALID_ARGUMENTS', 'Invalid arguments: send title, kind (document, code or data) and content.', true);
      }
      if (this.artifacts.save(params.threadId, input.data) === null) {
        return finish('failed', 'TOOL_FAILED', 'Nothing was saved: this conversation no longer exists.', true);
      }
      return finish('succeeded', null, `Saved "${input.data.title}" to the artifacts library.`, false);
    }
    if (tool === undefined) {
      return finish('failed', 'UNKNOWN_TOOL', `Unknown tool "${name.slice(0, 64)}".`, true);
    }
    if (parseError !== null) {
      return finish('failed', 'INVALID_ARGUMENTS', `Invalid arguments: ${parseError}.`, true);
    }
    if (params.signal.aborted) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
    }
    // App tools may be offered with no folder at all: these may not be.
    if (this.scopeOfCall(params).folders.length === 0) {
      return finish('denied', 'ACCESS_NOT_GRANTED', 'No folder is granted to this conversation.', true);
    }
    // Authorization flow (ADR-052/055, SEGURIDAD §6). Every `await` below can outlive the state that
    // was read before it, so nothing read before an await is trusted after it:
    //   1. prepare + policy        -> `prepareStable` re-reads the scope after every prepare
    //   2. ask the user (if needed)
    //   3. prepare again           -> same, then digest comparison
    //   4. early revalidation      -> no side effects yet (cheap exit before the checkpoint)
    //   5. checkpoint capture      -> the only await between 4 and the commit
    //   6. COMMIT (synchronous)    -> revalidate against the state in force right now, spend the
    //                                 approval, activate the reusable rule, write the journal intent
    //                                 and start `tool.execute`
    const contextFor = (current: ToolScope) => ({
      runId: params.runId,
      threadId: params.threadId,
      projectId: current.projectId,
      agentId: current.agentId,
      folders: current.folders,
      signal: params.signal,
    });

    let stable: StablePrepare;
    try {
      stable = await this.prepareStable(tool, raw, params, contextFor);
    } catch (error) {
      return this.failFromError(error, finish, 'prepare');
    }
    if (stable.kind === 'disabled') {
      return finish('denied', 'TOOL_DISABLED', 'This tool is disabled for the current agent.', true);
    }
    if (stable.kind === 'moved') {
      return finish('failed', 'OPERATION_CHANGED', MOVED_TEXT, true);
    }
    if (stable.kind === 'unstable') {
      return finish('failed', 'OPERATION_CHANGED', 'The permissions changed repeatedly while the operation was prepared; nothing was executed.', true);
    }
    const { scope } = stable;
    for (const folder of scope.folders) reachable.add(folder.id);
    // A command is not confined to its folder: what it prints may come from any of them.
    touched.everywhere = tool.trustLevel === 'N2';
    const { prepared } = stable;
    if (prepared.classification.folderId !== null) touched.folderId = prepared.classification.folderId;
    touched.writes = prepared.classification.needsWrite;
    // What cannot be shown to the user cannot be approved, stored or run.
    if (!operationViewSchema.safeParse(prepared.view).success) {
      return finish('failed', 'INVALID_ARGUMENTS', 'The operation is too large to be shown for approval; nothing was executed. Split it into smaller steps.', true);
    }
    const digest = operationDigest(this.hash, tool, prepared.canonical);
    this.update(row.id, { view: prepared.view, operationDigest: digest });

    const decision = this.decide(params, scope, prepared.classification);
    if (decision.kind === 'deny') {
      this.update(row.id, { authorizedBy: `deny:${decision.code}` });
      return finish('denied', decision.code, `Denied: ${decision.reason}.`, true, { view: prepared.view });
    }
    this.update(row.id, { authorizedBy: decision.via });

    const applied = this.alreadyApplied(params, tool, prepared);
    if (applied === 'all') {
      return finish('succeeded', null, 'No change: this edit was already applied and the file still contains it, so it was not applied a second time.', false, { view: prepared.view });
    }
    if (applied !== null) {
      return finish('failed', 'INVALID_ARGUMENTS', `Nothing was changed: ${applied} of these changes was already applied and the file still contains it. Send only the others.`, true, { view: prepared.view });
    }
    // Not a permission: the model is told once that the same command may already have happened.
    if (this.interruptedBefore(params, tool, prepared)) {
      return finish('failed', 'RESULT_UNCERTAIN', 'This exact command was interrupted before and its result is unknown, so it was not run yet. Check the current state first; calling it again will run it.', true, { view: prepared.view });
    }

    let approvalId: string | null = null;
    let grantedApproval: ApprovalDTO | null = null;
    if (decision.kind === 'ask') {
      const rule = scope.projectId === null ? null : decision.rule;
      const outcome = await this.askUser({ params, tool, prepared, digest, rule, projectId: scope.projectId, toolCallId: row.id });
      if (outcome.kind !== 'allowed') {
        const messages: Record<typeof outcome.kind, [ToolCallDTO['status'], ToolErrorCode, string]> = {
          denied: ['denied', 'USER_DENIED', 'The user denied this operation.'],
          expired: ['denied', 'APPROVAL_EXPIRED', 'The approval request expired without an answer.'],
          cancelled: ['cancelled', 'CANCELLED', 'The run was cancelled while waiting for approval.'],
        };
        const [status, code, message] = messages[outcome.kind];
        return finish(status, code, message, true);
      }
      approvalId = outcome.approval.id;
      grantedApproval = outcome.approval;
      this.update(row.id, { authorizedBy: `user:${outcome.approval.decision ?? 'allow_once'}` });
    }

    // The world may have changed while the user decided: prepare again (against the scope in
    // force after that wait), compare the digest, then revalidate. Any difference stops the operation.
    let again: StablePrepare;
    try {
      again = await this.prepareStable(tool, raw, params, contextFor);
    } catch (error) {
      return this.failFromError(error, finish, 'prepare');
    }
    if (again.kind !== 'ok') {
      if (approvalId !== null) this.approvals.consume(approvalId);
      if (again.kind === 'moved') return finish('failed', 'OPERATION_CHANGED', MOVED_TEXT, true);
      return again.kind === 'disabled'
        ? finish('denied', 'TOOL_DISABLED', 'This tool was disabled for the agent before it could run; nothing was executed.', true)
        : finish('failed', 'OPERATION_CHANGED', 'The permissions changed repeatedly while the operation was prepared; nothing was executed.', true);
    }
    if (operationDigest(this.hash, tool, again.prepared.canonical) !== digest) {
      if (approvalId !== null) this.approvals.consume(approvalId);
      return finish('failed', 'OPERATION_CHANGED', 'The target changed after it was prepared; nothing was executed.', true);
    }
    if (grantedApproval !== null && grantedApproval.projectId !== again.scope.projectId) {
      this.approvals.consume(grantedApproval.id);
      return finish('failed', 'OPERATION_CHANGED', 'The project of this conversation changed while the request waited; nothing was executed.', true);
    }
    const early = this.revalidate({ params, tool, basis: again.basis, prepared: again.prepared, approvalId, commit: false, finish });
    if (early !== null) {
      return early;
    }

    return this.execute({
      params,
      tool,
      prepared: again.prepared,
      digest,
      scope: again.scope,
      basis: again.basis,
      rowId: row.id,
      approvalId,
      grantedApproval,
      finish,
    });
  }

  /** The last time this exact command ran, it was cut short and nobody has settled what happened. */
  private interruptedBefore(params: InvokeParams, tool: ToolDefinition, prepared: PreparedOperation): boolean {
    if (tool.trustLevel !== 'N2' || !prepared.classification.needsWrite) return false;
    const keyOf = (canonical: { [name: string]: JsonValue }): string =>
      JSON.stringify([canonical['shell'], canonical['command'], canonical['cwd']]);
    const key = keyOf(prepared.canonical as { [name: string]: JsonValue });
    const last = this.journal
      .priorOperations(params.threadId, params.runId, tool.name)
      .filter((prior) => prior.canonicalJson !== null && keyOf(JSON.parse(prior.canonicalJson) as { [name: string]: JsonValue }) === key)
      .at(-1);
    if (last === undefined || last.resolution !== null || (last.outcome !== null && last.outcome !== 'unknown')) return false;
    const mark = `${params.threadId}|${key}`;
    if (this.warned.has(mark)) return false;
    this.warned.add(mark);
    return true;
  }

  /** The same edit already succeeded and its text is still there: applying it again would double it. */
  private alreadyApplied(params: InvokeParams, tool: ToolDefinition, prepared: PreparedOperation): 'all' | number | null {
    if (prepared.classification.effectPresent !== true) return null;
    // An operation of several changes names each one, so it can be matched change by change.
    const listOf = (canonical: { readonly [name: string]: JsonValue }, key: string): JsonValue[] => {
      const list = canonical[key];
      return Array.isArray(list) ? list : [canonical['intentSha256'] ?? null];
    };
    const { path } = prepared.canonical;
    const done = new Set(
      this.journal.priorOperations(params.threadId, params.runId, tool.name).flatMap((prior) => {
        if (prior.outcome !== 'succeeded' || prior.canonicalJson === null) return [];
        const before = JSON.parse(prior.canonicalJson) as { [name: string]: JsonValue };
        return before['path'] === path ? listOf(before, 'intents') : [];
      }),
    );
    const repeated = listOf(prepared.canonical, 'presentIntents').filter((intent) => done.has(intent)).length;
    if (repeated === 0) return null;
    return repeated === listOf(prepared.canonical, 'intents').length ? 'all' : repeated;
  }

  private hiddenFiles(scope: ToolScope): (relativePath: string) => boolean {
    const { deny } = effectivePermissions(scope.permissions ?? {}).rules;
    return (relativePath) => deny.length > 0 && restricting(deny, { access: 'read', subject: relativePath, parts: null } as OperationClassification) !== null;
  }

  /**
   * Whether the operations of a run are settled: nothing still recorded as in progress, and no
   * uncertain outcome the user has not resolved.
   */
  runState(threadId: string, runId: string): { open: boolean; uncertain: boolean } {
    const open = this.toolCalls
      .listByThread(threadId)
      .some((call) => call.runId === runId && ['planned', 'pending_approval', 'running'].includes(call.status));
    const uncertain = this.journal
      .list({ threadId, uncertainOnly: true, limit: Number.MAX_SAFE_INTEGER })
      .some((entry) => entry.runId === runId);
    return { open, uncertain };
  }

  /**
   * Prepares the operation against a scope and proves the scope did not change while `prepare` was
   * awaited; if it did, it prepares again (bounded). The returned scope is the one the prepared
   * operation is based on, and it was read synchronously right after the last await.
   */
  private async prepareStable(
    tool: ToolDefinition,
    raw: unknown,
    params: InvokeParams,
    contextFor: (scope: ToolScope) => Parameters<ToolDefinition['prepare']>[1],
  ): Promise<StablePrepare> {
    for (let attempt = 0; attempt < MAX_PREPARE_ATTEMPTS; attempt += 1) {
      if (this.moved(params)) {
        return { kind: 'moved' };
      }
      // Compared as it is in force; used as far as the request that asked may use it.
      const basis = scopeFingerprint(this.scopes.resolve(params.threadId));
      const scope = this.scopeOfCall(params);
      if (!scope.policy[tool.group]) {
        return { kind: 'disabled' };
      }
      const prepared = await tool.prepare(raw, contextFor(scope));
      if (scopeFingerprint(this.scopes.resolve(params.threadId)) === basis) {
        return { kind: 'ok', scope, basis, prepared };
      }
    }
    return { kind: 'unstable' };
  }

  /**
   * Synchronous revalidation of everything that can be revoked from outside: the agent's tool
   * policy, the granted folders, the project, and the permission rules. With `commit` it also
   * spends the approval. It is called twice: early (no side effects yet) and at the commit point.
   */
  private revalidate(input: {
    params: InvokeParams;
    tool: ToolDefinition;
    basis: string;
    prepared: PreparedOperation;
    approvalId: string | null;
    commit: boolean;
    finish: Finish;
    checkpointId?: string | null;
  }): InvokeResult | null {
    const { params, tool, basis, prepared, approvalId, finish } = input;
    const extra = input.checkpointId === undefined ? {} : { checkpointId: input.checkpointId };
    const spend = (): void => {
      if (approvalId !== null) this.approvals.consume(approvalId);
    };
    if (params.signal.aborted) {
      spend();
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true, extra);
    }
    const current = this.scopeOfCall(params);
    if (!current.policy[tool.group]) {
      spend();
      return finish('denied', 'TOOL_DISABLED', 'This tool was disabled for the agent before it could run; nothing was executed.', true, extra);
    }
    if (scopeFingerprint(this.scopes.resolve(params.threadId)) !== basis) {
      spend();
      return finish('failed', 'OPERATION_CHANGED', 'The folders or permissions changed after the operation was prepared; nothing was executed.', true, extra);
    }
    const check = this.decide(params, current, prepared.classification);
    if (check.kind === 'deny') {
      spend();
      return finish('denied', check.code, `Denied: ${check.reason}.`, true, extra);
    }
    if (approvalId === null && check.kind !== 'allow') {
      return finish('denied', 'POLICY_DENIED', 'The permission rule that covered this operation no longer applies.', true, extra);
    }
    if (input.commit && approvalId !== null && !this.approvals.consume(approvalId)) {
      return finish('denied', 'APPROVAL_MISMATCH', 'The approval was already used or is no longer valid.', true, extra);
    }
    return null;
  }

  private async execute(input: {
    params: InvokeParams;
    tool: ToolDefinition;
    prepared: PreparedOperation;
    digest: string;
    scope: ToolScope;
    /** The scope in force the operation was prepared against. */
    basis: string;
    rowId: string;
    approvalId: string | null;
    grantedApproval: ApprovalDTO | null;
    finish: Finish;
  }): Promise<InvokeResult> {
    const { params, tool, prepared, digest, scope, basis, rowId, finish } = input;
    const classification: OperationClassification = prepared.classification;
    let checkpointId: string | null = null;
    const folder = scope.folders.find((candidate) => candidate.id === classification.folderId);
    if (classification.checkpoint.mode !== 'none' && (folder === undefined || this.checkpoints === null)) {
      // A write whose undo cannot be guaranteed never runs silently.
      return finish('failed', 'TOOL_FAILED', 'Checkpoints are unavailable, so the operation was not executed.', true);
    }
    if (classification.checkpoint.mode !== 'none' && folder !== undefined && this.checkpoints !== null) {
      let failure: unknown = null;
      let incomplete = false;
      try {
        const capture = await this.checkpoints.capture({
          folder,
          mode: classification.checkpoint.mode === 'files'
            ? { kind: 'files', files: classification.checkpoint.files }
            : { kind: 'folder' },
          reason: tool.name,
          projectId: scope.projectId,
          threadId: params.threadId,
          runId: params.runId,
          signal: params.signal,
        });
        checkpointId = capture.id;
        incomplete = !capture.complete && classification.checkpoint.mode === 'files';
      } catch (error) {
        failure = error;
      }
      if (incomplete) {
        // The exact files this operation changes could not all be recorded: it cannot be undone.
        return finish('failed', 'TOOL_FAILED', 'The restore point could not record every file this operation changes, so it was not executed.', true);
      }
      if (failure !== null) {
        if (isAbortError(failure) || params.signal.aborted) {
          return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
        }
        this.logger.log('error', 'checkpoint failed', { toolCallId: rowId });
        // A write whose undo cannot be guaranteed does not run silently.
        return finish('failed', 'TOOL_FAILED', 'A checkpoint could not be created, so the operation was not executed.', true);
      }
    }
    // COMMIT. Synchronous from here to the call of `tool.execute`: the state is read again, the
    // approval is spent and the reusable rule is activated against what is in force right now.
    // Core Host state (rules, grants, agent policy) lives in one process with a synchronous
    // SQLite driver, so nothing of it can change inside this block. It does not cover the file
    // system, which other programs can change at any time (TOCTOU, SEGURIDAD §15).
    const denied = this.revalidate({ params, tool, basis, prepared, approvalId: input.approvalId, commit: true, finish, checkpointId });
    if (denied !== null) {
      return denied;
    }
    if (input.grantedApproval !== null) {
      this.activateRule(input.grantedApproval);
    }
    params.onExecute?.({
      folderIds: tool.trustLevel === 'N2' || classification.folderId === null ? scope.folders.map((item) => item.id) : [classification.folderId],
      toolGroups: [tool.group],
    });
    persisting(() => this.journal.appendIntent({
      runId: params.runId,
      toolCallId: rowId,
      toolName: tool.name,
      summary: `${prepared.view.title}: ${prepared.view.target}`.slice(0, 500),
      operationDigest: digest,
      idempotent: tool.idempotent,
      trustLevel: tool.trustLevel,
      checkpointId,
      canonicalJson: canonicalJson(prepared.canonical),
    }));
    this.update(rowId, { status: 'running', checkpointId, approvalId: input.approvalId });

    let output: Awaited<ReturnType<ToolDefinition['execute']>>;
    try {
      output = await tool.execute(prepared, {
        runId: params.runId,
        threadId: params.threadId,
        projectId: scope.projectId,
        agentId: scope.agentId,
        folders: scope.folders,
        signal: params.signal,
        checkpointId,
        hidden: this.hiddenFiles(scope),
      });
    } catch (error) {
      return this.afterExecutionError(error, { params, tool, prepared, scope, rowId, finish });
    }
    if (checkpointId !== null && output.effectHash !== undefined && classification.checkpoint.mode === 'files') {
      const target = classification.checkpoint.files[0];
      if (target !== undefined) {
        await this.checkpoints?.recordAfter(checkpointId, target, output.effectHash).catch(() => undefined);
      }
    }
    if (params.signal.aborted && tool.trustLevel === 'N2') {
      return finish('cancelled', 'CANCELLED', `The run was cancelled; the command was stopped. Partial output:\n${output.text}`, true, { journal: 'failed' });
    }
    const failed = output.isError === true;
    const code = output.timedOut === true ? 'TIMEOUT' : 'TOOL_FAILED';
    return finish(failed ? 'failed' : 'succeeded', failed ? code : null, output.text, failed, { journal: failed ? 'failed' : 'succeeded' });
  }

  private async afterExecutionError(
    error: unknown,
    input: {
      params: InvokeParams;
      tool: ToolDefinition;
      prepared: PreparedOperation;
      scope: ToolScope;
      rowId: string;
      finish: Finish;
    },
  ): Promise<InvokeResult> {
    const { tool, prepared, scope, rowId, finish } = input;
    const cancelled = input.params.signal.aborted || isAbortError(error) || (error instanceof DomainError && error.code === 'CANCELLED');
    // N1 operations can often be settled by looking at the real state;
    // N2 operations are never guessed (SEGURIDAD §10).
    let settled: 'succeeded' | 'failed' | 'unknown' = 'unknown';
    if (tool.trustLevel === 'N1' && tool.reconcile !== undefined) {
      try {
        settled = await tool.reconcile(prepared.canonical, scope.folders);
      } catch {
        settled = 'unknown';
      }
    } else if (tool.trustLevel === 'N2' && cancelled) {
      settled = 'failed';
    }
    const journal = settled;
    if (settled === 'succeeded') {
      return finish('succeeded', null, 'The operation completed.', false, { journal });
    }
    if (cancelled) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true, { journal });
    }
    if (settled === 'unknown') {
      this.logger.log('warn', 'tool outcome uncertain', { toolCallId: rowId, tool: tool.name });
      return finish('unknown', 'RESULT_UNCERTAIN', 'The operation was interrupted and its result is uncertain. Do not assume it happened: check the current state before doing it again.', true, { journal });
    }
    return this.failFromError(error, (status, code, message, isError) => finish(status, code, message, isError, { journal }), 'execute');
  }

  private failFromError(
    error: unknown,
    finish: Finish,
    phase: 'prepare' | 'execute',
  ): InvokeResult {
    if (error instanceof DomainError) {
      switch (error.code) {
        case 'VALIDATION':
          return finish('failed', 'INVALID_ARGUMENTS', `Invalid arguments: ${error.message}`, true);
        case 'PERMISSION_DENIED':
          return finish('denied', 'PATH_DENIED', `Denied: ${error.message}`, true);
        case 'CANCELLED':
          return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
        case 'TIMEOUT':
          return finish('failed', 'TIMEOUT', error.message, true);
        default:
          break;
      }
    }
    if (isAbortError(error)) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
    }
    // Schema validation failures (Zod) are about what the model sent, not app faults.
    if (error instanceof Error && error.name === 'ZodError') {
      const issues = (error as Error & { issues?: readonly { path: readonly (string | number)[]; message: string }[] }).issues ?? [];
      const detail = issues.slice(0, 5).map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ');
      return finish('failed', 'INVALID_ARGUMENTS', `Invalid arguments: ${detail}`, true);
    }
    this.logger.log('error', 'tool failed unexpectedly', { phase });
    return finish('failed', 'TOOL_FAILED', 'The tool failed.', true);
  }

  // --------------------------------------------------------------- approvals

  private async askUser(input: {
    params: InvokeParams;
    tool: ToolDefinition;
    prepared: PreparedOperation;
    digest: string;
    projectId: string | null;
    rule: string | null;
    toolCallId: string;
  }): Promise<{ kind: 'allowed'; approval: ApprovalDTO } | { kind: 'denied' | 'expired' | 'cancelled' }> {
    const { params, tool, prepared } = input;
    const now = this.clock.now();
    const approval = persisting(() => this.approvals.create({
      runId: params.runId,
      threadId: params.threadId,
      projectId: input.projectId,
      toolCallId: input.toolCallId,
      toolName: tool.name,
      toolVersion: tool.version,
      trustLevel: tool.trustLevel,
      effects: [...tool.effects],
      view: prepared.view,
      operationDigest: input.digest,
      dataLeavesDevice: prepared.classification.dataLeavesDevice,
      rule: input.rule,
      expiresAt: now + this.ttlMs,
    }));
    this.update(input.toolCallId, { status: 'pending_approval', approvalId: approval.id });
    if (prepared.fullPreview !== undefined) this.fullChanges.set(approval.id, prepared.fullPreview);
    this.bus.emit('approval.requested', approval);

    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const settle = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
        }
        params.signal.removeEventListener('abort', onAbort);
        this.waiters.delete(approval.id);
        this.fullChanges.delete(approval.id);
        resolve();
      };
      const onAbort = (): void => {
        // A listener that throws would take the process down: on closing, the store is gone.
        try {
          this.approvals.cancel(approval.id);
        } catch {
          // The next start cancels the approvals left pending.
        }
        settle();
      };
      timer = setTimeout(() => {
        this.approvals.expire(approval.id);
        settle();
      }, Math.max(0, Date.parse(approval.expiresAt) - this.clock.now()));
      if (params.signal.aborted) {
        onAbort();
        return;
      }
      params.signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.set(approval.id, { settle });
    });

    const final = this.approvals.get(approval.id);
    if (final !== null) {
      this.bus.emit('approval.resolved', {
        approvalId: final.id,
        runId: final.runId,
        threadId: final.threadId,
        status: final.status,
        decision: final.decision,
      });
    }
    if (final === null || final.status === 'cancelled') {
      return { kind: 'cancelled' };
    }
    if (final.status === 'expired') {
      return { kind: 'expired' };
    }
    if (final.status === 'allowed' && final.decision !== null && final.decision !== 'deny' && final.operationDigest === input.digest) {
      return { kind: 'allowed', approval: final };
    }
    return { kind: 'denied' };
  }

  /**
   * The user's answer. The renderer sends only the approval id and the choice;
   * a rule, if any, is derived here from the approved operation.
   */
  decideApproval(approvalId: string, decision: ApprovalDecision): ApprovalDTO {
    const approval = this.approvals.get(approvalId);
    if (approval === null) {
      throw new DomainError('VALIDATION', 'approval not found');
    }
    if (approval.status !== 'pending') {
      throw new DomainError('INVALID_REQUEST', 'the approval is no longer pending');
    }
    const wantsRule = decision === 'allow_session' || decision === 'allow_always';
    if (wantsRule && (approval.rule === null || approval.projectId === null)) {
      throw new DomainError('INVALID_REQUEST', 'this operation can only be allowed once');
    }
    if (!this.approvals.decide(approvalId, decision)) {
      throw new DomainError('INVALID_REQUEST', 'the approval is no longer pending');
    }
    // The rule is NOT created here: a decision is only an intent until the operation has been
    // revalidated against the policy in force. `invoke` activates it at the point of commitment.
    this.waiters.get(approvalId)?.settle();
    const updated = this.approvals.get(approvalId);
    if (updated === null) {
      throw new DomainError('INTERNAL', 'approval vanished');
    }
    return updated;
  }

  private activateRule(approval: ApprovalDTO): void {
    const { decision, rule, projectId } = approval;
    if ((decision !== 'allow_session' && decision !== 'allow_always') || rule === null || projectId === null) {
      return;
    }
    try {
      if (decision === 'allow_always') {
        this.ruleStore.addAllow(projectId, rule);
      } else {
        this.sessionRules.add(approval.threadId, projectId, rule);
      }
    } catch (error) {
      // Failing to remember a rule must never run the operation again unattended: the
      // current execution was approved on its own, the rule is simply not created.
      this.logger.log('error', 'permission rule could not be saved', { approvalId: approval.id, reason: error instanceof Error ? error.name : 'unknown' });
      return;
    }
    // Listeners (the rules list) reload on this event; the rule exists only from this point.
    this.bus.emit('approval.resolved', {
      approvalId: approval.id,
      runId: approval.runId,
      threadId: approval.threadId,
      status: approval.status,
      decision: approval.decision,
    });
  }

  // ------------------------------------------------------------------ helpers

  private update(id: string, update: Parameters<ToolCallStorePort['update']>[1]): void {
    try {
      this.publish(this.toolCalls.update(id, update));
    } catch (error) {
      // The audit row must not take the run down, but the failure is visible in the log.
      this.logger.log('error', 'tool call update failed', { toolCallId: id, reason: error instanceof Error ? error.name : 'unknown' });
    }
  }

  private publish(dto: ToolCallDTO): void {
    this.bus.emit('tool.call', dto);
  }

  /**
   * A run that ended leaves no decision open. Calls recorded as planned or running are left for
   * reconciliation, which knows what they did.
   */
  settleRun(threadId: string, runId: string): void {
    const at = this.clock.now();
    for (const call of this.toolCalls.listByThread(threadId)) {
      if (call.runId !== runId || call.status !== 'pending_approval') continue;
      if (call.approvalId !== null) this.approvals.cancel(call.approvalId);
      this.update(call.id, { status: 'cancelled', errorCode: 'CANCELLED', endedAt: at });
    }
  }

  /** Releases waiting approvals (shutdown): they are cancelled in the store. */
  /** Whether re-executing this run from its history could repeat something that already happened. */
  hasSideEffects(runId: string): boolean {
    return this.journal.hasSideEffects(runId);
  }

  dispose(): void {
    for (const [approvalId, waiter] of [...this.waiters]) {
      this.approvals.cancel(approvalId);
      waiter.settle();
    }
  }
}
