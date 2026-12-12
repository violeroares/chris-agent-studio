import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSqlDriver, migrate } from '@cas/persistence';
import {
  messageText,
  type AgentDTO,
  type CompactionDTO,
  type MemoryDTO,
  type MessageDTO,
  type ModelRequest,
  type ProjectDTO,
  type ProviderDTO,
  type ThreadSummary,
} from '@cas/protocol';
import { FakeProvider, type FakeProviderOptions } from '@cas/testing';
import { createCoreHostServices } from './composition';

/**
 * R2 acceptance support: compaction, automatic or manual, only changes what is
 * sent. History, instructions and the memory of the project stay, across a
 * restart too, and memory never crosses projects.
 */
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const SUMMARY = JSON.stringify({
  narrative: 'RESUMEN-DE-LO-ANTERIOR',
  decisions: [],
  constraints: [],
  facts: ['el código es 7391'],
});
const isSummarizer = (request: ModelRequest) => messageText(request.messages[0]!).startsWith('You compress');

async function start(
  path: string,
  requests: ModelRequest[],
  summary: string = SUMMARY,
  usageFor?: FakeProviderOptions['usageFor'],
) {
  const driver = await createSqlDriver({ path });
  migrate(driver);
  const services = createCoreHostServices({
    driver,
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    providerFactory: () =>
      new FakeProvider({
        models: [
          {
            id: 'small',
            displayName: 'Small',
            contextWindow: 4_000,
            maxOutputTokens: 500,
            capabilities: ['streaming'],
            source: 'provider_api',
          },
        ],
        responseFor: (request) => {
          requests.push(request);
          return isSummarizer(request) ? summary : 'respuesta';
        },
        ...(usageFor === undefined ? {} : { usageFor }),
      }),
  });
  const call = async <T>(method: string, params: unknown = {}): Promise<T> =>
    (await services.handlers[method]!(params)) as T;
  const stop = () => {
    services.dispose();
    driver.close();
  };
  return { services, call, stop };
}

