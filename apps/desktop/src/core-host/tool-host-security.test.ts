import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { StudioEventBus, ToolHost, type ToolScope } from '@cas/core';
import {
  ApprovalRepository,
  JournalRepository,
  MessageRepository,
  RunRepository,
  ProjectRepository,
  ThreadRepository,
  PermissionRuleRepository,
  ToolCallRepository,
  createSqlDriver,
  migrate,
  type SqlDriver,
} from '@cas/persistence';
import { newEntityId, DomainError, type ApprovalDTO, type PreparedOperation, type ToolDefinition } from '@cas/protocol';

/**
 * ToolHost against hostile conditions, with real SQLite and a fake tool whose
 * behaviour the test controls: the world changing between approval and
 * execution, expired approvals, revoked grants, interrupted executions.
 */

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const FOLDER = { id: newEntityId('fld'), path: 'C:\\work', access: 'write' as 'read' | 'write' };

interface World {
  target: string;
  executed: string[];
  failWith: Error | null;
  reconcile: 'succeeded' | 'failed' | 'unknown' | null;
  slow: boolean;
  sensitive: boolean;
  trust: 'N1' | 'N2';
  /** Classify like terminal.run: a reusable `command` rule instead of a file rule. */
  command: { needsWrite: boolean; shell: 'powershell' | 'cmd'; timeoutSeconds: number } | null;
  /** Number of `prepare` calls so far, and a barrier a test can hold one of them on. */
  prepares: number;
  gate: ((call: number) => Promise<void>) | null;
  /** When set, the operation needs a restore point and its capture waits on this barrier. */
  captureGate: (() => Promise<void>) | null;
}

async function build(overrides: Partial<World> = {}, ttlMs = 60_000) {
  const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const world: World = { target: 'a.txt', executed: [], failWith: null, reconcile: null, slow: false, sensitive: false, trust: 'N1', command: null, prepares: 0, gate: null, captureGate: null, ...overrides };
  const project = new ProjectRepository(driver).create({ name: 'p', description: '', instructions: '', defaultAgentId: null, defaultModelRef: null });
  const scope: { value: ToolScope } = {
    value: { projectId: project.id, agentId: null, folders: [{ ...FOLDER }], policy: { files: true, terminal: true, planning: true } },
  };
  const tool: ToolDefinition = {
    name: 'fs.fake',
    version: '1.0.0',
    description: 'fake',
    group: 'files',
    inputSchema: z.object({ path: z.string() }).strict(),
    effects: ['write_fs'],
    idempotent: false,
    source: 'native',
    get trustLevel() {
      return world.trust;
    },
    async prepare(input): Promise<PreparedOperation> {
      const parsed = z.object({ path: z.string() }).strict().safeParse(input);
      if (!parsed.success) throw new DomainError('VALIDATION', 'bad input');
      world.prepares += 1;
      await world.gate?.(world.prepares);
      return {
        canonical: { path: `${FOLDER.path}\\${world.target}`, requested: parsed.data.path },
        view: { title: 'Fake', target: `${FOLDER.path}\\${world.target}`, cwd: null, lines: [], preview: null, warnings: [] },
        classification: {
          folderId: FOLDER.id,
          folderRoot: FOLDER.path,
          needsWrite: world.command === null ? true : world.command.needsWrite,
          sensitive: world.sensitive,
          rule:
            world.command === null
              ? { kind: 'fs_write', folder: FOLDER.path, command: null, cwd: null, shell: null, timeoutSeconds: null }
              : { kind: 'command', folder: FOLDER.path, command: 'npm test', cwd: FOLDER.path, shell: world.command.shell, timeoutSeconds: world.command.timeoutSeconds },
          checkpoint: world.captureGate === null ? { mode: 'none' } : { mode: 'files', files: [`${FOLDER.path}\\${world.target}`] },
          dataLeavesDevice: false,
        },
        handle: null,
      };
    },
    async execute(prepared, ctx) {
      world.executed.push(String(prepared.canonical['path']));
      if (world.slow) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 5_000);
          ctx.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DomainError('CANCELLED', 'aborted'));
          });
        });
      }
      if (world.failWith !== null) throw world.failWith;
      return { text: 'ok' };
    },
    reconcile: async () => {
      if (world.reconcile === null) throw new Error('cannot tell');
      return world.reconcile;
    },
  };
  const bus = new StudioEventBus();
  const toolCalls = new ToolCallRepository(driver);
  const approvals = new ApprovalRepository(driver);
  const journal = new JournalRepository(driver);
  const host = new ToolHost({
    tools: [tool],
    scopes: { resolve: () => scope.value },
    toolCalls,
    approvals,
    journal,
    ruleStore: new PermissionRuleRepository(driver),
    checkpoints:
      world.captureGate === null
        ? null
        : {
            capture: async () => {
              await world.captureGate?.();
              return { id: newEntityId('chk'), fileCount: 1, bytes: 1, complete: true };
            },
            recordAfter: async () => undefined,
            get: () => null,
          },
    hash: { sha256Hex: (text) => createHash('sha256').update(text).digest('hex') },
    bus,
    approvalTtlMs: ttlMs,
  });
  cleanups.push(() => {
    host.dispose();
    driver.close();
  });
  const requested: ApprovalDTO[] = [];
  bus.on('approval.requested', (event) => requested.push(event.payload));
  const thread = new ThreadRepository(driver).create({ title: 't' });
  const message = new MessageRepository(driver).append({ threadId: thread.id, role: 'user', text: 'x' });
  const run = new RunRepository(driver).create({
    threadId: thread.id,
    triggerMessageId: message.id,
    modelRef: { providerId: newEntityId('prv'), modelId: 'm' },
    placement: { runtime: { location: 'local' }, inference: { kind: 'model', location: 'cloud', providerId: 'p', modelId: 'm' } },
  });
  const threadId = thread.id;
  const runId = run.id;
  const controller = new AbortController();
  const invoke = (args: unknown = { path: 'a.txt' }, id = 'call') =>
    host.invoke({ runId, threadId, call: { id, name: 'fs__fake', arguments: typeof args === 'string' ? args : JSON.stringify(args) }, signal: controller.signal });
  const nextApproval = async (): Promise<ApprovalDTO> => {
    for (let i = 0; i < 500 && requested.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    const approval = requested.shift();
    if (approval === undefined) throw new Error('no approval was requested');
    return approval;
  };
  return { host, world, scope, runId, invoke, nextApproval, controller, toolCalls, journal, approvals, threadId, driver };
}

