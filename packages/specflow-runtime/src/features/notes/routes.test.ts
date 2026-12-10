import { createAuthorization } from '@nevo/authorization';
import { AGENT_NOTES_LIST_MAX, type AgentNote } from '@nevo/specflow-contracts/documents';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import { WorkflowError } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { routeTestApp } from '../../../test/support/route-app';
import { createRequestAuthorization } from '../auth/authorization/request-authorization';
import { registerRuntimeErrorHandler } from '../../server/error-handler';
import { agentNotesEndpoint } from './routes';

const SPEC = 'spec-1';
const viewer = { kind: 'user' as const, id: 'viewer' };
const stranger = { kind: 'user' as const, id: 'stranger' };
const policy = createAuthorization({
  resources: [SpecCapabilities],
  roles: { viewer: [SpecCapabilities.capabilities.View] },
  assignments: [{ subject: viewer, role: 'viewer', scope: { specId: SPEC } }],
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

          return Promise.resolve([note]);
        },
        read: (_specId, noteId) =>
          noteId === note.id
            ? Promise.resolve(note)
            : Promise.reject(new WorkflowError('WORKFLOW_SUBJECT_NOT_FOUND', 'No such note.')),
      },
    });

    const list = await app.inject(`/api/specs/${SPEC}/notes?targetTaskId=api`);
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.json()).toEqual({ notes: [note], total: 1 });
    expect(calls).toEqual([[SPEC, { targetTaskId: 'api' }]]);
    expect((await app.inject(`/api/specs/${SPEC}/notes/${note.id}`)).json()).toEqual({ note });
    expect(
      (await app.inject(`/api/specs/${SPEC}/notes/1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e`))
        .statusCode,
    ).toBe(404);

    user = stranger;
    expect((await app.inject(`/api/specs/${SPEC}/notes`)).statusCode).toBe(403);
    await app.close();
  });

  it('returns at most AGENT_NOTES_LIST_MAX notes and counts every one in total', async () => {
    const app = routeTestApp();
    registerRuntimeErrorHandler(app);
    app.decorateRequest('authz', {
      getter: () => createRequestAuthorization({ mode: 'subject', subject: viewer }, policy),
    });
    const many = Array.from({ length: AGENT_NOTES_LIST_MAX + 1 }, (_, index) => ({
      ...note,
      id: `0b9a8c7d-6e5f-4a3b-9c2d-${index.toString(16).padStart(12, '0')}`,
    }));
    app.register(agentNotesEndpoint, {
      port: { list: () => Promise.resolve(many), read: () => Promise.resolve(note) },
    });

    const body = (await app.inject(`/api/specs/${SPEC}/notes`)).json<{
      notes: AgentNote[];
      total: number;
    }>();
    expect(body.total).toBe(AGENT_NOTES_LIST_MAX + 1);
    expect(body.notes.map((entry) => entry.id)).toEqual(
      many.slice(0, AGENT_NOTES_LIST_MAX).map((entry) => entry.id),
    );
    await app.close();
  });
});