describe('compaction keeps history, instructions and memory', () => {
  it('holds for automatic and manual compaction and after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-compaction-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const path = join(dir, 'studio.db');
    const requests: ModelRequest[] = [];
    let app = await start(path, requests);

    const { provider } = await app.call<{ provider: ProviderDTO }>('providers.upsert', {
      kind: 'openai-compatible',
      name: 'local',
      location: 'local',
      baseUrl: 'http://127.0.0.1:1/v1',
    });
    await app.call('models.refresh', { providerId: provider.id });
    const modelRef = { providerId: provider.id, modelId: 'small' };
    await app.call('settings.set', { key: 'globalInstructions', value: 'INSTRUCCION-GLOBAL' });
    const { agent } = await app.call<{ agent: AgentDTO }>('agents.create', {
      name: 'Atlas',
      instructions: 'INSTRUCCION-AGENTE',
    });
    const project = async (name: string, instructions: string) =>
      (await app.call<{ project: ProjectDTO }>('projects.create', { name, instructions, defaultAgentId: agent.id }))
        .project;
    const own = await project('Propio', 'INSTRUCCION-PROYECTO');
    const other = await project('Ajeno', 'INSTRUCCION-AJENA');
    const remember = (content: string, projectId?: string) =>
      app.call('memory.create', {
        ...(projectId === undefined ? { scope: 'global' } : { scope: 'project', projectId }),
        title: content,
        content,
      });
    await remember('MEMORIA-GLOBAL');
    await remember('MEMORIA-PROPIA', own.id);
    await remember('MEMORIA-AJENA', other.id);
    const { thread } = await app.call<{ thread: ThreadSummary }>('threads.create', { projectId: own.id });

    const send = async (text: string) => {
      const done = new Promise<void>((resolve) => {
        const off = app.services.bus.on('run.completed', () => {
          off();
          resolve();
        });
      });
      await app.call('chat.send', { threadId: thread.id, text, modelRef });
      await done;
      return requests.filter((request) => !isSummarizer(request)).at(-1)!;
    };
    const history = async () =>
      (await app.call<{ messages: MessageDTO[] }>('messages.list', { threadId: thread.id })).messages;
    const compactions = async () =>
      (await app.call<{ compactions: CompactionDTO[] }>('compactions.list', { threadId: thread.id })).compactions;
    const expectContext = (request: ModelRequest) => {
      const sent = request.messages.map(messageText).join('\n');
      for (const kept of [
        'INSTRUCCION-GLOBAL',
        'INSTRUCCION-AGENTE',
        'INSTRUCCION-PROYECTO',
        'MEMORIA-GLOBAL',
        'MEMORIA-PROPIA',
        'RESUMEN-DE-LO-ANTERIOR',
      ]) {
        expect(sent).toContain(kept);
      }
      expect(sent).not.toContain('MEMORIA-AJENA');
      expect(sent).not.toContain('INSTRUCCION-AJENA');
      // The oldest turn travels only inside the summary.
      expect(sent).not.toContain('turno-1 ');
    };

    // Automatic: the history grows past 80 % of the window.
    const texts: string[] = [];
    let last: ModelRequest | undefined;
    for (let turn = 1; turn <= 20 && (await compactions()).length === 0; turn += 1) {
      texts.push(`turno-${String(turn)} ${'palabra '.repeat(150)}`);
      last = await send(texts.at(-1)!);
    }
    expect(await compactions()).toHaveLength(1);
    expectContext(last!);

    // Manual, below the threshold.
    texts.push('un turno corto', 'otro turno corto');
    await send(texts.at(-2)!);
    await send(texts.at(-1)!);
    const before = (await compactions()).length;
    const manual = await app.call<{ compaction: CompactionDTO | null }>('context.compact', {
      threadId: thread.id,
      modelRef,
    });
    expect(manual.compaction).not.toBeNull();
    expect(await compactions()).toHaveLength(before + 1);
    texts.push('después de compactar');
    expectContext(await send(texts.at(-1)!));

    // The original history is complete and untouched.
    const userTexts = async () => (await history()).filter((m) => m.role === 'user').map((m) => m.text);
    expect(await userTexts()).toEqual(texts);

    // Restart.
    app.stop();
    app = await start(path, requests);
    cleanups.push(() => app.stop());
    expect(await userTexts()).toEqual(texts);
    expect((await compactions()).length).toBe(before + 1);
    texts.push('después de reiniciar');
    expectContext(await send(texts.at(-1)!));
  });
});

