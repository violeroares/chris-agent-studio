import type { EngineMetrics } from '@cas/core';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { JournalEntryDTO, MessageDTO, PlanDTO } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool } from './tools-test-harness';

/**
 * The Pi engine end to end (ADR-111): a real Pi session — agent loop, native
 * tools under CAS Operations, the permissions gate, the product tools, the
 * session persistence — with the model scripted. This is the product coverage
 * the old engine's suites carried, on the engine the app now runs.
 */
afterEach(runCleanups);

describe('the Pi engine end to end', () => {
  it('answers a message and persists the assistant text', async () => {
    const folder = tempDir();
    const ctx = await setup({ script: [() => say('hola mundo')] });
    const { thread } = await ctx.project(folder, 'read');
    const run = await ctx.runUntilSettled(thread.id, 'say hi');
    expect(run.status).toBe('completed');
    const { messages } = await ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId: thread.id });
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[1]?.text).toBe('hola mundo');
    expect(messages[1]?.status).toBe('complete');
  });

  it('keeps Pi message boundaries and tool placement across a reload', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'source.txt'), 'sample');
    const ctx = await setup({
      script: [
        () => [...say('Inspecting').slice(0, 1), ...useTool('read-once', 'read', { path: 'source.txt' })],
        () => say('Finished'),
      ],
    });
    const { thread } = await ctx.project(folder, 'write');
    await ctx.runUntilSettled(thread.id, 'inspect and finish');
    const result = await ctx.call<{ messages: MessageDTO[] }>('messages.list', {threadId: thread.id});
    const answer = result.messages.at(-1);
    expect(answer?.boundaries?.map(({ offset }) => offset)).toEqual([0,10]);
    expect((await ctx.toolCalls(thread.id))[0]?.textOffset).toBe(10);
    expect(answer?.boundaries?.[1]?.afterCallId).toBe('read-once');
  });

  it('streams the answer as run deltas on the bus', async () => {
    const folder = tempDir();
    const ctx = await setup({ script: [() => say('pedacito')] });
    const { thread } = await ctx.project(folder, 'read');
    const deltas: string[] = [];
    ctx.services.bus.on('run.delta', (event) => {
      if (event.payload.part === 'text') deltas.push(event.payload.text);
    });
    const run = await ctx.runUntilSettled(thread.id, 'say');
    expect(run.status).toBe('completed');
    expect(deltas.join('')).toBe('pedacito');
  });

  it('runs a read tool inside the granted folder and the model sees the result', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'a.txt'), 'contenido secreto');
    const ctx = await setup({
      script: [() => useTool('t1', 'read', { path: 'a.txt' }), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'read it');
    expect(run.status).toBe('completed');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls).toHaveLength(1);
    // The ledger keeps the CAS name of the operation.
    expect(calls[0]?.toolName).toBe('fs.read_file');
    expect(calls[0]?.status).toBe('succeeded');
    expect(calls[0]?.operationDigest).toMatch(/^[0-9a-f]{64}$/);
    // The tool result travelled back to the model.
    const last = ctx.requests.at(-1);
    expect(last).toBeDefined();
    expect(JSON.stringify(last!.messages.at(-1))).toContain('contenido secreto');
  });

  it('refuses to read outside the granted folders', async () => {
    const folder = tempDir();
    const outside = tempDir();
    writeFileSync(join(outside, 'private.txt'), 'no tuyo');
    const ctx = await setup({
      script: [() => useTool('t1', 'read', { path: join(outside, 'private.txt') }), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'read outside');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.status).not.toBe('succeeded');
  });

  it('gives a delegated agent the parent read approval and refuses paths outside that scope', async () => {
    const folder = tempDir();
    const outside = tempDir();
    writeFileSync(join(folder, 'allowed.txt'), 'Granted evidence');
    writeFileSync(join(outside, 'denied.txt'), 'Private evidence');
    const ctx = await setup({
      script: [
        () => useTool('delegate-task', 'delegate', { task: 'Read the evidence' }),
        () => useTool('child-read', 'read', { path: 'allowed.txt' }),
        () => useTool('child-denied', 'read', { path: join(outside, 'denied.txt') }),
        () => say('Child finished'),
        () => say('Parent finished'),
      ],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    expect((await ctx.runUntilSettled(thread.id, 'Check evidence')).status).toBe('completed');
    expect(ctx.requests).toHaveLength(5);
    expect(JSON.stringify(ctx.requests[2]?.messages)).toContain('Granted evidence');
    expect(JSON.stringify(ctx.requests[3]?.messages)).not.toContain('Private evidence');
    expect(JSON.stringify(ctx.requests[4]?.messages)).toContain('Child finished');
  });

  it('writes after approval, journals it and checkpoints it', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'a.txt'), 'before');
    const ctx = await setup({
      script: [() => useTool('t1', 'write', { path: 'a.txt', content: 'after' }), () => say('done')],
    });
    const { project, thread } = await ctx.project(folder, 'write');
    const approvals = ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'edit the file');
    expect(run.status).toBe('completed');
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('after');
    expect(approvals).toHaveLength(1);
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.status).toBe('succeeded');
    expect(calls[0]?.checkpointId).not.toBeNull();
    const { entries } = await ctx.call<{ entries: JournalEntryDTO[] }>('journal.list', {
      threadId: thread.id,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.outcome).toBe('succeeded');
    // Undo: the checkpoint restores the previous state.
    const { checkpoints } = await ctx.call<{ checkpoints: { id: string }[] }>('checkpoints.list', {
      projectId: project.id,
    });
    expect(checkpoints).toHaveLength(1);
    await ctx.call('checkpoints.restore', { checkpointId: checkpoints[0]!.id });
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('before');
  });

  it('creates the first file after a persistent approval without invalidating its own scope', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [
        () => useTool('first-write', 'write', { path: 'index.html', content: '<h1>CAS</h1>' }),
        () => say('done'),
      ],
    });
    const { thread } = await ctx.project(folder, 'write');
    const approvals = ctx.answerApprovals('allow_always');
    const run = await ctx.runUntilSettled(thread.id, 'create index');
    expect(run.status).toBe('completed');
    expect(approvals).toHaveLength(1);
    expect((await ctx.toolCalls(thread.id))[0]?.status).toBe('succeeded');
    expect(readFileSync(join(folder, 'index.html'), 'utf8')).toBe('<h1>CAS</h1>');
    expect(JSON.stringify(ctx.requests[0])).toContain(
      process.platform === 'win32' ? 'powershell.exe' : '/bin/sh',
    );
  });

  it('a denial leaves the file untouched and tells the model', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('t1', 'write', { path: 'x.txt', content: 'x' }), () => say('ok')],
    });
    const { thread } = await ctx.project(folder, 'write');
    ctx.answerApprovals('deny');
    const run = await ctx.runUntilSettled(thread.id, 'write');
    expect(run.status).toBe('completed');
    expect(existsSync(join(folder, 'x.txt'))).toBe(false);
    const [call] = await ctx.toolCalls(thread.id);
    expect(call?.status).toBe('denied');
    // The model was told the call was denied, and answered anyway.
    const last = ctx.requests.at(-1);
    expect(JSON.stringify(last!.messages.at(-1))).toContain('denied');
  });

  it('writes to a read-only folder are denied without even asking', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('t1', 'write', { path: 'x.txt', content: 'x' }), () => say('ok')],
    });
    const { thread } = await ctx.project(folder, 'read');
    const approvals = ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'write');
    expect(existsSync(join(folder, 'x.txt'))).toBe(false);
    expect(approvals).toHaveLength(0);
    const [call] = await ctx.toolCalls(thread.id);
    expect(call?.status).toBe('denied');
  });

  it('edits a file with exact replacements', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'a.txt'), 'linea uno\nlinea dos\n');
    const ctx = await setup({
      script: [
        () => useTool('t1', 'edit', { path: 'a.txt', edits: [{ oldText: 'linea dos', newText: 'linea 2' }] }),
        () => say('done'),
      ],
    });
    const { thread } = await ctx.project(folder, 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'edit');
    expect(run.status).toBe('completed');
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('linea uno\nlinea 2\n');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.toolName).toBe('fs.edit');
    expect(calls[0]?.status).toBe('succeeded');
  });

  it('runs a terminal command under process supervision', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('t1', 'bash', { command: 'echo hola' }), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'write');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'run it');
    expect(run.status).toBe('completed');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.toolName).toBe('terminal.run');
    expect(calls[0]?.status).toBe('succeeded');
    expect(calls[0]?.view?.lines).toContainEqual({ label: 'exitCode', value: '0' });
    const last = ctx.requests.at(-1);
    expect(JSON.stringify(last!.messages.at(-1))).toContain('hola');
  });

  it('plans through the product tools', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [
        () =>
          useTool('t1', 'plan__create', {
            replaces: 0,
            title: 'Informe',
            tasks: [{ ref: 'a', title: 'Leer' }, { ref: 'b', title: 'Editar' }, { ref: 'c', title: 'Validar' }],
          }),
        () =>
          useTool('t2', 'plan__update', {
            plan: 1,
            v: 1,
            changes: [{ task: 't1', status: 'completed', evidence: 'leido' }],
          }),
        () => say('planned'),
      ],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'plan');
    expect(run.status).toBe('completed');
    // The product tools' authoritative store: the plan was created and updated.
    const { plans } = await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId: thread.id });
    expect(plans).toHaveLength(1);
    expect(plans[0]?.title).toBe('Informe');
    expect(plans[0]?.tasks.map((task) => [task.title, task.status])).toEqual([['Leer','completed'], ['Editar','pending'], ['Validar','pending']]);
  });

  it('reconciles the delivered summary once while leaving unrelated plan tasks open', async () => {
    const ctx = await setup({ script: [
      () => useTool('plan-create', 'plan__create', {
        replaces: 0, title: 'Informe',
        tasks: [{ ref: 'a', title: 'Presentar resumen' }, { ref: 'b', title: 'Validar posteriormente' }],
      }),
      () => say('Resumen entregado.'),
      () => useTool('review', 'plan__update', {
        plan: 1, v: 1, changes: [{ task: 't1', status: 'completed', evidence: 'Resumen entregado en este turno' }],
      }),
    ] });
    const { thread } = await ctx.project(tempDir(), 'read');
    expect((await ctx.runUntilSettled(thread.id, 'presenta el resumen')).status).toBe('completed');
    expect(ctx.requests).toHaveLength(3);
    expect(JSON.stringify(ctx.requests[2])).toContain('Your answer is already delivered');
    const { plans } = await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId: thread.id });
    expect(plans[0]?.tasks.map(({ status }) => status)).toEqual(['completed', 'pending']);
    const { messages } = await ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId: thread.id });
    expect(messages.at(-1)?.text).toBe('Resumen entregado.');
  });

  it('lets plan reconciliation correct a no-op and record a blocker without claiming completion', async () => {
    const ctx = await setup({ script: [
      () => useTool('create', 'plan__create', {
        replaces: 0, title: 'Research',
        tasks: [{ ref: 'dispatch', title: 'Dispatch research' }, { ref: 'validation', title: 'Validate missing evidence' }],
      }),
      () => say('Research dispatched. The findings omit validation.'),
      () => useTool('no-op', 'plan__update', { plan: 1, v: 1, changes: [{ task: 't1', status: 'pending' }] }),
      () => useTool('corrected', 'plan__update', { plan: 1, v: 1, changes: [
        { task: 't1', status: 'completed', evidence: 'Research dispatched' },
        { task: 't2', status: 'blocked', reason: 'Findings omit validation' },
      ] }),
    ] });
    const { thread } = await ctx.project(tempDir(), 'read');
    expect((await ctx.runUntilSettled(thread.id, 'Report progress honestly')).status).toBe('completed');
    expect(ctx.requests).toHaveLength(4);
    expect(JSON.stringify(ctx.requests[3])).toContain('No plan status changed');
    const { plans } = await ctx.call<{ plans: PlanDTO[] }>('plan.list', { threadId: thread.id });
    expect(plans[0]?.tasks.map(({ status }) => status)).toEqual(['completed', 'blocked']);
  });

  it.each([5, 22])('lets a delegation explore %i turns and finish naturally in Pi', async (reads) => {
    const folder = tempDir();
    for (let index = 0; index < reads; index++) writeFileSync(join(folder, `source-${index}.txt`), `Evidence ${index}`);
    const ctx = await setup({ script: [
      () => useTool('delegate-research', 'delegate', { task: 'Research the workspace' }),
      ...Array.from({ length: reads }, (_, index) => () => useTool(`read-${index}`, 'read', { path: `source-${index}.txt` })),
      () => say('Findings with remaining uncertainty'),
      () => say('Parent answer'),
    ] });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    expect((await ctx.runUntilSettled(thread.id, 'delegate research')).status).toBe('completed');
    expect(ctx.requests).toHaveLength(reads + 3);
    const rows = ctx.services.runtime.listDelegations(thread.id);
    expect(rows[0]).toMatchObject({
      status: 'completed',
      diagnostic: null,
      result: 'Findings with remaining uncertainty',
    });
  });

  it('uses Pi auto-compaction inside a delegated session and accounts for its summary', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'sample.txt'), 'Some evidence');
    const read = (id: string) => useTool(id, 'read', { path: 'sample.txt' });
    const ctx = await setup({
      contextWindow: 40000,
      summary: 'Compacted delegated evidence',
      script: [
        () => useTool('delegate-compact', 'delegate', { task: 'Research evidence' }),
        () => read('first'),
        () => [...say('a'.repeat(65000)).slice(0, 1), ...read('second')],
        () => [{ type: 'usage', inputTokens: 32000, outputTokens: 12, exact: true }, ...read('third')],
        () => say('Delegated report after compaction'),
        () => say('Parent report'),
      ],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    expect((await ctx.runUntilSettled(thread.id, 'Delegate')).status).toBe('completed');
    const [child] = ctx.services.runtime.listDelegations(thread.id);
    expect(child).toMatchObject({ status: 'completed', result: 'Delegated report after compaction' });
    const transcript = readFileSync(join(ctx.dataDir, 'pi-sessions', `${child?.id}.jsonl`), 'utf8');
    expect(transcript).toContain('"type":"compaction"');
    expect(transcript).toContain('Compacted delegated evidence');
    expect(ctx.requests.filter((request) => !request.tools)).toHaveLength(1);
    expect(child?.usage).toMatchObject({ measured: 1, unknown: 4 });
  });

  it('keeps the conversation across runs (the Pi session holds the history)', async () => {
    const folder = tempDir();
    const ctx = await setup({ script: [() => say('primera'), () => say('segunda')] });
    const { thread } = await ctx.project(folder, 'read');
    await ctx.runUntilSettled(thread.id, 'hola');
    await ctx.runUntilSettled(thread.id, 'otra vez');
    // The second request carried the first exchange in its context.
    const last = ctx.requests.at(-1);
    const texts = JSON.stringify(last!.messages);
    expect(texts).toContain('hola');
    expect(texts).toContain('primera');
  });

  it('resumes the conversation from its session file after an app restart', async () => {
    const folder = tempDir();
    const ctx = await setup({ script: [() => say('primera'), () => say('segunda')] });
    const { thread } = await ctx.project(folder, 'read');
    await ctx.runUntilSettled(thread.id, 'hola');
    // The session file is deterministic (`<dataDir>/pi-sessions/<threadId>.jsonl`)
    // so the restarted app — with no in-memory session — reopens the same one.
    expect(existsSync(join(ctx.dataDir, 'pi-sessions', `${thread.id}.jsonl`))).toBe(true);
    await ctx.restart();
    await ctx.runUntilSettled(thread.id, 'otra vez');
    const last = ctx.requests.at(-1);
    const texts = JSON.stringify(last!.messages);
    // The reopened session carried the first exchange into the second request.
    expect(texts).toContain('hola');
    expect(texts).toContain('primera');
  });

  it('an agent without the files policy cannot use file tools', async () => {
    const folder = tempDir();
    writeFileSync(join(folder, 'a.txt'), 'x');
    const ctx = await setup({
      script: [() => useTool('t1', 'read', { path: 'a.txt' }), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'read');
    // The agent tool policy disables files: the gate denies without asking.
    await ctx.call('agents.create', {
      name: 'sin archivos',
      toolPolicy: { files: false, terminal: true, planning: true },
    });
    const agent = (await ctx.call<{ agents: { id: string }[] }>('agents.list', {})).agents[0];
    await ctx.call('threads.assign', { threadId: thread.id, agentId: agent?.id });
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'read');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.status).toBe('denied');
  });

  it('records tool activity in the ledger with digests bound to the operation', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('t1', 'ls', {}), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    await ctx.runUntilSettled(thread.id, 'list');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.toolName).toBe('fs.list');
    expect(calls[0]?.trustLevel).toBe('N1');
    expect(calls[0]?.operationDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a failing tool is reported honestly and the run keeps going', async () => {
    const folder = tempDir();
    const ctx = await setup({
      script: [() => useTool('t1', 'read', { path: 'no-existe.txt' }), () => say('done')],
    });
    const { thread } = await ctx.project(folder, 'read');
    ctx.answerApprovals('allow_once');
    const run = await ctx.runUntilSettled(thread.id, 'read');
    expect(run.status).toBe('completed');
    const calls = await ctx.toolCalls(thread.id);
    expect(calls[0]?.status).toBe('failed');
  });
});

