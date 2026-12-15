import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  PathGuard,
  PathDeniedError,
  classifyCommand,
  removesCriticalPath,
  sha256Hex,
  type ResolvedPath,
} from '@cas/tools';
import {
  evaluatePolicy,
  operationDigest,
  canonicalJson,
  transcriptScope,
  type SessionRules,
  type ToolScope,
  type ToolScopePort,
  type ApprovalStorePort,
  type RuleStorePort,
  type JournalStorePort,
  type CheckpointPort,
  type ToolCallStorePort,
  type HashPort,
  type StudioEventBus,
  type LoggerPort,
  type ClockPort,
} from '@cas/core';
import type { GateAuthorizer, GateDecision, GateRunContext, GateToolCall } from '@cas/pi-engine';
import {
  type ApprovalDecision,
  type ApprovalDTO,
  type GrantedFolder,
  type JsonValue,
  type OperationClassification,
  type OperationView,
  type OperationWarning,
  type PermissionRuleDTO,
  type ToolCallStatus,
  type ToolEffect,
  type ToolErrorCode,
  type ToolCallDTO,
  type TranscriptAccess,
  type TrustLevel,
} from '@cas/protocol';
import { DomainError } from '@cas/protocol';

/**
 * CAS authorization for the Pi native tools (ADR-111 §5, §8) — the decision
 * layer of the permissions gate.
 *
 * This is the Core Host implementation of the `GateAuthorizer` port that
 * `@cas/pi-engine`'s inline extension calls for EVERY tool call. It reproduces
 * the decision half of the old `ToolHost` over the same CAS services:
 * classification (`PathGuard` + the command classifier), the `PolicyEngine`,
 * the approval round-trip (bound to `operationDigest`, TTL, one-shot, rules),
 * the operation journal and the restore point before a mutation. Execution
 * itself stays with Pi's `Operations` (the execution-safety layer); this module
 * only decides "may this run?" and records the audit trail.
 *
 * Nothing here trusts the model (it only sees name + arguments) or the renderer
 * (the approval decision arrives through `decide`, validated against the stored
 * approval and its digest).
 */

export const PI_APPROVAL_TTL_MS = 10 * 60 * 1000;

/** Per-tool audit metadata, mirroring the CAS tool definitions it replaces. */
interface ToolMeta {
  readonly version: string;
  readonly trustLevel: TrustLevel;
  readonly effects: readonly ToolEffect[];
  readonly idempotent: boolean;
}

const READ_META: ToolMeta = { version: '1.0.0', trustLevel: 'N1', effects: ['read_fs'], idempotent: true };
const WRITE_META: ToolMeta = { version: '1.0.0', trustLevel: 'N1', effects: ['write_fs'], idempotent: false };
const EXEC_META: ToolMeta = {
  version: '1.0.0',
  trustLevel: 'N2',
  effects: ['exec', 'write_fs', 'network'],
  idempotent: false,
};
/** The product tools (plan.*, artifact.save): the app's own state, as 0.0.9 recorded them. */
const PRODUCT_META: ToolMeta = { version: '0', trustLevel: 'N1', effects: [], idempotent: true };

/** The ledger's result text is capped like the DTO schema (`resultText.max(8_000)`). */
const RESULT_TEXT_MAX = 8_000;
function clipResultText(text: string): string {
  return text.length > RESULT_TEXT_MAX ? text.slice(0, RESULT_TEXT_MAX) : text;
}

const PATH_TOOLS: Readonly<Record<string, ToolMeta>> = {
  read: READ_META,
  ls: READ_META,
  find: READ_META,
  grep: READ_META,
  edit: WRITE_META,
  write: WRITE_META,
};

const COMMAND_TOOLS: Readonly<Record<string, ToolMeta>> = {
  bash: EXEC_META,
  powershell: EXEC_META,
};

/**
 * The CAS tool name each Pi native tool is recorded under (ledger, approvals,
 * journal and the UI's tool list keep the 0.0.9 names, which cross the
 * `toolNameSchema` `<namespace>.<tool>` contract). The mapping is stable: the
 * same operation digests to the same identity whatever engine runs it.
 */
const CAS_TOOL_NAMES: Readonly<Record<string, string>> = {
  read: 'fs.read_file',
  ls: 'fs.list',
  find: 'fs.find',
  grep: 'fs.search',
  edit: 'fs.edit',
  write: 'fs.write_file',
  bash: 'terminal.run',
  powershell: 'terminal.run',
};

/** Product tools that touch no folder; gated by the agent policy, not the path policy. */
const PLANNING_TOOLS = new Set(['plan.create', 'plan.update', 'plan.get', 'plan.list']);
const ARTIFACT_TOOL = 'artifact.save';

/** What a mapped call becomes: the audit + approval payload and the checkpoint plan. */
interface MappedCall {
  readonly classification: OperationClassification;
  readonly view: OperationView;
  readonly canonical: { readonly [key: string]: JsonValue };
  readonly digest: string;
  readonly meta: ToolMeta;
  /** The tool name as recorded (wire names with `__` are mapped back to dots). */
  readonly toolName: string;
}

/** A mapped call that the policy or the path guard refused before any approval. */
type MappingFailure = { readonly kind: 'deny'; readonly code: ToolErrorCode; readonly reason: string };

function view(partial: Partial<OperationView> & Pick<OperationView, 'title' | 'target'>): OperationView {
  return { cwd: null, lines: [], preview: null, warnings: [], ...partial };
}

function folderGrants(scope: ToolScope): readonly GrantedFolder[] {
  return scope.folders;
}

/**
 * Maps one Pi tool call to its CAS classification, view and digest. Pure of
 * stores: it only reads the folders in `scope` and resolves through `guard`.
 * Throws `PathDeniedError`/`DomainError`-like failures, which `authorize`
 * turns into deny decisions.
 */
