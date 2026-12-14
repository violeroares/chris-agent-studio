import { describe, expect, it, vi } from 'vitest';
import { createPermissionsExtension, type GateRunContext, type GateToolCall } from './permissions-gate';

/** Minimal fake of the slice of ExtensionAPI the gate uses. */
function fakePi() {
  const handlers = new Map<string, (event: unknown) => Promise<unknown>>();
  return {
    pi: {
      on(event: string, handler: (e: unknown) => Promise<unknown>) {
        handlers.set(event, handler);
        return () => handlers.delete(event);
      },
    },
    handlers,
  };
}

function runContext(overrides: Partial<GateRunContext> = {}): GateRunContext {
  return {
    runId: 'run_1',
    threadId: 'thr_1',
    projectId: 'prj_1',
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe('createPermissionsExtension', () => {
  it('is a hidden inline extension with a name', () => {
    const { pi } = fakePi();
    const ext = createPermissionsExtension({ authorize: async () => ({ kind: 'allow' }), context: () => runContext() });
    expect(Array.isArray(ext)).toBe(false);
    const named = ext as { name: string; hidden: boolean; factory: (p: unknown) => Promise<void> };
    expect(named.name).toBe('cas-permissions');
    expect(named.hidden).toBe(true);
    void pi;
  });

  it('registers a tool_call handler', async () => {
    const { pi, handlers } = fakePi();
    const ext = createPermissionsExtension({ authorize: async () => ({ kind: 'allow' }), context: () => runContext() });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    expect(handlers.has('tool_call')).toBe(true);
  });

  it('blocks every call when no run is in force (fail closed)', async () => {
    const { pi, handlers } = fakePi();
    const authorize = vi.fn(async () => ({ kind: 'allow' as const }));
    const ext = createPermissionsExtension({ authorize, context: () => null });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    const result = (await handlers.get('tool_call')!({
      toolCallId: 'c1',
      toolName: 'read',
      input: { path: 'a.txt' },
    })) as { block?: boolean; reason?: string } | undefined;
    expect(result?.block).toBe(true);
    expect(authorize).not.toHaveBeenCalled();
  });

  it('allows the call when the authorizer allows (returns undefined, not blocked)', async () => {
    const { pi, handlers } = fakePi();
    const context = runContext();
    const ext = createPermissionsExtension({ authorize: async () => ({ kind: 'allow' }), context: () => context });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    const result = await handlers.get('tool_call')!({ toolCallId: 'c1', toolName: 'bash', input: { command: 'ls' } });
    expect(result).toBeUndefined();
  });

  it('blocks with the deny reason when the authorizer denies', async () => {
    const { pi, handlers } = fakePi();
    const ext = createPermissionsExtension({
      authorize: async () => ({ kind: 'deny', code: 'POLICY_DENIED', reason: 'a deny rule forbids it' }),
      context: () => runContext(),
    });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    const result = (await handlers.get('tool_call')!({ toolCallId: 'c1', toolName: 'write', input: {} })) as {
      block?: boolean;
      reason?: string;
    };
    expect(result?.block).toBe(true);
    expect(result?.reason).toBe('a deny rule forbids it');
  });

  it('passes the call shape and run context to the authorizer', async () => {
    const { pi, handlers } = fakePi();
    const context = runContext();
    const authorize = vi.fn(async (_call: GateToolCall, _ctx: GateRunContext) => ({ kind: 'allow' as const }));
    const ext = createPermissionsExtension({ authorize, context: () => context });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    await handlers.get('tool_call')!({
      toolCallId: 'c9',
      toolName: 'fs__read_file',
      input: { path: 'x' },
      parentToolCallId: 'parent1',
    });
    expect(authorize).toHaveBeenCalledWith(
      { toolCallId: 'c9', toolName: 'fs__read_file', input: { path: 'x' }, parentToolCallId: 'parent1' },
      context,
    );
  });

  it('defaults missing input to an empty object', async () => {
    const { pi, handlers } = fakePi();
    const authorize = vi.fn(async (_call: GateToolCall, _ctx: GateRunContext) => ({ kind: 'allow' as const }));
    const ext = createPermissionsExtension({ authorize, context: () => runContext() });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    await handlers.get('tool_call')!({ toolCallId: 'c1', toolName: 'read' });
    expect(authorize.mock.calls[0]?.[0].input).toEqual({});
  });

  it('awaits the authorizer (an approval decision may take a round-trip)', async () => {
    const { pi, handlers } = fakePi();
    let resolveDecision: ((v: { kind: 'allow' }) => void) | undefined;
    const authorize = vi.fn(
      () =>
        new Promise<{ kind: 'allow' }>((resolve) => {
          resolveDecision = resolve;
        }),
    );
    const ext = createPermissionsExtension({ authorize, context: () => runContext() });
    await (ext as { factory: (p: unknown) => Promise<void> }).factory(pi);
    let settled = false;
    const promise = handlers.get('tool_call')!({ toolCallId: 'c1', toolName: 'edit', input: {} }).then((r) => {
      settled = true;
      return r;
    });
    await Promise.resolve();
    expect(settled).toBe(false); // still waiting for the decision
    resolveDecision?.({ kind: 'allow' });
    await expect(promise).resolves.toBeUndefined();
    expect(settled).toBe(true);
  });
});
