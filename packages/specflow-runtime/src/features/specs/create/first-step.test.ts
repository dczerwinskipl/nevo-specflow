import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { createFirstStep, type FirstStepStarter } from './first-step';
import type { FirstStepIntentStore, StoredFirstStepIntent } from './first-step-store';

function memoryStore(): FirstStepIntentStore & { readonly records: Map<string, unknown> } {
  const records = new Map<string, StoredFirstStepIntent>();

  return {
    records,
    read: (operationId) => Promise.resolve(records.get(operationId)),
    write: (intent) => {
      records.set(intent.operationId, structuredClone(intent));

      return Promise.resolve();
    },
    list: () => Promise.resolve([...records.values()]),
    remove: (operationId) => {
      records.delete(operationId);

      return Promise.resolve();
    },
  };
}

const intentOf = (): StoredFirstStepIntent => ({
  version: 1,
  operationId: randomUUID(),
  principal: 'owner',
  request: { run: 'agent', provider: 'claude', model: 'opus' },
  step: { id: 'requirements', title: 'Gather requirements' },
  createdAt: new Date().toISOString(),
});

const notReady = new Error('not ready');
const starterOf = (start: FirstStepStarter['start'], ready?: () => Promise<void>) => ({
  start: vi.fn(start),
  refusal: (error: unknown) =>
    error === notReady
      ? {
          code: 'WORKFLOW_AGENT_UNAVAILABLE',
          agent: {
            kind: 'unavailable' as const,
            reason: 'provider-not-ready' as const,
            detail: 'Claude is still being checked.',
          },
        }
      : error instanceof Error && error.message === 'mismatch'
        ? { code: 'WORKFLOW_ATTEMPT_MISMATCH', detail: 'The run is not ready to start.' }
        : undefined,
  ...(ready ? { ready: vi.fn(ready) } : {}),
});

describe('Create first-step start', () => {
  it('waits for the providers, retries a provider that is not ready yet and starts once', async () => {
    let calls = 0;
    const starter = starterOf(
      () => {
        calls += 1;

        return calls === 1
          ? Promise.reject(notReady)
          : Promise.resolve({ sessionId: 'session-1', attemptId: 'attempt-1' });
      },
      () => Promise.resolve(),
    );
    const store = memoryStore();
    const owner = createFirstStep({ starter, store, retryDelaysMs: [0, 0] });
    const intent = intentOf();

    await expect(owner.settle(intent, 'spec-1')).resolves.toMatchObject({ status: 'started' });
    expect(starter.start).toHaveBeenCalledTimes(2);
    expect(starter.ready).toHaveBeenCalledTimes(2);
    // Settled: another settle (a later restart) makes no second start.
    await owner.settle(intent, 'spec-1');
    expect(starter.start).toHaveBeenCalledTimes(2);
    await expect(owner.notStartedOf('spec-1')).resolves.toBeUndefined();
  });

  it('records a provider that stays not ready as not started, with its reason and time', async () => {
    const starter = starterOf(() => Promise.reject(notReady));
    const owner = createFirstStep({ starter, store: memoryStore(), retryDelaysMs: [0, 0] });

    const result = await owner.settle(intentOf(), 'spec-2');
    expect(starter.start).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      status: 'not-started',
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      detail: 'Claude is still being checked.',
    });
    await expect(owner.notStartedOf('spec-2')).resolves.toMatchObject({
      step: { id: 'requirements' },
      detail: 'Claude is still being checked.',
      at: expect.any(String) as string,
    });
  });

  it('keeps the reason of a refusal that names no agent, and does not retry it', async () => {
    const starter = starterOf(() => Promise.reject(new Error('mismatch')));
    const owner = createFirstStep({ starter, store: memoryStore(), retryDelaysMs: [0, 0] });

    await expect(owner.settle(intentOf(), 'spec-3')).resolves.toMatchObject({
      status: 'not-started',
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      detail: 'The run is not ready to start.',
    });
    expect(starter.start).toHaveBeenCalledTimes(1);
  });

  it('keeps an unexpected failure pending: no answer about the agent is recorded', async () => {
    const starter = starterOf(() => Promise.reject(new Error('boom')));
    const store = memoryStore();
    const owner = createFirstStep({ starter, store, retryDelaysMs: [0] });
    const intent = intentOf();
    await store.write(intent);

    await expect(owner.settle(intent, 'spec-4')).resolves.toBeUndefined();
    await expect(store.read(intent.operationId)).resolves.not.toHaveProperty('result');
  });
});
