import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PathGuard } from '@cas/tools';
import { SessionRules, StudioEventBus, type ToolScope, type ToolScopePort } from '@cas/core';
import type {
  ApprovalDTO,
  ApprovalDecision,
  GrantedFolder,
  ToolCallDTO,
  ToolCallStatus,
  ToolEffect,
  TrustLevel,
} from '@cas/protocol';
import type { GateRunContext, GateToolCall } from '@cas/pi-engine';
import { PiOperationAuthorizer, mapPiToolCall, nodeHash, type PiAuthorizerOptions } from './pi-authorization';

// ------------------------------------------------------------------ fakes

const cleanups: Array<() => void> = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cas-pi-auth-')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

interface FakeStores {
  scopes: ToolScopePort;
  toolCalls: {
    rows: Map<string, ToolCallDTO>;
    create: (input: Record<string, unknown>) => ToolCallDTO;
    update: (id: string, update: Record<string, unknown>) => ToolCallDTO;
  };
  approvals: { rows: Map<string, ApprovalDTO> };
  journal: { intents: Array<Record<string, unknown>>; outcomes: Array<{ id: string; outcome: string }> };
  rules: { added: Array<{ projectId: string; rule: string }> };
  checkpoints: { captured: Array<Record<string, unknown>> };
}

function makeStores(folder: GrantedFolder, scopeOverrides: Partial<ToolScope> = {}): FakeStores {
  const toolCallRows = new Map<string, ToolCallDTO>();
  let tc = 0;
  const toolCalls = {
    rows: toolCallRows,
    create(input: Record<string, unknown>): ToolCallDTO {
      tc += 1;
      const row: ToolCallDTO = {
        id: `tc_${tc}`,
        runId: input['runId'] as string,
        threadId: input['threadId'] as string,
        seq: 0,
        toolName: input['toolName'] as string,
        toolVersion: input['toolVersion'] as string,
        trustLevel: input['trustLevel'] as TrustLevel,
        effects: input['effects'] as ToolEffect[],
        status: input['status'] as ToolCallStatus,
        inputSummary: input['inputSummary'] as string,
        view: null,
        resultText: null,
        resultTruncated: false,
        errorCode: null,
        approvalId: null,
        operationDigest: null,
        checkpointId: null,
        startedAt: new Date().toISOString(),
        endedAt: null,
        durationMs: null,
      };
      toolCallRows.set(row.id, row);
      return row;
    },
    update(id: string, update: Record<string, unknown>): ToolCallDTO {
      const row = toolCallRows.get(id)!;
      const merged: ToolCallDTO = { ...row };
      for (const [key, value] of Object.entries(update)) {
        if (value === undefined) continue;
        if (key === 'endedAt') {
          merged.endedAt = value === null ? null : new Date(value as number).toISOString();
        } else {
          (merged as Record<string, unknown>)[key] = value;
        }
      }
      toolCallRows.set(id, merged);
      return merged;
    },
  };

  const approvalRows = new Map<string, ApprovalDTO>();
  const approvals = { rows: approvalRows };

  const journal = {
    intents: [] as Array<Record<string, unknown>>,
    outcomes: [] as Array<{ id: string; outcome: string }>,
  };
  const rules = { added: [] as Array<{ projectId: string; rule: string }> };
  const checkpoints = { captured: [] as Array<Record<string, unknown>> };

  const scope: ToolScope = {
    projectId: 'prj_1',
    agentId: null,
    folders: [folder],
    policy: { files: true, terminal: true, planning: true },
    ...scopeOverrides,
  };
  const scopes: ToolScopePort = { resolve: () => scope };

  return { scopes, toolCalls, approvals, journal, rules, checkpoints };
}

/** Builds an authorizer over the fakes; the store ports are cast to the narrow shapes used. */
function makeAuthorizer(
  folder: GrantedFolder,
  options: {
    scopeOverrides?: Partial<ToolScope>;
    checkpoints?: boolean;
    artifactsEnabled?: boolean;
    approvalTtlMs?: number;
  } = {},
): {
  authorizer: PiOperationAuthorizer;
  stores: FakeStores;
  bus: StudioEventBus;
  sessionRules: SessionRules;
} {
  const stores = makeStores(folder, options.scopeOverrides ?? {});
  const bus = new StudioEventBus();
  const sessionRules = new SessionRules();
  const authorizer = new PiOperationAuthorizer({
    scopes: stores.scopes,
    toolCalls: stores.toolCalls as unknown as PiAuthorizerOptions['toolCalls'],
    approvals: makeApprovalStore(stores.approvals.rows) as unknown as PiAuthorizerOptions['approvals'],
    journal: makeJournalStore(stores.journal) as unknown as PiAuthorizerOptions['journal'],
    ruleStore: makeRuleStore(stores.rules) as unknown as PiAuthorizerOptions['ruleStore'],
    checkpoints:
      options.checkpoints === false
        ? null
        : (makeCheckpointStore(stores.checkpoints) as unknown as PiAuthorizerOptions['checkpoints']),
    hash: nodeHash,
    bus,
    sessionRules,
    protectedRoots: [],
    ...(options.artifactsEnabled === undefined ? {} : { artifactsEnabled: options.artifactsEnabled }),
    ...(options.approvalTtlMs === undefined ? {} : { approvalTtlMs: options.approvalTtlMs }),
  });
  return { authorizer, stores, bus, sessionRules };
}