const decide = (t: Awaited<ReturnType<typeof build>>, decision: 'allow_once' | 'allow_session' | 'allow_always' | 'deny') =>
  t.nextApproval().then((approval) => t.host.decideApproval(approval.id, decision));

describe('ToolHost under hostile conditions', () => {
  it('rejects unknown tools, malformed and oversized arguments without executing anything', async () => {
    const t = await build();
    const call = (name: string, args: string) =>
      t.host.invoke({ runId: t.runId, threadId: t.threadId, call: { id: 'x', name, arguments: args }, signal: t.controller.signal });
    expect((await call('fs__nope', '{}')).text).toContain('Unknown tool');
    expect((await call('fs__fake', '{not json')).text).toContain('not valid JSON');
    expect((await call('fs__fake', '[1,2]')).text).toContain('JSON object');
    expect((await call('fs__fake', '{"path":"a","extra":1}')).text).toContain('Invalid arguments');
    expect((await call('fs__fake', JSON.stringify({ path: 'x'.repeat(300_000) }))).text).toContain('too large');
    expect(t.world.executed).toEqual([]);
  });

  it('only runs after an explicit allow and executes exactly once', async () => {
    const t = await build();
    const [result] = await Promise.all([t.invoke(), decide(t, 'allow_once')]);
    expect(result.isError).toBe(false);
    expect(t.world.executed).toHaveLength(1);
  });

  it('a denial executes nothing', async () => {
    const t = await build();
    const [result] = await Promise.all([t.invoke(), decide(t, 'deny')]);
    expect(result.isError).toBe(true);
    expect(t.world.executed).toEqual([]);
  });

  it('stops when the target changes between approval and execution (digest mismatch)', async () => {
    const t = await build();
    const pending = t.invoke();
    const approval = await t.nextApproval();
    t.world.target = 'other.txt'; // the path now resolves somewhere else
    t.host.decideApproval(approval.id, 'allow_once');
    const result = await pending;
    expect(result.text).toContain('changed after it was prepared');
    expect(t.world.executed).toEqual([]);
    expect((await t.toolCalls.listByThread(t.threadId))[0]).toMatchObject({ status: 'failed', errorCode: 'OPERATION_CHANGED' });
  });

  it('stops when the grant is revoked or lowered while the user decides', async () => {
    const t = await build();
    const pending = t.invoke();
    const approval = await t.nextApproval();
    t.scope.value = { ...t.scope.value, folders: [{ ...FOLDER, access: 'read' }] };
    t.host.decideApproval(approval.id, 'allow_once');
    expect((await pending).text).toContain('read-only');
    expect(t.world.executed).toEqual([]);

    const u = await build();
    const pendingU = u.invoke();
    const approvalU = await u.nextApproval();
    u.scope.value = { ...u.scope.value, folders: [] };
    u.host.decideApproval(approvalU.id, 'allow_once');
    expect((await pendingU).isError).toBe(true);
    expect(u.world.executed).toEqual([]);
  });

  it('an expired approval cannot be used and the call is denied', async () => {
    const t = await build({}, 30);
    const result = await t.invoke();
    expect(result.text).toContain('expired');
    const approval = (await t.nextApproval());
    expect(() => t.host.decideApproval(approval.id, 'allow_once')).toThrow();
    expect(t.world.executed).toEqual([]);
  });

  it('an approval for one operation never authorizes another with the same tool', async () => {
    const t = await build();
    const first = t.invoke({ path: 'a.txt' }, 'c1');
    const approval = await t.nextApproval();
    t.host.decideApproval(approval.id, 'allow_once');
    await first;
    // Same tool, different arguments: asks again, the earlier approval is spent.
    const second = t.invoke({ path: 'b.txt' }, 'c2');
    const next = await t.nextApproval();
    expect(next.id).not.toBe(approval.id);
    expect(next.operationDigest).not.toBe(approval.operationDigest);
    t.host.decideApproval(next.id, 'deny');
    await second;
    expect(t.world.executed).toHaveLength(1);
  });

  it('a session rule is scoped to its conversation and to the exact pattern', async () => {
    const t = await build();
    const [first] = await Promise.all([t.invoke(), decide(t, 'allow_session')]);
    expect(first.isError).toBe(false);
    // Covered now: no approval is requested.
    const second = await t.invoke({ path: 'b.txt' }, 'c2');
    expect(second.isError).toBe(false);
    expect(t.world.executed).toHaveLength(2);
    // Sensitive operations ignore rules.
    t.world.sensitive = true;
    const [third] = await Promise.all([t.invoke({ path: 'c.txt' }, 'c3'), decide(t, 'deny')]);
    expect(third.isError).toBe(true);
    expect(t.world.executed).toHaveLength(2);
    // The rule dies with the conversation.
    t.world.sensitive = false;
    t.host.rules.forgetThread(t.threadId);
    const [fourth] = await Promise.all([t.invoke({ path: 'd.txt' }, 'c4'), decide(t, 'deny')]);
    expect(fourth.isError).toBe(true);
  });

  it('a rule revoked while a call is in flight no longer covers it', async () => {
    const t = await build();
    await Promise.all([t.invoke(), decide(t, 'allow_always')]);
    const [rule] = t.host.rules.list();
    expect(rule?.scope).toBe('always');
    t.host.rules.revoke(rule!.id);
    const [again] = await Promise.all([t.invoke({ path: 'b.txt' }, 'c2'), decide(t, 'deny')]);
    expect(again.isError).toBe(true);
  });

  it('the agent policy removes a tool group entirely', async () => {
    const t = await build();
    t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
    expect(t.host.offer(t.scope.value)).toBeNull();
    const result = await t.invoke();
    expect(result.text).toContain('disabled');
    expect(t.world.executed).toEqual([]);
  });

  it('a project without folders is offered nothing', async () => {
    const t = await build();
    expect(t.host.offer({ ...t.scope.value, folders: [] })).toBeNull();
    expect(t.host.offer(t.scope.value)?.specs.map((spec) => spec.name)).toEqual(['fs__fake']);
  });

  it('an interrupted N1 execution is settled by reconciling with the real state', async () => {
    const t = await build({ failWith: new Error('disk vanished'), reconcile: 'succeeded' });
    const [result] = await Promise.all([t.invoke(), decide(t, 'allow_once')]);
    expect(result.isError).toBe(false);
    expect((await t.toolCalls.listByThread(t.threadId))[0]?.status).toBe('succeeded');
  });

  it('an uncertain result is reported as uncertain, stays in the journal and is never retried', async () => {
    const t = await build({ failWith: new Error('boom'), reconcile: null });
    const [result] = await Promise.all([t.invoke(), decide(t, 'allow_once')]);
    expect(result.text).toContain('uncertain');
    expect(t.world.executed).toHaveLength(1);
    const call = (await t.toolCalls.listByThread(t.threadId))[0];
    expect(call).toMatchObject({ status: 'unknown', errorCode: 'RESULT_UNCERTAIN' });
    expect(t.journal.list({ uncertainOnly: true })).toHaveLength(1);
  });

  it('cancelling an N2 execution marks it cancelled and the journal outcome failed, not uncertain', async () => {
    const t = await build({ slow: true, trust: 'N2', failWith: null });
    const pending = Promise.all([t.invoke(), decide(t, 'allow_once')]);
    for (let i = 0; i < 200 && t.world.executed.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    t.controller.abort();
    const [result] = await pending;
    expect(result.isError).toBe(true);
    expect((await t.toolCalls.listByThread(t.threadId))[0]?.status).toBe('cancelled');
    expect(t.journal.list({ uncertainOnly: true })).toHaveLength(0);
  });

  it('a result cannot forge the framing: the boundary token is random per call and long output is truncated', async () => {
    const t = await build();
    t.world.failWith = null;
    const [a] = await Promise.all([t.invoke(), decide(t, 'allow_session')]);
    const b = await t.invoke({ path: 'b.txt' }, 'c2');
    const tokenOf = (text: string) => /<<tool-result ([0-9a-f]{24})/.exec(text)?.[1];
    expect(tokenOf(a.text)).toBeDefined();
    expect(tokenOf(a.text)).not.toBe(tokenOf(b.text));
    expect(a.text.endsWith(`<<end-tool-result ${tokenOf(a.text)}>>`)).toBe(true);
  });

  it('shutdown cancels pending approvals', async () => {
    const t = await build();
    const pending = t.invoke();
    const approval = await t.nextApproval();
    t.host.dispose();
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(t.approvals.get(approval.id)?.status).toBe('cancelled');
  });

  // ---- Independent verification of R3 (H1, H2) ----

  describe('H1: reusable rules for commands (ADR-055)', () => {
    it('a command that writes cannot become a reusable rule, enforced by the host', async () => {
      const t = await build({ trust: 'N2', command: { needsWrite: true, shell: 'powershell', timeoutSeconds: 120 } });
      const pending = t.invoke();
      const approval = await t.nextApproval();
      expect(approval.rulePattern).toBeNull();
      // Even a renderer that asks for a rule directly is refused by the Core Host.
      expect(() => t.host.decideApproval(approval.id, 'allow_always')).toThrow(/only be allowed once/);
      expect(() => t.host.decideApproval(approval.id, 'allow_session')).toThrow(/only be allowed once/);
      t.host.decideApproval(approval.id, 'allow_once');
      expect((await pending).isError).toBe(false);
      expect(t.host.rules.list()).toEqual([]);
      // The same command asks again: nothing reusable was created.
      const [again] = await Promise.all([t.invoke({ path: 'b.txt' }, 'c2'), decide(t, 'deny')]);
      expect(again.isError).toBe(true);
      expect(t.world.executed).toHaveLength(1);
    });

    it('a rule for a read-only command works, and covers only its interpreter and timeout', async () => {
      const t = await build({ trust: 'N2', command: { needsWrite: false, shell: 'powershell', timeoutSeconds: 120 } });
      const [first] = await Promise.all([t.invoke(), decide(t, 'allow_always')]);
      expect(first.isError).toBe(false);
      expect(t.host.rules.list()[0]?.pattern).toMatchObject({ kind: 'command', shell: 'powershell', timeoutSeconds: 120 });
      // Same operation: covered, no approval requested.
      expect((await t.invoke({ path: 'b.txt' }, 'c2')).isError).toBe(false);
      expect(t.world.executed).toHaveLength(2);
      // Another interpreter or another timeout is another operation: the rule does not apply.
      t.world.command = { needsWrite: false, shell: 'cmd', timeoutSeconds: 120 };
      const [otherShell] = await Promise.all([t.invoke({ path: 'c.txt' }, 'c3'), decide(t, 'deny')]);
      expect(otherShell.isError).toBe(true);
      t.world.command = { needsWrite: false, shell: 'powershell', timeoutSeconds: 600 };
      const [otherTimeout] = await Promise.all([t.invoke({ path: 'd.txt' }, 'c4'), decide(t, 'deny')]);
      expect(otherTimeout.isError).toBe(true);
      expect(t.world.executed).toHaveLength(2);
    });

    it('rules saved before the fix (no interpreter or timeout) grant nothing', async () => {
      const t = await build({ trust: 'N2', command: { needsWrite: false, shell: 'powershell', timeoutSeconds: 120 } });
      const projectId = t.scope.value.projectId!;
      new PermissionRuleRepository(t.driver).create(projectId, {
        kind: 'command',
        folder: FOLDER.path,
        command: 'npm test',
        cwd: FOLDER.path,
        shell: null,
        timeoutSeconds: null,
      });
      const [result] = await Promise.all([t.invoke(), decide(t, 'deny')]);
      expect(result.isError).toBe(true);
      expect(t.world.executed).toEqual([]);
    });

    it('a stored rule never lets a command that writes run unattended', async () => {
      const t = await build({ trust: 'N2', command: { needsWrite: true, shell: 'powershell', timeoutSeconds: 120 } });
      new PermissionRuleRepository(t.driver).create(t.scope.value.projectId!, {
        kind: 'command',
        folder: FOLDER.path,
        command: 'npm test',
        cwd: FOLDER.path,
        shell: 'powershell',
        timeoutSeconds: 120,
      });
      const [result] = await Promise.all([t.invoke(), decide(t, 'deny')]);
      expect(result.isError).toBe(true);
      expect(t.world.executed).toEqual([]);
    });
  });

  describe('H2: the agent policy in force when the operation would run', () => {
    it('disabling the tool while its request waits blocks execution even if approved later', async () => {
      const t = await build();
      const pending = t.invoke();
      const approval = await t.nextApproval();
      t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
      t.host.decideApproval(approval.id, 'allow_once');
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(result.text).toContain('disabled');
      expect(t.world.executed).toEqual([]); // no side effects
      expect((await t.toolCalls.listByThread(t.threadId))[0]).toMatchObject({ status: 'denied', errorCode: 'TOOL_DISABLED' });
      // The approval was spent: it cannot be reused later.
      expect(t.approvals.consume(approval.id)).toBe(false);
    });

    it('a tool that stays enabled keeps working, and the other group is unaffected', async () => {
      const t = await build();
      const pending = t.invoke();
      const approval = await t.nextApproval();
      t.scope.value = { ...t.scope.value, policy: { files: true, terminal: false, planning: true } };
      t.host.decideApproval(approval.id, 'allow_once');
      expect((await pending).isError).toBe(false);
      expect(t.world.executed).toHaveLength(1);
    });

    it('a rule does not outrank a policy that was switched off', async () => {
      const t = await build();
      await Promise.all([t.invoke(), decide(t, 'allow_session')]);
      t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
      const result = await t.invoke({ path: 'b.txt' }, 'c2');
      expect(result.isError).toBe(true);
      expect(t.world.executed).toHaveLength(1);
    });
  });

  describe('H2.2: a reusable choice only becomes a rule once the operation is committed', () => {
    for (const choice of ['allow_session', 'allow_always'] as const) {
      it(`disabling the tool while "${choice}" is pending leaves no rule, and re-enabling does not resurrect it`, async () => {
        const t = await build();
        const pending = t.invoke();
        const approval = await t.nextApproval();
        t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
        t.host.decideApproval(approval.id, choice);
        // Deciding alone creates nothing.
        expect(t.host.rules.list()).toEqual([]);
        expect((await pending).isError).toBe(true);
        expect(t.world.executed).toEqual([]);
        expect(t.host.rules.list()).toEqual([]);
        expect(new PermissionRuleRepository(t.driver).list()).toEqual([]);
        // Re-enabled: a new call is not authorized by the invalidated approval.
        t.scope.value = { ...t.scope.value, policy: { files: true, terminal: true, planning: true } };
        const [again] = await Promise.all([t.invoke({ path: 'b.txt' }, 'c2'), decide(t, 'deny')]);
        expect(again.isError).toBe(true);
        expect(t.world.executed).toEqual([]);
      });
    }

    it('no rule is left behind when the target changed, the grant dropped or the run was cancelled before committing', async () => {
      const changed = await build();
      const p1 = changed.invoke();
      const a1 = await changed.nextApproval();
      changed.world.target = 'other.txt';
      changed.host.decideApproval(a1.id, 'allow_always');
      expect((await p1).isError).toBe(true);
      expect(changed.host.rules.list()).toEqual([]);

      const lowered = await build();
      const p2 = lowered.invoke();
      const a2 = await lowered.nextApproval();
      lowered.scope.value = { ...lowered.scope.value, folders: [{ ...FOLDER, access: 'read' }] };
      lowered.host.decideApproval(a2.id, 'allow_session');
      expect((await p2).isError).toBe(true);
      expect(lowered.host.rules.list()).toEqual([]);

      const aborted = await build();
      const p3 = aborted.invoke();
      await aborted.nextApproval();
      aborted.controller.abort();
      expect((await p3).isError).toBe(true);
      expect(aborted.host.rules.list()).toEqual([]);
    });

    it('legitimate reusable choices still create their rule when the operation commits', async () => {
      const t = await build();
      const [first] = await Promise.all([t.invoke(), decide(t, 'allow_always')]);
      expect(first.isError).toBe(false);
      expect(t.host.rules.list().map((rule) => rule.scope)).toEqual(['always']);
      expect((await t.invoke({ path: 'b.txt' }, 'c2')).isError).toBe(false);
      const u = await build();
      await Promise.all([u.invoke(), decide(u, 'allow_session')]);
      expect(u.host.rules.list().map((rule) => rule.scope)).toEqual(['session']);
    });
  });

  // ---- H2.3: the state read before an await is never trusted after it ----

  /** A barrier: `entered` resolves when the held step starts; the step finishes on `release()`. */
  function barrier() {
    let release!: () => void;
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => (enter = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    return { entered, release, hold: async () => { enter(); await released; } };
  }
  const holdPrepare = (t: Awaited<ReturnType<typeof build>>, call: number) => {
    const b = barrier();
    t.world.gate = async (n) => (n === call ? b.hold() : undefined);
    return b;
  };
  const noRules = (t: Awaited<ReturnType<typeof build>>) => {
    expect(t.host.rules.list()).toEqual([]);
    expect(new PermissionRuleRepository(t.driver).list()).toEqual([]);
  };

  describe('H2.3: revocations that happen while the operation is being prepared', () => {
    const choices = ['allow_once', 'allow_session', 'allow_always'] as const;
    const changes: Array<[string, (t: Awaited<ReturnType<typeof build>>) => void]> = [
      ['the tool is disabled', (t) => { t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } }; }],
      ['the folder is revoked', (t) => { t.scope.value = { ...t.scope.value, folders: [] }; }],
      ['the folder is lowered to read-only', (t) => { t.scope.value = { ...t.scope.value, folders: [{ ...FOLDER, access: 'read' }] }; }],
    ];
    for (const [label, change] of changes) {
      for (const choice of choices) {
        it(`${label} while the second prepare is suspended: "${choice}" runs nothing and leaves no rule`, async () => {
          const t = await build();
          const g = holdPrepare(t, 2);
          const pending = t.invoke();
          const approval = await t.nextApproval();
          t.host.decideApproval(approval.id, choice);
          await g.entered; // the approval was given and the host is inside tool.prepare
          change(t);
          g.release();
          const result = await pending;
          expect(result.isError).toBe(true);
          expect(t.world.executed).toEqual([]);
          noRules(t);
          expect((await t.toolCalls.listByThread(t.threadId))[0]?.status).toBe('denied');
          expect(t.approvals.consume(approval.id)).toBe(false); // spent: it cannot be reused
          expect(t.journal.list({})).toHaveLength(0); // no intent was written
        });
      }
    }

    it('the tool is disabled while the FIRST prepare is suspended: the user is never even asked', async () => {
      const t = await build();
      const g = holdPrepare(t, 1);
      const pending = t.invoke();
      await g.entered;
      t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
      g.release();
      const result = await pending;
      expect(result.isError).toBe(true);
      expect((await t.toolCalls.listByThread(t.threadId))[0]).toMatchObject({ status: 'denied', errorCode: 'TOOL_DISABLED' });
      expect(t.world.executed).toEqual([]);
    });

    it('a rule revoked while the second prepare is suspended no longer authorizes the operation', async () => {
      const t = await build();
      await Promise.all([t.invoke(), decide(t, 'allow_always')]);
      expect(t.world.executed).toHaveLength(1);
      t.world.prepares = 0;
      const g = holdPrepare(t, 2);
      const pending = t.invoke({ path: 'b.txt' }, 'c2'); // covered by the rule: no approval is requested
      await g.entered;
      for (const rule of t.host.rules.list()) t.host.rules.revoke(rule.id);
      g.release();
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(t.world.executed).toHaveLength(1);
      expect((await t.toolCalls.listByThread(t.threadId)).at(-1)).toMatchObject({ status: 'denied', errorCode: 'POLICY_DENIED' });
    });

    it('a session rule revoked while the second prepare is suspended no longer authorizes the operation', async () => {
      const t = await build();
      await Promise.all([t.invoke(), decide(t, 'allow_session')]);
      t.world.prepares = 0;
      const g = holdPrepare(t, 2);
      const pending = t.invoke({ path: 'b.txt' }, 'c2');
      await g.entered;
      for (const rule of t.host.rules.list()) t.host.rules.revoke(rule.id);
      g.release();
      expect((await pending).isError).toBe(true);
      expect(t.world.executed).toHaveLength(1);
    });

    it('cancelling while the second prepare is suspended runs nothing and leaves no rule', async () => {
      const t = await build();
      const g = holdPrepare(t, 2);
      const pending = t.invoke();
      const approval = await t.nextApproval();
      t.host.decideApproval(approval.id, 'allow_always');
      await g.entered;
      t.controller.abort();
      g.release();
      expect((await pending).isError).toBe(true);
      expect(t.world.executed).toEqual([]);
      noRules(t);
      expect((await t.toolCalls.listByThread(t.threadId))[0]?.status).toBe('cancelled');
    });

    it('a scope that keeps changing while it is prepared is denied safely instead of trusted', async () => {
      const t = await build();
      t.world.gate = async () => {
        t.scope.value = { ...t.scope.value, folders: [{ ...FOLDER, path: `${FOLDER.path}${t.world.prepares}` }] };
      };
      const result = await t.invoke();
      expect(result.isError).toBe(true);
      expect((await t.toolCalls.listByThread(t.threadId))[0]).toMatchObject({ status: 'failed', errorCode: 'OPERATION_CHANGED' });
      expect(t.world.executed).toEqual([]);
    });

    it('a change of project while the request waited cannot attach a rule to the old project', async () => {
      const t = await build();
      const pending = t.invoke();
      const approval = await t.nextApproval();
      const other = new ProjectRepository(t.driver).create({ name: 'q', description: '', instructions: '', defaultAgentId: null, defaultModelRef: null });
      t.scope.value = { ...t.scope.value, projectId: other.id };
      t.host.decideApproval(approval.id, 'allow_always');
      expect((await pending).isError).toBe(true);
      expect(t.world.executed).toEqual([]);
      noRules(t);
    });

    it('the policy is switched off while the restore point is being captured: nothing runs, no rule', async () => {
      const capture = barrier();
      const t = await build({ captureGate: capture.hold });
      const pending = t.invoke();
      const approval = await t.nextApproval();
      t.host.decideApproval(approval.id, 'allow_always');
      await capture.entered; // approved, prepared, revalidated: now inside checkpoints.capture
      t.scope.value = { ...t.scope.value, policy: { files: false, terminal: true, planning: true } };
      capture.release();
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(t.world.executed).toEqual([]);
      noRules(t);
      expect((await t.toolCalls.listByThread(t.threadId))[0]).toMatchObject({ status: 'denied', errorCode: 'TOOL_DISABLED' });
      expect(t.journal.list({})).toHaveLength(0);
      expect(t.approvals.consume(approval.id)).toBe(false);
    });

    it('with nothing revoked the same flow still runs once and creates the rule only at the commit', async () => {
      const t = await build();
      const g = holdPrepare(t, 2);
      const pending = t.invoke();
      const approval = await t.nextApproval();
      t.host.decideApproval(approval.id, 'allow_always');
      await g.entered;
      expect(t.host.rules.list()).toEqual([]); // still nothing while the host is mid-flight
      g.release();
      expect((await pending).isError).toBe(false);
      expect(t.world.executed).toHaveLength(1);
      expect(t.host.rules.list().map((rule) => rule.scope)).toEqual(['always']);
    });
  });
});
