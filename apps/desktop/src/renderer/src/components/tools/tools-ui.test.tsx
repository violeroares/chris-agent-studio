import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n } from '@cas/ui';
import type { ApprovalDTO, ToolCallDTO } from '@cas/protocol';
import { ApprovalCard } from './ApprovalCard';
import { ToolCallGroup } from './ToolCallGroup';
import { DelegationBlock } from './DelegationBlock';
import { PlanCard } from '../plan/PlanCard';
import type { ToolsClient } from './data';

const ID = (n: number) => `${'0'.repeat(25)}${String(n)}`;
const TS = '2026-12-11T10:00:00.000Z';

function approval(over: Partial<ApprovalDTO> = {}): ApprovalDTO {
  return {
    id: `apr_${ID(1)}`,
    runId: `run_${ID(1)}`,
    threadId: `thr_${ID(1)}`,
    projectId: `prj_${ID(1)}`,
    toolCallId: `tcl_${ID(1)}`,
    toolName: 'fs.write_file',
    toolVersion: '1',
    trustLevel: 'N1',
    effects: ['write_fs'],
    view: { title: 'Escribir archivo', target: 'C:\\work\\a.txt', cwd: null, lines: [], preview: null, warnings: ['creates_file'] },
    operationDigest: 'a'.repeat(64),
    dataLeavesDevice: false,
    rule: 'Edit',
    status: 'pending',
    decision: null,
    createdAt: TS,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    decidedAt: null,
    ...over,
  };
}

function call(over: Partial<ToolCallDTO> = {}): ToolCallDTO {
  return {
    id: `tcl_${ID(2)}`,
    runId: `run_${ID(1)}`,
    threadId: `thr_${ID(1)}`,
    seq: 0,
    toolName: 'fs.read_file',
    toolVersion: '1',
    trustLevel: 'N1',
    effects: ['read_fs'],
    status: 'succeeded',
    inputSummary: '{"path":"a.txt"}',
    view: null,
    resultText: 'contenido',
    resultTruncated: false,
    errorCode: null,
    approvalId: null,
    operationDigest: null,
    checkpointId: null,
    startedAt: TS,
    endedAt: TS,
    durationMs: 3,
    ...over,
  };
}

function wrap(node: React.ReactNode) {
  return render(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
}

beforeAll(async () => {
  await initI18n('es');
});
afterEach(cleanup);

it('renders delegated activity separately and animates only while running', () => {
  const row = {
    id: '12345678-1234-1234-1234-123456789012',
    parentRunId: `run_${ID(1)}`,
    status: 'running' as const,
    task: 'Leer README.md',
    modelRef: { providerId: 'provider', modelId: 'Qwen' },
    providerName: 'Basalt',
    tools: ['read'], folders: ['C:\\work'],
    startedAt: 0, endedAt: 470_000, reasoning: 'Razonamiento propio', result: 'Hallazgo',
    diagnostic: null,
    usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 0, measured: 1, unknown: 0 },
  };
  const { container, rerender } = wrap(<DelegationBlock row={row} calls={[call()]} />);
  expect(container.querySelector('summary strong')?.textContent).toBe('Leer README.md');
  expect(container.querySelector('summary')?.textContent).not.toContain(row.id.slice(0, 8));
  expect(container.querySelectorAll('.spin')).toHaveLength(1);
  rerender(<I18nextProvider i18n={i18n}>
    <DelegationBlock row={{ ...row, status: 'completed' }} calls={[call()]} />
  </I18nextProvider>);
  fireEvent.click(container.querySelector('summary')!);
  expect(container.querySelectorAll('.spin')).toHaveLength(0);
  expect(screen.getByText('Qwen · Basalt')).toBeTruthy();
  expect(screen.getByText('Razonamiento del subagente')).toBeTruthy();
  expect(screen.getByText('7 min 50 s')).toBeTruthy();
  expect(screen.getByText(/150 de entrada · 20 de salida/)).toBeTruthy();
  expect(screen.getByText('Hallazgo')).toBeTruthy();
  rerender(<I18nextProvider i18n={i18n}>
    <DelegationBlock row={{ ...row, status: 'partial', diagnostic: 'Delegation read limit reached.' }} calls={[call()]} />
  </I18nextProvider>);
  expect(screen.getByText('Delegation read limit reached.')).toBeTruthy();
  expect(container.querySelector('[data-status="partial"]')).toBeTruthy();
});