function makeApprovalStore(rows: Map<string, ApprovalDTO>): Record<string, unknown> {
  let n = 0;
  return {
    create(input: Record<string, unknown>): ApprovalDTO {
      n += 1;
      const approval: ApprovalDTO = {
        id: `apr_${n}`,
        runId: input['runId'] as string,
        threadId: input['threadId'] as string,
        projectId: input['projectId'] as string | null,
        toolCallId: input['toolCallId'] as string,
        toolName: input['toolName'] as string,
        toolVersion: input['toolVersion'] as string,
        trustLevel: input['trustLevel'] as TrustLevel,
        effects: input['effects'] as ToolEffect[],
        view: input['view'] as ApprovalDTO['view'],
        operationDigest: input['operationDigest'] as string,
        dataLeavesDevice: input['dataLeavesDevice'] as boolean,
        rule: input['rule'] as string | null,
        status: 'pending',
        decision: null,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(input['expiresAt'] as number).toISOString(),
        decidedAt: null,
      };
      rows.set(approval.id, approval);
      return approval;
    },
    get(id: string): ApprovalDTO | null {
      return rows.get(id) ?? null;
    },
    decide(id: string, decision: ApprovalDecision): boolean {
      const approval = rows.get(id);
      if (approval === undefined || approval.status !== 'pending') return false;
      rows.set(id, {
        ...approval,
        status: decision === 'deny' ? 'denied' : 'allowed',
        decision,
        decidedAt: new Date().toISOString(),
      });
      return true;
    },
    consume(id: string): boolean {
      return rows.delete(id);
    },
    expire(id: string): boolean {
      const approval = rows.get(id);
      if (approval === undefined || approval.status !== 'pending') return false;
      rows.set(id, { ...approval, status: 'expired' });
      return true;
    },
    cancel(id: string): boolean {
      const approval = rows.get(id);
      if (approval === undefined || approval.status !== 'pending') return false;
      rows.set(id, { ...approval, status: 'cancelled' });
      return true;
    },
  };
}

function makeJournalStore(journal: FakeStores['journal']): Record<string, unknown> {
  return {
    appendIntent(input: Record<string, unknown>): string {
      journal.intents.push(input);
      return `jr_${journal.intents.length}`;
    },
    appendOutcome(toolCallId: string, outcome: string): void {
      journal.outcomes.push({ id: toolCallId, outcome });
    },
  };
}

function makeRuleStore(rules: FakeStores['rules']): Record<string, unknown> {
  return {
    addAllow(projectId: string, rule: string): void {
      rules.added.push({ projectId, rule });
    },
  };
}

function makeCheckpointStore(checkpoints: FakeStores['checkpoints']): Record<string, unknown> {
  let n = 0;
  return {
    async capture(input: Record<string, unknown>) {
      n += 1;
      checkpoints.captured.push(input);
      return { id: `chk_${n}`, fileCount: 1, bytes: 10, complete: true };
    },
  };
}

// ------------------------------------------------------------------ mapping

async function withGuard(folder: GrantedFolder, work: (guard: PathGuard) => Promise<void>): Promise<void> {
  const guard = await PathGuard.create([folder], { protectedRoots: [] });
  await work(guard);
}

