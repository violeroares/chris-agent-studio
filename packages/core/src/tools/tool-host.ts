import {
  DomainError,
  fromWireToolName,
  isAbortError,
  toWireToolName,
  toolJsonSchema,
  type ApprovalDTO,
  type ApprovalDecision,
  type ModelToolSpec,
  type OperationClassification,
  type PreparedOperation,
  type ToolCallDTO,
  type ToolDefinition,
  type ToolErrorCode,
  type ToolInfo,
} from '@cas/protocol';
import type { StudioEventBus } from '../event-bus';
import { evaluatePolicy } from '../policy/policy-engine';
import { NULL_LOGGER, SYSTEM_CLOCK, type ClockPort, type LoggerPort } from '../ports';
import { canonicalJson, operationDigest, summarizeArguments, type HashPort } from './canonical';
import { PermissionRules } from './permission-rules';
import type {
  ApprovalStorePort,
  CheckpointPort,
  JournalStorePort,
  RuleStorePort,
  ToolCallStorePort,
  ToolScope,
  ToolScopePort,
} from './ports';
import { buildToolsPreamble, frameToolResult, newBoundaryToken } from './result-framing';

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
}

export interface InvokeParams {
  readonly runId: string;
  readonly threadId: string;
  /** The call as the model produced it. */
  readonly call: { readonly id: string; readonly name: string; readonly arguments: string };
  readonly signal: AbortSignal;
}

/** What goes back to the model. */
export interface InvokeResult {
  readonly text: string;
  readonly isError: boolean;
}

