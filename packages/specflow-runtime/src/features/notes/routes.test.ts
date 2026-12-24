import { createAuthorization } from '@nevo/authorization';
import type { AgentNote } from '@nevo/specflow-contracts/documents';
import type {
  AgentNoteEntry,
  ChangeAgentNoteResult,
  ChangeAgentNotesResult,
} from '@nevo/specflow-contracts/notes';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowError } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import Fastify from 'fastify';

import { routeTestApp } from '../../../test/support/route-app';
import { RUNTIME_FASTIFY_OPTIONS } from '../../server/app';
import { registerSharedContracts } from '../../server/shared-contracts';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import type { AgentNotesPort } from './port';
import { agentNotesEndpoint, ownerNoteEventId, ownerNoteId } from './routes';

// The Runtime's validator options and serializer factory. Fastify's default serializer resolves
// every shared contract for every route and status, which takes seconds for each app a test builds.
const { ajv, schemaController } = RUNTIME_FASTIFY_OPTIONS;

const SPEC = 'spec-1';
const viewer = { kind: 'user' as const, id: 'viewer' };
const stranger = { kind: 'user' as const, id: 'stranger' };
const manager = { kind: 'user' as const, id: 'manager' };
const policy = createAuthorization({
  resources: [SpecCapabilities],
  roles: {
    viewer: [SpecCapabilities.capabilities.View],
    manager: [SpecCapabilities.capabilities.View, SpecCapabilities.capabilities.Manage],
  },
  assignments: [
    { subject: viewer, role: 'viewer', scope: { specId: SPEC } },
    { subject: manager, role: 'manager', scope: { specId: SPEC } },
  ],
});
const note: AgentNote = {
  schemaVersion: 1,
  id: '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
  kind: 'idea',
  title: 'Cache the catalogue',
  body: 'Each request reloads it.',
  source: { step: 'implement', attempt: 1, attemptId: 'a-1', sessionId: 's-1', taskId: 'api' },
  target: { taskId: 'api' },
  refs: [],
  createdAt: '2026-12-09T10:00:00.000Z',
};
const entry: AgentNoteEntry = {
  note,
  state: {
    status: 'open',
    storedStatus: 'open',
    target: { taskId: 'api' },
    revision: note.id,
    changedAt: note.createdAt,
  },
  events: [],
};
const unreadable = [
  {
    noteId: '1c9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
    path: 'docs/specs/one/.execution/notes/1c9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d.yaml',
    reason: 'It is not YAML.',
  },
];
const counts = { open: 1, done: 0, rejected: 0, outside: 0, attention: 1, planned: 0 };

