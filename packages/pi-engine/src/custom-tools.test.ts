import { describe, expect, it, vi } from 'vitest';
import {
  buildCustomTool,
  buildCustomTools,
  casToolWireName,
  type CasToolDescriptor,
  type CasToolExecutor,
} from './custom-tools';

function makeDescriptor(overrides: Partial<CasToolDescriptor> = {}): CasToolDescriptor {
  return {
    name: 'fs.read_file',
    version: '1.0.0',
    description: 'Read a file from a granted folder.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
    effects: ['read_fs'],
    trustLevel: 'N1',
    group: 'files',
    idempotent: true,
    ...overrides,
  };
}

describe('casToolWireName', () => {
  it('replaces the namespace dot with a double underscore', () => {
    expect(casToolWireName('fs.read_file')).toBe('fs__read_file');
    expect(casToolWireName('terminal.run')).toBe('terminal__run');
    expect(casToolWireName('plan.create')).toBe('plan__create');
  });
});

describe('buildCustomTool', () => {
  it('carries the wire name the provider accepts and the CAS label', () => {
    const tool = buildCustomTool(makeDescriptor(), async () => ({ text: 'ok' }));
    expect(tool.name).toBe('fs__read_file');
    expect(tool.label).toBe('fs.read_file');
    expect(tool.description).toBe('Read a file from a granted folder.');
  });

  it('passes the CAS JSON schema through as the parameter schema', () => {
    const descriptor = makeDescriptor();
    const tool = buildCustomTool(descriptor, async () => ({ text: 'ok' }));
    expect(tool.parameters).toBe(descriptor.inputSchema);
  });

  it('delegates execution to the injected executor with the CAS name and args', async () => {
    const executor = vi.fn<CasToolExecutor>(async () => ({ text: 'file contents' }));
    const tool = buildCustomTool(makeDescriptor(), executor);
    const controller = new AbortController();
    // Pi calls execute(toolCallId, params, signal, onUpdate, ctx); the adapter
    // only uses the first three, so the rest are passed as undefined.
    const result = await tool.execute('call_1', { path: 'a.txt' }, controller.signal, undefined, undefined as never);
    expect(executor).toHaveBeenCalledWith({
      toolName: 'fs.read_file',
      args: { path: 'a.txt' },
      toolCallId: 'call_1',
      signal: controller.signal,
    });
    expect(result.content).toEqual([{ type: 'text', text: 'file contents' }]);
    expect(result.isError).toBeUndefined();
  });

  it('reports a failure through isError instead of throwing', async () => {
    const executor: CasToolExecutor = async () => ({ text: 'path denied', isError: true });
    const tool = buildCustomTool(makeDescriptor(), executor);
    const result = await tool.execute('call_1', {}, undefined, undefined, undefined as never);
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'path denied' }]);
  });

  it('substitutes an inert signal when none is given', async () => {
    const executor = vi.fn<CasToolExecutor>(async () => ({ text: 'ok' }));
    const tool = buildCustomTool(makeDescriptor(), executor);
    await tool.execute('call_1', {}, undefined, undefined, undefined as never);
    const request = executor.mock.calls[0]?.[0];
    expect(request?.signal).toBeInstanceOf(AbortSignal);
    expect(request?.signal?.aborted).toBe(false);
  });

  it('defaults missing args to an empty object', async () => {
    const executor = vi.fn<CasToolExecutor>(async () => ({ text: 'ok' }));
    const tool = buildCustomTool(makeDescriptor(), executor);
    await tool.execute('call_1', undefined as never, undefined, undefined, undefined as never);
    expect(executor.mock.calls[0]?.[0]?.args).toEqual({});
  });
});

describe('buildCustomTools', () => {
  it('builds every descriptor in order', () => {
    const executor: CasToolExecutor = async () => ({ text: 'ok' });
    const tools = buildCustomTools(
      [makeDescriptor({ name: 'fs.list' }), makeDescriptor({ name: 'terminal.run', group: 'terminal' })],
      executor,
    );
    expect(tools.map((tool) => tool.name)).toEqual(['fs__list', 'terminal__run']);
  });

  it('builds nothing for an empty descriptor list', () => {
    expect(buildCustomTools([], async () => ({ text: 'ok' }))).toEqual([]);
  });
});
