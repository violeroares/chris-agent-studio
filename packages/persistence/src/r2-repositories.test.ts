import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newEntityId, type CompactionSummary } from '@cas/protocol';
import {
  AgentRepository,
  CompactionRepository,
  CORE_MIGRATIONS,
  createSqlDriver,
  MemoryRepository,
  MessageRepository,
  migrate,
  ProjectDocRepository,
  ProjectRepository,
  ThreadRepository,
  type SqlBackend,
  type SqlDriver,
} from './index';

const MODEL_REF = { providerId: 'prv_local', modelId: 'qwen4' };

const SUMMARY: CompactionSummary = {
  schemaVersion: 1,
  narrative: 'resumen',
  goals: [],
  decisions: ['usar SQLite'],
  constraints: [],
  facts: [],
  files: [],
  pendingTasks: [],
  openQuestions: [],
};

async function setup(backend?: SqlBackend) {
  const driver = await createSqlDriver({ path: ':memory:', ...(backend ? { backend } : {}) });
  migrate(driver);
  return {
    driver,
    agents: new AgentRepository(driver),
    projects: new ProjectRepository(driver),
    threads: new ThreadRepository(driver),
    messages: new MessageRepository(driver),
    memories: new MemoryRepository(driver),
    compactions: new CompactionRepository(driver),
  };
}

async function withSetup(run: (ctx: Awaited<ReturnType<typeof setup>>) => void): Promise<void> {
  const ctx = await setup();
  try {
    run(ctx);
  } finally {
    ctx.driver.close();
  }
}

const AGENT = { name: 'Revisor', role: 'auditor', instructions: 'Revisa todo', modelRef: MODEL_REF };
const PROJECT = {
  name: 'Blog',
  description: 'personal',
  instructions: 'Escribe en español',
  defaultAgentId: null,
  defaultModelRef: null,
};

describe('R2 migrations', () => {
  it('upgrades an R1 database without losing conversations', async () => {
    const driver: SqlDriver = await createSqlDriver({ path: ':memory:' });
    try {
      const r1 = CORE_MIGRATIONS.slice(0, CORE_MIGRATIONS.findIndex((migration) => /_r2_/.test(migration.id)));
      migrate(driver, r1);
      driver.run(
        `INSERT INTO threads (id, mode, title, status, created_by, created_at, updated_at)
         VALUES (?, 'chat', 'Vieja', 'active', 'user', 1, 1)`,
        [newEntityId('thr')],
      );
      migrate(driver);
      const [thread] = new ThreadRepository(driver).list();
      expect(thread).toMatchObject({ title: 'Vieja', projectId: null, agentId: null });
      expect(new AgentRepository(driver).list()).toEqual([]);
    } finally {
      driver.close();
    }
  });
});

describe('AgentRepository', () => {
  it('persists, updates and lists agents by name', async () => {
    await withSetup(({ agents }) => {
      const created = agents.create(AGENT);
      expect(created).toMatchObject({ ...AGENT, kind: 'own' });
      expect(created.id).toMatch(/^agt_/);
      agents.create({ ...AGENT, name: 'arquitecto', modelRef: null });
      const updated = agents.update(created.id, { ...AGENT, role: 'jefe' });
      expect(updated.role).toBe('jefe');
      expect(agents.list().map((agent) => agent.name)).toEqual(['arquitecto', 'Revisor']);
    });
  });

  it('rejects updating a missing agent', async () => {
    await withSetup(({ agents }) => {
      expect(() => agents.update(newEntityId('agt'), AGENT)).toThrow(/not found/);
    });
  });

  it('detaches threads and projects when an agent is deleted', async () => {
    await withSetup(({ agents, projects, threads }) => {
      const agent = agents.create(AGENT);
      const project = projects.create({ ...PROJECT, defaultAgentId: agent.id });
      const thread = threads.create({ title: 't', agentId: agent.id });
      agents.delete(agent.id);
      expect(agents.get(agent.id)).toBeNull();
      expect(threads.get(thread.id)?.agentId).toBeNull();
      expect(projects.get(project.id)?.defaultAgentId).toBeNull();
    });
  });
});