describe('mapPiToolCall', () => {
  it('classifies a read as a non-writing read of the relative path', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'a.txt'), 'hello');
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    await withGuard(folder, async (guard) => {
      const mapped = await mapPiToolCall(
        { toolCallId: 'c1', toolName: 'read', input: { path: 'a.txt' } },
        {
          projectId: 'prj_1',
          agentId: null,
          folders: [folder],
          policy: { files: true, terminal: true, planning: true },
        },
        guard,
        nodeHash,
      );
      expect('kind' in mapped).toBe(false);
      const ok = mapped as Exclude<typeof mapped, { kind: 'deny' }>;
      expect(ok.classification.access).toBe('read');
      expect(ok.classification.needsWrite).toBe(false);
      expect(ok.classification.subject).toBe('a.txt');
      expect(ok.classification.folderId).toBe('fld_1');
      expect(ok.classification.checkpoint).toEqual({ mode: 'none' });
      expect(ok.view.title).toBe('Read file');
      expect(ok.digest).toHaveLength(64);
    });
  });

  it('classifies a write as a folder-writing edit with a file checkpoint', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    await withGuard(folder, async (guard) => {
      const mapped = await mapPiToolCall(
        { toolCallId: 'c1', toolName: 'write', input: { path: 'new.txt', content: 'data' } },
        {
          projectId: 'prj_1',
          agentId: null,
          folders: [folder],
          policy: { files: true, terminal: true, planning: true },
        },
        guard,
        nodeHash,
      );
      const ok = mapped as Exclude<typeof mapped, { kind: 'deny' }>;
      expect(ok.classification.access).toBe('edit');
      expect(ok.classification.needsWrite).toBe(true);
      expect(ok.classification.checkpoint.mode).toBe('files');
      expect(ok.view.warnings).toContain('creates_file');
    });
  });

  it('classifies a bash command as an execute operation', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    await withGuard(folder, async (guard) => {
      const mapped = await mapPiToolCall(
        { toolCallId: 'c1', toolName: 'bash', input: { command: 'git status' } },
        {
          projectId: 'prj_1',
          agentId: null,
          folders: [folder],
          policy: { files: true, terminal: true, planning: true },
        },
        guard,
        nodeHash,
      );
      const ok = mapped as Exclude<typeof mapped, { kind: 'deny' }>;
      expect(ok.classification.access).toBe('execute');
      // `git status` is read-only and confined.
      expect(ok.classification.confined).toBe(true);
      expect(ok.classification.needsWrite).toBe(false);
      expect(ok.view.warnings).toContain('n2_full_permissions');
    });
  });

  it('denies a path outside every granted folder', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    await withGuard(folder, async (guard) => {
      const mapped = await mapPiToolCall(
        { toolCallId: 'c1', toolName: 'read', input: { path: '..\\outside.txt' } },
        {
          projectId: 'prj_1',
          agentId: null,
          folders: [folder],
          policy: { files: true, terminal: true, planning: true },
        },
        guard,
        nodeHash,
      );
      expect('kind' in mapped).toBe(true);
      expect((mapped as { code: string }).code).toBe('PATH_DENIED');
    });
  });

  it('denies an unknown tool', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    await withGuard(folder, async (guard) => {
      const mapped = await mapPiToolCall(
        { toolCallId: 'c1', toolName: 'teleport', input: {} },
        {
          projectId: 'prj_1',
          agentId: null,
          folders: [folder],
          policy: { files: true, terminal: true, planning: true },
        },
        guard,
        nodeHash,
      );
      expect('kind' in mapped).toBe(true);
      expect((mapped as { code: string }).code).toBe('UNKNOWN_TOOL');
    });
  });
});

// ------------------------------------------------------------------ authorize