export async function mapPiToolCall(
  call: GateToolCall,
  scope: ToolScope,
  guard: PathGuard,
  hash: HashPort,
): Promise<MappedCall | MappingFailure> {
  const toolName = call.toolName.includes('__') ? call.toolName.replace(/__/g, '.') : call.toolName;
  const input = call.input;

  // --- product tools (no folder): gated by policy elsewhere; allow shape here.
  if (PLANNING_TOOLS.has(toolName) || toolName === ARTIFACT_TOOL) {
    const meta: ToolMeta = PRODUCT_META;
    const canonical: { [key: string]: JsonValue } = { tool: toolName, input: input as JsonValue };
    return {
      classification: {
        folderId: null,
        folderRoot: null,
        access: 'edit',
        subject: toolName,
        parts: null,
        needsWrite: false,
        protected: false,
        critical: false,
        confined: false,
        checkpoint: { mode: 'none' },
        dataLeavesDevice: false,
      },
      view: view({ title: toolName, target: toolName }),
      canonical,
      digest: operationDigest(
        hash,
        { name: toolName, version: meta.version, trustLevel: meta.trustLevel },
        canonical,
      ),
      meta,
      toolName,
    };
  }

  // --- command tools (bash / powershell).
  const commandMeta = COMMAND_TOOLS[toolName];
  if (commandMeta !== undefined) {
    const command = typeof input['command'] === 'string' ? (input['command'] as string) : '';
    if (command === '') {
      return { kind: 'deny', code: 'INVALID_ARGUMENTS', reason: 'the command is empty' };
    }
    if (command.length > 8_000) {
      return { kind: 'deny', code: 'INVALID_ARGUMENTS', reason: 'the command line is too long' };
    }
    const shell = 'powershell' as const;
    // Commands run in the first granted folder; classification reasons about it.
    // With no usable folder the guard refuses and the command is denied.
    let cwd: ResolvedPath;
    try {
      cwd = await guard.resolve('.', { expect: 'dir' });
    } catch (error) {
      if (error instanceof PathDeniedError) {
        return { kind: 'deny', code: 'PATH_DENIED', reason: error.message };
      }
      throw error;
    }
    const { readOnly, sensitiveFile, confined, parts } = classifyCommand(command, shell);
    const critical = removesCriticalPath(command, cwd.root, cwd.absolute);
    const warnings: OperationWarning[] = ['n2_full_permissions', 'network_not_controlled'];
    if (!readOnly) warnings.push('command_not_read_only');
    if (critical) warnings.push('critical_removal');
    if (sensitiveFile) warnings.push('sensitive_file');
    const canonical: { [key: string]: JsonValue } = {
      shell,
      command,
      cwd: cwd.absolute,
      parametersSha256: hash.sha256Hex(JSON.stringify(input)),
    };
    const casName = CAS_TOOL_NAMES[toolName] ?? toolName;
    return {
      classification: {
        folderId: cwd.folder.id,
        folderRoot: cwd.root,
        access: 'execute',
        subject: command,
        parts,
        needsWrite: !readOnly,
        protected: sensitiveFile,
        critical,
        confined,
        checkpoint: readOnly ? { mode: 'none' } : { mode: 'folder' },
        dataLeavesDevice: false,
      },
      view: view({
        title: 'Run command',
        // The whole command, never a clip (E0): the schema holds MAX_COMMAND_CHARS
        // and longer commands were already refused above.
        target: command,
        cwd: cwd.absolute,
        lines: [{ label: 'shell', value: shell }],
        warnings,
      }),
      canonical,
      digest: operationDigest(
        hash,
        { name: casName, version: commandMeta.version, trustLevel: commandMeta.trustLevel },
        canonical,
      ),
      meta: commandMeta,
      toolName: casName,
    };
  }

  // --- path tools (read / ls / find / grep / edit / write).
  const meta = PATH_TOOLS[toolName];
  if (meta === undefined) {
    return { kind: 'deny', code: 'UNKNOWN_TOOL', reason: `the tool "${call.toolName}" is not recognized` };
  }
  if (
    typeof input['path'] === 'string' &&
    /^(?:@|~)|[\u00a0\u2000-\u200a\u202f\u205f\u3000]/u.test(input['path'])
  )
    return { kind: 'deny', code: 'PATH_DENIED', reason: 'Ambiguous path spelling' };
  const rawPath = typeof input['path'] === 'string' ? (input['path'] as string) : '.';
  const isDirTool = toolName === 'ls' || toolName === 'find' || toolName === 'grep';
  const expect = isDirTool ? 'dir' : 'file';
  let resolved: ResolvedPath;
  try {
    // Existence is discovered by the execution, never decided here: the gate
    // classifies and records EVERY attempt (a read of a file that is not there
    // is a real, honest attempt the ledger must show), so the path resolves
    // even when it is missing and the tool itself reports the failure.
    // `write` creates the parent folders it needs (the old tool's
    // `createDirectories`), so its path resolves through missing parents too.
    resolved = await guard.resolve(rawPath, {
      expect,
      mustExist: false,
      allowMissingParents: toolName === 'write',
    });
  } catch (error) {
    if (error instanceof PathDeniedError) {
      return { kind: 'deny', code: 'PATH_DENIED', reason: error.message };
    }
    // A path that cannot be resolved for any other reason (a symlink out of the
    // granted folders, an unsafe spelling) is denied honestly: the model is
    // told, the run goes on. Never an unhandled authorization failure.
    return {
      kind: 'deny',
      code: 'PATH_DENIED',
      reason:
        error instanceof Error && error.message !== '' ? error.message : 'the path could not be resolved',
    };
  }

  const writes = toolName === 'edit' || toolName === 'write';
  const sensitive = writes ? resolved.sensitive : resolved.sensitive;
  const warnings: OperationWarning[] = [];
  if (resolved.sensitive) warnings.push('sensitive_file');
  if ((resolved.nlink ?? 1) > 1) warnings.push('hardlink');
  if (resolved.gitInternal && writes) warnings.push('sensitive_file');
  if (toolName === 'write') warnings.push(resolved.exists ? 'overwrites_existing' : 'creates_file');

  const canonical: { [key: string]: JsonValue } = { path: resolved.absolute };
  canonical['parametersSha256'] = hash.sha256Hex(JSON.stringify(input));
  if (writes)
    canonical['beforeSha256'] = resolved.exists ? sha256Hex(await readFile(resolved.absolute)) : null;
  if (toolName === 'write') {
    const content = typeof input['content'] === 'string' ? (input['content'] as string) : '';
    canonical['newSha256'] = hash.sha256Hex(content);
    canonical['bytes'] = content.length;
    canonical['existing'] = resolved.exists;
  }
  if (toolName === 'edit') {
    canonical['editsSha256'] = hash.sha256Hex(JSON.stringify(input['edits'] ?? null));
  }
  if (toolName === 'find' || toolName === 'grep') {
    canonical['pattern'] = typeof input['pattern'] === 'string' ? (input['pattern'] as string) : '';
  }

  const title =
    toolName === 'read'
      ? 'Read file'
      : toolName === 'ls'
        ? 'List directory'
        : toolName === 'find'
          ? 'Find files'
          : toolName === 'grep'
            ? 'Search content'
            : toolName === 'edit'
              ? 'Edit file'
              : resolved.exists
                ? 'Replace file'
                : 'Create file';

  const casName = CAS_TOOL_NAMES[toolName] ?? toolName;
  return {
    classification: {
      folderId: resolved.folder.id,
      folderRoot: resolved.root,
      access: writes ? 'edit' : 'read',
      subject: resolved.relative,
      parts: null,
      needsWrite: writes,
      protected: sensitive,
      critical: false,
      confined: false,
      checkpoint: writes ? { mode: 'files', files: [resolved.absolute] } : { mode: 'none' },
      dataLeavesDevice: false,
    },
    view: view({ title, target: resolved.absolute, warnings }),
    canonical,
    digest: operationDigest(
      hash,
      { name: casName, version: meta.version, trustLevel: meta.trustLevel },
      canonical,
    ),
    meta,
    toolName: casName,
  };
}

