import { describe, expect, it } from 'vitest';
import { DomainError, healthResultSchema, modelEventSchema, modelInfoSchema } from '@cas/protocol';
import type { ModelEvent, ModelProvider, ModelRequest } from '@cas/protocol';

/**
 * ModelProvider contract suite (AGENTS.md: "Adaptadores nuevos deben pasar la
 * suite de contrato de @cas/testing"). Transport-agnostic: each case wires its
 * own fakes (FakeProvider, or a real adapter with an injected fetch). The
 * cancellation semantics preserved from the core's inference-adapter contract:
 * cooperate with the AbortSignal, reject promptly when aborted, and never
 * surface foreign errors after cancellation.
 */

export interface ProviderContractCase {
  readonly name: string;
  readonly create: () => ModelProvider;
}

export const CONTRACT_MODEL_REQUEST: ModelRequest = {
  model: 'contract-model',
  messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
};

async function collect(events: AsyncIterable<ModelEvent>): Promise<ModelEvent[]> {
  const collected: ModelEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
}

export function defineModelProviderContract(cases: readonly ProviderContractCase[]): void {
  for (const testCase of cases) {
    describe(`ModelProvider contract: ${testCase.name}`, () => {
      it('listModels returns schema-valid models', async () => {
        const provider = testCase.create();
        const controller = new AbortController();
        const models = await provider.listModels(controller.signal);
        expect(Array.isArray(models)).toBe(true);
        for (const model of models) {
          modelInfoSchema.parse(model);
        }
      });

      it('stream yields schema-valid events including a stop', async () => {
        const provider = testCase.create();
        const controller = new AbortController();
        const events = await collect(provider.stream(CONTRACT_MODEL_REQUEST, controller.signal));
        expect(events.length).toBeGreaterThan(0);
        for (const event of events) {
          modelEventSchema.parse(event);
        }
        expect(events.some((event) => event.type === 'stop')).toBe(true);
      });

      it('rejects with CANCELLED when aborted before start', async () => {
        const provider = testCase.create();
        const controller = new AbortController();
        controller.abort();
        await expect(
          collect(provider.stream(CONTRACT_MODEL_REQUEST, controller.signal)),
        ).rejects.toMatchObject({ code: 'CANCELLED' });
      });

      it('cancelling mid-stream never surfaces foreign errors', async () => {
        const provider = testCase.create();
        const controller = new AbortController();
        const iterator = provider.stream(CONTRACT_MODEL_REQUEST, controller.signal)[Symbol.asyncIterator]();
        const first = await iterator.next();
        expect(first.done).toBe(false);
        controller.abort();
        let error: unknown;
        try {
          for (;;) {
            const result = await iterator.next();
            if (result.done === true) {
              break;
            }
          }
        } catch (thrown) {
          error = thrown;
        }
        const isCancellation = error instanceof DomainError && error.code === 'CANCELLED';
        expect(error === undefined || isCancellation).toBe(true);
      });

      it('healthCheck returns a schema-valid result', async () => {
        const provider = testCase.create();
        const controller = new AbortController();
        const result = await provider.healthCheck(controller.signal);
        healthResultSchema.parse(result);
        expect(typeof result.ok).toBe('boolean');
      });
    });
  }
}