function runContext(overrides: Partial<GateRunContext> = {}): GateRunContext {
  return {
    runId: 'run_1',
    threadId: 'thr_1',
    projectId: 'prj_1',
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** Resolves with the next approval the bus announces. */
function nextApproval(bus: StudioEventBus): Promise<ApprovalDTO> {
  return new Promise((resolve) => {
    bus.on('approval.requested', (event) => resolve(event.payload));
  });
}

describe('PiOperationAuthorizer.authorize', () => {
  it('allows a read without asking in manual mode', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'a.txt'), 'hello');
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer } = makeAuthorizer(folder);
    const decision = await authorizer.authorize(
      { toolCallId: 'c1', toolName: 'read', input: { path: 'a.txt' } },
      runContext(),
    );
    expect(decision).toEqual({ kind: 'allow' });
  });

  it('asks for a write, then allows it once the person approves', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer, stores, bus } = makeAuthorizer(folder);
    const call: GateToolCall = {
      toolCallId: 'c1',
      toolName: 'write',
      input: { path: 'new.txt', content: 'data' },
    };
    const approvalPromise = nextApproval(bus);
    const promise = authorizer.authorize(call, runContext());
    const approval = await approvalPromise;
    authorizer.decide(approval.id, 'allow_once');
    expect(await promise).toEqual({ kind: 'allow' });
    expect(stores.journal.intents).toHaveLength(1);
  });

  it('denies a write when the person denies the approval', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer, bus } = makeAuthorizer(folder);
    const approvalPromise = nextApproval(bus);
    const promise = authorizer.authorize(
      { toolCallId: 'c1', toolName: 'write', input: { path: 'new.txt', content: 'data' } },
      runContext(),
    );
    const approval = await approvalPromise;
    authorizer.decide(approval.id, 'deny');
    const decision = await promise;
    expect(decision.kind).toBe('deny');
    expect((decision as { code: string }).code).toBe('USER_DENIED');
  });

  it('denies an operation whose folder is granted read-only', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'read' };
    const { authorizer } = makeAuthorizer(folder);
    const decision = await authorizer.authorize(
      { toolCallId: 'c1', toolName: 'write', input: { path: 'new.txt', content: 'data' } },
      runContext(),
    );
    expect(decision.kind).toBe('deny');
    expect((decision as { code: string }).code).toBe('ACCESS_NOT_GRANTED');
  });

  it('activates a session rule on allow_session and lets the next call through', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer, stores, bus } = makeAuthorizer(folder);

    const approvalPromise = nextApproval(bus);
    const first = authorizer.authorize(
      { toolCallId: 'c1', toolName: 'write', input: { path: 'a.txt', content: 'x' } },
      runContext(),
    );
    const approval = await approvalPromise;
    expect(approval.rule).not.toBeNull();
    authorizer.decide(approval.id, 'allow_session');
    expect(await first).toEqual({ kind: 'allow' });
    expect(stores.rules.added).toHaveLength(0); // session rules live in SessionRules, not the store
    // The second identical write is now covered by the session rule (no approval).
    const second = await authorizer.authorize(
      { toolCallId: 'c2', toolName: 'write', input: { path: 'a.txt', content: 'x' } },
      runContext(),
    );
    expect(second).toEqual({ kind: 'allow' });
  });

  it('gates plan tools by the agent policy', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const enabled = makeAuthorizer(folder);
    expect(
      await enabled.authorizer.authorize(
        { toolCallId: 'c1', toolName: 'plan__create', input: {} },
        runContext(),
      ),
    ).toEqual({ kind: 'allow' });
    const disabled = makeAuthorizer(folder, {
      scopeOverrides: { policy: { files: true, terminal: true, planning: false } },
    });
    const decision = await disabled.authorizer.authorize(
      { toolCallId: 'c1', toolName: 'plan__create', input: {} },
      runContext(),
    );
    expect(decision.kind).toBe('deny');
    expect((decision as { code: string }).code).toBe('TOOL_DISABLED');
  });

  it('denies artifact.save when artifacts are not wired', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer } = makeAuthorizer(folder, { artifactsEnabled: false });
    const decision = await authorizer.authorize(
      { toolCallId: 'c1', toolName: 'artifact__save', input: {} },
      runContext(),
    );
    expect(decision.kind).toBe('deny');
  });

  it('records the outcome and closes the audit row', async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'a.txt'), 'hello');
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer, stores } = makeAuthorizer(folder);
    await authorizer.authorize(
      { toolCallId: 'c1', toolName: 'read', input: { path: 'a.txt' } },
      runContext(),
    );
    const row = [...stores.toolCalls.rows.values()][0]!;
    authorizer.recordOutcome('c1', 'succeeded');
    expect(stores.journal.outcomes).toEqual([{ id: row.id, outcome: 'succeeded' }]);
    expect(stores.toolCalls.rows.get(row.id)!.status).toBe('succeeded');
  });

  it('denies a path the guard refuses as unsafe syntax', async () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer } = makeAuthorizer(folder);
    // A control character is refused by the guard's syntax check (a deny, never a throw).
    const decision = await authorizer.authorize(
      { toolCallId: 'c1', toolName: 'read', input: { path: 'bad\u0000name.txt' } },
      runContext(),
    );
    expect(decision.kind).toBe('deny');
    expect((decision as { code: string }).code).toBe('PATH_DENIED');
  });
});

describe('PiOperationAuthorizer.decide', () => {
  it('throws when the approval is unknown', () => {
    const dir = tempDir();
    const folder: GrantedFolder = { id: 'fld_1', path: dir, access: 'write' };
    const { authorizer } = makeAuthorizer(folder);
    expect(() => authorizer.decide('nope', 'allow_once')).toThrow();
  });
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

it('refuses changes to an existing target while approval is pending without recording intent', async () => {
  const dir = tempDir();
  const path = join(dir, 'a.txt');
  writeFileSync(path, 'before');
  const { authorizer, stores, bus } = makeAuthorizer({ id: 'fld_1', path: dir, access: 'write' });
  const waiting = nextApproval(bus);
  const pending = authorizer.authorize(
    { toolCallId: 'c', toolName: 'write', input: { path: 'a.txt', content: 'after' } },
    runContext(),
  );
  const approval = await waiting;
  writeFileSync(path, 'changed');
  authorizer.decide(approval.id, 'allow_session');
  expect((await pending).kind).toBe('deny');
  expect(stores.journal.intents).toHaveLength(0);
});
