import { describe, expect, it } from 'vitest';
import { messageText, newEntityId } from '@cas/protocol';
import type { CompactionDTO, MessageDTO, ModelMessage, TranscriptScope } from '@cas/protocol';
import { FakeProvider } from '@cas/testing';
import { StudioEventBus } from '../event-bus';
import { ContextManager, type ContextModel, type ContextPlan, type ContextPlanInput } from './context-manager';
import type { OperationRecord } from './facts';

/** What was already sent stays as it was, or a server's prefix cache has to read it all again. */

const THREAD = newEntityId('thr');
const NOW = new Date(0).toISOString();
const MODEL: ContextModel = {
  modelRef: { providerId: 'prv_test', modelId: 'fake-model' },
  provider: new FakeProvider({}),
  modelInfo: null,
};

function message(role: MessageDTO['role'], text: string): MessageDTO {
  return {
    id: newEntityId('msg'), threadId: THREAD, role, text, reasoning: null, modelRef: null,
    runId: null, tokenCount: null, tokenCountKind: null, status: 'complete', createdAt: NOW,
  };
}

function write(target: string, extra: Partial<OperationRecord> = {}): OperationRecord {
  return {
    toolName: 'fs.write_file', target, status: 'succeeded', attempted: true, outcome: 'succeeded',
    resolution: null, projectId: null, agentId: null, access: { folderIds: [], toolGroups: [] }, ...extra,
  };
}

function setup() {
  const history: MessageDTO[] = [message('user', 'first request')];
  const operations: OperationRecord[] = [];
  const compactions: CompactionDTO[] = [];
  let scope: TranscriptScope = { projectId: null, agentId: null, folderIds: [], toolGroups: [] };
  const manager = new ContextManager({
    messages: { list: () => history },
    compactions: { latest: () => compactions.at(-1) ?? null, create: (input) => ({ ...input, id: newEntityId('cmp'), createdAt: NOW, supersededBy: null }) },
    bus: new StudioEventBus(),
    operations: () => operations,
    scope: () => scope,
  });
  const send = (extra: Partial<ContextPlanInput> = {}): ContextPlan => {
    const plan = manager.plan({ threadId: THREAD, model: MODEL, ...extra });
    manager.commit(THREAD, plan);
    return plan;
  };
  /** A summary covering the first message, as a compaction would leave it. */
  const compacted = (): void => {
    history.push(message('assistant', 'answered'), message('user', 'second request'));
    compactions.push({
      id: newEntityId('cmp'), threadId: THREAD, coversFromMessageId: history[0]!.id, coversToMessageId: history[1]!.id,
      summary: { schemaVersion: 1, narrative: 'earlier work', goals: [], decisions: [], constraints: [], facts: [], files: [], pendingTasks: [], openQuestions: [] },
      scope: { projectId: null, agentId: null, folderIds: [], toolGroups: [], complete: true },
      modelRef: MODEL.modelRef, tokensBefore: 10, tokensAfter: 5, createdAt: NOW, supersededBy: null,
    });
  };
  return {
    manager, send, history, operations, compacted,
    setScope: (next: TranscriptScope) => { scope = next; },
    message,
  };
}

const textOf = (messages: readonly ModelMessage[]): string => messages.map((m) => `${m.role}:${messageText(m)}`).join('\n');

const NOTE = '[Note from the app: plan 0 of 2]';
const OFFERED = (note: string | null) => ({ definitions: [], preamble: '', fingerprint: 'f', note }) as unknown as NonNullable<ContextPlanInput['tools']>;

describe('context stability: the plan note over time', () => {
  it('says there is no plan any more without rewriting what was sent', () => {
    const t = setup();
    const first = t.send({ tools: OFFERED(NOTE) });
    t.history.push(t.message('assistant', 'done'), t.message('user', 'something else'));
    const next = t.send({ tools: OFFERED(null) });
    expect(textOf(next.messages).startsWith(textOf(first.messages))).toBe(true);
    expect(textOf(next.messages)).toContain('there is no active work plan now');
    t.history.push(t.message('assistant', 'ok'), t.message('user', 'third'));
    expect(textOf(t.send({ tools: OFFERED(null) }).messages).match(/no active work plan now/g)).toHaveLength(1);
  });

  it('sends no note with a request that has no tools', () => {
    const t = setup();
    t.send({ tools: OFFERED(NOTE) });
    expect(textOf(t.send().messages)).not.toContain(NOTE);
  });

  it('lets a resumed run carry the note its request went without', () => {
    const t = setup();
    t.send({ tools: OFFERED(null) });
    expect(textOf(t.send({ tools: OFFERED(NOTE) }).messages)).not.toContain(NOTE);
    t.manager.resumed(THREAD, t.history[0]!.id);
    expect(textOf(t.send({ tools: OFFERED(NOTE) }).messages)).toContain(NOTE);
  });

  it('does not keep saying there is no plan when a resumed run has a new one', () => {
    const t = setup();
    t.send({ tools: OFFERED(NOTE) });
    t.history.push(t.message('assistant', 'done'), t.message('user', 'another'));
    expect(textOf(t.send({ tools: OFFERED(null) }).messages)).toContain('no active work plan now');
    t.manager.resumed(THREAD, t.history.at(-1)!.id);
    const resumed = t.send({ tools: OFFERED('[Note from the app: plan 0 of 3]') }).messages;
    expect(textOf(resumed)).not.toContain('no active work plan now');
    expect(textOf(resumed)).toContain('plan 0 of 3');
    expect(textOf(resumed)).toContain(NOTE);
  });
});

