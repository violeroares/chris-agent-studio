import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSqlDriver, migrate, type SqlDriver } from '@cas/persistence';
import {
  messageText,
  type AgentDTO,
  type ContextPlanDTO,
  type MemoryDTO,
  type ModelRequest,
  type ProjectDTO,
  type ProviderDTO,
  type ThreadSummary,
} from '@cas/protocol';
import { FakeProvider } from '@cas/testing';
import { createCoreHostServices, type CoreHostServices } from './composition';
import { buildProviderRuntime } from './scripted-model';
import { budgetRows } from '../renderer/src/components/workspace/budget-rows';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cas-r2-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function setup(options: { pick?: () => Promise<string | null> } = {}) {
  const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const requests: ModelRequest[] = [];
  // Inference runs through the Pi engine; the fake provider's stream drives it,
  // so the requests these tests inspect are the ones the model really received.
  const fake = new FakeProvider({
    responseFor: (request) => {
      requests.push(request);
      return 'respuesta';
    },
  });
  const services: CoreHostServices = createCoreHostServices({
    driver,
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    modelRuntime: await buildProviderRuntime(fake),
    providerFactory: () => fake,
    ...(options.pick ? { pickFolder: options.pick } : {}),
    confirmFolderTrust: async () => true,
  });
  cleanups.push(() => {
    services.dispose();
    driver.close();
  });
  const call = async <T>(method: string, params: unknown = {}): Promise<T> => {
    const handler = services.handlers[method];
    if (handler === undefined) throw new Error(`missing handler ${method}`);
    return (await handler(params)) as T;
  };
  const completed = () =>
    new Promise<void>((resolve) => {
      const off = services.bus.on('run.completed', () => {
        off();
        resolve();
      });
    });
  return { services, call, requests, completed };
}

async function withModel(ctx: Awaited<ReturnType<typeof setup>>) {
  const { provider } = await ctx.call<{ provider: ProviderDTO }>('providers.upsert', {
    kind: 'openai-compatible',
    name: 'local',
    location: 'local',
    baseUrl: 'http://127.0.0.1:1/v1',
  });
  // Discovery registers the fake provider's model, so the run can resolve it.
  await ctx.call('models.refresh', { providerId: provider.id });
  return { providerId: provider.id, modelId: 'fake-model' };
}