it('does not send a revoked answer or tool contents after restart, but keeps the UI transcript', async () => {
  const folder = tempDir();
  writeFileSync(join(folder, 'private.txt'), 'PRIVATE_TOKEN_47');
  const ctx = await setup({
    script: [
      () => useTool('read1', 'read', { path: 'private.txt' }),
      () => say('PRIVATE_REPLY_47'),
      () => say('safe'),
    ],
  });
  const home = await ctx.project(folder, 'read');
  const id = home.thread.id;
  expect((await ctx.runUntilSettled(id, 'read this')).status).toBe('completed');
  await ctx.call('projects.removeFolder', { projectId: home.project.id, folderId: home.folderId });
  await ctx.restart();
  expect((await ctx.runUntilSettled(id, 'continue')).status).toBe('completed');
  expect(JSON.stringify(ctx.requests.at(-1))).not.toContain('PRIVATE_');
  expect(JSON.stringify(ctx.services.runtime.readConversation(id))).toContain('PRIVATE_REPLY_47');
  const file = join(ctx.dataDir, 'pi-sessions', id + '.jsonl');
  expect(existsSync(file)).toBe(true);
  await ctx.call('threads.delete', { threadId: id });
  expect(existsSync(file)).toBe(false);
});

it.each(['marker', 'access', 'truncated'])('blocks requests with missing provenance (%s)', async (mode) => {
  const ctx = await setup({ script: [() => say('secret'), () => say('must not run')] });
  const { thread } = await ctx.project(tempDir(), 'read');
  const id = thread.id;
  const run = await ctx.runUntilSettled(id, 'first');
  const file = join(ctx.dataDir, 'pi-sessions', id + '.jsonl');
  const data = readFileSync(file, 'utf8');
  if (mode === 'access') ctx.driver.run('UPDATE runs SET access_json=NULL WHERE id=?', [run.id]);
  else writeFileSync(file, mode === 'marker' ? data.replace('cas-scope', 'invalid-marker') : data + '{');
  await ctx.restart();
  const before = ctx.requests.length;
  const result = await ctx.runUntilSettled(id, 'second').catch(() => null);
  expect(result?.status).not.toBe('completed');
  expect(ctx.requests.length).toBe(before);
  expect(ctx.services.runtime.readConversation(id)).toBeDefined();
});

