import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import { ContextBody } from './WorkspacePanels';
import { formatTokens } from './workspace/budget';
import { AgentsPage } from './projected/AgentsPage';
import { MemoryPage } from './projected/MemoryPage';
import { ProjectsPage } from './projected/ProjectsPage';
import { AssignmentPills, ContextRing } from './workspace/composer';

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

const at = '2026-12-11T00:00:00.000Z';
const id = (prefix: string, n = 1) => `${prefix}_${String(n).padStart(26, '0')}`;
const modelRef = { providerId: id('prv'), modelId: 'test-model' };

const agent = {
  id: id('agt'),
  kind: 'own' as const,
  name: 'Atlas',
  role: 'Analista',
  instructions: 'Sé breve.',
  modelRef: null,
  toolPolicy: { files: true, terminal: true, planning: true },
  createdAt: at,
  updatedAt: at,
};
const project = {
  id: id('prj'),
  name: 'Melodya',
  description: 'Tienda de música',
  instructions: 'Usa TypeScript.',
  defaultAgentId: agent.id,
  defaultModelRef: null,
  folders: [{ id: id('fld'), path: 'C:\\repos\\melodya', kind: 'repo' as const, access: 'read' as const, trusted: true, addedAt: at }],
  createdAt: at,
  updatedAt: at,
};
const memory = {
  id: id('mem'),
  scope: 'global' as const,
  projectId: null,
  title: 'Idioma',
  content: 'Responder en español.',
  source: 'user' as const,
  status: 'active' as const,
  pinned: false,
  sourceThreadId: null,
  createdAt: at,
  updatedAt: at,
};
const suggestion = {
  ...memory,
  id: id('mem', 2),
  scope: 'project' as const,
  projectId: project.id,
  title: 'Usar SQLite',
  content: 'Usar SQLite',
  source: 'agent' as const,
  status: 'suggested' as const,
};
const thread = {
  id: id('thr'),
  title: 'Plan de entrega',
  mode: 'chat' as const,
  status: 'active' as const,
  lastMessageAt: null,
  projectId: project.id,
  agentId: agent.id,
  createdAt: at,
  updatedAt: at,
};
const plan = {
  contextWindow: 100_000,
  estimatedInputTokens: 20_000,
  reservedOutputTokens: 8_000,
  availableInputTokens: 89_000,
  estimateKind: 'heuristic' as const,
  calibratedTokens: 20_000,
  sections: [
    { kind: 'instructions' as const, tokens: 500 },
    { kind: 'history' as const, tokens: 19_500 },
  ],
  compactionId: null,
  needsCompaction: false,
  compactionThresholdPercent: null,
  lastCompactionAt: null,
  excluded: { access: false, unknown: false },
};
const usage = { runs: 2, inputTokens: 123_456, outputTokens: 7_890, exact: true, complete: true };
const compaction = {
  id: id('cmp'),
  threadId: thread.id,
  coversFromMessageId: id('msg'),
  coversToMessageId: id('msg', 2),
  summary: {
    schemaVersion: 1 as const,
    narrative: 'Se definió el plan.',
    goals: [],
    decisions: ['Usar SQLite'],
    constraints: [],
    facts: [],
    files: [],
    pendingTasks: [],
    openQuestions: [],
  },
  modelRef,
  tokensBefore: 90_000,
  tokensAfter: 12_000,
  createdAt: at,
  supersededBy: null,
};

const provider = {
  id: modelRef.providerId,
  name: 'Local',
  baseUrl: 'http://localhost:1234',
  kind: 'openai-compatible',
  location: 'local',
  credentialId: null,
  credentialHint: null,
  enabled: true,
  settings: {},
  createdAt: at,
  updatedAt: at,
};
const model = {
  id: modelRef.modelId,
  providerId: modelRef.providerId,
  displayName: 'Test model',
  contextWindow: null,
  maxOutputTokens: null,
  contextWindowOverride: null,
  maxOutputTokensOverride: null,
  capabilities: [],
  source: 'provider_api',
};

