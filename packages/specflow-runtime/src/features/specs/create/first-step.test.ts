import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { redactFirstStepNotStarted } from '../../agent-execution/step-execution/checkout-hold';
import type { RequestAuthorization } from '../../auth';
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

const RESETS = '2026-12-24T22:00:00.000Z';

/** The provider asked for stopped on its own limit, as another one did. */
function stoppedStarter() {
  return {
    start: vi.fn<FirstStepStarter['start']>(() => Promise.reject(new Error('stopped'))),
    refusal: () => ({
      code: 'WORKFLOW_AGENT_UNAVAILABLE',
      detail: 'The provider claude stopped its last Turn on its own limit.',
      agent: {
        kind: 'unavailable',
        reason: 'provider-not-ready',
        cause: 'provider-limit',
        until: RESETS,
        detail: 'The provider claude stopped its last Turn on its own limit.',
        launch: { archetype: 'spec-writer', provider: 'claude', model: 'opus' },
        stoppedProviders: [{ provider: 'codex', until: RESETS }],
        recommendation: {
          state: 'none',
          cause: 'limits-used-up',
          excluded: [{ provider: 'codex', reason: 'provider-limit', until: RESETS }],
        },
      },
    }),
    redact: (result, reader) =>
      redactFirstStepNotStarted(result, { ...reader, projectId: 'project-1' }),
  } satisfies FirstStepStarter;
}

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

  it('does not retry a provider its own limit stopped: it stays so until the reset', async () => {
    const starter = stoppedStarter();
    const owner = createFirstStep({ starter, store: memoryStore(), retryDelaysMs: [0, 0] });

    await expect(owner.settle(intentOf(), 'spec-6')).resolves.toMatchObject({
      status: 'not-started',
    });
    expect(starter.start).toHaveBeenCalledTimes(1);
  });

  it('tells a provider limit only to who may see limits, and stores no others', async () => {
    const starter = stoppedStarter();
    const store = memoryStore();
    const owner = createFirstStep({ starter, store, retryDelaysMs: [0, 0] });
    const intent = intentOf();
    const may = { can: () => true } as unknown as RequestAuthorization;
    const mayNot = { can: () => false } as unknown as RequestAuthorization;

    const full = { agent: { cause: 'provider-limit', until: RESETS } };
    await expect(owner.settle(intent, 'spec-5', may)).resolves.toMatchObject(full);
    expect(JSON.stringify([...store.records.values()])).not.toContain('codex');
    await expect(owner.notStartedOf('spec-5', may)).resolves.toMatchObject(full);

    // The activity history reads without a caller.
    for (const authz of [mayNot, undefined]) {
      for (const seen of [
        await owner.settle(intent, 'spec-5', authz),
        (await owner.read(intent.operationId, authz))?.result,
        await owner.notStartedOf('spec-5', authz),
      ]) {
        expect(seen).toMatchObject({
          agent: {
            kind: 'unavailable',
            reason: 'provider-not-ready',
            cause: 'agent-unavailable',
          },
          detail: 'The agent was unavailable.',
        });
        expect(JSON.stringify(seen)).not.toMatch(/limit|until|codex|22:00/);
      }
    }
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
