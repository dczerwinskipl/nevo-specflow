import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionCoordinator, type SessionCoordinator } from '../lifecycle/coordinator';
import { openSessionStore, type SessionStore } from './store';
import type { SnapshotSource, StartAdmission } from './protocol';
import { createCatalogueOnlyDriver } from '../providers/catalogue-only';

const SEED = '2026-01-02T03:04:05.000Z';
const fixture = {
  providerId: 'claude' as const,
  title: 'Claude',
  modes: ['read-only' as const],
  models: [{ modelId: 'sonnet', title: 'Sonnet', efforts: ['low'] }],
};

let store: SessionStore | undefined;
let coordinator: SessionCoordinator | undefined;
let directory = '';
afterEach(async () => {
  await coordinator?.close();
  coordinator = undefined;
  await store?.close().catch(() => undefined);
  store = undefined;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    directory = '';
  }
});

const snap = async (sessionId: string) =>
  (await store!.call<SnapshotSource>({ op: 'snapshot', sessionId, actor: 'user' })).snapshot;

describe('memory Session store', () => {
  it('creates, reads and replays like the directory store and writes nothing to disk', async () => {
    store = await openSessionStore({ kind: 'memory', projectId: 'project' });
    const input = { requestId: randomUUID(), providerId: 'mock', mode: 'read-only' as const };
    const first = await store.call<{ sessionId: string }>({ op: 'create', actor: 'user', input });
    const again = await store.call<{ sessionId: string }>({ op: 'create', actor: 'user', input });
    expect(again).toEqual(first);
    expect((await snap(first.sessionId)).session.providerId).toBe('mock');
    expect(existsSync(':memory:')).toBe(false);
    expect(existsSync('sessions.sqlite')).toBe(false);
  });

  it('does not require an absolute directory', async () => {
    store = await openSessionStore({ kind: 'memory', projectId: 'project' });
    expect(store).toBeDefined();
  });
});

