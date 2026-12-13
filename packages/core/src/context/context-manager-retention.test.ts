import { describe, expect, it } from 'vitest';
import {
  newEntityId,
  type CompactionDTO,
  type MessageDTO,
  type ModelInfo,
  type ModelMessage,
  type TranscriptEntry,
} from '@cas/protocol';
import { StudioEventBus } from '../event-bus';
import { FakeProvider } from '@cas/testing';
import { ContextManager, type ContextModel, type ContextPlan } from './context-manager';
import type { RunTranscript } from './transcript';

/** What a model receives across a long run (E10: CAS omitted nearly every read once history grew). */

const THREAD = newEntityId('thr');
const NOW = new Date(0).toISOString();
const MODEL_REF = { providerId: newEntityId('prv'), modelId: 'm' };
const ACCESS = { folderIds: ['f'], toolGroups: ['files'] };
/** About 3 600 estimated tokens. */
const READ_CHARS = 9_000;

interface Request {
  readonly reads: readonly string[];
}

function setup(
  contextWindow: number,
  requests: Request[],
  options: { compaction?: boolean; content?: (path: string) => string; asked?: string[] } = {},
) {
  const messages: MessageDTO[] = [];
  const runs: RunTranscript[] = [];
  const granted = { folderIds: ['f'] as string[] };
  const message = (role: MessageDTO['role'], text: string, runId?: string): MessageDTO => ({
    id: newEntityId('msg'),
    threadId: THREAD,
    role,
    text,
    status: 'complete',
    reasoning: null,
    modelRef: null,
    tokenCount: null,
    tokenCountKind: null,
    createdAt: NOW,
    runId: runId ?? null,
  });
  const content =
    options.content ?? ((path: string): string => `# ${path}\n${`${path} content line\n`.repeat(600)}`.slice(0, READ_CHARS));
  let calls = 0;
  const addReads = (runId: string, paths: readonly string[]): void => {
    const run = runs.find((candidate) => candidate.runId === runId)!;
    const entries = run.entries as TranscriptEntry[];
    for (const path of paths) {
      calls += 1;
      const ref = `c${String(calls)}`;
      const seq = entries.length;
      entries.push(
        {
          runId,
          seq,
          kind: 'assistant',
          turn: seq,
          parts: [
            { type: 'access', ...ACCESS },
            { type: 'tool_call', ref, id: ref, name: 'fs__read_file', arguments: JSON.stringify({ path }) },
          ],
        },
        {
          runId,
          seq: seq + 1,
          kind: 'tool_result',
          turn: seq,
          parts: [
            { type: 'tool_result', ref, name: 'fs__read_file', text: content(path), isError: false, replayable: true, folderId: 'f', toolGroup: 'files' },
          ],
        },
      );
    }
  };
  requests.forEach((request, index) => {
    const runId = `run_${String(index)}`;
    const trigger = message('user', `request ${String(index)}`);
    messages.push(trigger);
    runs.push({ runId, triggerMessageId: trigger.id, projectId: null, agentId: null, stopReason: null, entries: [] });
    addReads(runId, request.reads);
    // Every request but the last one was answered.
    if (index < requests.length - 1) {
      const run = runs.at(-1)!;
      (run.entries as TranscriptEntry[]).push({ runId, seq: run.entries.length, kind: 'control', turn: run.entries.length, parts: [{ type: 'final', text: 'done' }] });
      messages.push(message('assistant', 'done', runId));
    }
  });
  const compactions: CompactionDTO[] = [];
  const manager = new ContextManager({
    messages: { list: () => messages },
    bus: new StudioEventBus(),
    scope: () => ({ projectId: null, agentId: null, folderIds: granted.folderIds, toolGroups: ['files'] }),
    transcripts: {
      load: (_thread, _triggers, after) =>
        runs.map((run) => ({ ...run, entries: run.entries.filter((entry) => entry.seq > (after?.get(run.runId) ?? -1)) })),
      answerAccess: () => new Map(runs.map((run) => [run.runId, { folderIds: [], toolGroups: [] }])),
      cleanUntil: () => true,
    },
    ...(options.compaction === false
      ? {}
      : {
          compactions: {
            latest: () => compactions.at(-1) ?? null,
            create: (input) => {
              const created: CompactionDTO = { ...input, id: newEntityId('cmp'), createdAt: NOW, supersededBy: null };
              compactions.push(created);
              return created;
            },
          },
        }),
  });
  const modelInfo: ModelInfo = {
    id: 'm',
    displayName: 'm',
    contextWindow,
    maxOutputTokens: null,
    capabilities: [],
    source: 'provider_api',
  };
  const provider = new FakeProvider({
    responseFor: (request) => {
      options.asked?.push(request.messages.flatMap((entry) => entry.parts.map((part) => ('text' in part ? part.text : ''))).join('\n'));
      return JSON.stringify({ narrative: 'summarized', decisions: [], constraints: [] });
    },
  });
  const model: ContextModel = { modelRef: MODEL_REF, provider, modelInfo };
  const input = { threadId: THREAD, model, userMaxOutput: 32_000, tools: { preamble: 'tools', specTokens: 1_500 } };
  /** One inference: what would be sent, taken as sent. */
  const send = (extra: { lastResort?: boolean } = {}): ContextPlan => {
    const plan = manager.plan({ ...input, ...extra });
    manager.commit(THREAD, plan);
    return plan;
  };
  const addToCurrent = (paths: readonly string[]) => addReads(`run_${String(requests.length - 1)}`, paths);
  return { manager, model, input, send, addToCurrent, granted, compactions };
}

