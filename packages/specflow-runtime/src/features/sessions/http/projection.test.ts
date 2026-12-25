import { expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import type {
  ProviderDescriptor,
  SessionSnapshot,
  SessionChange,
} from '@nevo/specflow-contracts/sessions';
import { effective, effectiveEvent, listedSession, readableBy } from './projection';

const identity = { projectId: 'project', sessionId: 'session' };

function fixture(
  mode: 'read-only' | 'workspace-write' = 'workspace-write',
  write = true,
  manage = true,
) {
  const snapshot: SessionSnapshot = {
    revision: 1,
    eventSeq: 1,
    entries: [],
    history: { hasOlder: false },
    session: {
      sessionId: 'session',
      projectId: 'project',
      providerId: 'controlled',
      mode,
      readiness: 'ready',
      createdAt: 'now',
      updatedAt: 'now',
      capabilities: {
        view: true,
        manage: true,
        start: true,
        cancel: false,
        questions: true,
        permissions: true,
      },
    },
  };
  const request = {
    authz: { resolveCapabilities: () => ({ view: true, manage, 'execute-write': write }) },
  } as unknown as FastifyRequest;
  const provider: ProviderDescriptor = {
    providerId: 'controlled',
    title: 'Controlled',
    readiness: 'ready',
    models: [],
    modes: ['read-only', 'workspace-write'],
    capabilities: {
      questions: true,
      permissions: true,
      cancel: true,
      resume: true,
      modelOverride: false,
      effortOverride: false,
    },
  };

  return {
    snapshot,
    request,
    provider,
    project: () => effective(snapshot, request, () => provider, identity),
  };
}

it('requires ExecuteWrite in addition to Manage for a writable Start', () => {
  const denied = fixture('workspace-write', false);
  expect(denied.project().session.capabilities.start).toBe(false);
  expect(denied.snapshot.session.capabilities.manage).toBe(true);
  expect(fixture('read-only', false).project().session.capabilities.start).toBe(true);
  expect(fixture().project().session.capabilities.start).toBe(true);
  expect(fixture('read-only', true, false).project().session.capabilities.start).toBe(false);
});
it('exposes required external login without replacing an unresolved active Turn', () => {
  const idle = fixture();
  idle.provider.readiness = 'authenticationRequired';
  expect(idle.project().session).toMatchObject({
    readiness: 'authenticationRequired',
    capabilities: { start: false },
  });
  const unresolved = fixture();
  unresolved.provider.readiness = 'authenticationRequired';
  unresolved.snapshot.session.readiness = 'requiresAttention';
  unresolved.snapshot.activeTurn = {
    turnId: 'unknown',
    state: 'unknown',
    revision: 1,
    startedAt: 'now',
  };
  expect(unresolved.project().session.readiness).toBe('requiresAttention');
  expect(unresolved.snapshot.activeTurn.state).toBe('unknown');
});
it('distinguishes unverified provider readiness (unknown) from confirmed unavailable', () => {
  const unverified = fixture();
  unverified.provider.readiness = 'unknown';
  expect(unverified.project().session).toMatchObject({
    readiness: 'unknown',
    capabilities: { start: false },
  });

  const unavailable = fixture();
  unavailable.provider.readiness = 'unavailable';
  expect(unavailable.project().session).toMatchObject({
    readiness: 'unavailable',
    capabilities: { start: false },
  });
});
it.each(['active', 'waitingForUser', 'unknown'] as const)(
  'blocks Start while the active Turn is %s',
  (state) => {
    const f = fixture();
    f.snapshot.activeTurn = { turnId: 'turn', state, revision: 1, startedAt: 'now' };
    expect(f.project().session.capabilities.start).toBe(false);
    expect(f.snapshot.session.capabilities.cancel).toBe(state !== 'unknown');
    // A message to the attempt waits only for a Turn whose outcome is unknown.
    expect(f.snapshot.session.capabilities.message).toBe(state !== 'unknown');
  },
);
it.each(['active', 'waitingForUser'] as const)(
  'admits a message to the open attempt while its Turn is %s, where Start waits (ADR 0026 D23)',
  (state) => {
    const f = fixture();
    f.snapshot.activeTurn = { turnId: 'turn', state, revision: 1, startedAt: 'now' };
    expect(f.project().session.capabilities).toMatchObject({ start: false, message: true });
  },
);
it('gates a message to the attempt by Manage, ExecuteWrite for a writable Session, and archive', () => {
  expect(fixture().project().session.capabilities.message).toBe(true);
  expect(fixture('workspace-write', false).project().session.capabilities.message).toBe(false);
  expect(fixture('read-only', false).project().session.capabilities.message).toBe(true);
  expect(fixture('read-only', true, false).project().session.capabilities.message).toBe(false);
  const archived = fixture();
  archived.snapshot.session.archivedAt = 'now';
  expect(archived.project().session.capabilities.message).toBe(false);
});
it('with no Turn running, admits a message (a Continue) only while the provider can run a Turn', () => {
  const unauthenticated = fixture();
  unauthenticated.provider.readiness = 'authenticationRequired';
  expect(unauthenticated.project().session.capabilities.message).toBe(false);
  const unavailable = fixture();
  unavailable.provider.readiness = 'unavailable';
  expect(unavailable.project().session.capabilities.message).toBe(false);
  // The agent works: the message goes into its running Turn, whatever the catalogue says now.
  const working = fixture();
  working.provider.readiness = 'authenticationRequired';
  working.snapshot.activeTurn = { turnId: 'turn', state: 'active', revision: 1, startedAt: 'now' };
  expect(working.project().session.capabilities.message).toBe(true);
});
it('applies the same effective Start rule to streamed Turn projections', () => {
  const f = fixture();
  const event: SessionChange = {
    sessionId: 'session',
    eventSeq: 2,
    kind: 'interaction',
    changes: {
      projection: {
        session: f.snapshot.session,
        activeTurn: { turnId: 'turn', state: 'waitingForUser', revision: 1, startedAt: 'now' },
        currentActivity: null,
        interaction: null,
      },
    },
  };
  const projected = effectiveEvent(event, f.request, () => f.provider, identity);
  if (projected.kind !== 'interaction') {
    throw new Error('Wrong fixture event');
  }

  expect(projected.changes.projection.session.capabilities.start).toBe(false);
});
it('requires the pinned native mode to be available even when another mode keeps the provider ready', () => {
  const f = fixture();
  f.snapshot.session.providerModeId = 'agent';
  f.provider.providerModes = [
    {
      modeId: 'agent',
      nativeMode: 'agent',
      title: 'Agent',
      mode: 'workspace-write',
      readiness: 'unavailable',
    },
    { modeId: 'plan', nativeMode: 'plan', title: 'Plan', mode: 'read-only', readiness: 'ready' },
  ];
  expect(f.project().session.capabilities.start).toBe(false);
  expect(f.snapshot.session.readiness).toBe('unavailable');
});
it('keeps an archived Session read-only and projects the separate delete grant', () => {
  const archived = fixture('read-only');
  archived.snapshot.session.archivedAt = 'now';
  expect(archived.project().session.capabilities).toMatchObject({ start: false, manage: true });
  const event: SessionChange = {
    sessionId: 'session',
    eventSeq: 2,
    kind: 'session',
    changes: {
      projection: {
        session: {
          ...archived.snapshot.session,
          capabilities: { ...archived.snapshot.session.capabilities, start: true },
        },
        activeTurn: null,
        currentActivity: null,
        interaction: null,
      },
    },
  };
  const projected = effectiveEvent(event, archived.request, () => archived.provider, identity);
  if (projected.kind !== 'session') {
    throw new Error('Wrong fixture event');
  }

  expect(projected.changes.projection.session.capabilities.start).toBe(false);
  const granted = fixture('read-only');
  (
    granted.request.authz as unknown as { resolveCapabilities: () => Record<string, boolean> }
  ).resolveCapabilities = () => ({ view: true, manage: true, delete: true });
  expect(granted.project().session.capabilities).toMatchObject({ start: true, delete: true });
});
it('resolves an associated Session at its Specification scope, but write execution without it', () => {
  const f = fixture();
  const scopes: unknown[] = [];
  const request = {
    authz: {
      resolveCapabilities: ({ scope }: { scope: Record<string, string> }) => {
        scopes.push(scope);

        // A Specification-scoped developer: covers the specId scope only.
        return 'specId' in scope
          ? { view: true, manage: true, delete: true, 'execute-write': true }
          : { view: false, manage: false, delete: false, 'execute-write': false };
      },
    },
  } as unknown as FastifyRequest;
  const projected = effective(f.snapshot, request, () => f.provider, {
    ...identity,
    specId: 'S1',
  });
  expect(scopes).toEqual([
    { projectId: 'project', specId: 'S1', sessionId: 'session' },
    { projectId: 'project', sessionId: 'session' },
  ]);
  expect(projected.session.capabilities).toMatchObject({
    view: true,
    manage: true,
    delete: true,
    executeWrite: false,
    start: false,
  });
});
it('names the executor by catalogue titles in the snapshot and in change projections', () => {
  const f = fixture();
  f.provider.models = [{ modelId: 'm1', title: 'Model one', efforts: [] }];
  f.snapshot.session.modelId = 'm1';
  expect(f.project().session).toMatchObject({
    providerTitle: 'Controlled',
    modelTitle: 'Model one',
  });

  const event: SessionChange = {
    sessionId: 'session',
    eventSeq: 2,
    kind: 'session',
    changes: {
      projection: {
        // A model the catalogue no longer lists: a stale title never survives.
        session: { ...f.snapshot.session, modelId: 'gone', modelTitle: 'Stale' },
        activeTurn: null,
        currentActivity: null,
        interaction: null,
      },
    },
  };
  const projected = effectiveEvent(event, f.request, () => f.provider, identity);
  if (projected.kind !== 'session') {
    throw new Error('Wrong fixture event');
  }

  expect(projected.changes.projection.session.providerTitle).toBe('Controlled');
  expect(projected.changes.projection.session).not.toHaveProperty('modelTitle');
  // A provider the catalogue does not list is named by nothing.
  const unlisted = fixture();
  expect(
    effective(unlisted.snapshot, unlisted.request, () => undefined, identity).session,
  ).not.toHaveProperty('providerTitle');
});
it('keeps Cancel on a Session change (rename) emitted during an active Turn', () => {
  const f = fixture();
  const event: SessionChange = {
    sessionId: 'session',
    eventSeq: 2,
    kind: 'session',
    changes: {
      projection: {
        session: { ...f.snapshot.session, title: 'Renamed' },
        activeTurn: { turnId: 'turn', state: 'active', revision: 1, startedAt: 'now' },
        currentActivity: null,
        interaction: null,
      },
    },
  };
  const projected = effectiveEvent(event, f.request, () => f.provider, identity);
  if (projected.kind !== 'session') {
    throw new Error('Wrong fixture event');
  }

  expect(projected.changes.projection.session.capabilities).toMatchObject({
    cancel: true,
    start: false,
  });
});

it('names the provider mode of a list row by its catalogue title, keeping the mode ids internal', () => {
  const f = fixture();
  f.provider.providerModes = [
    {
      modeId: 'auto',
      nativeMode: 'auto',
      title: 'Auto',
      mode: 'workspace-write',
      readiness: 'ready',
    },
  ];
  const row = (providerModeId?: string) =>
    listedSession(
      {
        sessionId: 'session',
        providerId: 'controlled',
        readiness: 'ready',
        createdAt: 'now',
        updatedAt: 'now',
        association: { kind: 'none' },
        mode: 'workspace-write',
        ...(providerModeId ? { providerModeId } : {}),
      } as never,
      () => f.provider,
    );

  expect(row('auto')).toMatchObject({ providerModeTitle: 'Auto' });
  expect(row('auto')).not.toHaveProperty('providerModeId');
  expect(row('auto')).not.toHaveProperty('mode');
  expect(row('manual')).not.toHaveProperty('providerModeTitle');
  expect(row()).not.toHaveProperty('providerModeTitle');
});

it("tells a Turn its provider's limit stopped as an ordinary error to who may not view limits", () => {
  const error = {
    code: 'PROVIDER_FAILED',
    message: 'Claude quota or rate limit prevented the operation.',
    reason: 'provider-limit',
    limit: { kind: 'usage', resetsAt: '2026-12-24T17:00:00.000Z' },
  };
  const page = { items: [{ turnId: 'turn', error }, { turnId: 'other' }], text: 'kept' };
  const caller = (limits: boolean) =>
    ({
      authz: { resolveCapabilities: () => ({ 'view-provider-limits': limits }) },
    }) as unknown as FastifyRequest;

  expect(readableBy(page, caller(true), identity)).toBe(page);
  const hidden = readableBy(page, caller(false), identity);
  expect(hidden).toEqual({
    items: [
      {
        turnId: 'turn',
        error: {
          code: 'PROVIDER_FAILED',
          message: 'The provider reported an unsuccessful result.',
        },
      },
      { turnId: 'other' },
    ],
    text: 'kept',
  });
  const change = { eventSeq: 1, kind: 'turn', changes: { turn: { turnId: 'turn', error } } };
  expect(
    JSON.stringify(
      effectiveEvent(change as unknown as SessionChange, caller(false), () => undefined, identity),
    ),
  ).not.toContain('limit');

  // SpecFlow's notice of the error is published before the Turn ends: told by the error it keeps.
  const notice = {
    kind: 'commentary',
    turnId: 'turn',
    notice: { severity: 'error' },
    text: { text: error.message, complete: false, content: { contentId: 'content' } },
    error,
  };
  const other = { ...notice, text: { text: 'Sign in.', complete: true }, error: undefined };
  expect(readableBy({ entries: [notice, other] }, caller(false), identity)).toEqual({
    entries: [
      {
        ...notice,
        text: { text: 'The provider reported an unsuccessful result.', complete: true },
        error: {
          code: 'PROVIDER_FAILED',
          message: 'The provider reported an unsuccessful result.',
        },
      },
      other,
    ],
  });
});
