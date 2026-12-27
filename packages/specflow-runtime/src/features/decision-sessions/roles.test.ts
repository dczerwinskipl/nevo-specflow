import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateOperationView } from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionEffects } from '../sessions/lifecycle/effects';
import {
  createSessionCoordinator,
  type SessionCoordinator,
} from '../sessions/lifecycle/coordinator';
import { openSessionStore } from '../sessions/persistence/store';
import { createWritableTestDriver } from '../sessions/providers/mock-write.test-support';
import {
  createBranchUpdateResolver,
  type BranchUpdateEnginePort,
} from '../specs/branch-update/resolver';
import { createRoleOfSession, createWebAccess, roleThatAsked } from './roles';
import { createDecisionStartStore } from './store';

const SPEC = randomUUID();
let directory = '';
let coordinator: SessionCoordinator | undefined;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'session-roles-'));
});
afterEach(async () => {
  await coordinator?.close();
  coordinator = undefined;
  await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

const effects: SessionEffects = {
  admit: ({ workspace }) =>
    Promise.resolve({
      workspace,
      dispatch: () => Promise.resolve(),
      abandon: () => Promise.resolve(),
      unknown: () => Promise.resolve(),
      settle: () => Promise.resolve(),
    }),
  reconcile: () => Promise.resolve(undefined),
  settleStopped: () => Promise.resolve(),
};

/** `writer` has the web switched off, `reader` has not, and no definition of `lost` is left. */
const agents = { archetypeWebAccess: (role: string) => Promise.resolve(role === 'reader') };
const noteBy = (archetype?: string) =>
  ({
    note: {
      actor: { provider: 'controlled', ...(archetype ? { archetype } : {}) },
      source: { kind: 'session', sessionId: 'asking' },
    },
    events: [],
  }) as unknown as AgentNoteEntry;

/** Sessions over a real store, with the roles of their steps and decisions. */
async function setup() {
  const steps = new Map<string, string>();
  const store = createDecisionStartStore(() => join(directory, 'decisions'));
  const readNote = vi.fn(() => Promise.resolve(noteBy('writer')));
  const roleOfSession = createRoleOfSession({
    archetypeOfStep: (_specId, sessionId) => Promise.resolve(steps.get(sessionId)),
    store,
    readNote,
  });
  const web: (boolean | undefined)[] = [];
  const sessions = createSessionCoordinator(
    await openSessionStore({ directory: join(directory, 'sessions'), projectId: 'project' }),
    createWritableTestDriver((invocation) => {
      web.push(invocation.webAllowed);

      return Promise.resolve();
    }),
    'project',
    true,
    {
      kind: 'read-only',
      workspace: directory,
      temporaryRoot: directory,
      workspaceIdentity: '1'.repeat(64),
    },
    effects,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { allowedFor: createWebAccess(roleOfSession, agents) },
  );
  coordinator = sessions;

  const session = async (origin: 'user' | 'workflow' = 'user') =>
    (
      await sessions.create(
        'owner',
        { requestId: randomUUID(), providerId: 'controlled', mode: 'workspace-write' },
        { specId: SPEC, taskIds: [], origin },
      )
    ).sessionId;

  return {
    steps,
    store,
    readNote,
    roleOfSession,
    web,
    sessions,
    session,
    ended: (sessionId: string) =>
      vi.waitFor(
        async () =>
          expect((await sessions.snapshot(sessionId, 'owner')).activeTurn).toBeUndefined(),
        { timeout: 5_000 },
      ),
    /** What the owner's next ordinary message starts. */
    async message(sessionId: string) {
      await sessions.start('owner', sessionId, { requestId: randomUUID(), message: 'Go on.' });
      await this.ended(sessionId);
    },
  };
}

const startOf = (sessionId: string, archetype?: string) => ({
  decisionId: 'decision-1',
  noteId: 'note-1',
  sessionId,
  turnId: randomUUID(),
  invocationId: randomUUID(),
  provider: 'controlled',
  ...(archetype ? { archetype } : {}),
  startedBy: 'automation' as const,
  startedAt: '2026-12-26T10:00:00.000Z',
});

describe('a role without the web', () => {
  it('has none in any Turn of the Session that carries out a decision', async () => {
    const f = await setup();
    const [named, older] = [await f.session(), await f.session()];
    await f.store.update(SPEC, () =>
      // The second start was written down before starts named their role: its note does.
      Promise.resolve([startOf(named, 'writer'), startOf(older)]),
    );
    await f.message(named);
    await f.message(named);
    await f.message(older);
    expect(f.web).toEqual([false, false, false]);
    expect(f.readNote).toHaveBeenCalledOnce();

    f.readNote.mockRejectedValueOnce(new Error('unreadable'));
    await f.message(older);
    expect(f.web.at(-1)).toBe(false);
  });

  it('has none in the Session of a step after its attempt ended, nor when it reads no more', async () => {
    const f = await setup();
    const sessionId = await f.session('workflow');
    f.steps.set(sessionId, 'writer');
    await f.message(sessionId);
    // Reused by a later attempt in another role.
    f.steps.set(sessionId, 'reader');
    await f.message(sessionId);
    f.steps.set(sessionId, 'lost');
    await f.message(sessionId);
    // A Session of a step that no attempt names any more.
    f.steps.delete(sessionId);
    await f.message(sessionId);
    expect(f.web).toEqual([false, true, false, false]);
  });

  it('has none when its Session resolves the conflicts of a branch update', async () => {
    const f = await setup();
    const sessionId = await f.session('workflow');
    f.steps.set(sessionId, 'writer');
    const operation = {
      operationId: randomUUID(),
      specId: SPEC,
      stage: 'conflicts',
      branch: 'feat/x',
      head: 'a'.repeat(40),
      integration: { branch: 'main', commit: 'b'.repeat(40) },
      conflicts: [],
      resolvers: [],
    } as unknown as BranchUpdateOperationView;
    const resolver = createBranchUpdateResolver({
      sessions: () => f.sessions,
      port: {
        status: () => Promise.resolve({ kind: 'operation', operation }),
        checkResolver: () => Promise.resolve(),
        recordResolver: () => Promise.resolve(operation),
        briefContext: () => Promise.reject(new Error('none')),
      } as unknown as BranchUpdateEnginePort,
    });
    const resolve = (session: Parameters<typeof resolver.resolveWithAgent>[0]['session']) =>
      resolver.resolveWithAgent({
        specId: SPEC,
        operationId: operation.operationId,
        principal: 'owner',
        requestId: randomUUID(),
        session,
        provider: 'controlled',
      });
    await resolve({ kind: 'reuse', sessionId });
    await f.ended(sessionId);
    expect(f.web).toEqual([false]);

    // A new Session has no role: it follows the project.
    await f.ended((await resolve({ kind: 'fresh' })).sessionId);
    expect(f.web).toEqual([false, true]);
  });
});

it('leaves a conversation without a role to the project', async () => {
  const f = await setup();
  await f.message(await f.session());
  expect(f.web).toEqual([true]);
});

it('knows the role of an agent that asked outside a step from its Session', async () => {
  const roleOfSession = ({ sessionId }: { sessionId: string }) =>
    Promise.resolve(sessionId === 'asking' ? 'writer' : undefined);
  expect(await roleThatAsked(noteBy('reader'), SPEC, roleOfSession)).toBe('reader');
  expect(await roleThatAsked(noteBy(), SPEC, roleOfSession)).toBe('writer');
  expect(await roleThatAsked(noteBy(), SPEC, () => Promise.resolve(undefined))).toBe('');
});