function fakeClient(overrides: Record<string, unknown> = {}) {
  const responses: Record<string, unknown> = {
    'agents.list': { agents: [agent] },
    'agents.create': { agent },
    'agents.update': { agent },
    'agents.delete': { ok: true },
    'projects.list': { projects: [project] },
    'projects.create': { project },
    'projects.update': { project },
    'projects.delete': { ok: true },
    'projects.pickFolder': { path: 'C:\\repos\\nuevo' },
    'projects.addFolder': { project },
    'projects.removeFolder': { project: { ...project, folders: [] } },
    'threads.list': { threads: [thread] },
    'projectDocs.list': { docs: [] },
    'projectPins.list': { pins: [] },
    'projectFiles.list': { files: [] },
    'providers.list': { providers: [] },
    'models.list': { models: [] },
    'memory.list': { memories: [memory, suggestion] },
    'memory.create': { memory },
    'memory.update': { memory },
    'memory.delete': { ok: true },
    'settings.get': { key: 'globalInstructions', value: 'Sé claro.' },
    'settings.set': { ok: true },
    'context.get': { plan, usage },
    'context.compact': { compaction },
    'compactions.list': { compactions: [compaction] },
    ...overrides,
  };
  return {
    request: vi.fn(async (method: string, params?: unknown, _options?: { timeoutMs?: number }) => {
      if (!(method in responses)) throw new Error(`unexpected ${method}`);
      // BUG-01 (0.0.9): the real handlers validate with strict schemas; an
      // extra parameter rejects the request, which is what left the compaction
      // history empty during dogfooding. The fake must behave the same way.
      if (method === 'compactions.list') {
        const { compactionsListParamsSchema } = await import('@cas/protocol');
        compactionsListParamsSchema.parse(params ?? {});
      }
      return responses[method];
    }),
  };
}

const show = (node: ReactElement) => render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const click = (testId: string) => fireEvent.click(screen.getByTestId(testId));

describe('agents page', () => {
  it('lists the stored agents', async () => {
    show(<AgentsPage client={fakeClient()} />);
    expect(await screen.findByText('Atlas')).toBeTruthy();
  });

  it('creates an agent with what the form holds', async () => {
    const client = fakeClient({ 'agents.list': { agents: [] } });
    show(<AgentsPage client={client} />);
    click('new-agent');
    type('agent-name', 'Forja');
    type('agent-role', 'Desarrollo');
    type('agent-instructions', 'Escribe pruebas.');
    click('dialog-submit');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('agents.create', {
        name: 'Forja',
        role: 'Desarrollo',
        instructions: 'Escribe pruebas.',
        modelRef: null,
        toolPolicy: { files: true, terminal: true, planning: true },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId('dialog-agent')).toBeNull());
  });

  it('keeps the form open and shows the failure', async () => {
    const client = fakeClient({ 'agents.list': { agents: [] }, 'agents.create': { bad: true } });
    show(<AgentsPage client={client} />);
    click('new-agent');
    type('agent-name', 'Forja');
    click('dialog-submit');
    expect(await screen.findByRole('alert', { hidden: true })).toBeTruthy();
    expect(screen.getByTestId('dialog-agent')).toBeTruthy();
  });

  it('deletes only after confirmation', async () => {
    const client = fakeClient();
    show(<AgentsPage client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Eliminar Atlas' }));
    expect(client.request).not.toHaveBeenCalledWith('agents.delete', expect.anything());
    click('dialog-submit');
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('agents.delete', { agentId: agent.id }));
  });
});