describe('ProjectRepository', () => {
  it('persists a project with its folders', async () => {
    await withSetup(({ projects }) => {
      const project = projects.create(PROJECT);
      expect(project.id).toMatch(/^prj_/);
      projects.addFolder(project.id, { path: 'C:\\code\\blog', kind: 'repo', access: 'read' });
      const [folder] = projects.get(project.id)?.folders ?? [];
      expect(folder).toMatchObject({ path: 'C:\\code\\blog', kind: 'repo', access: 'read' });
      projects.removeFolder(project.id, folder!.id);
      expect(projects.get(project.id)?.folders).toEqual([]);
    });
  });

  it('keeps one grant per path and never raises its access when it is added again', async () => {
    await withSetup(({ projects }) => {
      const project = projects.create(PROJECT);
      projects.addFolder(project.id, { path: 'C:\\code', kind: 'folder', access: 'read' });
      projects.addFolder(project.id, { path: 'c:\\CODE', kind: 'repo', access: 'write' });
      expect(projects.get(project.id)?.folders).toMatchObject([{ access: 'read', kind: 'repo' }]);
    });
  });

  it('keeps conversations and drops project memory when a project is deleted', async () => {
    await withSetup(({ projects, threads, memories }) => {
      const project = projects.create(PROJECT);
      const thread = threads.create({ title: 't', projectId: project.id });
      memories.create({ scope: 'project', projectId: project.id, title: 'a', content: 'b' });
      memories.create({ scope: 'global', title: 'c', content: 'd' });
      projects.delete(project.id);
      expect(projects.list()).toEqual([]);
      expect(threads.get(thread.id)).toMatchObject({ projectId: null });
      expect(memories.list().map((memory) => memory.title)).toEqual(['c']);
    });
  });
});

describe('ThreadRepository (R2)', () => {
  it('assigns and clears agent and project independently', async () => {
    await withSetup(({ agents, projects, threads }) => {
      const agent = agents.create(AGENT);
      const project = projects.create(PROJECT);
      const thread = threads.create({ title: 't' });
      threads.assign(thread.id, { agentId: agent.id });
      threads.assign(thread.id, { projectId: project.id });
      expect(threads.get(thread.id)).toMatchObject({ agentId: agent.id, projectId: project.id });
      threads.assign(thread.id, { agentId: null });
      expect(threads.get(thread.id)).toMatchObject({ agentId: null, projectId: project.id });
    });
  });
});

describe.each(['node-sqlite', 'better-sqlite3'] as const)('MemoryRepository (%s)', (backend) => {
  it('searches title and content ignoring accents', async (test) => {
    const ctx = await setup(backend).catch(() => null);
    if (ctx === null) return test.skip();
    try {
      const { memories, driver } = ctx;
      memories.create({ scope: 'global', title: 'Idioma', content: 'Responder en español' });
      memories.create({ scope: 'global', title: 'Base de datos', content: 'SQLite con migraciones' });
      expect(memories.list({ query: 'espanol' }).map((m) => m.title)).toEqual(['Idioma']);
      expect(memories.list({ query: 'migra' }).map((m) => m.title)).toEqual(['Base de datos']);
      expect(memories.list({ query: '"; DROP TABLE memories; --' })).toEqual([]);
      expect(driver.get('SELECT COUNT(*) AS n FROM memories')).toMatchObject({ n: 2 });
    } finally {
      ctx.driver.close();
    }
  });
});

describe('MemoryRepository', () => {
  it('creates user memories as active, pinned entries first', async () => {
    await withSetup(({ memories }) => {
      memories.create({ scope: 'global', title: 'uno', content: 'x' });
      const pinned = memories.create({ scope: 'global', title: 'dos', content: 'y', pinned: true });
      memories.create({ scope: 'global', title: 'tres', content: 'z' });
      expect(pinned).toMatchObject({ source: 'user', status: 'active', pinned: true });
      expect(memories.list()[0]?.title).toBe('dos');
    });
  });

  it('keeps suggestions apart until approved', async () => {
    await withSetup(({ memories }) => {
      const suggestion = memories.create({
        scope: 'global',
        title: 's',
        content: 'c',
        source: 'agent',
        status: 'suggested',
      });
      expect(memories.list({ status: 'active' })).toEqual([]);
      memories.update(suggestion.id, { status: 'active' });
      expect(memories.list({ status: 'active' })).toHaveLength(1);
    });
  });

  it('filters by project and keeps the search index in step with edits', async () => {
    await withSetup(({ projects, memories }) => {
      const project = projects.create(PROJECT);
      const memory = memories.create({ scope: 'project', projectId: project.id, title: 'a', content: 'viejo' });
      memories.create({ scope: 'global', title: 'g', content: 'otro' });
      expect(memories.list({ projectId: project.id })).toHaveLength(1);
      memories.update(memory.id, { content: 'nuevo' });
      expect(memories.list({ query: 'viejo' })).toEqual([]);
      expect(memories.list({ query: 'nuevo' })).toHaveLength(1);
      memories.delete(memory.id);
      expect(memories.list({ query: 'nuevo' })).toEqual([]);
    });
  });
});