describe('core host: agents', () => {
  it('creates, updates, lists and deletes agents', async () => {
    const { call } = await setup();
    const { agent } = await call<{ agent: AgentDTO }>('agents.create', { name: 'Revisor' });
    await call('agents.update', { agentId: agent.id, name: 'Auditor', role: 'qa' });
    expect((await call<{ agents: AgentDTO[] }>('agents.list')).agents).toMatchObject([
      { name: 'Auditor', role: 'qa' },
    ]);
    await call('agents.delete', { agentId: agent.id });
    expect((await call<{ agents: AgentDTO[] }>('agents.list')).agents).toEqual([]);
  });

  it('rejects invalid input and unknown references', async () => {
    const { call } = await setup();
    await expect(call('agents.create', { name: '' })).rejects.toThrow();
    await expect(
      call('projects.create', { name: 'p', defaultAgentId: 'agt_00000000000000000000000000' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(
      call('threads.create', { projectId: 'prj_00000000000000000000000000' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe('core host: projects and folders', () => {
  it('grants only folders that came from the native picker and detects repositories', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, '.git'));
    const ctx = await setup({ pick: async () => dir });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });

    await expect(
      ctx.call('projects.addFolder', { projectId: project.id, path: dir }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const { path } = await ctx.call<{ path: string }>('projects.pickFolder');
    const added = await ctx.call<{ project: ProjectDTO }>('projects.addFolder', {
      projectId: project.id,
      path,
    });
    expect(added.project.folders).toMatchObject([{ path, kind: 'repo', access: 'write', trusted: true }]);

    const removed = await ctx.call<{ project: ProjectDTO }>('projects.removeFolder', {
      projectId: project.id,
      folderId: added.project.folders[0]!.id,
    });
    expect(removed.project.folders).toEqual([]);
  });

  it('refuses to let the renderer choose the access level (H3)', async () => {
    const dir = tempDir();
    const ctx = await setup({ pick: async () => dir });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const { path } = await ctx.call<{ path: string }>('projects.pickFolder');
    await expect(
      ctx.call('projects.addFolder', { projectId: project.id, path, access: 'write' }),
    ).rejects.toMatchObject({ name: 'ZodError' });
    const added = await ctx.call<{ project: ProjectDTO }>('projects.addFolder', { projectId: project.id, path });
    expect(added.project.folders).toMatchObject([{ access: 'write', trusted: true }]);
  });

  it('spends a choice on its first association: adding again needs a new choice (H3)', async () => {
    const dir = tempDir();
    const ctx = await setup({ pick: async () => dir });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const { path } = await ctx.call<{ path: string }>('projects.pickFolder');
    await ctx.call('projects.addFolder', { projectId: project.id, path });
    await expect(ctx.call('projects.addFolder', { projectId: project.id, path })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const again = await ctx.call<{ path: string }>('projects.pickFolder');
    const result = await ctx.call<{ project: ProjectDTO }>('projects.addFolder', { projectId: project.id, path: again.path });
    expect(result.project.folders).toMatchObject([{ access: 'write', trusted: true }]);
  });

  it('only accepts the canonical path that was chosen, not a link to it (H3)', async () => {
    const base = tempDir();
    const real = join(base, 'real');
    const link = join(base, 'link');
    mkdirSync(real);
    symlinkSync(real, link, 'junction');
    const ctx = await setup({ pick: async () => link });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const { path } = await ctx.call<{ path: string }>('projects.pickFolder');
    expect(path.toLowerCase()).toBe(realpathSync.native(real).toLowerCase());
    await expect(ctx.call('projects.addFolder', { projectId: project.id, path: link })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const added = await ctx.call<{ project: ProjectDTO }>('projects.addFolder', { projectId: project.id, path });
    expect(added.project.folders[0]!.path).toBe(path);
  });

  it('refuses a folder that was replaced after it was chosen (H3)', async () => {
    const dir = tempDir();
    const target = join(dir, 'chosen');
    mkdirSync(target);
    const ctx = await setup({ pick: async () => target });
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'p' });
    const { path } = await ctx.call<{ path: string }>('projects.pickFolder');
    rmSync(target, { recursive: true });
    mkdirSync(target);
    await expect(ctx.call('projects.addFolder', { projectId: project.id, path })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect((await ctx.call<{ projects: ProjectDTO[] }>('projects.list')).projects[0]!.folders).toEqual([]);
  });

  it('refuses a picked path that is not a directory', async () => {
    const file = join(tempDir(), 'file.txt');
    writeFileSync(file, 'x');
    const ctx = await setup({ pick: async () => file });
    await expect(ctx.call('projects.pickFolder')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('returns null when the dialog is cancelled', async () => {
    const ctx = await setup({ pick: async () => null });
    expect(await ctx.call('projects.pickFolder')).toEqual({ path: null });
  });

  it('gives a new project conversation the default agent', async () => {
    const { call } = await setup();
    const { agent } = await call<{ agent: AgentDTO }>('agents.create', { name: 'a' });
    const { project } = await call<{ project: ProjectDTO }>('projects.create', {
      name: 'p',
      defaultAgentId: agent.id,
    });
    const { thread } = await call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id });
    expect(thread).toMatchObject({ projectId: project.id, agentId: agent.id });
    const assigned = await call<{ thread: ThreadSummary }>('threads.assign', {
      threadId: thread.id,
      agentId: null,
    });
    expect(assigned.thread).toMatchObject({ projectId: project.id, agentId: null });
  });
});

describe('core host: context of a real send', () => {
  it('sends global, agent and project instructions with active memory of that scope only', async () => {
    const ctx = await setup();
    const modelRef = await withModel(ctx);
    const { call } = ctx;
    await call('settings.set', { key: 'globalInstructions', value: 'GLOBAL-INSTR' });
    const { agent } = await call<{ agent: AgentDTO }>('agents.create', {
      name: 'a',
      instructions: 'AGENT-INSTR',
    });
    const { project } = await call<{ project: ProjectDTO }>('projects.create', {
      name: 'p',
      instructions: 'PROJECT-INSTR',
    });
    const other = await call<{ project: ProjectDTO }>('projects.create', { name: 'otro' });
    await call('memory.create', { scope: 'global', title: 'g', content: 'GLOBAL-MEM' });
    await call('memory.create', { scope: 'project', projectId: project.id, title: 'p', content: 'PROJECT-MEM' });
    await call('memory.create', {
      scope: 'project',
      projectId: other.project.id,
      title: 'o',
      content: 'OTHER-MEM',
    });
    const { thread } = await call<{ thread: ThreadSummary }>('threads.create', {
      projectId: project.id,
      agentId: agent.id,
    });

    const done = ctx.completed();
    await call('chat.send', { threadId: thread.id, text: 'hola', modelRef });
    await done;

    const system = messageText(ctx.requests[0]!.messages[0]!);
    for (const expected of ['GLOBAL-INSTR', 'AGENT-INSTR', 'PROJECT-INSTR', 'GLOBAL-MEM', 'PROJECT-MEM']) {
      expect(system).toContain(expected);
    }
    expect(system).not.toContain('OTHER-MEM');

    const { plan } = await call<{ plan: ContextPlanDTO }>('context.get', { threadId: thread.id, modelRef });
    expect(plan.sections.map((s) => s.kind)).toEqual(['instructions', 'memory', 'history']);
    // The rows the panel draws from that same DTO add up to its total.
    const used = budgetRows(plan).filter((row) => row.id !== 'reserve' && row.id !== 'free');
    expect(used.reduce((total, row) => total + row.tokens, 0)).toBe(plan.estimatedInputTokens);
    expect(used.every((row) => row.tokens >= 0)).toBe(true);
    // This request has no counted floor, so the only gap is the estimate's own.
    expect(used.map((row) => row.id)).toEqual(['instructions', 'memory', 'history', 'correction']);
    // A real DTO from the core honours 0 ≤ S ≤ C ≤ T, so the panel never draws
    // a breakdown that exceeds the total.
    const sum = plan.sections.reduce((total, section) => total + section.tokens, 0);
    expect(sum).toBeGreaterThanOrEqual(0);
    expect(plan.calibratedTokens ?? 0).toBeGreaterThanOrEqual(sum);
    expect(plan.calibratedTokens ?? 0).toBeLessThanOrEqual(plan.estimatedInputTokens);
    expect(await call('compactions.list', { threadId: thread.id })).toEqual({ compactions: [] });
  });

  it('edits, searches and deletes memory', async () => {
    const { call } = await setup();
    const { memory } = await call<{ memory: MemoryDTO }>('memory.create', {
      scope: 'global',
      title: 't',
      content: 'sqlite',
    });
    await call('memory.update', { memoryId: memory.id, pinned: true });
    const found = await call<{ memories: MemoryDTO[] }>('memory.list', { query: 'sqli' });
    expect(found.memories).toMatchObject([{ pinned: true }]);
    await call('memory.delete', { memoryId: memory.id });
    expect(await call('memory.list')).toEqual({ memories: [] });
  });
});

describe('core host: project documentation', () => {
  it('manages documents per project and never sends them to the model', async () => {
    const ctx = await setup();
    const { project } = await ctx.call<{ project: ProjectDTO }>('projects.create', { name: 'Melodya' });
    const { doc } = await ctx.call<{ doc: { id: string; title: string } }>('projectDocs.create', {
      projectId: project.id,
      title: 'Arquitectura',
      content: 'MARCA-DOCUMENTO',
    });
    await ctx.call('projectDocs.update', { docId: doc.id, title: 'Diseño', content: 'MARCA-DOCUMENTO' });
    const listed = await ctx.call<{ docs: { title: string }[] }>('projectDocs.list', { projectId: project.id });
    expect(listed.docs.map((item) => item.title)).toEqual(['Diseño']);

    const modelRef = await withModel(ctx);
    const { thread } = await ctx.call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id });
    const done = ctx.completed();
    await ctx.call('chat.send', { threadId: thread.id, text: 'hola', modelRef });
    await done;
    expect(ctx.requests.at(-1)!.messages.map(messageText).join(' ')).not.toContain('MARCA-DOCUMENTO');

    await ctx.call('projectDocs.delete', { docId: doc.id });
    await expect(ctx.call('projectDocs.list', { projectId: project.id })).resolves.toEqual({ docs: [] });
  });

  it('rejects documents of a project that does not exist', async () => {
    const { call } = await setup();
    await expect(
      call('projectDocs.create', { projectId: `prj_${'0'.repeat(26)}`, title: 'x' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
