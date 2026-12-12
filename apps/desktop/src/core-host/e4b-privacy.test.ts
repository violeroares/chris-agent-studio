import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryDTO, MessageDTO, ModelRequest, ProviderDTO, ThreadSummary } from '@cas/protocol';
import { runCleanups, say, setup, tempDir, useTool, type Step } from './tools-test-harness';

/** Keeping something in the history does not authorise putting it back in front of a model. */

afterEach(runCleanups);

async function workspace(script: Step[], extra: Parameters<typeof setup>[0] = {}, files: Record<string, string> = {}) {
  const folder = tempDir();
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  const ctx = await setup({ ...extra, script });
  const made = await ctx.project(folder, 'write');
  ctx.answerApprovals('allow_once');
  const revoke = () => ctx.call('projects.removeFolder', { projectId: made.project.id, folderId: made.folderId });
  const newThread = async (): Promise<string> =>
    (await ctx.call<{ thread: ThreadSummary }>('threads.create', { projectId: made.project.id })).thread.id;
  return { folder, ctx, revoke, newThread, ...made };
}

const read = (path = 'a.txt', id = 'r'): Step => () => useTool(id, 'fs__read_file', { path });
const answer = (text: string): Step => () => say(text);
const sent = (request: ModelRequest): string => JSON.stringify(request.messages);
const roles = (request: ModelRequest): string[] => request.messages.filter((m) => m.role !== 'system').map((m) => m.role);
const files = { 'a.txt': 'content' };
const summaryOf = (decision: string): string => JSON.stringify({ narrative: 'n', decisions: [decision] });

type Made = Awaited<ReturnType<typeof workspace>>;

const visible = async (made: Made, threadId: string): Promise<string> =>
  JSON.stringify((await made.ctx.call<{ messages: MessageDTO[] }>('messages.list', { threadId })).messages);
const memories = async (made: Made): Promise<MemoryDTO[]> =>
  (await made.ctx.call<{ memories: MemoryDTO[] }>('memory.list', {})).memories;
const last = (made: Made): string => sent(made.ctx.requests.at(-1)!);

/** As a conversation written before answers recorded what they depended on. */
function forgetProvenance(made: Made): void {
  made.ctx.driver.run('UPDATE runs SET access_json = NULL');
  made.ctx.driver.run('UPDATE memories SET access_json = NULL');
}

describe('R3.1 E4b: a final answer keeps what it depended on', () => {
  it('stays on screen and leaves the request once the folder is removed, also on another provider', async () => {
    const made = await workspace([read(), answer('ANSWER-SECRET'), answer('after')], {}, files);
    const { provider } = await made.ctx.call<{ provider: ProviderDTO }>('providers.upsert', {
      kind: 'openai', name: 'local', location: 'local', baseUrl: 'http://127.0.0.1:1/v1',
    });
    await made.ctx.runUntilSettled(made.thread.id, 'go', { providerId: provider.id, modelId: 'scripted-model' });
    await made.revoke();
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('ANSWER-SECRET');
    expect(last(made)).toContain('not included');
    expect(roles(made.ctx.requests.at(-1)!)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user']);
    expect(await visible(made, made.thread.id)).toContain('ANSWER-SECRET');
  });

  it('includes answers given without tools over a history that had them', async () => {
    const made = await workspace([read(), answer('first'), answer('QUOTED-SECRET'), answer('after')], {}, files);
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.ctx.runUntilSettled(made.thread.id, 'repeat it');
    await made.revoke();
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('QUOTED-SECRET');
  });

  it('keeps sending answers that depended on nothing', async () => {
    const made = await workspace([answer('PLAIN-ANSWER'), answer('after')]);
    // A granted path in the system preamble is itself a dependency.
    await made.revoke();
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).toContain('PLAIN-ANSWER');
  });

  it('drops them when the agent loses the tool group', async () => {
    const made = await workspace([read(), answer('ANSWER-SECRET'), answer('after')], {}, files);
    const { agent } = await made.ctx.call<{ agent: { id: string } }>('agents.create', {
      name: 'a', toolPolicy: { files: true, terminal: false },
    });
    await made.ctx.call('threads.assign', { threadId: made.thread.id, agentId: agent.id });
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.ctx.call('agents.update', { agentId: agent.id, name: 'a', toolPolicy: { files: false, terminal: false } });
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('ANSWER-SECRET');
  });
});