it('ends after an approved tool at a requested turn boundary without consuming the next answer', async () => {
  const ctx = await setup({
    script: [
      () => useTool('write1', 'write', { path: 'out.txt', content: 'once' }),
      () => say('next answer'),
    ],
  });
  const folder = tempDir();
  const { thread } = await ctx.project(folder, 'write');
  const accepted: boolean[] = [];
  ctx.services.bus.on('approval.requested', (e) => {
    const id = e.payload.runId;
    accepted.push(
      ctx.services.runtime.yieldRun(id),
      ctx.services.runtime.yieldRun(id, true),
      ctx.services.runtime.yieldRun(id),
    );
  });
  ctx.answerApprovals('allow_once');
  const run = await ctx.runUntilSettled(thread.id, 'write');
  expect(accepted).toEqual([true, true, true]);
  expect(run.status).toBe('completed');
  expect(ctx.requests).toHaveLength(1);
  expect(readFileSync(join(folder, 'out.txt'), 'utf8')).toBe('once');
  expect(ctx.services.runtime.yieldRun(run.id)).toBe(false);
  expect((await ctx.runUntilSettled(thread.id, 'continue')).status).toBe('completed');
  expect(ctx.requests).toHaveLength(2);
});

it('compacts a reopened session with one authorized request, persists the summary and suggests memory', async () => {
  const ctx = await setup({
    contextWindow: 160000,
    summary: 'compact facts\nCAS_STATE {"facts":["Use pnpm"],"pendingTasks":["check"]}',
    script: [() => say('first'), () => say('x'.repeat(92000)), () => say('last')],
  });
  const { thread, project } = await ctx.project(tempDir(), 'read');
  await ctx.runUntilSettled(thread.id, 'task');
  await ctx.runUntilSettled(thread.id, 'large result');
  await ctx.runUntilSettled(thread.id, 'next');
  await ctx.restart();
  const count = ctx.requests.length;
  const saved = await ctx.services.runtime.compactThread(thread.id, ctx.modelRef);
  expect(ctx.requests).toHaveLength(count + 1);
  expect(saved?.summary.facts).toEqual(['Use pnpm']);
  expect(saved?.summary.pendingTasks).toEqual(['check']);
  expect(saved?.scope?.complete).toBe(true);
  const memories = await ctx.call('memory.list', { projectId: project.id });
  expect(JSON.stringify(memories)).toContain('Use pnpm');
  const plan = await ctx.services.runtime.getContextPlan(thread.id, ctx.modelRef);
  expect(plan.compactionId).toBe(saved?.id);
  expect(plan.sections.some((s) => s.kind === 'summary')).toBe(true);
});