describe('agent note routes', () => {
  it('lists and reads notes with spec.view, filtered by target Task, and refuses others', async () => {
    const calls: unknown[] = [];
    const app = routeTestApp();
    registerRuntimeErrorHandler(app);
    let user = viewer;
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
    });
    app.register(agentNotesEndpoint, {
      port: {
        list: (specId, filter) => {
          calls.push([specId, filter]);

          return Promise.resolve({ notes: [entry], counts, unreadable });
        },
        read: (_specId, noteId) =>
          noteId === note.id
            ? Promise.resolve(entry)
            : Promise.reject(new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'No such note.')),
      },
    });

    const list = await app.inject(`/api/specs/${SPEC}/notes?targetTaskId=api&status=open`);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json()).toEqual({ notes: [entry], counts, unreadable });
    await app.inject(`/api/specs/${SPEC}/notes?scope=specification&view=attention`);
    expect(calls).toEqual([
      [SPEC, { targetTaskId: 'api', status: 'open' }],
      [SPEC, { scope: 'specification', view: 'attention' }],
    ]);
    expect((await app.inject(`/api/specs/${SPEC}/notes?status=closed`)).statusCode).toBe(400);
    expect((await app.inject(`/api/specs/${SPEC}/notes/${note.id}`)).json()).toEqual({
      note: entry,
    });
    expect(
      (await app.inject(`/api/specs/${SPEC}/notes/1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e`))
        .statusCode,
    ).toBe(404);

    user = stranger;
    expect((await app.inject(`/api/specs/${SPEC}/notes`)).statusCode).toBe(403);
    await app.close();
  });

  it('returns every note of a long list, the newest included', async () => {
    const app = routeTestApp();
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: viewer }, policy),
    });
    const many = Array.from({ length: 1001 }, (_, index) => ({
      ...entry,
      note: { ...note, id: `0b9a8c7d-6e5f-4a3b-9c2d-${index.toString(16).padStart(12, '0')}` },
    }));
    app.register(agentNotesEndpoint, {
      port: {
        list: () => Promise.resolve({ notes: many, counts, unreadable: [] }),
        read: () => Promise.resolve(entry),
      },
    });

    const body = (await app.inject(`/api/specs/${SPEC}/notes`)).json<{
      notes: AgentNoteEntry[];
    }>();
    expect(body.notes.map((each) => each.note.id)).toEqual(many.map((each) => each.note.id));
    await app.close();
  });

  it('records the owner’s changes with spec.manage, the actor from the request and a derived event id', async () => {
    const app = routeTestApp();
    registerRuntimeErrorHandler(app);
    let user = manager;
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
    });
    const changes: Parameters<NonNullable<AgentNotesPort['change']>>[0][] = [];
    app.register(agentNotesEndpoint, {
      port: {
        list: () => Promise.resolve({ notes: [], counts, unreadable: [] }),
        read: () => Promise.resolve(entry),
        change: (request) => {
          changes.push(request);
          const result: ChangeAgentNoteResult = {
            noteId: request.noteId,
            eventId: request.eventId,
            kind: 'recorded',
            state: { ...entry.state, status: 'done', storedStatus: 'done' },
            postActions: [
              { action: 'commit-execution-state', status: 'skipped', reason: 'auto-commit-on' },
            ],
          };

          return Promise.resolve(result);
        },
      },
    });
    const requestId = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
    const post = (action: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/notes/${note.id}/${action}`,
        payload: { requestId, ...payload },
      });

    const resolved = await post('resolve', {
      resolution: 'task-created',
      reason: 'Task api covers it.',
      taskId: 'api',
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toMatchObject({ kind: 'recorded', state: { status: 'done' } });
    expect((await post('retarget', { targetTaskId: null })).statusCode).toBe(200);
    expect(changes).toEqual([
      {
        specId: SPEC,
        noteId: note.id,
        eventId: ownerNoteEventId(note.id, requestId),
        change: {
          kind: 'resolve',
          resolution: 'task-created',
          reason: 'Task api covers it.',
          taskId: 'api',
        },
        actor: { class: 'human', details: { actorId: 'user:manager', trust: 'authenticated' } },
      },
      expect.objectContaining({ change: { kind: 'retarget', targetTaskId: null } }),
    ]);
    // The same request id for another note is another change.
    expect(ownerNoteEventId('1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e', requestId)).not.toBe(
      ownerNoteEventId(note.id, requestId),
    );
    // A change needs its reason (reopen).
    expect((await post('reopen', {})).statusCode).toBe(400);

    user = viewer;
    expect((await post('reject', { reason: 'No.' })).statusCode).toBe(403);
    expect(changes).toHaveLength(2);
    await app.close();
  });

  it('changes several notes at once and answers for each of them', async () => {
    const app = Fastify({ ajv, schemaController });
    registerSharedContracts(app);
    registerRuntimeErrorHandler(app);
    let user = manager;
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
    });
    const requests: Parameters<NonNullable<AgentNotesPort['changeMany']>>[0][] = [];
    const result: ChangeAgentNotesResult = {
      operationId: '1c0b9d8e-7f6a-8b5c-8d3e-2f1a0b9c8d7e',
      notes: [
        {
          noteId: note.id,
          kind: 'recorded',
          eventId: '00000000-0000-4000-8000-000000000001',
          state: {
            ...entry.state,
            plan: {
              by: 'plan',
              tasks: [{ taskId: 'api', taskTitle: 'API', progress: 'draft' }],
            },
          },
        },
        {
          noteId: '1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e',
          kind: 'refused',
          code: 'WORKFLOW_NOTE_CHANGED',
          message: 'It changed.',
        },
      ],
    };
    app.register(agentNotesEndpoint, {
      port: {
        list: () => Promise.resolve({ notes: [], counts, unreadable: [] }),
        read: () => Promise.resolve(entry),
        changeMany: (request) => {
          requests.push(request);

          return Promise.resolve(result);
        },
      },
    });
    const body = {
      requestId: '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a',
      notes: result.notes.map(({ noteId }) => ({ noteId, revision: noteId })),
      change: { kind: 'plan', taskIds: ['api'] },
    };
    const post = (payload: object) =>
      app.inject({ method: 'POST', url: `/api/specs/${SPEC}/notes/changes`, payload });

    const answer = await post(body);
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual(result);
    expect(requests).toEqual([
      {
        specId: SPEC,
        body,
        actor: { class: 'human', details: { actorId: 'user:manager', trust: 'authenticated' } },
      },
    ]);
    // Only the four direct changes, and at least one note.
    expect((await post({ ...body, notes: [] })).statusCode).toBe(400);
    expect((await post({ ...body, change: { kind: 'reopen', reason: 'Again.' } })).statusCode).toBe(
      400,
    );

    user = viewer;
    expect((await post(body)).statusCode).toBe(403);
    expect(requests).toHaveLength(1);
    await app.close();
  });

  it('adds the owner’s decision request, escalates and decides notes, and filters decision requests (#328 S2)', async () => {
    // The Runtime's validation: closed schemas refuse unknown fields instead of dropping them.
    const app = Fastify({ ajv, schemaController });
    registerSharedContracts(app);
    registerRuntimeErrorHandler(app);
    let user = manager;
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: user }, policy),
    });
    const lists: unknown[] = [];
    const added: Parameters<NonNullable<AgentNotesPort['add']>>[0][] = [];
    const changes: Parameters<NonNullable<AgentNotesPort['change']>>[0][] = [];
    app.register(agentNotesEndpoint, {
      port: {
        list: (_specId, filter) => {
          lists.push(filter);

          return Promise.resolve({ notes: [], counts, unreadable: [] });
        },
        read: () => Promise.resolve(entry),
        add: (request) => {
          added.push(request);

          return Promise.resolve({ noteId: request.noteId, kind: 'recorded', note: entry });
        },
        change: (request) => {
          changes.push(request);

          return Promise.resolve({
            noteId: request.noteId,
            eventId: request.eventId,
            kind: 'recorded',
            state: entry.state,
          });
        },
      },
    });
    const requestId = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
    const owner = { class: 'human', details: { actorId: 'user:manager', trust: 'authenticated' } };

    const created = await app.inject({
      method: 'POST',
      url: `/api/specs/${SPEC}/notes`,
      payload: { requestId, kind: 'issue', title: 'Export', body: 'In scope?', decision: {} },
    });
    expect(created.statusCode).toBe(200);
    expect(added).toEqual([
      {
        specId: SPEC,
        noteId: ownerNoteId(SPEC, requestId),
        input: { kind: 'issue', title: 'Export', body: 'In scope?', decision: {}, refs: [] },
        actor: owner,
      },
    ]);
    // The owner recommends no checkpoint: the closed schema refuses one.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/specs/${SPEC}/notes`,
          payload: {
            requestId,
            kind: 'issue',
            title: 'Export',
            body: 'In scope?',
            decision: { recommendedReturn: 'breakdown' },
          },
        })
      ).statusCode,
    ).toBe(400);

    const post = (action: string, payload: object) =>
      app.inject({
        method: 'POST',
        url: `/api/specs/${SPEC}/notes/${note.id}/${action}`,
        payload: { requestId, ...payload },
      });
    expect(
      (await post('escalate', { reason: 'Scope change.', recommendedReturn: 'breakdown' }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await post('decide', {
          instruction: 'Add a Task.',
          route: { kind: 'return', step: 'breakdown' },
        })
      ).statusCode,
    ).toBe(200);
    expect(changes.map((change) => change.change)).toEqual([
      { kind: 'escalate', reason: 'Scope change.', recommendedReturn: 'breakdown' },
      { kind: 'decide', instruction: 'Add a Task.', route: { kind: 'return', step: 'breakdown' } },
    ]);
    expect((await post('decide', { instruction: 'x', route: { kind: 'later' } })).statusCode).toBe(
      400,
    );

    await app.inject(`/api/specs/${SPEC}/notes?decision=awaiting-owner`);
    expect(lists).toEqual([{ decision: 'awaiting-owner' }]);

    user = viewer;
    expect(
      (await post('decide', { instruction: 'x', route: { kind: 'in-place' } })).statusCode,
    ).toBe(403);
    expect(changes).toHaveLength(2);
    await app.close();
  });
});