describe('R3.1 E4b: conversations without recorded provenance', () => {
  it('sends an old answer only when there is evidence it saw no folder', async () => {
    const made = await workspace([answer('CLEAN-ANSWER'), read(), answer('TOOL-ANSWER'), answer('clean after'), answer('tool after')], {}, files);
    const clean = await made.newThread();
    await made.ctx.runUntilSettled(clean, 'go');
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    forgetProvenance(made);
    await made.ctx.runUntilSettled(clean, 'and now?');
    expect(last(made)).toContain('CLEAN-ANSWER');
    // Nothing was revoked: it cannot be known what it depended on, and that is enough.
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('TOOL-ANSWER');
    expect(await visible(made, made.thread.id)).toContain('TOOL-ANSWER');
  });

  it('does not use an old summary of a conversation that had used tools', async () => {
    const made = await workspace(
      [read(), answer('one '.repeat(400)), answer('two'), answer('three')],
      { contextWindow: 200_000, summary: '{"narrative":"OLD-SUMMARY"}' },
      files,
    );
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.ctx.runUntilSettled(made.thread.id, 'two');
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    made.ctx.driver.run('UPDATE compactions SET scope_json = NULL');
    forgetProvenance(made);
    await made.ctx.runUntilSettled(made.thread.id, 'three');
    expect(last(made)).not.toContain('OLD-SUMMARY');
  });
});

/** Reads a file, compacts, and approves what was suggested from it. */
async function derived(extraScript: Step[] = []) {
  const made = await workspace(
    [read(), answer('one '.repeat(400)), answer('two'), ...extraScript],
    { contextWindow: 200_000, summary: summaryOf('DERIVED-SECRET rule') },
    files,
  );
  await made.ctx.runUntilSettled(made.thread.id, 'go');
  await made.ctx.runUntilSettled(made.thread.id, 'two');
  await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
  const suggestion = (await memories(made)).find((memory) => memory.source === 'agent')!;
  await made.ctx.call('memory.update', { memoryId: suggestion.id, status: 'active' });
  return made;
}

describe('R3.1 E4b: memories', () => {
  it('sends an approved suggestion only while what it came from is granted', async () => {
    const made = await derived([answer('QUOTES DERIVED-SECRET'), answer('after'), answer('elsewhere')]);
    const other = await made.newThread();
    await made.ctx.runUntilSettled(other, 'go');
    expect(last(made)).toContain('DERIVED-SECRET rule');
    await made.revoke();
    // Neither the memory nor the answer that was given with it in front.
    await made.ctx.runUntilSettled(other, 'and now?');
    expect(last(made)).not.toContain('DERIVED-SECRET');
    await made.ctx.runUntilSettled(await made.newThread(), 'go');
    expect(last(made)).not.toContain('DERIVED-SECRET');
    expect((await memories(made)).map((memory) => memory.content)).toContain('DERIVED-SECRET rule');
  });

  it('keeps sending memories the user wrote', async () => {
    const made = await workspace([read(), answer('done'), answer('after')], {}, files);
    await made.ctx.call('memory.create', { scope: 'project', projectId: made.project.id, title: 'm', content: 'MANUAL-MEMORY' });
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.revoke();
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).toContain('MANUAL-MEMORY');
  });

  it('treats a suggestion of unknown origin as derived, unless its conversation used no tools', async () => {
    const made = await derived([answer('elsewhere'), answer('elsewhere')]);
    forgetProvenance(made);
    await made.ctx.runUntilSettled(await made.newThread(), 'go');
    expect(last(made)).not.toContain('DERIVED-SECRET');
    made.ctx.driver.run('DELETE FROM tool_calls');
    await made.ctx.runUntilSettled(await made.newThread(), 'go');
    expect(last(made)).toContain('DERIVED-SECRET');
  });
});