it('emits per-request numeric performance metrics without prompt content', async () => {
  const entries: EngineMetrics[] = [];
  const ctx = await setup({ metrics: (e) => entries.push(e), script: [() => say('answer')] });
  const { thread } = await ctx.project(tempDir(), 'read');
  await ctx.runUntilSettled(thread.id, 'DO_NOT_LOG');
  expect(entries.map((e) => e.kind)).toEqual(['inference', 'run']);
  expect(JSON.stringify(entries)).not.toContain('DO_NOT_LOG');
});
it('leaves completion to Pi when a parent repeats a permitted observation', async () => {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.txt'), 'constant');
  const ctx = await setup({
    script: [...Array.from({ length: 7 }, (_, i) => () => useTool('repeat' + i, 'read', { path: 'a.txt' })), () => say('done')],
  });
  const { thread } = await ctx.project(folder, 'read');
  const run = await ctx.runUntilSettled(thread.id, 'read');
  expect(run.status).toBe('completed');
  expect(ctx.requests).toHaveLength(8);
});

it('refreshes instructions even in the same directory and ignores .pi prompt files', async () => {
  const ctx = await setup({ script: [() => say('one'), () => say('two')] });
  const folder = tempDir();
  const { thread } = await ctx.project(folder, 'read');
  mkdirSync(join(folder, '.pi'));
  writeFileSync(join(folder, '.pi', 'SYSTEM.md'), 'EXTERNAL-INSTRUCTION');
  writeFileSync(join(folder, '.pi', 'APPEND_SYSTEM.md'), 'EXTERNAL-APPEND');
  await ctx.call('settings.set', { key: 'globalInstructions', value: 'FIRST-INSTRUCTION' });
  await ctx.runUntilSettled(thread.id, 'first');
  expect(JSON.stringify(ctx.requests.at(-1))).toContain('FIRST-INSTRUCTION');
  await ctx.call('settings.set', { key: 'globalInstructions', value: 'SECOND-INSTRUCTION' });
  await ctx.runUntilSettled(thread.id, 'second');
  const sent = JSON.stringify(ctx.requests.at(-1));
  expect(sent).toContain('SECOND-INSTRUCTION');
  expect(sent).not.toContain('FIRST-INSTRUCTION');
  expect(JSON.stringify(ctx.requests)).not.toContain('EXTERNAL-');
});
it('filters revoked content before summarization and excludes suggested facts from later requests', async () => {
  const ctx = await setup({
    contextWindow: 160000,
    summary: 'authorized\nCAS_STATE {"facts":["SUGGESTION_ONLY"]}',
    script: [() => say('PRIVATE_BEFORE'), () => say('y'.repeat(93000)), () => say('last'), () => say('ok')],
  });
  const { thread, project, folderId } = await ctx.project(tempDir(), 'read');
  await ctx.runUntilSettled(thread.id, 'task');
  await ctx.runUntilSettled(thread.id, 'large result');
  await ctx.runUntilSettled(thread.id, 'next');
  await ctx.call('projects.removeFolder', { projectId: project.id, folderId });
  const plan = await ctx.services.runtime.getContextPlan(thread.id, ctx.modelRef);
  expect(plan.excluded.access).toBe(true);
  const summary = await ctx.services.runtime.compactThread(thread.id, ctx.modelRef);
  expect(summary?.summary.facts).toContain('SUGGESTION_ONLY');
  expect(JSON.stringify(ctx.requests.at(-1))).not.toContain('PRIVATE_BEFORE');
  const result = await ctx.runUntilSettled(thread.id, 'continue');
  expect(result.status).toBe('completed');
  expect(JSON.stringify(ctx.requests.at(-1))).not.toMatch(/SUGGESTION_ONLY|PRIVATE_BEFORE/);
});
it('persists automatic compaction at the native threshold with a real ID', async () => {
  const ctx = await setup({
    contextWindow: 40000,
    summary: 'automatic summary',
    script: [
      () => say('one'),
      () => say('a'.repeat(65000)),
      () => [{ type: 'usage', inputTokens: 32000, outputTokens: 12, exact: true }, ...say('end')],
    ],
  });
  const { thread } = await ctx.project(tempDir(), 'read');
  const ids: string[] = [];
  ctx.services.bus.on('compaction.created', (e) => ids.push(e.payload.compactionId));
  await ctx.runUntilSettled(thread.id, 'first');
  await ctx.runUntilSettled(thread.id, 'big');
  await ctx.runUntilSettled(thread.id, 'next');
  const plan = await ctx.services.runtime.getContextPlan(thread.id, ctx.modelRef);
  expect(plan.compactionId).toMatch(/^cmp_/);
  expect(ids).toEqual([plan.compactionId]);
  expect(ctx.requests.filter((req) => !req.tools)).toHaveLength(1);
});