describe('context stability: the host record', () => {
  it('does not change what was already sent when later operations settle', () => {
    const t = setup();
    t.compacted();
    t.operations.push(write('a.txt'));
    const first = t.send();
    expect(textOf(first.messages)).toContain('a.txt');
    t.operations.push(write('b.txt'));
    expect(textOf(t.send().messages)).toBe(textOf(first.messages));
  });

  it('is renewed when an operation has an unknown outcome', () => {
    const t = setup();
    t.compacted();
    t.operations.push(write('a.txt'));
    t.send();
    t.operations.push(write('risky.txt', { outcome: 'unknown', status: 'unknown' }));
    expect(textOf(t.send().messages)).toMatch(/outcome unknown: fs\.write_file — risky\.txt/);
  });

  it('is renewed by a new summary', () => {
    const t = setup();
    t.compacted();
    t.operations.push(write('a.txt'));
    t.send();
    t.operations.push(write('b.txt'));
    t.compacted();
    expect(textOf(t.send().messages)).toContain('b.txt');
  });

  it('is renewed when the scope changes, so nothing revoked is repeated', () => {
    const t = setup();
    t.setScope({ projectId: null, agentId: null, folderIds: ['f1'], toolGroups: [] });
    t.compacted();
    t.operations.push(write('secret.txt', { access: { folderIds: ['f1'], toolGroups: [] } }));
    expect(textOf(t.send().messages)).toContain('secret.txt');
    t.setScope({ projectId: null, agentId: null, folderIds: [], toolGroups: [] });
    expect(textOf(t.send().messages)).not.toContain('secret.txt');
  });
});

describe('context stability: the note of the app', () => {
  const tools = (note: string | null) => ({ preamble: 'tools', specTokens: 10, note });

  it('stays on the request it was sent with when a later request arrives', () => {
    const t = setup();
    const first = t.send({ tools: tools('[plan: 1 of 2]') });
    t.history.push(t.message('assistant', 'answered'), t.message('user', 'second request'));
    const next = t.send({ tools: tools('[plan: 2 of 2]') });
    expect(textOf(next.messages).startsWith(textOf(first.messages))).toBe(true);
    expect(textOf(next.messages)).toContain('second request\n\n[plan: 2 of 2]');
  });

  it('is not rewritten or removed while the same request is being worked on', () => {
    const t = setup();
    const first = t.send({ tools: tools('[plan: 1 of 2]') });
    expect(textOf(t.send({ tools: tools(null) }).messages)).toBe(textOf(first.messages));
  });

  it('is forgotten when the scope changes', () => {
    const t = setup();
    t.send({ tools: tools('[plan: 1 of 2]') });
    t.setScope({ projectId: null, agentId: null, folderIds: ['f1'], toolGroups: [] });
    expect(textOf(t.send({ tools: tools(null) }).messages)).not.toContain('[plan');
  });
});

describe('context stability: attachments of the request being worked on', () => {
  const parts = [
    { type: 'text' as const, text: 'first request' },
    { type: 'image' as const, mimeType: 'image/png', data: 'AAAA' },
  ];

  it('travel in the place of the request, once, on every inference of the run', () => {
    const t = setup();
    const input = { pendingParts: parts, pendingMessageId: t.history[0]!.id } as Partial<ContextPlanInput>;
    for (const plan of [t.send(input), t.send(input)]) {
      const users = plan.messages.filter((m) => m.role === 'user');
      expect(users).toHaveLength(1);
      expect(users[0]!.parts.map((p) => p.type)).toEqual(['text', 'image']);
    }
  });
});