describe('R3.1 E4b: evidence about old rows', () => {
  it('does not trust a suggestion drawn while another derived memory was in use', async () => {
    const made = await derived([answer('elsewhere')]);
    const source = await made.newThread();
    const { memory } = await made.ctx.call<{ memory: MemoryDTO }>('memory.create', {
      scope: 'project', projectId: made.project.id, title: 'm2', content: 'SECOND-SECRET',
    });
    // As a suggestion drawn from a conversation that used no tools but had the first one in front.
    made.ctx.driver.run('UPDATE memories SET source = ?, source_thread_id = ? WHERE id = ?', ['agent', source, memory.id]);
    forgetProvenance(made);
    await made.revoke();
    await made.ctx.runUntilSettled(await made.newThread(), 'go');
    expect(last(made)).not.toContain('SECOND-SECRET');
  });

  it('does not trust an old answer of a conversation that has left its project', async () => {
    const made = await derived([answer('QUOTED-SECRET'), answer('after')]);
    const other = await made.newThread();
    await made.ctx.runUntilSettled(other, 'go');
    forgetProvenance(made);
    // Runs written by R3 did not record their project either.
    made.ctx.driver.run('UPDATE runs SET project_id = NULL');
    await made.ctx.call('threads.assign', { threadId: other, projectId: null });
    await made.revoke();
    await made.ctx.runUntilSettled(other, 'and now?');
    expect(last(made)).not.toContain('QUOTED-SECRET');
  });
});