describe('projects page', () => {
  const noop = () => {};
  const page = (client: ReturnType<typeof fakeClient>, extra: Partial<Parameters<typeof ProjectsPage>[0]> = {}) =>
    show(<ProjectsPage client={client} navigate={noop} onOpenThread={noop} onNewConversation={noop} onOpenPermissions={noop} {...extra} />);
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'Abrir Melodya' }));

  it('opens the permissions of that project, not the pending approvals (UX-02)', async () => {
    const onOpenPermissions = vi.fn();
    page(fakeClient(), { onOpenPermissions });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Editar proyecto' }));
    fireEvent.click(screen.getByRole('button', { name: /^Permisos$/ }));
    click('project-permissions');
    expect(onOpenPermissions).toHaveBeenCalledWith(expect.any(String));
  });

  it('creates a project and grants the folder chosen in the dialog', async () => {
    const client = fakeClient({ 'projects.list': { projects: [] } });
    page(client);
    click('new-project');
    type('project-name', 'Melodya');
    click('project-pick-folder');
    expect(await screen.findByText('C:\\repos\\nuevo')).toBeTruthy();
    // H4: the dialog waits for the person, well past the 60 s default RPC bound.
    const pickCall = client.request.mock.calls.find(([method]) => method === 'projects.pickFolder')!;
    expect(pickCall[2]).toEqual({ timeoutMs: 30 * 60_000 });
    // Other requests keep the default bound.
    expect(client.request.mock.calls.filter(([method]) => method === 'projects.list').every(([, , options]) => options === undefined)).toBe(true);
    click('dialog-submit');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(
        'projects.addFolder',
        { projectId: project.id, path: 'C:\\repos\\nuevo' },
        // It waits for the trust question, answered by the user in a window of main.
        { timeoutMs: 30 * 60_000 },
      ),
    );
    expect(client.request).toHaveBeenCalledWith(
      'projects.create',
      expect.objectContaining({ name: 'Melodya', defaultAgentId: null }),
    );
  });

  it('saves the default model from project settings', async () => {
    const client = fakeClient({ 'providers.list': { providers: [provider] }, 'models.list': { models: [model] } });
    page(client);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Editar proyecto' }));
    await screen.findByRole('option', { name: /Test model/, hidden: true });
    type('project-model', modelRef.providerId + ':' + modelRef.modelId);
    click('dialog-submit');
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('projects.update', expect.objectContaining({
      projectId: project.id, defaultModelRef: modelRef,
    })));
  });

  it('shows the details of a project and removes a folder', async () => {
    const client = fakeClient();
    page(client);
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Contexto$/ }));
    expect(screen.getByText('Usa TypeScript.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Editar proyecto' }));
    fireEvent.click(screen.getByRole('button', { name: /^Entorno$/ }));
    expect(within(screen.getByTestId('dialog-edit-project')).getByText('C:\\repos\\melodya')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Acciones de C:/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Quitar' }));
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('projects.removeFolder', {
        projectId: project.id,
        folderId: project.folders[0]!.id,
      }),
    );
  });

  it('keeps project conversations accessible without a placeholder coordinator', async () => {
    page(fakeClient());
    await open();
    expect(screen.queryByRole('tab', { name: 'Coordinación' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Hilos$/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('creates, edits and deletes project documents', async () => {
    const doc = { id: id('doc'), projectId: project.id, title: 'Arquitectura', content: '# Capas', createdAt: at, updatedAt: at };
    const client = fakeClient({
      'projectDocs.list': { docs: [doc] },
      'projectDocs.create': { doc },
      'projectDocs.update': { doc },
      'projectDocs.delete': { ok: true },
    });
    page(client);
    await open();
    fireEvent.click(screen.getByRole('button', { name: /^Contexto$/ }));
    // The listing opens documents through their menu: edit, pin or delete.
    const docRow = (await screen.findByText('Arquitectura')).closest('.project-context-row');
    expect(docRow).toBeTruthy();
    fireEvent.click(within(docRow as HTMLElement).getByRole('button', { name: 'Acciones del proyecto' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Editar' }));
    expect((screen.getByTestId('doc-content') as HTMLTextAreaElement).value).toBe('# Capas');
    type('doc-content', '# Capas v2');
    click('dialog-submit');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('projectDocs.update', {
        docId: doc.id,
        title: 'Arquitectura',
        content: '# Capas v2',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo documento' }));
    type('doc-title', 'Notas');
    click('dialog-submit');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('projectDocs.create', {
        projectId: project.id,
        title: 'Notas',
        content: '',
      }),
    );
    const arquRow = screen.getByText('Arquitectura').closest('.project-context-row');
    fireEvent.click(within(arquRow as HTMLElement).getByRole('button', { name: 'Acciones del proyecto' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Eliminar' }));
    click('dialog-submit');
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('projectDocs.delete', { docId: doc.id }));
  });

  it('opens its conversations and starts new ones inside the project', async () => {
    const onOpenThread = vi.fn();
    const onNewConversation = vi.fn();
    page(fakeClient(), { onOpenThread, onNewConversation });
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Plan de entrega' }));
    expect(onOpenThread).toHaveBeenCalledWith(thread.id);
    click('project-new-conversation');
    expect(onNewConversation).toHaveBeenCalledWith(project.id);
  });
});

describe('memory page', () => {
  const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

  it('adds, approves and deletes memories', async () => {
    const client = fakeClient();
    show(<MemoryPage client={client} modelRef={modelRef} />);
    tab('Memoria');
    expect(await screen.findByText('Responder en español.')).toBeTruthy();
    type('memory-new', 'Usar pnpm');
    click('memory-add');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('memory.create', {
        scope: 'global',
        title: 'Usar pnpm',
        content: 'Usar pnpm',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar Usar SQLite' }));
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('memory.update', { memoryId: suggestion.id, status: 'active' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar Idioma' }));
    click('dialog-submit');
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('memory.delete', { memoryId: memory.id }));
  });

  it('saves the global instructions', async () => {
    const client = fakeClient();
    show(<MemoryPage client={client} modelRef={modelRef} />);
    tab('Memoria');
    await waitFor(() =>
      expect((screen.getByTestId('global-instructions') as HTMLTextAreaElement).value).toBe('Sé claro.'),
    );
    type('global-instructions', 'Sé directo.');
    click('global-instructions-save');
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith('settings.set', { key: 'globalInstructions', value: 'Sé directo.' }),
    );
  });

  it('shows the real budget of a conversation and compacts it', async () => {
    const client = fakeClient();
    show(<MemoryPage client={client} modelRef={modelRef} />);
    const budget = within(await screen.findByTestId('context-budget'));
    await waitFor(() => expect(budget.getByTestId('context-used').textContent).toBe('20 K'));
    click('context-compact');
    // Summarizing a long conversation takes minutes: not the default RPC wait.
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(
        'context.compact',
        { threadId: thread.id, modelRef },
        { timeoutMs: 1_800_000 },
      ),
    );
  });

  it('keeps decisions and the budget settings disabled, saying where the output limit is set', () => {
    show(<MemoryPage client={fakeClient()} modelRef={modelRef} />);
    expect(screen.getByRole('combobox', { name: 'Reserva para la respuesta' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/se configura en cada proveedor/)).toBeTruthy();
    tab('Decisiones');
    expect(screen.getByRole('combobox', { name: 'Proyecto' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/todavía no está disponible/)).toBeTruthy();
  });

  it('says a conversation does not need compacting, apart from a failure and without a record', async () => {
    const client = fakeClient({ 'context.compact': { compaction: null } });
    show(<MemoryPage client={client} modelRef={modelRef} />);
    await screen.findByTestId('context-budget');
    click('context-compact');
    expect(await screen.findByText('Esta conversación todavía no necesita compactarse.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the compactions with their summary', async () => {
    show(<MemoryPage client={fakeClient()} modelRef={modelRef} />);
    tab('Compactación');
    fireEvent.click(await screen.findByRole('button', { name: 'Ver resumen' }));
    expect(screen.getByText(/Se definió el plan/)).toBeTruthy();
  });

});

describe('composer assignment', () => {
  it('picks an agent from the menu', () => {
    const onAgent = vi.fn();
    show(
      <AssignmentPills agents={[agent]} projects={[project]} agentId={null} projectId={null} inThread={false}
        onAgent={onAgent} onProject={() => {}} />,
    );
    click('cmp-agent');
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Atlas/ }));
    expect(onAgent).toHaveBeenCalledWith(agent);
  });

  it('offers the project only before the conversation exists', () => {
    const view = (inThread: boolean) => (
      <AssignmentPills agents={[]} projects={[project]} agentId={null} projectId={null} inThread={inThread}
        onAgent={() => {}} onProject={() => {}} />
    );
    show(view(false));
    expect(screen.getByTestId('cmp-project')).toBeTruthy();
    cleanup();
    show(view(true));
    expect(screen.queryByTestId('cmp-project')).toBeNull();
  });

  it('shows the context ring with the share in use and hides it without a window', () => {
    show(<ContextRing plan={plan} />);
    expect(screen.getByTestId('context-ring').getAttribute('aria-label')).toBe('Uso del contexto: 28 % de la ventana del modelo');
    cleanup();
    show(<ContextRing plan={{ ...plan, contextWindow: null }} />);
    expect(screen.queryByTestId('context-ring')).toBeNull();
  });
});

describe('context panel', () => {
  const panel = (client = fakeClient()) =>
    show(<ContextBody hasConversation client={client} threadId={thread.id} modelRef={modelRef} />);

  it('refreshes while it is open, grouping a burst of events into one request', async () => {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    const client = {
      ...fakeClient(),
      onEvent: (event: string, handler: (payload: unknown) => void) => {
        const set = handlers.get(event) ?? new Set();
        handlers.set(event, set.add(handler));
        return () => set.delete(handler);
      },
    };
    const emit = (event: string) => handlers.get(event)?.forEach((handler) => handler({}));
    const asked = () => client.request.mock.calls.filter(([method]) => method === 'context.get').length;
    const view = panel(client);
    await waitFor(() => expect(asked()).toBe(1));
    for (let i = 0; i < 20; i += 1) emit(i % 2 === 0 ? 'run.usage' : 'tool.call');
    await waitFor(() => expect(asked()).toBe(2), { timeout: 3_000 });
    // A pause, a cancellation and the end arrive as run events too.
    emit('run.state');
    await waitFor(() => expect(asked()).toBe(3), { timeout: 3_000 });
    view.unmount();
    expect([...handlers.values()].every((set) => set.size === 0)).toBe(true);
  });

  it('shows the tokens the provider reported, and no cost', async () => {
    panel();
    const view = within(await screen.findByTestId('context-structure'));
    const cumulative = within(view.getByTestId('context-usage'));
    await waitFor(() => expect(cumulative.getByText('123,5 K')).toBeTruthy());
    expect(cumulative.getByText('7,9 K')).toBeTruthy();
    expect(cumulative.getByText('131,3 K')).toBeTruthy(); // total = input + output
    expect(cumulative.queryByText(/≈/)).toBeNull();
    // The full value is the tooltip.
    expect(cumulative.getByText('123,5 K').getAttribute('title')).toBe('123.456 tokens');
  });

  it('flags estimated figures and keeps a dash when nothing was reported', async () => {
    panel(fakeClient({ 'context.get': { plan, usage: { ...usage, exact: false } } }));
    await waitFor(() => expect(screen.getByText('123,5 K').getAttribute('title')).toBe('123.456 tokens (estimado)'));
    expect(screen.getByTestId('context-usage').textContent).toMatch(/≈ 131,3 K/);
    cleanup();
    panel(fakeClient({ 'context.get': { plan, usage: { runs: 0, inputTokens: null, outputTokens: null, exact: true, complete: true } } }));
    await screen.findByTestId('context-budget');
    expect(screen.queryByText('123,5 K')).toBeNull();
  });

  describe('breakdown (UX08)', () => {
    const detailed = {
      ...plan,
      estimatedInputTokens: 20_040,
      sections: [
        { kind: 'instructions' as const, tokens: 500 },
        { kind: 'memory' as const, tokens: 300 },
        { kind: 'summary' as const, tokens: 1_200 },
        { kind: 'history' as const, tokens: 18_000 },
      ],
      compactionId: id('cmp'),
      compactionThresholdPercent: 80,
      lastCompactionAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    };
    const rows = async () => within(await screen.findByTestId('context-rows'));

    it('leads with the share in use and the tokens over the window, both on the model window', async () => {
      panel(fakeClient({ 'context.get': { plan: detailed, usage } }));
      // UX-03: one line, share in use on the left, figures on the right, no ≈.
      await waitFor(() => expect(screen.getByTestId('context-percent').textContent?.replace(/\s/g, ' ')).toBe('20 %'));
      expect(screen.getByTestId('context-used').textContent).toBe('20 K');
      expect(screen.getByTestId('context-used').getAttribute('title')).toBe('20.040 tokens (estimado)');
      expect(screen.getByTestId('context-window').textContent).toBe('100 K');
    });

    it('lists categories with tokens and share, the reserve apart from the context in use, and the free space', async () => {
      // A DTO from before the calibrated field: the whole gap keeps the
      // internal-format label it always had.
      panel(fakeClient({ 'context.get': { plan: { ...detailed, calibratedTokens: undefined }, usage } }));
      const table = await rows();
      const row = (name: string) => within(table.getByText(name).closest('tr') as HTMLElement);
      expect(row('Instrucciones').getByText('500')).toBeTruthy();
      expect(row('Memoria').getByText('300')).toBeTruthy();
      expect(row('Resumen').getByText('1,2 K').getAttribute('title')).toBe('1200 tokens (estimado)');
      expect(row('Conversación').getByText('18 K')).toBeTruthy();
      // Internal format: what the total counts beyond the sections (20,040 - 20,000).
      expect(row('Formato interno').getByText('40')).toBeTruthy();
      // The reserve is configured, not estimated, and not part of the context in use.
      expect(row('Reservado para la respuesta').getByText('8 K').getAttribute('title')).toBe('8000 tokens');
      expect(row('Reservado para la respuesta').getByText('8 %')).toBeTruthy();
      expect(row('Espacio libre').getByText('72 K')).toBeTruthy();
      // No ≈ repeated in the rows, and no column headers.
      expect(table.queryByText(/≈/)).toBeNull();
      expect(table.queryByRole('columnheader')).toBeNull();
    });

    it('omits the summary and the internal format when there is none, and never invents categories', async () => {
      panel();
      const table = await rows();
      expect(table.queryByText('Resumen')).toBeNull();
      expect(table.queryByText('Formato interno')).toBeNull();
      expect(table.queryByText('Memoria')).toBeNull();
      expect(table.getByText('Espacio libre')).toBeTruthy();
    });

    it('draws the rows the calibrated field allows, keeping S ≤ C ≤ T', async () => {
      // The states the core can produce (S the sections, C the calibrated
      // estimate, T the total); the sections always sum to 20,000 here.
      // `undefined` is a DTO from before the field, 0 a real figure.
      const scenarios: { plan: Record<string, unknown>; rows: Record<string, number> }[] = [
        // Nothing between the figures: no correction row at all.
        { plan: { estimatedInputTokens: 20_000, calibratedTokens: 20_000 }, rows: {} },
        // The estimate above the sections (framing and rounding): one row.
        { plan: { estimatedInputTokens: 20_040, calibratedTokens: 20_040 }, rows: { 'Ajuste de estimación': 40 } },
        // The counted floor above the estimate: both gaps, as separate rows.
        { plan: { estimatedInputTokens: 21_040, calibratedTokens: 20_040 }, rows: { 'Ajuste de estimación': 40, 'Ajuste por conteo del proveedor': 1_000 } },
        { plan: { estimatedInputTokens: 21_040, calibratedTokens: 20_000 }, rows: { 'Ajuste por conteo del proveedor': 1_040 } },
        // Only the counted correction, S = C.
        { plan: { estimatedInputTokens: 20_040, calibratedTokens: 20_000 }, rows: { 'Ajuste por conteo del proveedor': 40 } },
      ];
      for (const scenario of scenarios) {
        panel(fakeClient({ 'context.get': { plan: { ...detailed, ...scenario.plan }, usage } }));
        const table = await rows();
        for (const [label, tokens] of Object.entries(scenario.rows)) {
          const cell = within(table.getByText(label).closest('tr') as HTMLElement).getByText(formatTokens(tokens, 'es'));
          // Always estimated, whatever the label: never a provider measurement.
          expect(cell.getAttribute('title')).toBe(`${tokens.toLocaleString('es')} tokens (estimado)`);
        }
        if (Object.keys(scenario.rows).length === 0) expect(table.queryByText(/Ajuste/)).toBeNull();
        cleanup();
      }
      // A DTO from before the calibrated field: the whole gap keeps the
      // internal-format label it always had.
      panel(fakeClient({ 'context.get': { plan: { ...detailed, calibratedTokens: undefined, estimatedInputTokens: 20_040 }, usage } }));
      const before = await rows();
      const formatRow = within(before.getByText('Formato interno').closest('tr') as HTMLElement);
      expect(formatRow.getByText(formatTokens(40, 'es')).getAttribute('title')).toBe('40 tokens (estimado)');
      expect(before.queryByText(/Ajuste/)).toBeNull();
    });

    it('shows the automatic threshold in force and when the last compaction happened, simply', async () => {
      panel(fakeClient({ 'context.get': { plan: detailed, usage } }));
      expect((await screen.findByTestId('context-threshold-select'))).toBeTruthy();
      await waitFor(() => expect(screen.getByTestId('context-times').textContent).toMatch(/Compactado hace 2 horas/));
      // UX-03: no "Actualizado" legend and no threshold repeated in the card.
      expect(screen.getByTestId('context-times').textContent).not.toMatch(/Actualizado/);
      cleanup();
      panel();
      await waitFor(() => expect(screen.getByTestId('context-times').textContent).toMatch(/Sin compactaciones/));
    });

    it('keeps the cumulative usage apart, with the cost unavailable instead of invented', async () => {
      panel();
      const usageView = within(await screen.findByTestId('context-usage'));
      await waitFor(() => expect(usageView.getByText('123,5 K')).toBeTruthy());
      expect(usageView.getByText('Total')).toBeTruthy();
      expect(usageView.getByText('Costo estimado').parentElement!.textContent).toMatch(/—/);
      expect(screen.getByText(/no es el contexto ocupado/)).toBeTruthy();
    });

    it('folds the memories with their count, and shows no file count while nothing measures it', async () => {
      panel();
      await screen.findByTestId('context-rows');
      expect(screen.getByTestId('context-memories').tagName).toBe('DETAILS');
      expect(screen.queryByTestId('context-files')).toBeNull();
      expect(screen.queryByText('Archivos en contexto')).toBeNull();
      expect(within(screen.getByTestId('context-memories')).getByText('Memorias usadas')).toBeTruthy();
      expect(screen.getByTestId('context-memories').querySelector('summary svg')).not.toBeNull(); // chevron
    });

    it('shows tiny shares as <0,1 % and abbreviates K and M without touching small numbers', async () => {
      const tiny = { ...plan, estimatedInputTokens: 700, sections: [{ kind: 'instructions' as const, tokens: 20 }, { kind: 'history' as const, tokens: 680 }], contextWindow: 2_352_091 };
      panel(fakeClient({ 'context.get': { plan: tiny, usage } }));
      const table = await rows();
      expect(table.getAllByText('<0,1 %', { exact: false }).length).toBeGreaterThan(0);
      expect(screen.getByTestId('context-window').textContent).toBe('2,35 M');
    });

    it('says how many tokens remain until automatic compaction, from the full values', async () => {
      // 80 % of 100,000 = 80,000; minus input 20,040 and reserve 8,000 = 51,960.
      panel(fakeClient({ 'context.get': { plan: detailed, usage } }));
      const remaining = await screen.findByTestId('context-to-threshold');
      expect(remaining.textContent).toBe('52 K para la compactación automática');
      expect(remaining.getAttribute('title')).toBe('51.960 tokens (estimado)');
      cleanup();
      panel(fakeClient({ 'context.get': { plan: { ...detailed, estimatedInputTokens: 75_000 }, usage } }));
      expect((await screen.findByTestId('context-to-threshold')).textContent).toBe('Umbral de compactación superado');
    });

    it('draws without a card in the panel', async () => {
      panel();
      expect((await screen.findByTestId('context-budget')).className).toContain('flat');
    });

    // BUG-01 (0.0.9): the list used to ask for a parameter the strict schema
  // rejects, so the fold stayed empty even with records in the database.
  it('asks the compaction history with the parameters the schema accepts', async () => {
    const client = fakeClient({ 'context.get': { plan: detailed, usage, compactionCount: 1 } });
    panel(client);
    const fold = await screen.findByTestId('context-compaction-history');
    fireEvent.click(fold.querySelector('summary') as Element);
    await waitFor(() => expect(client.request).toHaveBeenCalledWith('compactions.list', { threadId: thread.id }));
    expect(await within(fold).findByText(/90 K → 12 K/)).toBeTruthy();
  });

  // The fold stays compact and closed by default; its records come from the
  // database, so closing and opening the conversation keeps them.
  it('keeps the compaction history closed by default and asks again when reopened', async () => {
    const client = fakeClient({ 'context.get': { plan: detailed, usage, compactionCount: 1 } });
    panel(client);
    const fold = await screen.findByTestId('context-compaction-history');
    expect((fold as HTMLDetailsElement).open).toBe(false);
    const asked = () => client.request.mock.calls.filter(([method]) => method === 'compactions.list').length;
    expect(asked()).toBe(0);
    fireEvent.click(fold.querySelector('summary') as Element);
    await waitFor(() => expect(asked()).toBe(1));
    // The fold stays compact and closed by default: nothing is asked until it
    // is opened, and what it holds comes from the database (persisted).
    const summary = fold.querySelector('summary') as Element;
    fireEvent.click(summary);
    await waitFor(() => expect(asked()).toBe(1));
  });

  it('keeps the compact action and shows an unknown window without percentages', async () => {
      panel(fakeClient({ 'context.get': { plan: { ...plan, contextWindow: null }, usage } }));
      await screen.findByTestId('context-rows');
      expect(screen.getByRole('button', { name: 'Compactar ahora' })).toBeTruthy();
      expect(screen.getByTestId('context-percent').textContent).toBe('—');
      expect(screen.queryByTestId('context-threshold')).toBeNull();
    });
  });

  it('answers a manual compaction that has nothing to do without raising an error', async () => {
    panel(fakeClient({ 'context.compact': { compaction: null } }));
    await screen.findByTestId('context-budget');
    fireEvent.click(screen.getByRole('button', { name: 'Compactar ahora' }));
    expect(await screen.findByText('Esta conversación todavía no necesita compactarse.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