export interface PiAuthorizerOptions {
  readonly scopes: ToolScopePort;
  readonly toolCalls: ToolCallStorePort;
  readonly approvals: ApprovalStorePort;
  readonly journal: JournalStorePort;
  readonly ruleStore: RuleStorePort;
  readonly checkpoints: CheckpointPort | null;
  readonly hash: HashPort;
  readonly bus: StudioEventBus;
  readonly sessionRules: SessionRules;
  readonly protectedRoots: readonly string[];
  readonly logger?: LoggerPort;
  readonly clock?: ClockPort;
  readonly approvalTtlMs?: number;
  /** Whether the artifact tool is wired (otherwise `artifact.save` is denied). */
  readonly artifactsEnabled?: boolean;
  /**
   * The work plans, so an operation that runs while one task is in progress is
   * recorded as what the app saw done for it (the plan's `observed` activity).
   */
  readonly plans?: { activeTask(threadId: string): { planId: string; task: string } | null };
  /**
   * Where each operation's access provenance is kept (E11.1a): the folders and
   * tool groups a call touched, recorded on its ledger row so a later scope can
   * tell what it may still repeat. Absent in tests that do not assert it.
   */
  readonly transcripts?: { setAccess(toolCallId: string, access: TranscriptAccess): void };
}

/** Correlation between a Pi tool call and the audit row this authorizer keeps. */
interface TrackedCall {
  readonly rowId: string;
  readonly digest: string;
  readonly checkpointId: string | null;
  readonly runId: string;
  readonly threadId: string;
  /** The files a mutation was going to change, so a successful write can record its after-hash. */
  readonly writeTargets: readonly string[];
  /** Whether an intent was journaled, so the outcome closes it (product tools never journal). */
  readonly journalized: boolean;
  /** What the call reached (folders, tool groups), recorded on success as its access provenance. */
  readonly access: TranscriptAccess;
}

interface Waiter {
  readonly settle: () => void;
}

/** What the runtime knows about a call that ended without ever reaching the gate. */
export interface PreGateFailureInfo {
  readonly exitCode?: number;
  readonly cancelled?: boolean;
  readonly toolName: string;
  readonly args: unknown;
  /** What Pi told the model, when it said anything. */
  readonly errorText: string | null;
  /** What the tool produced (output or error text), for the ledger's record. */
  readonly resultText: string | null;
  readonly runId: string;
  readonly threadId: string;
}

/**
 * Classifies a call Pi rejected before its `tool_call` hook: arguments the
 * schema rejects, an unknown tool, an aborted preparation. The ledger shows
 * the attempt with the code 0.0.9 used for it.
 */
function classifyPreGateFailure(errorText: string | null): {
  readonly status: ToolCallStatus;
  readonly code: ToolErrorCode;
} {
  const text = errorText ?? '';
  if (/Validation failed for tool|Invalid arguments for tool/.test(text))
    return { status: 'failed', code: 'INVALID_ARGUMENTS' };
  if (/Tool .* not found/.test(text)) return { status: 'failed', code: 'UNKNOWN_TOOL' };
  if (/aborted/i.test(text)) return { status: 'cancelled', code: 'CANCELLED' };
  return { status: 'failed', code: 'TOOL_FAILED' };
}

/**
 * The decision layer of the Pi permissions gate. Implements `GateAuthorizer`
 * (called by the engine for every tool call) and exposes `decide` for the UI's
 * approval handler and `recordOutcome` for the runtime once Pi finishes a call.
 */
export class PiOperationAuthorizer {
  private readonly options: PiAuthorizerOptions;
  private readonly ttlMs: number;
  private readonly waiters = new Map<string, Waiter>();
  private readonly tracked = new Map<string, TrackedCall>();
  private readonly fullChanges = new Map<string, string>();
  /**
   * Every call the gate saw. Pi validates arguments BEFORE its `tool_call`
   * hook, so a call with arguments the schema rejects never reaches the gate;
   * the runtime tells the authorizer when such a call ended, and the ledger
   * still shows the attempt (0.0.9 recorded every call first).
   */
  private readonly edits = new WeakMap<AbortSignal, Map<string, string>>();
  private readonly seen = new Set<string>();

  constructor(options: PiAuthorizerOptions) {
    this.options = options;
    this.ttlMs = options.approvalTtlMs ?? PI_APPROVAL_TTL_MS;
  }

  private get clock(): ClockPort {
    return this.options.clock ?? { now: () => Date.now() };
  }