export interface OfferedTools {
  readonly specs: ModelToolSpec[];
  readonly preamble: string;
  /** Rough token weight of the specs (JSON length / 4). */
  readonly specTokens: number;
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
  private readonly waiters = new Map<string, Waiter>();
  readonly rules: PermissionRules;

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
    this.rules = new PermissionRules(options.ruleStore, this.clock);
  }

  list(): ToolInfo[] {
    return [...this.tools.values()].map(toInfo);
  }

  /** Fresh scope of a thread (grants and agent policy are never cached). */
  scopeFor(threadId: string): ToolScope {
    return this.scopes.resolve(threadId);
  }

  /** The specs and system preamble for a thread, from its current scope. */
  offer(scope: ToolScope): OfferedTools | null {
    if (scope.folders.length === 0) {
      return null;
    }
    const specs = [...this.tools.values()]
      .filter((tool) => scope.policy[tool.group])
      .map<ModelToolSpec>((tool) => ({
        name: toWireToolName(tool.name),
        description: tool.description,
        inputSchema: toolJsonSchema(tool.inputSchema),
      }));
    if (specs.length === 0) {
      return null;
    }
    return {
      specs,
      preamble: buildToolsPreamble(scope.folders),
      specTokens: Math.ceil(JSON.stringify(specs).length / 4),
    };
  }

  // ------------------------------------------------------------------ invoke

  async invoke(params: InvokeParams): Promise<InvokeResult> {
    const name = fromWireToolName(params.call.name);
    const tool = this.tools.get(name);
    const effects = tool === undefined ? [] : [...tool.effects];
    let raw: unknown = null;
    let parseError: string | null = null;
    if (params.call.arguments.length > MAX_ARGUMENT_BYTES) {
      parseError = 'arguments are too large';
    } else {
      try {
        raw = params.call.arguments.trim() === '' ? {} : JSON.parse(params.call.arguments);
      } catch {
        parseError = 'arguments are not valid JSON';
      }
      if (parseError === null && (raw === null || typeof raw !== 'object' || Array.isArray(raw))) {
        parseError = 'arguments must be a JSON object';
      }
    }
    const row = this.toolCalls.create({
      runId: params.runId,
      threadId: params.threadId,
      providerCallId: params.call.id,
      toolName: tool?.name ?? name.slice(0, 64),
      toolVersion: tool?.version ?? '0',
      trustLevel: tool?.trustLevel ?? 'N1',
      effects,
      status: 'running',
      inputSummary: parseError === null ? summarizeArguments(this.hash, raw) : '<unparsed>',
    });
    this.publish(row);
    const token = newBoundaryToken();
    const finish = (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string, isError: boolean, extra: { view?: ToolCallDTO['view']; checkpointId?: string | null } = {}): InvokeResult => {
      const framed = frameToolResult(name, message, isError, token);
      const stored = message.length > STORED_RESULT_CHARS ? `${message.slice(0, STORED_RESULT_CHARS - 1)}…` : message;
      this.update(row.id, {
        status,
        errorCode: code,
        resultText: stored,
        resultTruncated: framed.truncated || message.length > STORED_RESULT_CHARS,
        endedAt: this.clock.now(),
        ...(extra.view !== undefined ? { view: extra.view } : {}),
        ...(extra.checkpointId !== undefined ? { checkpointId: extra.checkpointId } : {}),
      });
      return { text: framed.text, isError };
    };

    if (tool === undefined) {
      return finish('failed', 'UNKNOWN_TOOL', `Unknown tool "${name.slice(0, 64)}".`, true);
    }
    if (parseError !== null) {
      return finish('failed', 'INVALID_ARGUMENTS', `Invalid arguments: ${parseError}.`, true);
    }
    if (params.signal.aborted) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
    }
    const scope = this.scopes.resolve(params.threadId);
    if (!scope.policy[tool.group]) {
      return finish('denied', 'TOOL_DISABLED', 'This tool is disabled for the current agent.', true);
    }

    const contextFor = (current: ToolScope) => ({
      runId: params.runId,
      threadId: params.threadId,
      projectId: current.projectId,
      agentId: current.agentId,
      folders: current.folders,
      signal: params.signal,
    });

    let prepared: PreparedOperation;
    try {
      prepared = await tool.prepare(raw, contextFor(scope));
    } catch (error) {
      return this.failFromError(error, finish, 'prepare');
    }
    const digest = operationDigest(this.hash, tool, prepared.canonical);
    this.update(row.id, { view: prepared.view, operationDigest: digest });

    const decision = evaluatePolicy({
      classification: prepared.classification,
      folders: scope.folders,
      rules: this.rules.lookupFor(params.threadId, scope.projectId),
    });
    if (decision.kind === 'deny') {
      return finish('denied', decision.code, `Denied: ${decision.reason}.`, true, { view: prepared.view });
    }

    let approvalId: string | null = null;
    let grantedApproval: ApprovalDTO | null = null;
    if (decision.kind === 'ask') {
      const outcome = await this.askUser({ params, tool, prepared, digest, projectId: scope.projectId, toolCallId: row.id });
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
    }

    // The world may have changed while the user decided (or between prepare and
    // now): prepare again, compare the digest, re-read the grants, then spend
    // the approval. Any difference stops the operation (SEGURIDAD §6).
    const freshScope = this.scopes.resolve(params.threadId);
    // The agent's tool policy may have changed while the request waited: a previous or
    // pending approval never outranks the policy in force now. Nothing has run yet.
    if (!freshScope.policy[tool.group]) {
      if (approvalId !== null) this.approvals.consume(approvalId);
      return finish('denied', 'TOOL_DISABLED', 'This tool was disabled for the agent before it could run; nothing was executed.', true);
    }
    let fresh: PreparedOperation;
    try {
      fresh = await tool.prepare(raw, contextFor(freshScope));
    } catch (error) {
      return this.failFromError(error, finish, 'prepare');
    }
    if (operationDigest(this.hash, tool, fresh.canonical) !== digest) {
      return finish('failed', 'OPERATION_CHANGED', 'The target changed after it was prepared; nothing was executed.', true);
    }
    const recheck = evaluatePolicy({
      classification: fresh.classification,
      folders: freshScope.folders,
      rules: this.rules.lookupFor(params.threadId, freshScope.projectId),
    });
    if (recheck.kind === 'deny') {
      return finish('denied', recheck.code, `Denied: ${recheck.reason}.`, true);
    }
    if (approvalId !== null) {
      if (!this.approvals.consume(approvalId)) {
        return finish('denied', 'APPROVAL_MISMATCH', 'The approval was already used or is no longer valid.', true);
      }
    } else if (recheck.kind !== 'allow') {
      return finish('denied', 'POLICY_DENIED', 'The permission rule that covered this operation no longer applies.', true);
    }
    if (params.signal.aborted) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
    }
    // Point of commitment: everything was revalidated and the approval is spent. Only now does a
    // "session"/"always" choice become a reusable rule. There is no await between the last check
    // and the activation, so nothing can interleave; if the process dies earlier, no rule exists.
    if (grantedApproval !== null) {
      this.activateRule(grantedApproval);
    }

    return this.execute({ params, tool, prepared: fresh, digest, scope: freshScope, rowId: row.id, approvalId, token, finish });
  }

  private async execute(input: {
    params: InvokeParams;
    tool: ToolDefinition;
    prepared: PreparedOperation;
    digest: string;
    scope: ToolScope;
    rowId: string;
    approvalId: string | null;
    token: string;
    finish: (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string, isError: boolean, extra?: { view?: ToolCallDTO['view']; checkpointId?: string | null }) => InvokeResult;
  }): Promise<InvokeResult> {
    const { params, tool, prepared, digest, scope, rowId, finish } = input;
    const classification: OperationClassification = prepared.classification;
    let checkpointId: string | null = null;
    const folder = scope.folders.find((candidate) => candidate.id === classification.folderId);
    if (classification.checkpoint.mode !== 'none' && (folder === undefined || this.checkpoints === null)) {
      // A write whose undo cannot be guaranteed never runs silently.
      return finish('failed', 'TOOL_FAILED', 'Checkpoints are unavailable, so the operation was not executed.', true);
    }
    if (classification.checkpoint.mode !== 'none' && folder !== undefined && this.checkpoints !== null) {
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
        if (!capture.complete && classification.checkpoint.mode === 'files') {
          // The exact files this operation changes could not all be recorded: it cannot be undone.
          return finish('failed', 'TOOL_FAILED', 'The restore point could not record every file this operation changes, so it was not executed.', true);
        }
      } catch (error) {
        if (isAbortError(error) || params.signal.aborted) {
          return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
        }
        this.logger.log('error', 'checkpoint failed', { toolCallId: rowId });
        // A write whose undo cannot be guaranteed does not run silently.
        return finish('failed', 'TOOL_FAILED', 'A checkpoint could not be created, so the operation was not executed.', true);
      }
    }
    this.journal.appendIntent({
      runId: params.runId,
      toolCallId: rowId,
      toolName: tool.name,
      summary: `${prepared.view.title}: ${prepared.view.target}`.slice(0, 500),
      operationDigest: digest,
      idempotent: tool.idempotent,
      trustLevel: tool.trustLevel,
      checkpointId,
      canonicalJson: canonicalJson(prepared.canonical),
    });
    this.update(rowId, { status: 'running', checkpointId, approvalId: input.approvalId });

    try {
      const output = await tool.execute(prepared, {
        runId: params.runId,
        threadId: params.threadId,
        projectId: scope.projectId,
        agentId: scope.agentId,
        folders: scope.folders,
        signal: params.signal,
        checkpointId,
      });
      if (checkpointId !== null && output.effectHash !== undefined && classification.checkpoint.mode === 'files') {
        const target = classification.checkpoint.files[0];
        if (target !== undefined) {
          await this.checkpoints?.recordAfter(checkpointId, target, output.effectHash).catch(() => undefined);
        }
      }
      if (params.signal.aborted && tool.trustLevel === 'N2') {
        this.journal.appendOutcome(rowId, 'failed');
        return finish('cancelled', 'CANCELLED', `The run was cancelled; the command was stopped. Partial output:\n${output.text}`, true);
      }
      const failed = output.isError === true;
      this.journal.appendOutcome(rowId, failed ? 'failed' : 'succeeded');
      return finish(failed ? 'failed' : 'succeeded', failed ? 'TOOL_FAILED' : null, output.text, failed);
    } catch (error) {
      return this.afterExecutionError(error, { params, tool, prepared, scope, rowId, finish });
    }
  }

  private async afterExecutionError(
    error: unknown,
    input: {
      params: InvokeParams;
      tool: ToolDefinition;
      prepared: PreparedOperation;
      scope: ToolScope;
      rowId: string;
      finish: (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string, isError: boolean) => InvokeResult;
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
    this.journal.appendOutcome(rowId, settled);
    if (settled === 'succeeded') {
      return finish('succeeded', null, 'The operation completed.', false);
    }
    if (cancelled) {
      return finish('cancelled', 'CANCELLED', 'The run was cancelled.', true);
    }
    if (settled === 'unknown') {
      this.logger.log('warn', 'tool outcome uncertain', { toolCallId: rowId, tool: tool.name });
      return finish('unknown', 'RESULT_UNCERTAIN', 'The operation was interrupted and its result is uncertain. Do not assume it happened or repeat it; ask the user.', true);
    }
    return this.failFromError(error, finish, 'execute');
  }

  private failFromError(
    error: unknown,
    finish: (status: ToolCallDTO['status'], code: ToolErrorCode | null, message: string, isError: boolean) => InvokeResult,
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
    toolCallId: string;
  }): Promise<{ kind: 'allowed'; approval: ApprovalDTO } | { kind: 'denied' | 'expired' | 'cancelled' }> {
    const { params, tool, prepared } = input;
    const now = this.clock.now();
    const approval = this.approvals.create({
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
      // Sensitive operations can only be allowed once, whatever the tool says.
      // Enforced here, not in the UI: nothing reusable for sensitive operations or for commands that write.
      rulePattern:
        prepared.classification.sensitive || (prepared.classification.rule?.kind === 'command' && prepared.classification.needsWrite)
          ? null
          : prepared.classification.rule,
      expiresAt: now + this.ttlMs,
    });
    this.update(input.toolCallId, { status: 'pending_approval', approvalId: approval.id });
    this.bus.emit('approval.requested', approval);

    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const settle = (): void => {
        if (timer !== null) {
          clearTimeout(timer);
        }
        params.signal.removeEventListener('abort', onAbort);
        this.waiters.delete(approval.id);
        resolve();
      };
      const onAbort = (): void => {
        this.approvals.cancel(approval.id);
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
    if (wantsRule && (approval.rulePattern === null || approval.projectId === null)) {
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
    const { decision, rulePattern, projectId } = approval;
    if ((decision !== 'allow_session' && decision !== 'allow_always') || rulePattern === null || projectId === null) {
      return;
    }
    try {
      if (decision === 'allow_always') {
        this.rules.addAlways(projectId, rulePattern);
      } else {
        this.rules.addSession(approval.threadId, projectId, rulePattern);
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

  /** Releases waiting approvals (shutdown): they are cancelled in the store. */
  dispose(): void {
    for (const [approvalId, waiter] of [...this.waiters]) {
      this.approvals.cancel(approvalId);
      waiter.settle();
    }
  }
}
