import { describe, expect, it } from 'vitest';
import { newEntityId } from '@cas/protocol';
import type { CompactionDTO, MessageDTO, ModelEvent, ModelInfo, ModelProvider, ModelRequest } from '@cas/protocol';
import { StudioEventBus } from '../event-bus';
import type { CompactionStorePort } from '../ports';
import { ContextManager, type ContextModel } from './context-manager';

const THREAD = newEntityId('thr');
const NOW = new Date(0).toISOString();
const SUMMARY = JSON.stringify({ narrative: 'Resumen.', decisions: ['Usar SQLite'] });

const message = (role: MessageDTO['role'], text: string): MessageDTO => ({
  id: newEntityId('msg'), threadId: THREAD, role, text, reasoning: null, modelRef: null,
  runId: null, tokenCount: null, tokenCountKind: null, status: 'complete', createdAt: NOW,
});

/** About `tokens` estimated tokens of conversation, in turns. */
const conversation = (tokens: number): MessageDTO[] =>
  Array.from({ length: Math.ceil(tokens / 2_000) }, (_, turn) => [
    message('user', `Q${String(turn)} ${'p'.repeat(3_000)}`),
    message('assistant', `A${String(turn)} ${'r'.repeat(3_000)}`),
  ]).flat();

/** A model that thinks: `thinking` tokens of its output limit are gone before the reply. */
function setup(options: { contextWindow: number | null; thinking: number; history?: MessageDTO[]; userMaxOutput?: number }) {
  const requests: ModelRequest[] = [];
  const compactions: CompactionDTO[] = [];
  const bus = new StudioEventBus();
  const parts: string[] = [];
  bus.onAny((event) => {
    const payload = event.payload as { part?: number; parts?: number };
    if (event.topic === 'compaction.state' && payload.part !== undefined) parts.push(`${String(payload.part)}/${String(payload.parts)}`);
  });
  const store: CompactionStorePort = {
    latest: () => compactions.at(-1) ?? null,
    create: (input) => {
      const created: CompactionDTO = { ...input, id: newEntityId('cmp'), createdAt: NOW, supersededBy: null };
      compactions.push(created);
      return created;
    },
  };
  const history = options.history ?? conversation(67_000);
  const manager = new ContextManager({
    messages: { list: () => history },
    compactions: store,
    sources: { load: () => ({ globalInstructions: '', agent: null, project: null, memories: [] }), suggestMemories: () => undefined },
    bus,
  });
  const provider = {
    kind: 'openai-compatible',
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      requests.push(request);
      const fits = (request.maxOutputTokens ?? Number.MAX_SAFE_INTEGER) >= options.thinking + 300;
      yield { type: 'text_delta', text: fits ? SUMMARY : '' };
      yield { type: 'stop', reason: fits ? 'end_turn' : 'max_tokens' };
    },
  } as unknown as ModelProvider;
  const modelInfo: ModelInfo = { id: 'm', displayName: 'M', contextWindow: options.contextWindow, maxOutputTokens: null, capabilities: ['streaming'], source: 'user_override' };
  const model: ContextModel = { modelRef: { providerId: 'p', modelId: 'm' }, provider, modelInfo };
  const compact = (signal = new AbortController().signal) =>
    manager.compact({
      threadId: THREAD,
      model,
      signal,
      force: true,
      ...(options.userMaxOutput === undefined ? {} : { userMaxOutput: options.userMaxOutput }),
    });
  return { compact, compactions, requests, parts };
}

describe('compaction with a model that declares no window', () => {
  it('leaves room for the reply of a model that thinks before answering', async () => {
    const { compact, compactions, requests, parts } = setup({ contextWindow: null, thinking: 2_500 });
    await expect(compact()).resolves.not.toBeNull();
    expect(compactions).toHaveLength(1);
    expect(requests.every((request) => request.maxOutputTokens === 4_096)).toBe(true);
    // Progress names every request it makes.
    expect(parts).toHaveLength(requests.length);
    expect(parts.at(-1)).toBe(`${String(requests.length)}/${String(requests.length)}`);
  });

  it('asks once more with more room when the reply is cut', async () => {
    const { compact, requests } = setup({ contextWindow: null, thinking: 5_000, history: conversation(12_000) });
    await expect(compact()).resolves.not.toBeNull();
    expect(requests.slice(0, 2).map((request) => request.maxOutputTokens)).toEqual([4_096, 8_192]);
  });

  it('stops after one retry and keeps the history when the reply never fits', async () => {
    const { compact, compactions, requests } = setup({ contextWindow: null, thinking: 20_000 });
    await expect(compact()).rejects.toMatchObject({ details: { cause: 'summary_truncated' } });
    expect(requests).toHaveLength(2);
    expect(compactions).toHaveLength(0);
  });

  it('stops between parts when cancelled and keeps the history', async () => {
    const { compact, compactions, requests } = setup({ contextWindow: null, thinking: 0 });
    const controller = new AbortController();
    const running = compact(controller.signal);
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(requests.length).toBeLessThanOrEqual(1);
    expect(compactions).toHaveLength(0);
  });

  it('refuses before spending anything when the conversation would take too many requests', async () => {
    const { compact, requests } = setup({ contextWindow: 2_048, thinking: 0 });
    await expect(compact()).rejects.toMatchObject({ details: { cause: 'summary_too_long' } });
    expect(requests).toHaveLength(0);
  });
});