/** The same wiring, one project conversation, to probe what a compaction suggests and what usage says. */
async function projectConversation(summary: string, usageFor?: FakeProviderOptions['usageFor']) {
  const dir = mkdtempSync(join(tmpdir(), 'cas-suggest-'));
  const requests: ModelRequest[] = [];
  const app = await start(join(dir, 'studio.db'), requests, summary, usageFor);
  cleanups.push(() => {
    app.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const { provider } = await app.call<{ provider: ProviderDTO }>('providers.upsert', {
    kind: 'openai-compatible',
    name: 'local',
    location: 'local',
    baseUrl: 'http://127.0.0.1:1/v1',
  });
  await app.call('models.refresh', { providerId: provider.id });
  const modelRef = { providerId: provider.id, modelId: 'small' };
  const { project } = await app.call<{ project: ProjectDTO }>('projects.create', { name: 'Alfa' });
  const { thread } = await app.call<{ thread: ThreadSummary }>('threads.create', { projectId: project.id });
  const send = async (text: string) => {
    const done = new Promise<void>((resolve) => {
      const off = app.services.bus.on('run.completed', () => {
        off();
        resolve();
      });
    });
    await app.call('chat.send', { threadId: thread.id, text, modelRef });
    await done;
    return requests.filter((request) => !isSummarizer(request)).at(-1)!;
  };
  const memories = async () =>
    (await app.call<{ memories: MemoryDTO[] }>('memory.list', { projectId: project.id })).memories;
  return { app, project, thread, modelRef, send, memories };
}

/** The part of the request that carries approved memory (not the summary). */
const memoryBlock = (request: ModelRequest): string => {
  const system = request.messages
    .filter((message) => message.role === 'system')
    .map(messageText)
    .join('\n');
  const start = system.indexOf('Memory saved by the user:');
  return start === -1 ? '' : system.slice(start).split('\n\n')[0]!;
};

describe('memory suggested by a compaction', () => {
  const SUGGESTING = JSON.stringify({
    narrative: 'resumen',
    decisions: ['DECISION-SQLITE'],
    constraints: ['RESTRICCION-VIERNES'],
  });

  async function compacted() {
    const ctx = await projectConversation(SUGGESTING);
    for (const turn of ['uno', 'dos', 'tres']) await ctx.send(`turno ${turn} ${'palabra '.repeat(40)}`);
    const { compaction } = await ctx.app.call<{ compaction: CompactionDTO | null }>('context.compact', {
      threadId: ctx.thread.id,
      modelRef: ctx.modelRef,
    });
    expect(compaction).not.toBeNull();
    return ctx;
  }

  it('are proposed only after a compaction, as suggested and outside the context', async () => {
    const ctx = await projectConversation(SUGGESTING);
    await ctx.send('hola');
    expect(await ctx.memories()).toEqual([]);

    const compactedCtx = await compacted();
    const suggested = await compactedCtx.memories();
    expect(suggested.map((memory) => memory.content).sort()).toEqual(['DECISION-SQLITE', 'RESTRICCION-VIERNES']);
    expect(suggested.every((memory) => memory.status === 'suggested' && memory.source === 'agent')).toBe(true);

    const request = await compactedCtx.send('¿qué sabes?');
    expect(memoryBlock(request)).toBe('');
  });

  it('enter the context once approved and never when rejected', async () => {
    const ctx = await compacted();
    const [approved, rejected] = await ctx.memories();
    await ctx.app.call('memory.update', { memoryId: approved!.id, status: 'active' });
    await ctx.app.call('memory.delete', { memoryId: rejected!.id });

    expect((await ctx.memories()).map((memory) => memory.id)).toEqual([approved!.id]);
    const block = memoryBlock(await ctx.send('siguiente'));
    expect(block).toContain(approved!.content);
    expect(block).not.toContain(rejected!.content);
  });
});

describe('rejecting a suggestion (H2)', () => {
  it('is not proposed again by later compactions, unlike deleting an active memory', async () => {
    const summary = JSON.stringify({ narrative: 'r', decisions: ['DECISION-SQLITE'], constraints: ['RESTRICCION-VIERNES'] });
    const ctx = await projectConversation(summary);
    const compact = async () => {
      for (const turn of ['a', 'b', 'c']) await ctx.send(`turno ${turn} ${'palabra '.repeat(40)}`);
      await ctx.app.call('context.compact', { threadId: ctx.thread.id, modelRef: ctx.modelRef });
    };
    await compact();
    const [keep, drop] = await ctx.memories();
    await ctx.app.call('memory.update', { memoryId: keep!.id, status: 'active' });
    await ctx.app.call('memory.delete', { memoryId: drop!.id, reject: true });
    // Deleting an active memory is not a rejection.
    await ctx.app.call('memory.delete', { memoryId: keep!.id });

    await compact();
    const contents = (await ctx.memories()).map((memory) => memory.content);
    expect(contents).toEqual([keep!.content]);
    expect(contents).not.toContain(drop!.content);
  });
});

describe('usage of a conversation', () => {
  it('adds what the provider reported for each answer, and nothing for conversations without data', async () => {
    const ctx = await projectConversation(SUMMARY, () => ({ inputTokens: 100, outputTokens: 7 }));
    const read = async () =>
      (await ctx.app.call<{ usage: { runs: number; inputTokens: number | null; outputTokens: number | null; exact: boolean } }>(
        'context.get',
        { threadId: ctx.thread.id, modelRef: ctx.modelRef },
      )).usage;
    expect(await read()).toEqual({ runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: true });
    await ctx.send('uno');
    await ctx.send('dos');
    expect(await read()).toEqual({ runs: 2, inputTokens: 200, outputTokens: 14, exact: true, complete: true });
    // The summarizer's own request is spent too, whether or not its summary replaces anything.
    await ctx.app.call('context.compact', { threadId: ctx.thread.id, modelRef: ctx.modelRef });
    expect(await read()).toEqual({ runs: 2, inputTokens: 300, outputTokens: 21, exact: true, complete: true });
  });
});