describe('R3.1 E4b: nothing brings back what was left out', () => {
  it('neither a new summary nor its suggestions', async () => {
    const made = await workspace(
      [read(), answer(`ANSWER-SECRET ${'one '.repeat(400)}`), answer('two '.repeat(400)), answer('three'), answer('four')],
      { contextWindow: 200_000, summary: summaryOf('kept decision') },
      files,
    );
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.revoke();
    await made.ctx.runUntilSettled(made.thread.id, 'two');
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    await made.ctx.runUntilSettled(made.thread.id, 'three');
    const after = made.ctx.requests.slice(2);
    expect(after.some((request) => request.tools === undefined)).toBe(true);
    for (const request of after) expect(sent(request)).not.toContain('ANSWER-SECRET');
  });

  it('nor resuming an interrupted run', async () => {
    const made = await workspace(
      [read(), answer('ANSWER-SECRET'), () => useTool('w', 'fs__write_file', { path: 'b.txt', content: 'x' }), answer('done')],
      {},
      files,
    );
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    let asked = 0;
    made.ctx.services.bus.on('approval.requested', () => (asked += 1));
    const { runId } = await made.ctx.call<{ runId: string }>('chat.send', { threadId: made.thread.id, text: 'two', modelRef: made.ctx.modelRef });
    for (let i = 0; i < 500 && made.ctx.requests.length < 3; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    await made.ctx.restart();
    await made.revoke();
    const before = made.ctx.requests.length;
    await made.ctx.call('run.resume', { runId });
    for (let i = 0; i < 500 && made.ctx.requests.length === before; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(made.ctx.requests.length).toBeGreaterThan(before);
    expect(last(made)).not.toContain('ANSWER-SECRET');
  });
});

describe('R3.1 E4b: limits', () => {
  it('cannot be escaped by repeating a read while results are trimmed and summarized', async () => {
    const made = await workspace(
      Array.from({ length: 80 }, (_, i) => read('big.txt', `r${String(i)}`)),
      { contextWindow: 12_000, summary: '{"narrative":"s"}' },
      { 'big.txt': Array.from({ length: 150 }, (_, i) => `row ${String(i)} ${'x'.repeat(24)}`).join('\n') },
    );
    const run = await made.ctx.runUntilSettled(made.thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'loop_detected' });
    expect((await made.ctx.toolCalls(made.thread.id)).length).toBeLessThanOrEqual(10);
    // The history did shrink on the way.
    expect(made.ctx.requests.some((request) => sent(request).includes('omitted by the application') || request.tools === undefined)).toBe(true);
  }, 60_000);

  it('keeps the evidence of what ran, and runs nothing from a response that does not fit', async () => {
    const write = (path: string, content: string): Step => () => useTool(path, 'fs__write_file', { path, content });
    const made = await workspace(
      [write('first.txt', 'x'), write('second.txt', 'y'.repeat(20_000)), answer('next')],
      { maxTranscriptChars: 5_000 },
    );
    const run = await made.ctx.runUntilSettled(made.thread.id, 'go');
    expect(run).toMatchObject({ status: 'interrupted', stopReason: 'storage_limit' });
    expect([existsSync(join(made.folder, 'first.txt')), existsSync(join(made.folder, 'second.txt'))]).toEqual([true, false]);
    expect((await made.ctx.toolCalls(made.thread.id)).map((call) => call.status)).toEqual(['succeeded', 'not_executed']);
    expect(made.ctx.driver.all("SELECT outcome FROM operation_journal WHERE phase = 'outcome'")).toEqual([{ outcome: 'succeeded' }]);
    // The response that did not fit is stored whole, with an answer to its call.
    expect(made.ctx.driver.all("SELECT 1 AS n FROM run_entries WHERE kind IN ('assistant', 'tool_result')")).toHaveLength(4);
    await made.ctx.runUntilSettled(made.thread.id, 'what did you do?');
    expect(last(made)).toContain('first.txt');
  });
});

describe('R3.1 E4b: what a project memory informed stays in its project', () => {
  async function informed(extra: Parameters<typeof setup>[0] = {}, scope: 'project' | 'global' = 'project') {
    const made = await workspace(
      [answer(`ALFA-QUOTE ${'one '.repeat(400)}`), answer('two'), answer('after')],
      extra,
    );
    // Isolate memory provenance from the system preamble.
    await made.revoke();
    await made.ctx.call('memory.create', {
      scope,
      ...(scope === 'project' ? { projectId: made.project.id } : {}),
      title: 'm',
      content: 'ALFA-MEMORY',
    });
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    return made;
  }
  const otherProject = async (made: Made): Promise<string> =>
    (await made.ctx.call<{ project: { id: string } }>('projects.create', { name: 'beta' })).project.id;

  it.each([
    ['moves to another project', async (made: Made) => {
      await made.ctx.call('threads.assign', { threadId: made.thread.id, projectId: await otherProject(made) });
    }],
    ['leaves the project', async (made: Made) => {
      await made.ctx.call('threads.assign', { threadId: made.thread.id, projectId: null });
    }],
    ['outlives its deleted project', async (made: Made) => {
      await made.ctx.call('projects.delete', { projectId: made.project.id });
    }],
  ])('withholds the answer when the conversation %s', async (_name, change) => {
    const made = await informed();
    await change(made);
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('ALFA-QUOTE');
    expect(last(made)).not.toContain('ALFA-MEMORY');
    expect(await visible(made, made.thread.id)).toContain('ALFA-QUOTE');
  });

  it('keeps it when only the agent changes, and when the memory was global', async () => {
    const made = await informed();
    const { agent } = await made.ctx.call<{ agent: { id: string } }>('agents.create', { name: 'b' });
    await made.ctx.call('threads.assign', { threadId: made.thread.id, agentId: agent.id });
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).toContain('ALFA-QUOTE');

    const global = await informed({}, 'global');
    await global.ctx.call('threads.assign', { threadId: global.thread.id, projectId: await otherProject(global) });
    await global.ctx.runUntilSettled(global.thread.id, 'and now?');
    expect(last(global)).toContain('ALFA-QUOTE');
  });

  it('does not bring it back in a summary', async () => {
    const made = await informed({ contextWindow: 200_000, summary: '{"narrative":"ALFA-SUMMARY"}' });
    await made.ctx.runUntilSettled(made.thread.id, 'two');
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    await made.ctx.call('threads.assign', { threadId: made.thread.id, projectId: await otherProject(made) });
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('ALFA-');
  });

  it('applies to answers without a record once the conversation moves', async () => {
    const made = await informed();
    forgetProvenance(made);
    made.ctx.driver.run('UPDATE runs SET project_id = NULL');
    await made.ctx.runUntilSettled(made.thread.id, 'here');
    expect(last(made)).toContain('ALFA-QUOTE');
    await made.ctx.call('threads.assign', { threadId: made.thread.id, projectId: await otherProject(made) });
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('ALFA-QUOTE');
  });
});

