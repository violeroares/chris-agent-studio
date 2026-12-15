import { createSqlDriver, migrate } from '@cas/persistence';
import type { ModelEvent, ModelMessage, ModelProvider, ModelRequest } from '@cas/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createAttachmentService } from './attachments-service';
import { createCoreHostServices } from './composition';
import { buildProviderRuntime, type ScriptableProvider } from './scripted-model';
import { runCleanups, tempDir } from './tools-test-harness';

/** The whole path of an attachment, as the interface drives it: stage, send, and go on talking. */

const open: (() => void)[] = [];
afterEach(() => {
  for (const close of open.splice(0)) close();
  runCleanups();
});

// A real, decodable 1x1 PNG: the Pi engine runs staged images through its
// inline-image pipeline, which decodes them; anything below the resize limits
// travels on byte for byte (the contract these tests assert).
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const TEXT = Buffer.from('MARK-IN-DOCUMENT').toString('base64');

async function app(capabilities: ('vision' | 'streaming')[]) {
  const driver = await createSqlDriver({ path: ':memory:' });
  migrate(driver);
  const blobsDir = tempDir();
  const attachments = createAttachmentService({ driver, blobsDir });
  const requests: ModelRequest[] = [];
  // Inference runs through the Pi engine: the scripted runtime drives a
  // provider stream that records every CAS ModelRequest, as the old engine's
  // factory stream did.
  const scriptable: ScriptableProvider = {
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      requests.push(request);
      yield { type: 'text_delta', text: 'seen' };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  const services = createCoreHostServices({
    driver,
    attachments,
    secretChannel: { encrypt: async (v) => v, decrypt: async (v) => v, close: () => undefined },
    modelRuntime: await buildProviderRuntime(scriptable),
    providerFactory: (): ModelProvider => ({
      id: 'scripted',
      kind: 'openai',
      location: 'cloud',
      listModels: async () => [{ id: 'm', displayName: 'm', contextWindow: 100_000, maxOutputTokens: 1024, capabilities, source: 'provider_api' }],
      healthCheck: async () => ({ ok: true }),
      // Never called: inference runs through the scripted provider above.
      stream(): AsyncIterable<ModelEvent> {
        throw new Error('inference is scripted through the Pi engine in tests');
      },
    }),
  });
  open.push(() => {
    services.dispose();
    driver.close();
  });
  const call = async <T>(method: string, params: unknown): Promise<T> => (await services.handlers[method]!(params)) as T;
  const { provider } = await call<{ provider: { id: string } }>('providers.upsert', { kind: 'openai', name: 'c', location: 'cloud', baseUrl: 'https://api.example.test/v1' });
  await call('models.refresh', { providerId: provider.id });
  const { thread } = await call<{ thread: { id: string } }>('threads.create', {});
  const stage = async (name: string, data: string): Promise<string> => {
    const result = await call<{ staged: { id: string }[] }>('attachments.stage', { threadId: thread.id, files: [{ name, sizeBytes: Buffer.from(data, 'base64').length, data }] });
    return result.staged.at(-1)!.id;
  };
  const send = async (text: string, attachmentIds?: string[]): Promise<ModelRequest> => {
    const before = requests.length;
    await call('chat.send', { threadId: thread.id, text, modelRef: { providerId: provider.id, modelId: 'm' }, ...(attachmentIds === undefined ? {} : { attachmentIds }) });
    for (let i = 0; i < 500; i += 1) {
      const { runs } = await call<{ runs: { status: string }[] }>('runs.list', { threadId: thread.id });
      if (requests.length > before && runs.every((run) => !['queued', 'streaming'].includes(run.status))) return requests.at(-1)!;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the run did not settle');
  };
  return {
    stage,
    send,
    recoverQueue: async (ids: string[]) => {
      const restarted = createAttachmentService({ driver, blobsDir });
      await restarted.handlers['attachments.recoverQueue']!({ ids });
    },
    record: attachments.record,
  };
}

const userMessages = (request: ModelRequest): ModelMessage[] => request.messages.filter((message) => message.role === 'user');

describe('attachments across a conversation', () => {
  it('recovers queued attachments across Core Host startup and discards abandoned drafts', async () => {
    const t = await app(['vision', 'streaming']);
    const queued = await t.stage('notes.txt', TEXT);
    const abandoned = await t.stage('draft.png', PNG);
    await t.recoverQueue([queued]);
    expect(t.record(abandoned)?.status).toBe('deleted');
    const request = await t.send('queued text', [queued]);
    expect(JSON.stringify(userMessages(request))).toContain('queued text');
    expect(JSON.stringify(userMessages(request))).toContain('MARK-IN-DOCUMENT');
    expect(t.record(queued)?.status).toBe('ready');
  });
  it('sends them, and later requests carry the same message byte for byte, once', async () => {
    const t = await app(['vision', 'streaming']);
    const ids = [await t.stage('notes.txt', TEXT), await t.stage('shot.png', PNG)];
    const first = await t.send('look at these', ids);
    const sent = userMessages(first)[0]!;
    // The Pi engine folds extracted document content into the prompt text
    // (one text block), so the message is the text plus the image.
    expect(sent.parts.map((part) => part.type)).toEqual(['text', 'image']);
    expect(JSON.stringify(sent)).toContain('MARK-IN-DOCUMENT');
    const second = await t.send('and now?');
    expect(userMessages(second)[0]).toEqual(sent);
    expect(JSON.stringify(second.messages.slice(0, first.messages.length))).toBe(JSON.stringify(first.messages));
    expect(JSON.stringify(second).split('MARK-IN-DOCUMENT')).toHaveLength(2);
    expect(JSON.stringify(second).split(PNG)).toHaveLength(2);
  });

  it('accepts a message that is only attachments', async () => {
    const t = await app(['vision', 'streaming']);
    const request = await t.send('', [await t.stage('shot.png', PNG)]);
    expect(userMessages(request)[0]!.parts.map((part) => part.type)).toEqual(['image']);
  });

  it('says an image was not sent to a model without vision, in every request', async () => {
    const t = await app(['streaming']);
    const first = await t.send('look', [await t.stage('shot.png', PNG)]);
    const second = await t.send('again');
    for (const request of [first, second]) {
      expect(JSON.stringify(request)).not.toContain(PNG);
      expect(JSON.stringify(userMessages(request)[0])).toContain('was not sent');
    }
  });
});