it('shows only explicitly linked attempts on a plan without changing task progress', () => {
  const planId = `pln_${ID(1)}`;
  const runId = `run_${ID(1)}`;
  const attempt = {
    parentRunId: runId, status: 'partial' as const, task: 'Investigar', modelRef: { providerId: 'p', modelId: 'm' },
    providerName: null, tools: null, folders: null, startedAt: 0, endedAt: 1,
    reasoning: '', result: null, diagnostic: 'Límite', usage: null,
  };
  const empty = new Set<string>();
  wrap(<PlanCard plan={{
    id: planId, threadId: `thr_${ID(1)}`, number: 1, title: 'Plan', state: 'active', version: 1,
    anchor: { runId, textOffset: 0 }, lastRunId: runId, createdAt: TS, updatedAt: TS,
    tasks: [{ key: 't1', parent: null, title: 'Investigar', status: 'pending', reason: null, after: [], declared: [], observed: [] }],
  }} facts={{ liveRunId: runId, awaiting: empty, interrupted: empty, failed: empty, cancelled: empty }}
    delegations={[
      { ...attempt, id: 'linked', planTask: { planId, taskKey: 't1' } },
      { ...attempt, id: 'unlinked' },
    ]} />);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  expect(screen.getByText(/Subagente linked.*Resultado parcial/)).toBeTruthy();
  expect(screen.queryByText(/Subagente unlinked/)).toBeNull();
});