describe('R3.1 E4b: derived memories of one project do not reach the history of others', () => {
  it('keeps old answers of conversations elsewhere that used no tools', async () => {
    const made = await derived(Array.from({ length: 4 }, () => answer('ELSEWHERE-ANSWER')));
    const { thread: loose } = await made.ctx.call<{ thread: ThreadSummary }>('threads.create', {});
    const { project: beta } = await made.ctx.call<{ project: { id: string } }>('projects.create', { name: 'beta' });
    const { thread: elsewhere } = await made.ctx.call<{ thread: ThreadSummary }>('threads.create', { projectId: beta.id });
    await made.ctx.runUntilSettled(loose.id, 'go');
    await made.ctx.runUntilSettled(elsewhere.id, 'go');
    forgetProvenance(made);
    made.ctx.driver.run('UPDATE runs SET project_id = NULL');
    await made.revoke();
    for (const id of [loose.id, elsewhere.id]) {
      await made.ctx.runUntilSettled(id, 'and now?');
      expect(roles(made.ctx.requests.at(-1)!)).toEqual(['user', 'assistant', 'user']);
      expect(last(made)).not.toContain('not included');
    }
  });
});

describe('R3.1 E4b: an old summary of a project stays in it', () => {
  it('marks what is answered with it in front', async () => {
    const made = await workspace(
      [answer('one '.repeat(400)), answer('two'), answer('FROM-SUMMARY'), answer('after')],
      { contextWindow: 200_000, summary: '{"narrative":"s"}' },
    );
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await made.ctx.runUntilSettled(made.thread.id, 'two');
    await made.ctx.call('context.compact', { threadId: made.thread.id, modelRef: made.ctx.modelRef });
    made.ctx.driver.run('UPDATE compactions SET scope_json = NULL');
    await made.ctx.runUntilSettled(made.thread.id, 'three');
    await made.ctx.call('projects.delete', { projectId: made.project.id });
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    expect(last(made)).not.toContain('FROM-SUMMARY');
  });
});

describe('R3.1 E4b: active instructions are those of the current project and agent', () => {
  it('replaces them when the conversation changes', async () => {
    const made = await workspace([answer('one'), answer('two')]);
    const create = async (kind: 'project' | 'agent', instructions: string): Promise<string> => {
      const result = await made.ctx.call<Record<string, { id: string }>>(`${kind}s.create`, { name: instructions, instructions });
      return result[kind]!.id;
    };
    const assign = async (projectLabel: string, agentLabel: string) => {
      await made.ctx.call('threads.assign', {
        threadId: made.thread.id,
        projectId: await create('project', projectLabel),
        agentId: await create('agent', agentLabel),
      });
    };
    await assign('FIRST-PROJECT', 'FIRST-AGENT');
    await made.ctx.runUntilSettled(made.thread.id, 'go');
    await assign('SECOND-PROJECT', 'SECOND-AGENT');
    await made.ctx.runUntilSettled(made.thread.id, 'and now?');
    const request = JSON.stringify(made.ctx.requests.at(-1));
    expect(request).toContain('SECOND-PROJECT');
    expect(request).toContain('SECOND-AGENT');
    expect(request).not.toContain('FIRST-PROJECT');
    expect(request).not.toContain('FIRST-AGENT');
  });
});