  /** The whole change of a waiting approval whose view is cut; null otherwise. */
  approvalContent(approvalId: string): string | null {
    return this.fullChanges.get(approvalId) ?? null;
  }

  /** The `GateAuthorizer` the engine's inline extension calls. */
  readonly authorize: GateAuthorizer = async (call, context): Promise<GateDecision> => {
    const key = JSON.stringify([context.runId, call.toolCallId]);
    if (context.signal.aborted || this.tracked.has(key))
      return { kind: 'deny', code: 'CANCELLED', reason: 'Call cancelled or already active' };
    this.seen.add(key);
    try {
      return await this.decideCall(call, context);
    } catch (error) {
      // A failure to authorize must fail closed, never fail open.
      this.options.logger?.log('error', 'pi authorization failed', {
        toolName: call.toolName,
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return { kind: 'deny', code: 'TOOL_FAILED', reason: 'the operation could not be authorized' };
    }
  };

  private async decideCall(call: GateToolCall, context: GateRunContext): Promise<GateDecision> {
    const scope = this.options.scopes.resolve(context.threadId);
    const guard = await PathGuard.create(folderGrants(scope), {
      protectedRoots: this.options.protectedRoots,
    });

    // Product tools (plan.*, artifact.save) are gated by the agent policy, not
    // by a path: they touch the app's own state and never ask. They are still
    // recorded like every other call; the runner executes them and the outcome
    // closes the row (no journal, no checkpoint, exactly like 0.0.9).
    const toolName = call.toolName.includes('__') ? call.toolName.replace(/__/g, '.') : call.toolName;
    if (PLANNING_TOOLS.has(toolName) || toolName === ARTIFACT_TOOL) {
      const allowed = PLANNING_TOOLS.has(toolName)
        ? scope.policy.planning
        : this.options.artifactsEnabled === true;
      if (!allowed) {
        return this.recordDeniedAttempt(
          call,
          context,
          'TOOL_DISABLED',
          PLANNING_TOOLS.has(toolName)
            ? 'planning is disabled for this agent'
            : 'artifacts are not available',
        );
      }
      return this.recordProductCall(call, context, toolName, scope);
    }
    // The agent's tool policy: the Pi session always registers every tool (the
    // old engine filtered them at offer time), so the gate enforces the same
    // groups here — a disabled group never reaches classification. The attempt
    // is still recorded: a real call the agent made that policy refused.
    const group = this.toolGroupDenial(toolName, scope);
    if (group !== null) {
      return this.recordDeniedAttempt(call, context, group.code, group.reason);
    }

    const mapped = await mapPiToolCall(call, scope, guard, this.options.hash);
    if ('kind' in mapped) {
      // The gate refused before a tracked operation could exist (a path the
      // scope does not grant, arguments that make no sense, an unknown tool).
      // The attempt is still real: record it so the ledger shows every call.
      return this.recordDeniedAttempt(call, context, mapped.code, mapped.reason);
    }

    // Record the call so the audit trail shows every attempt, allowed or not.
    const row = this.options.toolCalls.create({
      runId: context.runId,
      threadId: context.threadId,
      ...(context.textOffset === undefined ? {} : { textOffset: context.textOffset }),
      providerCallId: call.toolCallId,
      toolName: mapped.toolName,
      toolVersion: mapped.meta.version,
      trustLevel: mapped.meta.trustLevel,
      effects: [...mapped.meta.effects],
      status: 'planned',
      inputSummary: canonicalJson(mapped.canonical as JsonValue).slice(0, 3_000),
    });
    this.updateToolCall(row.id, {
      view: mapped.view,
      operationDigest: mapped.digest,
    });

    const signature = this.options.hash.sha256Hex(JSON.stringify([toolName, call.input]));
    const edits = this.edits.get(context.signal) ?? new Map<string, string>();
    this.edits.set(context.signal, edits);
    const path = mapped.canonical['path'];
    const before = mapped.canonical['beforeSha256'];
    if (
      toolName === 'edit' &&
      typeof path === 'string' &&
      typeof before === 'string' &&
      edits.get(path) === signature + before
    ) {
      this.updateToolCall(row.id, {
        status: 'denied',
        errorCode: 'OPERATION_CHANGED',
        endedAt: this.clock.now(),
      });
      return {
        kind: 'deny',
        code: 'OPERATION_CHANGED',
        reason: 'Edit already applied to this version. Read the file before requesting another change.',
      };
    }
    if (
      toolName === 'edit' &&
      Array.from(this.tracked.values()).some((t) => t.runId === context.runId && t.digest === mapped.digest)
    ) {
      this.updateToolCall(row.id, {
        status: 'denied',
        errorCode: 'TOOL_FAILED',
        endedAt: this.clock.now(),
      });
      return { kind: 'deny', code: 'TOOL_FAILED', reason: 'Repeated operation without progress' };
    }
    let approved: ApprovalDTO | undefined;
    const decision = this.evaluate(mapped.classification, scope, context.threadId);
    if (decision.kind === 'deny') {
      this.updateToolCall(row.id, {
        status: 'denied',
        errorCode: decision.code,
        endedAt: this.clock.now(),
      });
      return { kind: 'deny', code: decision.code, reason: decision.reason };
    }
    if (decision.kind === 'ask') {
      const approvalOutcome = await this.askUser({
        call,
        context,
        scope,
        mapped,
        rowId: row.id,
        rule: decision.rule,
      });
      if ('kind' in approvalOutcome) {
        return approvalOutcome;
      }
      approved = approvalOutcome;
      // Re-validate against the CURRENT state: the world may have changed while
      // the person decided (the tool group switched off, the folder revoked, the
      // mode changed). A call approved under a state that no longer holds is denied.
      const currentScope = this.options.scopes.resolve(context.threadId);
      const group = this.toolGroupDenial(toolName, currentScope);
      if (group !== null) {
        this.updateToolCall(row.id, {
          status: 'denied',
          errorCode: group.code,
          endedAt: this.clock.now(),
        });
        return { kind: 'deny', code: group.code, reason: group.reason };
      }
      const currentGuard = await PathGuard.create(folderGrants(currentScope), {
        protectedRoots: this.options.protectedRoots,
      });
      const again = await mapPiToolCall(call, currentScope, currentGuard, this.options.hash);
      if ('kind' in again || again.digest !== mapped.digest) {
        this.updateToolCall(row.id, {
          status: 'failed',
          errorCode: 'OPERATION_CHANGED',
          endedAt: this.clock.now(),
        });
        return {
          kind: 'deny',
          code: 'OPERATION_CHANGED',
          reason: 'the operation changed while it waited for approval',
        };
      }
      const rechecked = this.evaluate(again.classification, currentScope, context.threadId);
      if (rechecked.kind === 'deny') {
        this.updateToolCall(row.id, {
          status: 'denied',
          errorCode: rechecked.code,
          endedAt: this.clock.now(),
        });
        return { kind: 'deny', code: rechecked.code, reason: rechecked.reason };
      }
    }

    // Allowed: capture a restore point and journal the intent before it runs.
    const checkpointId = await this.captureCheckpoint(mapped, scope, context, row.id);
    // Recheck after the last asynchronous checkpoint, even for automatically allowed calls.
    const reject = (): GateDecision => {
      this.updateToolCall(row.id, {
        status: 'denied',
        errorCode: 'OPERATION_CHANGED',
        endedAt: this.clock.now(),
      });
      return { kind: 'deny', code: 'OPERATION_CHANGED', reason: 'Authorization changed before execution' };
    };
    const fresh = this.options.scopes.resolve(context.threadId);
    if (JSON.stringify(fresh) !== JSON.stringify(scope) || context.signal.aborted) return reject();
    const currentGuard = await PathGuard.create(folderGrants(fresh), {
      protectedRoots: this.options.protectedRoots,
    });
    const current = await mapPiToolCall(call, fresh, currentGuard, this.options.hash).catch(() => null);
    const live = this.options.scopes.resolve(context.threadId);
    if (
      !current ||
      'kind' in current ||
      current.digest !== mapped.digest ||
      context.signal.aborted ||
      JSON.stringify(live) !== JSON.stringify(scope) ||
      this.toolGroupDenial(toolName, live)
    )
      return reject();
    const policy = this.evaluate(current.classification, live, context.threadId);
    if (policy.kind === 'deny' || (policy.kind === 'ask' && !approved)) return reject();
    if (approved) {
      const valid = this.options.approvals.get(approved.id);
      if (
        valid?.status !== 'allowed' ||
        valid.operationDigest !== mapped.digest ||
        !(Date.parse(valid.expiresAt) > this.clock.now())
      )
        return reject();
      this.options.approvals.consume(approved.id);
    }
    if (typeof mapped.canonical['path'] === 'string') call.input['path'] = mapped.canonical['path'];
    this.options.journal.appendIntent({
      runId: context.runId,
      toolCallId: row.id,
      toolName: mapped.toolName,
      summary: mapped.view.title,
      operationDigest: mapped.digest,
      idempotent: mapped.meta.idempotent,
      trustLevel: mapped.meta.trustLevel,
      checkpointId,
      canonicalJson: canonicalJson(mapped.canonical as JsonValue),
    });
    if (typeof path === 'string' && (typeof before === 'string' || before === null)) {
      call.bindWrite?.({
        path,
        before,
        signal: context.signal,
        assertCurrent: () => {
          const now = this.options.scopes.resolve(context.threadId);
          const decision = this.evaluate(mapped.classification, now, context.threadId);
          if (
            context.signal.aborted ||
            JSON.stringify(scope) !== JSON.stringify(now) ||
            decision.kind === 'deny' ||
            (decision.kind === 'ask' && !approved)
          )
            throw new DomainError('INVALID_REQUEST', 'Write authorization changed');
        },
        committed: (hash) => {
          if (toolName === 'edit') edits.set(path, signature + hash);
          else edits.delete(path);
          if (approved?.decision === 'allow_always') this.activateRule(approved);
        },
      });
    }
    if (
      approved &&
      (approved.decision !== 'allow_always' || typeof path !== 'string' || before === undefined)
    ) {
      this.activateRule(approved);
    }
    // An operation that starts while a plan task is in progress is recorded as
    // what the app saw done for it (the plan's `observed` activity).
    this.updateToolCall(row.id, {
      status: 'running',
      checkpointId,
      ...this.attributionFor(context),
    });
    const checkpointPlan = mapped.classification.checkpoint;
    this.tracked.set(JSON.stringify([context.runId, call.toolCallId]), {
      rowId: row.id,
      digest: mapped.digest,
      checkpointId,
      runId: context.runId,
      threadId: context.threadId,
      writeTargets: checkpointPlan.mode === 'files' ? checkpointPlan.files : [],
      journalized: true,
      access: this.accessFor(scope, mapped.classification),
    });
    return { kind: 'allow' };
  }

  /**
   * The access provenance of an operation (E11.1a §4): the folders and tool
   * groups it reached under the scope in force. What the call touched is
   * already inside the granted scope, so this is the scope's own reach — the
   * same broad record 0.0.9 kept per call, so a later scope can tell what the
   * answer may still repeat.
   */
  private accessFor(scope: ToolScope, classification?: OperationClassification): TranscriptAccess {
    const reach = transcriptScope(scope);
    const folderIds = new Set(reach.folderIds);
    if (classification?.folderId !== null && classification?.folderId !== undefined)
      folderIds.add(classification.folderId);
    return { folderIds: [...folderIds], toolGroups: [...(reach.toolGroups ?? [])] };
  }

  /**
   * Records a product tool call (plan.*, artifact.save) with the app defaults
   * 0.0.9 used, and tracks it so the outcome closes the row. `artifact.save`
   * is attributed to the task in progress; the plan tools are the app's own
   * state and are never attributed.
   */
  private recordProductCall(
    call: GateToolCall,
    context: GateRunContext,
    toolName: string,
    scope: ToolScope,
  ): GateDecision {
    const row = this.options.toolCalls.create({
      runId: context.runId,
      threadId: context.threadId,
      ...(context.textOffset === undefined ? {} : { textOffset: context.textOffset }),
      providerCallId: call.toolCallId,
      toolName,
      toolVersion: PRODUCT_META.version,
      trustLevel: PRODUCT_META.trustLevel,
      effects: [...PRODUCT_META.effects],
      status: 'running',
      inputSummary: JSON.stringify(call.input ?? {}).slice(0, 3_000),
    });
    if (toolName === ARTIFACT_TOOL) {
      const attribution = this.attributionFor(context);
      if (attribution.planId !== undefined) this.updateToolCall(row.id, attribution);
    }
    this.options.bus.emit('tool.call', row);
    this.tracked.set(JSON.stringify([context.runId, call.toolCallId]), {
      rowId: row.id,
      digest: '',
      checkpointId: null,
      runId: context.runId,
      threadId: context.threadId,
      writeTargets: [],
      journalized: false,
      // A product tool reaches no folder of its own; its provenance is the
      // conversation's reach when it ran (what the answer may repeat).
      access: this.accessFor(scope),
    });
    return { kind: 'allow' };
  }

  /** The task in progress when the operation started, if the plans are wired. */
  private attributionFor(context: GateRunContext): { readonly planId?: string; readonly planTask?: string } {
    if (context.delegatedPlanTask !== undefined) {
      const link = context.delegatedPlanTask;
      return link === null ? {} : { planId: link.planId, planTask: link.taskKey };
    }
    const active = this.options.plans?.activeTask(context.threadId) ?? null;
    return active === null ? {} : { planId: active.planId, planTask: active.task };
  }

  /**
   * The ledger identity of a Pi tool call that never mapped: the CAS name it
   * is recorded under and the meta 0.0.9 would have used for it.
   */
  private identityForPiTool(piToolName: string): { readonly casName: string; readonly meta: ToolMeta } {
    const dotted = piToolName.includes('__') ? piToolName.replace(/__/g, '.') : piToolName;
    const meta: ToolMeta =
      PATH_TOOLS[piToolName] ??
      COMMAND_TOOLS[piToolName] ??
      (PLANNING_TOOLS.has(dotted) || dotted === ARTIFACT_TOOL
        ? PRODUCT_META
        : { version: '0', trustLevel: 'N1' as TrustLevel, effects: [] as ToolEffect[], idempotent: true });
    return { casName: CAS_TOOL_NAMES[piToolName] ?? dotted, meta };
  }

  /**
   * Records a native tool call the gate refused before it could become a
   * tracked operation (the agent's policy, a path the scope does not grant,
   * arguments that make no sense), so the attempt is visible in the ledger
   * like every other call, then returns the deny.
   */
  private recordDeniedAttempt(
    call: GateToolCall,
    context: GateRunContext,
    code: ToolErrorCode,
    reason: string,
  ): GateDecision {
    const { casName, meta } = this.identityForPiTool(call.toolName);
    const row = this.options.toolCalls.create({
      runId: context.runId,
      threadId: context.threadId,
      ...(context.textOffset === undefined ? {} : { textOffset: context.textOffset }),
      providerCallId: call.toolCallId,
      toolName: casName,
      toolVersion: meta.version,
      trustLevel: meta.trustLevel,
      effects: [...meta.effects],
      status: 'denied',
      errorCode: code,
      inputSummary: JSON.stringify(call.input ?? {}).slice(0, 3_000),
      endedAt: this.clock.now(),
    });
    this.options.bus.emit('tool.call', row);
    return { kind: 'deny', code, reason };
  }

  /**
   * The agent's tool-group policy for a native call: which group denies it (or
   * null when the group is allowed). The Pi session always registers every tool,
   * so the gate — not the offer — enforces the groups; this is checked before
   * classification and again after an approval, so a group switched off while a
   * request waits blocks the call.
   */
  private toolGroupDenial(
    toolName: string,
    scope: ToolScope,
  ): { readonly code: ToolErrorCode; readonly reason: string } | null {
    if (PATH_TOOLS[toolName] !== undefined && !scope.policy.files) {
      return { code: 'TOOL_DISABLED', reason: 'file tools are disabled for this agent' };
    }
    if (COMMAND_TOOLS[toolName] !== undefined && !scope.policy.terminal) {
      return { code: 'TOOL_DISABLED', reason: 'terminal tools are disabled for this agent' };
    }
    return null;
  }

  /**
   * Why the loadout withheld a tool the model called anyway — the denial the
   * gate would have produced for it, or null when the name was never a CAS tool
   * (which stays unknown). The loadout withholds a tool when the policy refuses
   * its group or, for file and terminal tools, the conversation has no granted
   * folder; Pi then reports the call missing and the ledger still shows the
   * refusal, exactly the row the gate would have recorded.
   */
  private withheldToolDenial(
    piToolName: string,
    threadId: string,
  ): { readonly code: ToolErrorCode; readonly reason: string } | null {
    const dotted = piToolName.includes('__') ? piToolName.replace(/__/g, '.') : piToolName;
    const scope = this.options.scopes.resolve(threadId);
    if (PLANNING_TOOLS.has(dotted)) {
      return scope.policy.planning
        ? null
        : { code: 'TOOL_DISABLED', reason: 'planning is disabled for this agent' };
    }
    if (dotted === ARTIFACT_TOOL) {
      return this.options.artifactsEnabled === true
        ? null
        : { code: 'TOOL_DISABLED', reason: 'artifacts are not available' };
    }
    const group = this.toolGroupDenial(piToolName, scope);
    if (group !== null) return group;
    if (PATH_TOOLS[piToolName] !== undefined || COMMAND_TOOLS[piToolName] !== undefined) {
      return scope.folders.length > 0
        ? null
        : { code: 'PATH_DENIED', reason: 'the conversation has no granted folder' };
    }
    return null;
  }

  private evaluate(
    classification: OperationClassification,
    scope: ToolScope,
    threadId: string,
  ):
    | { kind: 'allow' }
    | { kind: 'ask'; rule: string | null }
    | { kind: 'deny'; code: ToolErrorCode; reason: string } {
    const result = evaluatePolicy({
      classification,
      folders: scope.folders,
      sessionAllow: this.options.sessionRules.of(threadId, scope.projectId),
      ...(scope.permissions === undefined ? {} : { layers: scope.permissions }),
    });
    if (result.kind === 'allow') return { kind: 'allow' };
    if (result.kind === 'ask') return { kind: 'ask', rule: result.rule };
    return { kind: 'deny', code: result.code, reason: result.reason };
  }

  private async askUser(input: {
    call: GateToolCall;
    context: GateRunContext;
    scope: ToolScope;
    mapped: MappedCall;
    rowId: string;
    rule: string | null;
  }): Promise<GateDecision | ApprovalDTO> {
    const { context, mapped, rowId } = input;
    const now = this.clock.now();
    const approval = this.options.approvals.create({
      runId: context.runId,
      threadId: context.threadId,
      projectId: input.scope.projectId,
      toolCallId: rowId,
      toolName: mapped.toolName,
      toolVersion: mapped.meta.version,
      trustLevel: mapped.meta.trustLevel,
      effects: [...mapped.meta.effects],
      view: mapped.view,
      operationDigest: mapped.digest,
      dataLeavesDevice: mapped.classification.dataLeavesDevice,
      rule: input.rule,
      expiresAt: now + this.ttlMs,
    });
    this.updateToolCall(rowId, { status: 'pending_approval', approvalId: approval.id });
    this.options.bus.emit('approval.requested', approval);

    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const settle = (): void => {
        if (timer !== null) clearTimeout(timer);
        context.signal.removeEventListener('abort', onAbort);
        this.waiters.delete(approval.id);
        this.fullChanges.delete(approval.id);
        resolve();
      };
      const onAbort = (): void => {
        try {
          this.options.approvals.cancel(approval.id);
        } catch {
          // The next start cancels the approvals left pending.
        }
        settle();
      };
      timer = setTimeout(
        () => {
          this.options.approvals.expire(approval.id);
          settle();
        },
        Math.max(0, Date.parse(approval.expiresAt) - this.clock.now()),
      );
      if (context.signal.aborted) {
        onAbort();
        return;
      }
      context.signal.addEventListener('abort', onAbort, { once: true });
      this.waiters.set(approval.id, { settle });
    });

    const final = this.options.approvals.get(approval.id);
    if (final !== null) {
      this.options.bus.emit('approval.resolved', {
        approvalId: final.id,
        runId: final.runId,
        threadId: final.threadId,
        status: final.status,
        decision: final.decision,
      });
    }
    if (final === null || final.status === 'cancelled') {
      this.updateToolCall(rowId, {
        status: 'cancelled',
        errorCode: 'CANCELLED',
        endedAt: this.clock.now(),
      });
      return { kind: 'deny', code: 'CANCELLED', reason: 'the run was cancelled while waiting for approval' };
    }
    if (final.status === 'expired') {
      this.updateToolCall(rowId, {
        status: 'denied',
        errorCode: 'APPROVAL_EXPIRED',
        endedAt: this.clock.now(),
      });
      return {
        kind: 'deny',
        code: 'APPROVAL_EXPIRED',
        reason: 'the approval request expired without an answer',
      };
    }
    if (
      final.status === 'allowed' &&
      final.decision !== null &&
      final.decision !== 'deny' &&
      final.operationDigest === mapped.digest
    ) {
      return final;
    }
    this.updateToolCall(rowId, {
      status: 'denied',
      errorCode: 'USER_DENIED',
      endedAt: this.clock.now(),
    });
    return { kind: 'deny', code: 'USER_DENIED', reason: 'the person denied the operation' };
  }