describe('ApprovalCard', () => {
  it('shows what will run and sends only the decision (never the rule)', async () => {
    const request = vi.fn(async () => ({ approval: approval({ status: 'allowed', decision: 'allow_once' }) }));
    wrap(<ApprovalCard client={{ request } as unknown as ToolsClient} approval={approval()} />);
    expect(screen.getByTestId('approval-target').textContent).toBe('C:\\work\\a.txt');
    fireEvent.click(screen.getByTestId('approval-allow-session'));
    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(request).toHaveBeenCalledWith('approvals.decide', { approvalId: `apr_${ID(1)}`, decision: 'allow_session' });
  });

  it('offers no remembered choice for an operation without a rule pattern', () => {
    wrap(<ApprovalCard client={{ request: vi.fn() } as unknown as ToolsClient} approval={approval({ rule: null })} />);
    expect(screen.queryByTestId('approval-allow-session')).toBeNull();
    expect(screen.queryByTestId('approval-allow-always')).toBeNull();
    expect(screen.getByTestId('approval-allow-once')).toBeTruthy();
  });

  it('labels a command as N2 and states it is not a sandbox', () => {
    wrap(<ApprovalCard client={{ request: vi.fn() } as unknown as ToolsClient} approval={approval({ trustLevel: 'N2', toolName: 'terminal.run', rule: null })} />);
    const section = screen.getByTestId(`approval-apr_${ID(1)}`);
    expect(section.getAttribute('data-trust')).toBe('N2');
    expect(section.textContent?.toLowerCase()).toContain('no es un sandbox');
  });

  it('shows the failure when the decision cannot be recorded and lets the user retry', async () => {
    const request = vi.fn(async () => {
      throw new Error('boom');
    });
    wrap(<ApprovalCard client={{ request } as unknown as ToolsClient} approval={approval()} />);
    fireEvent.click(screen.getByTestId('approval-deny'));
    await waitFor(() => expect(screen.getByText(/boom/)).toBeTruthy());
    expect((screen.getByTestId('approval-deny') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('R3 closing corrections (UX-01, UX-02)', () => {
  it('translates the fixed words of the approval view but never the target, command or path', () => {
    wrap(
      <ApprovalCard
        client={{ request: vi.fn() } as unknown as ToolsClient}
        approval={approval({
          view: {
            title: 'Create file',
            target: 'C:\\work\\Read file.txt',
            cwd: null,
            lines: [{ label: 'size', value: '13 bytes' }, { label: 'recursive', value: 'true' }, { label: 'change', value: '3 → 5 lines' }],
            preview: null,
            warnings: [],
          },
        })}
      />,
    );
    const card = screen.getByTestId(`approval-apr_${ID(1)}`);
    expect(card.textContent).toContain('Crear archivo');
    expect(card.textContent).toContain('Tamaño');
    expect(card.textContent).toContain('Sí');
    expect(card.textContent).toContain('3 → 5 líneas');
    expect(screen.getByTestId('approval-target').textContent).toBe('C:\\work\\Read file.txt');
    expect(card.textContent).not.toContain('Create file');
  });

  it('does not present a call waiting for approval as already executed', () => {
    wrap(<ToolCallGroup calls={[call({ status: 'pending_approval', resultText: null, endedAt: null, durationMs: null })]} />);
    const row = screen.getByTestId(`tool-call-tcl_${ID(2)}`);
    expect(row.textContent).toContain('Leer');
    expect(row.textContent).not.toContain('Leyó');
    expect(row.textContent).toContain('Esperando aprobación');
    cleanup();
    wrap(<ToolCallGroup calls={[call()]} />);
    expect(screen.getByTestId(`tool-call-tcl_${ID(2)}`).textContent).toContain('Leyó');
  });
});

describe('ToolCallGroup', () => {
  it('renders nothing without calls and groups the run activity otherwise', () => {
    const { container } = wrap(<ToolCallGroup calls={[]} />);
    expect(container.querySelector('[data-testid="tool-group"]')).toBeNull();
    cleanup();
    wrap(<ToolCallGroup calls={[call(), call({ id: `tcl_${ID(3)}`, status: 'denied', errorCode: 'PATH_DENIED', resultText: null })]} />);
    expect(screen.getByTestId('tool-group')).toBeTruthy();
    expect(screen.getByTestId(`tool-call-tcl_${ID(3)}`).getAttribute('data-status')).toBe('denied');
  });

  it('never opens by itself, and says in its line what is waiting', () => {
    wrap(<ToolCallGroup calls={[call({ status: 'pending_approval', resultText: null, endedAt: null, durationMs: null })]} />);
    const group = screen.getByTestId('tool-group');
    expect(group.hasAttribute('open')).toBe(false);
    expect(group.querySelector(':scope > summary')!.textContent).toContain("esperando aprobación");
  });

  it('summarizes many kinds compactly and says the real errors apart', () => {
    const cmd = call({ id: `tcl_${ID(3)}`, toolName: 'terminal.run', effects: ['exec'], inputSummary: '{"command":"x"}' });
    const list = call({ id: `tcl_${ID(4)}`, toolName: 'fs.list', effects: ['read_fs'] });
    const edit = call({ id: `tcl_${ID(5)}`, toolName: 'fs.edit', effects: ['write_fs'], inputSummary: '{"path":"b.ts"}' });
    const failed = call({ id: `tcl_${ID(6)}`, status: 'failed', errorCode: 'TOOL_FAILED', resultText: null });
    wrap(<ToolCallGroup calls={[call(), cmd, list, edit, failed]} />);
    const line = screen.getByTestId('tool-group').querySelector(':scope > summary')!.textContent!;
    expect(line.startsWith('Leyó')).toBe(true);
    expect(line).toContain('ejecutó 1 comando');
    expect(line).toContain('listó 1 carpeta');
    // The fourth kind is summed, not spelled out; the failed call is said as an error.
    expect(line).toContain('y 1 acción más');
    expect(line).not.toContain('editó');
    expect(line).toContain('1 con error');
    cleanup();
    // A refusal is not an error: it stays «sin completar».
    wrap(<ToolCallGroup calls={[call({ status: 'denied', errorCode: 'USER_DENIED', resultText: null })]} />);
    const deniedLine = screen.getByTestId('tool-group').querySelector(':scope > summary')!.textContent!;
    expect(deniedLine).toContain('sin completar');
    expect(deniedLine).not.toContain('con error');
  });

  it('opens straight into its rows when nested under a reasoning fold header', () => {
    wrap(<ToolCallGroup calls={[call()]} hideSummary />);
    const group = screen.getByTestId('tool-group');
    expect(group.hasAttribute('open')).toBe(true);
    expect(group.querySelector(':scope > summary')).toBeNull();
    expect(screen.getByTestId(`tool-call-tcl_${ID(2)}`)).toBeTruthy();
  });

  it('counts the lines the writes that happened added and removed', () => {
    const write = (over: Partial<ToolCallDTO>) =>
      call({ toolName: 'fs.write_file', view: { title: 'Create file', target: 'C:\\w\\a.ts', cwd: null, lines: [{ label: 'diff', value: '+252 -0' }], preview: null, warnings: [] }, ...over });
    wrap(<ToolCallGroup calls={[write({ runId: 'run_counts' }), write({ id: 'denied', runId: 'run_counts', status: 'denied' })]} />);
    const line = screen.getByTestId('tool-group').querySelector(':scope > summary')!.textContent!;
    expect(line).toContain('Creó un archivo');
    expect(line).toContain('+252');
    expect(line).not.toContain('+504');
  });
});

describe('ToolCallGroup in a long run', () => {
  const many = (count: number, over: (i: number) => Partial<ToolCallDTO> = () => ({})) =>
    Array.from({ length: count }, (_, i) =>
      call({ id: `tcl_${String(i).padStart(26, '0')}`, seq: i, inputSummary: `{"path":"src/f${String(i)}.ts"}`, ...over(i) }),
    );
  const group = () => screen.getByTestId('tool-group');
  const rows = () => screen.queryAllByTestId(/^tool-call-/);
  const toggle = () => fireEvent.click(group().querySelector(':scope > summary')!);
  const tree = (calls: ToolCallDTO[]) => (
    <I18nextProvider i18n={i18n}>
      <ToolCallGroup calls={calls} />
    </I18nextProvider>
  );

  it('stays folded or unfolded as the user left it while operations start and finish', () => {
    const running = (n: number) => many(n, (i) => ({ runId: 'run_fold', ...(i === n - 1 ? { status: 'running' as const, resultText: null } : {}) }));
    const view = render(tree(running(2)));
    expect(group().hasAttribute('open')).toBe(false);
    toggle();
    expect(group().hasAttribute('open')).toBe(true);
    view.rerender(tree(many(3, () => ({ runId: 'run_fold' }))));
    expect(group().hasAttribute('open')).toBe(true);
    toggle();
    view.rerender(tree(running(4)));
    expect(group().hasAttribute('open')).toBe(false);
  });

  it('keeps the choice when the run moves to another message and the group is drawn again', () => {
    const calls = many(3, () => ({ runId: 'run_remembered' }));
    const first = render(tree(calls));
    toggle();
    first.unmount();
    render(tree(calls));
    expect(group().hasAttribute('open')).toBe(true);
  });

  it('draws the latest operations, in order, and the earlier ones on request', () => {
    render(tree(many(130, () => ({ runId: 'run_long' }))));
    expect(rows()).toHaveLength(30);
    expect(rows().at(-1)!.textContent).toContain('src/f129.ts');
    expect(rows()[0]!.textContent).toContain('src/f100.ts');
    fireEvent.click(screen.getByTestId('tool-earlier'));
    expect(rows()).toHaveLength(80);
    expect(rows()[0]!.textContent).toContain('src/f50.ts');
    fireEvent.click(screen.getByTestId('tool-earlier'));
    expect(rows()).toHaveLength(130);
    expect(screen.queryByTestId('tool-earlier')).toBeNull();
  });

  it('separates reads, searches and listings, and says which operations are repeated', () => {
    const calls = [
      call({ id: 'r1', runId: 'run_kinds' }),
      call({ id: 'r2', runId: 'run_kinds' }),
      call({ id: 's1', runId: 'run_kinds', toolName: 'fs.search', inputSummary: '{"query":"x"}' }),
      call({ id: 'l1', runId: 'run_kinds', toolName: 'fs.list', inputSummary: '{"path":"."}' }),
    ];
    render(tree(calls));
    expect(screen.getByTestId('tool-call-r2').textContent).toContain('×2');
    expect(screen.getByTestId('tool-call-s1').textContent).not.toContain('×');
    fireEvent.click(screen.getByTestId('tool-filter-search'));
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual(['tool-call-s1']);
    fireEvent.click(screen.getByTestId('tool-filter-all'));
    expect(rows()).toHaveLength(4);
  });

  it('shows the whole path of a file in the detail of its row', () => {
    const target = `C:\\work\\${'deep\\'.repeat(20)}file.ts`;
    render(tree([call({ runId: 'run_path', view: { title: 'x', target, cwd: null, lines: [], preview: null, warnings: [] } })]));
    expect(screen.getByTestId('tool-path').textContent).toBe(target);
  });

  it('offers kinds for commands, creations and edits, and only the ones present', () => {
    const view = (title: string, target: string) => ({ title, target, cwd: null, lines: [], preview: null, warnings: [] });
    const calls = [
      call({ id: 'c1', runId: 'run_cat', toolName: 'terminal.run', inputSummary: '{"command":"dir"}' }),
      call({ id: 'w1', runId: 'run_cat', toolName: 'fs.write_file', inputSummary: '{"path":"nuevo.txt"}', view: view('Create file', 'C:\\p\\nuevo.txt') }),
      call({ id: 'e1', runId: 'run_cat', toolName: 'fs.edit', inputSummary: '{"path":"viejo.txt"}', view: view('Edit file', 'C:\\p\\viejo.txt') }),
      call({ id: 'r1', runId: 'run_cat', view: view('Read file', 'C:\\p\\r1.txt') }),
    ];
    render(tree(calls));
    // The chips are drawn only for kinds that have operations.
    expect(screen.getByTestId('tool-filter-command')).toBeTruthy();
    expect(screen.getByTestId('tool-filter-create')).toBeTruthy();
    // fs.edit is an edit; fs.write_file over an existing file is one too.
    expect(screen.getByTestId('tool-filter-edit')).toBeTruthy();
    expect(screen.getByTestId('tool-filter-read')).toBeTruthy();
    expect(screen.queryByTestId('tool-filter-list')).toBeNull();
    fireEvent.click(screen.getByTestId('tool-filter-create'));
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual(['tool-call-w1']);
    fireEvent.click(screen.getByTestId('tool-filter-edit'));
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual(['tool-call-e1']);
    fireEvent.click(screen.getByTestId('tool-filter-command'));
    expect(rows().map((row) => row.getAttribute('data-testid'))).toEqual(['tool-call-c1']);
  });

  it('says what the search looked for, next to where', () => {
    const view = { title: 'Search text', target: 'C:\\p\\repo', cwd: null, preview: null, warnings: [], lines: [{ label: 'query', value: 'todoTODO' }, { label: 'glob', value: '*.ts' }] };
    render(tree([call({ id: 's1', runId: 'run_query', toolName: 'fs.search', inputSummary: '{"query":"todoTODO"}', view })]));
    const row = screen.getByTestId('tool-call-s1');
    expect(row.textContent).toContain('todoTODO');
    expect(row.textContent).toContain('*.ts');
  });
});