describe('rejected suggestions (H2)', () => {
  const suggest = (memories: MemoryRepository, content: string, projectId?: string) =>
    memories.create({
      scope: projectId === undefined ? 'global' : 'project',
      projectId,
      title: content,
      content,
      source: 'agent',
      status: 'suggested',
    });

  it('remembers a rejection by scope and project, ignoring case and spacing', async () => {
    await withSetup(({ projects, memories }) => {
      const alfa = projects.create(PROJECT);
      const beta = projects.create({ ...PROJECT, name: 'Beta' });
      const suggestion = suggest(memories, 'Usar  SQLite', alfa.id);
      memories.reject(suggestion.id);
      expect(memories.get(suggestion.id)).toBeNull();
      expect(memories.isRejected('project', alfa.id, 'usar sqlite')).toBe(true);
      expect(memories.isRejected('project', beta.id, 'usar sqlite')).toBe(false);
      expect(memories.isRejected('global', null, 'usar sqlite')).toBe(false);
    });
  });

  it('only rejects suggestions: deleting an active memory leaves no rejection', async () => {
    await withSetup(({ memories }) => {
      const active = memories.create({ scope: 'global', title: 'a', content: 'activa' });
      expect(() => memories.reject(active.id)).toThrow();
      expect(memories.get(active.id)).not.toBeNull();
      memories.delete(active.id);
      expect(memories.isRejected('global', null, 'activa')).toBe(false);
    });
  });

  it('is lifted when the user explicitly adds that content', async () => {
    await withSetup(({ memories }) => {
      memories.reject(suggest(memories, 'dato').id);
      memories.create({ scope: 'global', title: 'dato', content: 'Dato' });
      expect(memories.isRejected('global', null, 'dato')).toBe(false);
    });
  });

  it('is dropped with its project', async () => {
    await withSetup(({ projects, memories, driver }) => {
      const project = projects.create(PROJECT);
      memories.reject(suggest(memories, 'dato', project.id).id);
      projects.delete(project.id);
      expect(driver.get<{ n: number }>('SELECT COUNT(*) AS n FROM memory_rejections')?.n).toBe(0);
    });
  });

  it('survives closing and reopening the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cas-reject-'));
    try {
      const path = join(dir, 'studio.db');
      const first = await createSqlDriver({ path });
      migrate(first);
      const memories = new MemoryRepository(first);
      memories.reject(suggest(memories, 'persistente').id);
      first.close();
      const second = await createSqlDriver({ path });
      migrate(second);
      expect(new MemoryRepository(second).isRejected('global', null, 'persistente')).toBe(true);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe('CompactionRepository', () => {
  it('chains compactions and leaves the original history intact', async () => {
    await withSetup(({ threads, messages, compactions }) => {
      const thread = threads.create({ title: 't' });
      const first = messages.append({ threadId: thread.id, role: 'user', text: '1' });
      const second = messages.append({ threadId: thread.id, role: 'assistant', text: '2' });
      const base = { threadId: thread.id, modelRef: MODEL_REF, summary: SUMMARY, tokensBefore: 10, tokensAfter: 2 };
      const older = compactions.create({ ...base, coversFromMessageId: first.id, coversToMessageId: first.id });
      const newer = compactions.create({ ...base, coversFromMessageId: first.id, coversToMessageId: second.id });
      expect(compactions.latest(thread.id)?.id).toBe(newer.id);
      expect(compactions.list(thread.id).map((c) => [c.id, c.supersededBy])).toEqual([
        [older.id, newer.id],
        [newer.id, null],
      ]);
      expect(messages.list(thread.id)).toHaveLength(2);
    });
  });
});

describe('ProjectDocRepository', () => {
  it('stores the documents of each project and removes them with it', () =>
    withSetup(({ driver, projects }) => {
      const docs = new ProjectDocRepository(driver);
      const base = { description: '', instructions: '', defaultAgentId: null, defaultModelRef: null };
      const one = projects.create({ name: 'Uno', ...base });
      const two = projects.create({ name: 'Dos', ...base });
      const doc = docs.create({ projectId: one.id, title: 'Arquitectura', content: '# Capas' });
      docs.create({ projectId: two.id, title: 'Notas', content: '' });

      expect(docs.list(one.id).map((item) => item.title)).toEqual(['Arquitectura']);
      expect(docs.update(doc.id, { title: 'Diseño', content: 'v2' })).toMatchObject({ title: 'Diseño', content: 'v2' });
      projects.delete(one.id);
      expect(docs.list(one.id)).toEqual([]);
      expect(docs.list(two.id)).toHaveLength(1);
      docs.delete(docs.list(two.id)[0]!.id);
      expect(docs.list(two.id)).toEqual([]);
    }));
});