  private activateRule(approval: ApprovalDTO): void {
    const { decision, rule, projectId } = approval;
    if (
      (decision !== 'allow_session' && decision !== 'allow_always') ||
      rule === null ||
      projectId === null
    ) {
      return;
    }
    try {
      if (decision === 'allow_always') {
        this.options.ruleStore.addAllow(projectId, rule);
      } else {
        this.options.sessionRules.add(approval.threadId, projectId, rule);
      }
    } catch (error) {
      this.options.logger?.log('error', 'permission rule could not be saved', {
        approvalId: approval.id,
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  private async captureCheckpoint(
    mapped: MappedCall,
    scope: ToolScope,
    context: GateRunContext,
    rowId: string,
  ): Promise<string | null> {
    const mode = mapped.classification.checkpoint;
    if (this.options.checkpoints === null || mode.mode === 'none') return null;
    const folder = scope.folders.find((candidate) => candidate.id === mapped.classification.folderId);
    if (folder === undefined) return null;
    try {
      const capture = await this.options.checkpoints.capture({
        folder,
        mode: mode.mode === 'files' ? { kind: 'files', files: mode.files } : { kind: 'folder' },
        reason: mapped.view.title,
        projectId: scope.projectId,
        threadId: context.threadId,
        runId: context.runId,
        signal: context.signal,
      });
      return capture.id;
    } catch (error) {
      this.options.logger?.log('warn', 'checkpoint capture failed', {
        toolCallId: rowId,
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    }
  }

  /**
   * The person's answer, from the UI's approval handler. The renderer sends
   * only the approval id and the choice; a rule, if any, is derived from the
   * approved operation (and activated only once the call is revalidated).
   */
  decide(approvalId: string, decision: ApprovalDecision): ApprovalDTO {
    const approval = this.options.approvals.get(approvalId);
    if (approval === null) {
      throw new DomainError('INVALID_REQUEST', 'approval not found');
    }
    if (approval.status !== 'pending') {
      throw new DomainError('INVALID_REQUEST', 'the approval is no longer pending');
    }
    const wantsRule = decision === 'allow_session' || decision === 'allow_always';
    if (wantsRule && (approval.rule === null || approval.projectId === null)) {
      throw new DomainError('INVALID_REQUEST', 'this operation can only be allowed once');
    }
    if (!this.options.approvals.decide(approvalId, decision)) {
      throw new DomainError('INVALID_REQUEST', 'the approval is no longer pending');
    }
    this.waiters.get(approvalId)?.settle();
    const updated = this.options.approvals.get(approvalId);
    if (updated === null) {
      throw new DomainError('INVALID_REQUEST', 'approval vanished');
    }
    return updated;
  }

  /**
   * Closes the audit trail once Pi has run (or skipped) the call. Returns the
   * async effect (recording a mutation's after-hash) so the runtime can await
   * it before the run is marked complete.
   */
  private updateToolCall(...args: Parameters<PiAuthorizerOptions['toolCalls']['update']>): ToolCallDTO {
    const row = this.options.toolCalls.update(...args);
    this.options.bus.emit('tool.call', row);
    return row;
  }

  recordOutcome(
    piToolCallId: string,
    outcome: 'succeeded' | 'failed' | 'unknown',
    info?: PreGateFailureInfo,
  ): void | Promise<void> {
    const keys = info
      ? [JSON.stringify([info.runId, piToolCallId])]
      : [...this.tracked.keys()].filter((key) => (JSON.parse(key) as string[])[1] === piToolCallId);
    const key = keys.length === 1 ? keys[0] : undefined;
    if (!key) return;
    const tracked = this.tracked.get(key);
    if (tracked !== undefined) {
      this.tracked.delete(key);
      this.seen.delete(key);
      if (tracked.journalized) {
        try {
          this.options.journal.appendOutcome(tracked.rowId, info?.cancelled ? 'unknown' : outcome);
        } catch {
          // The journal is best-effort; the row still closes.
        }
      }
      const produced = info?.resultText ?? null;
      const view = info?.exitCode === undefined ? null : this.options.toolCalls.get(tracked.rowId)?.view ?? null;
      this.updateToolCall(tracked.rowId, {
        status: info?.cancelled ? 'cancelled' : outcome === 'succeeded' ? 'succeeded' : outcome === 'failed' ? 'failed' : 'unknown',
        ...(view && info?.exitCode !== undefined ? { view: { ...view, lines: [...view.lines, { label: 'exitCode', value: String(info.exitCode) }] } } : {}),
        errorCode: info?.cancelled ? 'CANCELLED' : outcome === 'succeeded' ? null : 'TOOL_FAILED',
        ...(produced === null
          ? {}
          : { resultText: clipResultText(produced), resultTruncated: produced.length > RESULT_TEXT_MAX }),
        endedAt: this.clock.now(),
      });
      if (outcome === 'succeeded') {
        // The access provenance (E11.1a): what a call that ran reached, kept on
        // its row so a later scope can tell what the conversation may repeat.
        this.options.transcripts?.setAccess(tracked.rowId, tracked.access);
        return this.recordWriteEffects(tracked);
      }
      return;
    }
    const seen = this.seen.has(key);
    this.seen.delete(key);
    // Not tracked and not seen: Pi rejected the call before the gate (invalid
    // arguments, unknown tool, aborted preparation). The attempt is real and
    // the ledger shows it, exactly like 0.0.9 recorded every call first.
    if (!seen && info !== undefined && outcome === 'failed') this.recordPreGateFailure(piToolCallId, info);
    return;
  }

  /** Records a call the engine rejected before the gate ever saw it. */
  private recordPreGateFailure(piToolCallId: string, info: PreGateFailureInfo): void {
    const { casName, meta } = this.identityForPiTool(info.toolName);
    let failure = classifyPreGateFailure(info.errorText);
    // A tool the loadout withheld (policy, or no granted folder) is not offered;
    // when the model calls it anyway Pi reports it missing, but the ledger shows
    // the denial the gate would have produced, not a mysterious unknown tool. A
    // genuinely unknown name stays UNKNOWN_TOOL.
    if (failure.code === 'UNKNOWN_TOOL') {
      const withheld = this.withheldToolDenial(info.toolName, info.threadId);
      if (withheld !== null) failure = { status: 'denied', code: withheld.code };
    }
    const produced = info.resultText ?? null;
    const row = this.options.toolCalls.create({
      runId: info.runId,
      threadId: info.threadId,
      providerCallId: piToolCallId,
      toolName: casName,
      toolVersion: meta.version,
      trustLevel: meta.trustLevel,
      effects: [...meta.effects],
      status: failure.status,
      errorCode: failure.code,
      inputSummary: JSON.stringify(info.args ?? {}).slice(0, 3_000),
      ...(produced === null ? {} : { resultText: clipResultText(produced) }),
      endedAt: this.clock.now(),
    });
    this.options.bus.emit('tool.call', row);
  }

  /**
   * After a mutation succeeded, records the hash it left behind so a normal
   * restore can tell "still what the operation wrote" from "someone else's
   * file". Best-effort: a target that cannot be read stays unverified, and a
   * failed record never breaks the closed audit row.
   */
  private recordWriteEffects(tracked: TrackedCall): Promise<void> {
    const checkpointId = tracked.checkpointId;
    const checkpoints = this.options.checkpoints;
    if (checkpoints === null || checkpointId === null) return Promise.resolve();
    return Promise.allSettled(
      tracked.writeTargets.map((target) =>
        readFile(target)
          .then((data) => checkpoints.recordAfter(checkpointId, target, sha256Hex(data)))
          .catch(() => undefined),
      ),
    ).then(() => undefined);
  }

  /** Cancels every waiter (app shutdown / run cancellation sweep). */
  settleAll(): void {
    for (const waiter of [...this.waiters.values()]) waiter.settle();
  }

  /** Forgets the session rules of a thread (thread deleted). */
  forgetThread(threadId: string): void {
    this.options.sessionRules.forget(threadId);
  }

  /**
   * Every allow rule in force (session rules + the project's "always" rules),
   * optionally filtered to one project. The UI's permissions list shows both.
   */
  listRules(projectId?: string): PermissionRuleDTO[] {
    return [
      ...this.options.sessionRules.list(),
      ...this.options.ruleStore.allowRules().map(({ projectId: project, rule }): PermissionRuleDTO => ({
        scope: 'always',
        projectId: project,
        rule,
      })),
    ].filter((entry) => projectId === undefined || entry.projectId === projectId);
  }

  /** Revokes one allow rule; `false` when it did not exist. */
  revokeRule(input: PermissionRuleDTO): boolean {
    return input.scope === 'session'
      ? this.options.sessionRules.revoke(input.projectId, input.rule)
      : this.options.ruleStore.removeAllow(input.projectId, input.rule);
  }
}

/** A hash port over Node's crypto (the Core Host owns Node, @cas/core does not). */
export const nodeHash: HashPort = {
  sha256Hex: (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex'),
};