describe('seed clock (D12)', () => {
  it('stores the command time on the Session, Turn and entries; a later command uses the wall clock', async () => {
    store = await openSessionStore({ kind: 'memory', projectId: 'project' });
    const sessionId = randomUUID();
    await store.call({
      op: 'create',
      actor: 'seed',
      sessionId,
      at: SEED,
      input: { requestId: randomUUID(), providerId: 'claude', mode: 'read-only' },
    });
    expect((await snap(sessionId)).session.createdAt).toBe(SEED);
    const ids = { turnId: randomUUID(), invocationId: randomUUID() };
    const admitted = await store.call<StartAdmission>({
      op: 'start',
      actor: 'seed',
      sessionId,
      ids,
      at: SEED,
      input: { requestId: randomUUID(), message: 'Hello' },
    });
    const fact = (driverSeq: number, value: never, at?: string) =>
      store!.call({
        op: 'fact',
        sessionId,
        turnId: admitted.turnId,
        invocationId: admitted.invocationId,
        driverSeq,
        fact: value,
        ...(at ? { at } : {}),
      });
    await fact(
      1,
      { kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' } as never,
      SEED,
    );
    await fact(
      2,
      {
        kind: 'interaction',
        key: 'q',
        interaction: { kind: 'question', prompt: 'Continue?', allowText: true },
      } as never,
      SEED,
    );
    const seeded = await snap(sessionId);
    expect(seeded.session.updatedAt).toBe(SEED);
    expect(seeded.activeTurn?.startedAt).toBe(SEED);
    expect(seeded.entries.length).toBeGreaterThan(0);
    for (const entry of seeded.entries) {
      expect(entry.createdAt).toBe(SEED);
    }

    const before = Date.now();
    await fact(3, { kind: 'outcome', outcome: 'cancelled' } as never);
    const settled = await snap(sessionId);
    expect(Date.parse(settled.session.updatedAt)).toBeGreaterThanOrEqual(before);
    expect(settled.session.createdAt).toBe(SEED);
  });
});

describe('catalogue-only driver', () => {
  it('describes itself as execution-disabled and validates like the mock', async () => {
    const driver = createCatalogueOnlyDriver(fixture);
    expect(driver.describe()).toMatchObject({
      providerId: 'claude',
      readiness: 'unavailable',
      reasonCode: 'PROVIDER_EXECUTION_DISABLED',
      modes: ['read-only'],
      models: fixture.models,
    });
    expect(driver.describe().reason).toBeTruthy();
    expect(driver.executesTurns).toBe(false);
    expect(() => driver.validate({ providerId: 'claude', mode: 'read-only' })).not.toThrow();
    expect(() =>
      driver.validate({ providerId: 'claude', mode: 'read-only', modelId: 'nope' }),
    ).toThrow(expect.objectContaining({ code: 'MODEL_UNSUPPORTED' }));
    expect(() => driver.validate({ providerId: 'other', mode: 'read-only' })).toThrow(
      expect.objectContaining({ code: 'PROVIDER_UNAVAILABLE' }),
    );
  });

  async function open(kind: 'memory' | 'directory') {
    const driver = createCatalogueOnlyDriver(fixture);
    if (kind === 'memory') {
      store = await openSessionStore({
        kind: 'memory',
        projectId: 'project',
        inertProviders: ['claude'],
      });
    } else {
      directory = await mkdtemp(join(tmpdir(), 'nevo-catalogue-only-'));
      store = await openSessionStore({
        directory,
        projectId: 'project',
        inertProviders: ['claude'],
      });
    }

    coordinator = createSessionCoordinator(store, driver, 'project', true);

    return coordinator;
  }

  it('admits a Session create, refuses start and respond, stores no Turn', async () => {
    const runtime = await open('memory');
    const { sessionId } = await runtime.create('user', {
      requestId: randomUUID(),
      providerId: 'claude',
      mode: 'read-only',
    });
    await expect(
      runtime.start('user', sessionId, { requestId: randomUUID(), message: 'Hi' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const snapshot = await snap(sessionId);
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.activeTurn).toBeUndefined();
    expect(await store!.call<boolean>({ op: 'has-turn', sessionId, turnId: randomUUID() })).toBe(
      false,
    );
  });

  it('refuses respond and cancel of a stored active Turn and leaves it active through reconcile and restart', async () => {
    const runtime = await open('directory');
    const { sessionId } = await runtime.create('user', {
      requestId: randomUUID(),
      providerId: 'claude',
      mode: 'read-only',
    });
    // The seed writes the stored Turn straight through the store.
    const admitted = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'seed',
      sessionId,
      at: SEED,
      input: { requestId: randomUUID(), message: 'Seeded' },
    });
    const ref = {
      sessionId,
      turnId: admitted.turnId,
      invocationId: admitted.invocationId,
    };
    await store!.call({
      op: 'fact',
      ...ref,
      driverSeq: 1,
      at: SEED,
      fact: { kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' },
    });
    await store!.call({
      op: 'fact',
      ...ref,
      driverSeq: 2,
      at: SEED,
      fact: {
        kind: 'interaction',
        key: 'q',
        interaction: { kind: 'question', prompt: 'Continue?', allowText: true },
      },
    });
    const interactionId = (await snap(sessionId)).interaction!.interactionId;
    await expect(
      runtime.respond('user', sessionId, interactionId, {
        requestId: randomUUID(),
        kind: 'question',
        answer: { optionIds: [], text: 'Yes' },
      }),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(
      runtime.cancel('user', sessionId, admitted.turnId, randomUUID()),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(
      runtime.reconcile('user', sessionId, admitted.turnId, randomUUID()),
    ).rejects.toBeDefined();
    await runtime.recoverEffects();
    const stored = JSON.stringify(await snap(sessionId));
    expect((await snap(sessionId)).activeTurn?.state).toBe('waitingForUser');

    await runtime.close();
    coordinator = undefined;
    store = undefined;
    store = await openSessionStore({
      directory,
      projectId: 'project',
      inertProviders: ['claude'],
    });
    const restarted = await snap(sessionId);
    expect(restarted.activeTurn?.turnId).toBe(admitted.turnId);
    expect(restarted.activeTurn?.state).toBe('waitingForUser');
    expect(restarted.interaction?.interactionId).toBe(interactionId);
    expect(JSON.stringify(restarted)).toBe(stored);
  });
});