const files = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, i) => `src/${prefix}${String(i)}.ts`);

const results = (messages: readonly ModelMessage[]) =>
  messages.flatMap((message) => message.parts.flatMap((part) => (part.type === 'tool_result' ? [part] : [])));
const omitted = (plan: ContextPlan) => results(plan.messages).filter((part) => /^\[(Older result|Result omitted)/.test(part.text));
const visible = (plan: ContextPlan, path: string): boolean => results(plan.messages).some((part) => part.text.startsWith(`# ${path}\n`));

/** Input tokens above which the preventive policy acts: 80 % of the window minus the output reservation. */
const threshold = (window: number): number => Math.floor(window * 0.8) - Math.min(32_000, window / 4);

describe.each([
  { window: 262_144, perRequest: 15 },
  { window: 131_072, perRequest: 6 },
])('retention with a window of $window', ({ window, perRequest }) => {
  it('keeps every read of the current request and asks for a summary when it alone exceeds the budget', () => {
    const paths = files('a', perRequest * 4);
    const { send } = setup(window, [{ reads: paths }]);
    const plan = send();
    expect(omitted(plan)).toHaveLength(0);
    expect(paths.every((path) => visible(plan, path))).toBe(true);
    expect(plan.needsCompaction).toBe(true);
  });

  it('summarizes the oldest part of the current request and then sends the rest whole', async () => {
    const paths = files('a', perRequest * 4);
    const { send, manager, input, compactions } = setup(window, [{ reads: paths }]);
    send();
    await manager.compact({ ...input, signal: new AbortController().signal });
    expect(compactions).toHaveLength(1);
    const plan = send();
    expect(omitted(plan)).toHaveLength(0);
    expect(plan.needsCompaction).toBe(false);
    expect(visible(plan, paths.at(-1)!)).toBe(true);
    expect(plan.dto.estimatedInputTokens).toBeLessThan(threshold(window));
  });

  it('omits only as much of older requests as it needs, oldest first, never the current or previous one', () => {
    const old = [files('a', perRequest), files('b', perRequest), files('c', perRequest)];
    const previous = files('p', 4);
    const current = files('z', 4);
    const { send } = setup(window, [...old.map((reads) => ({ reads })), { reads: previous }, { reads: current }]);
    const plan = send();
    const gone = omitted(plan).length;
    expect(gone).toBeGreaterThan(0);
    expect(gone).toBeLessThan(perRequest * 3);
    expect(visible(plan, old[0]![0]!)).toBe(false);
    expect([...previous, ...current, old[2]!.at(-1)!].every((path) => visible(plan, path))).toBe(true);
    // Down to a target below the threshold, not to the floor.
    expect(plan.dto.estimatedInputTokens).toBeLessThanOrEqual(threshold(window));
    expect(plan.dto.estimatedInputTokens).toBeGreaterThan(threshold(window) * 0.6);
  });

  it('leaves what was already sent untouched on the following inferences', () => {
    const old = [files('a', perRequest), files('b', perRequest), files('c', perRequest)];
    const { send, addToCurrent } = setup(window, [...old.map((reads) => ({ reads })), { reads: files('p', 4) }, { reads: files('z', 2) }]);
    const first = send();
    addToCurrent(['src/next.ts']);
    const second = send();
    expect(second.messages.slice(0, first.messages.length)).toEqual(first.messages);
    expect(omitted(second)).toHaveLength(omitted(first).length);
  });
});

describe('what a compaction keeps of the tool results (A-03)', () => {
  it('reads past the first 4 000 characters and records the files without the model naming them', async () => {
    const asked: string[] = [];
    const content = (path: string): string => `# ${path}\n${'filler line\n'.repeat(500)}PORT-IS-4711\n${'filler line\n'.repeat(500)}`;
    const t = setup(64_000, [{ reads: ['src/config.ts', 'src/other.ts'] }, { reads: ['src/now.ts'] }, { reads: [] }], { content, asked });
    const created = await t.manager.compact({ ...t.input, signal: new AbortController().signal, force: true });
    expect(asked.join('')).toContain('PORT-IS-4711');
    expect(created?.summary.files).toContain('src/config.ts');
  });
});

describe('what an omission says', () => {
  const big = [{ reads: files('a', 60) }, { reads: files('p', 2) }, { reads: ['src/last.ts'] }];

  it('names the tool and the file, and does not ask to read it again', () => {
    const { send } = setup(262_144, big);
    const notice = omitted(send())[0]!.text;
    expect(notice).toContain('fs__read_file');
    expect(notice).toContain('src/a0.ts');
    expect(notice).not.toContain('Call it again');
  });

  it('says nothing of a folder that is no longer granted', () => {
    const made = setup(262_144, big);
    made.send();
    made.granted.folderIds = [];
    expect(JSON.stringify(made.send().messages)).not.toContain('src/a0.ts');
  });

  it('drops an earlier copy of a read that is repeated later, before anything that would be lost', () => {
    const { send } = setup(262_144, [{ reads: files('a', 49) }, { reads: files('p', 2) }, { reads: files('a', 5) }]);
    const plan = send();
    expect(omitted(plan).length).toBeGreaterThan(0);
    expect(files('a', 49).every((path) => visible(plan, path))).toBe(true);
  });
});

describe('a measured count that changes what fits', () => {
  it('does not put back and take out again what was already left out', () => {
    const made = setup(262_144, [{ reads: files('a', 46) }, { reads: files('p', 2) }, { reads: files('z', 8) }]);
    const first = made.send();
    expect(omitted(first).length).toBeGreaterThan(0);
    // The whole history now fits under the threshold, though not with room to spare.
    const raw = first.rawInputTokens;
    made.manager.calibrate(made.model, raw, Math.round(raw * 0.95));
    expect(made.send().messages).toEqual(first.messages);
  });
});

describe('estimates corrected by what the provider counted', () => {
  const requests = () => [{ reads: files('a', 46) }, { reads: files('p', 2) }, { reads: files('z', 8) }];

  it('omits nothing when the real count shows the request fits', () => {
    const plain = setup(262_144, requests());
    expect(omitted(plain.send()).length).toBeGreaterThan(0);

    const made = setup(262_144, requests());
    const raw = made.manager.plan(made.input).rawInputTokens;
    made.manager.calibrate(made.model, raw, Math.round(raw * 0.8));
    expect(omitted(made.send())).toHaveLength(0);
  });
});

describe('when nothing can be summarized', () => {
  it('omits the oldest reads of the current request rather than not fitting, keeping the recent ones', () => {
    const paths = files('a', 75);
    const { send } = setup(262_144, [{ reads: paths }], { compaction: false });
    const plan = send();
    expect(plan.fits).toBe(true);
    expect(omitted(plan).length).toBeGreaterThan(0);
    expect(omitted(plan).length).toBeLessThan(paths.length / 2);
    expect(paths.slice(-10).every((path) => visible(plan, path))).toBe(true);
  });
});
