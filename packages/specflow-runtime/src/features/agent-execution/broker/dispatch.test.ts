import { Type } from 'typebox';
import { describe, expect, it, vi } from 'vitest';

import { TASK_CONTEXT_KINDS } from '@nevo/specflow-contracts/documents';
import { DocumentError, deriveAgentScope, type OwnedExecution } from '@nevo/specflow-engine';

import { createCapabilityRegistry, type CapabilityBinding } from '../capability/registry';
import { createBrokerDispatcher, type BrokerDocuments, type BrokerWorkflow } from './dispatch';
import { PLAN_FINISH_REFUSED } from '../../sessions';
import { brokerOperationId } from './operation-id';
import { schemaProblems } from './request-errors';

const commit = { state: 'not-applicable' } as const;

function fixture() {
  const registry = createCapabilityRegistry();
  const save = vi.fn(
    (specId: string, documentId: string, input: { operationId: string }, owned: OwnedExecution) => {
      void specId;
      void owned;

      return Promise.resolve({
        operationId: input.operationId,
        document: { id: documentId, path: 'notes.md', revision: 'r2' },
        commit,
      });
    },
  );
  const workspaceOf = vi.fn((specId: string) =>
    Promise.resolve(specId === 'S1' ? '/work/one' : specId === 'S2' ? '/work/two' : undefined),
  );
  const documents: BrokerDocuments = {
    workspaceOf,
    create: vi.fn(() => Promise.reject(new Error('unused'))),
    save,
    operate: vi.fn(() => Promise.reject(new Error('unused'))),
  };
  const dispatcher = createBrokerDispatcher({ registry, documents });
  const turn = (invocationId: string, specId: string, sessionId = 'session-' + invocationId) => {
    const binding: CapabilityBinding = {
      invocationId,
      sessionId,
      turnId: 'turn-' + invocationId,
      specId,
      workspace: specId === 'S1' ? '/work/one' : '/work/two',
      scope: deriveAgentScope({ kind: 'ad-hoc', specId }),
      actor: { class: 'agent', details: { provider: 'claude', model: 'm1', sessionId } },
    };
    const handle = registry.mint(binding);
    handle.activate();

    return handle;
  };

  const request = (capability: string, operation: object, extra: object = {}) =>
    JSON.stringify({ protocol: 1, capability, requestId: 'request-0001', operation, ...extra });
  const saveOf = (specId = 'S1') => ({
    name: 'documents.save',
    specId,
    documentId: 'notes',
    content: 'text',
    expectedRevision: 'r1',
  });

  return { registry, documents, workspaceOf, save, dispatcher, turn, request, saveOf };
}

const NOTE_ID = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const noteState = {
  status: 'done' as const,
  storedStatus: 'done' as const,
  target: {},
  revision: NOTE_ID,
  changedAt: '2026-12-10T09:00:00.000Z',
};

describe('agent broker dispatch', () => {
  it('routes an explicit authoring declaration through the same owned execution and rejects cross-specification declarations', async () => {
    const f = fixture();
    const capability = f.turn('inv-authoring', 'S1');
    const operate = vi.fn<BrokerDocuments['operate']>().mockImplementation((_spec, input) =>
      Promise.resolve({
        operationId: input.operationId,
        revision: 'tree',
        documents: [],
        removedDocumentIds: [],
        folders: [],
        commit,
      }),
    );
    f.documents.operate = operate;
    const operation = {
      name: 'documents.authoring',
      specId: 'S1',
      documentId: 'notes',
      state: 'ready',
      expectedRevision: 'content',
      expectedAuthoringRevision: 'a'.repeat(64),
    };
    const result = await f.dispatcher.handle(f.request(capability.value, operation));
    expect(result).toMatchObject({ ok: true, value: { operation: 'documents.authoring' } });
    expect(operate).toHaveBeenCalledWith(
      'S1',
      expect.objectContaining({
        action: 'authoring',
        state: 'ready',
        expectedAuthoringRevision: 'a'.repeat(64),
      }),
      expect.objectContaining({ operationId: 'inv-authoring' }),
    );
    const refused = await f.dispatcher.handle(
      f.request(capability.value, { ...operation, specId: 'S2' }),
    );
    expect(refused).toMatchObject({ ok: false, error: { code: 'AGENT_SCOPE_REFUSED' } });
  });

  it('runs an in-scope write as the Turn’s owned execution with a derived operation id', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    const response = await f.dispatcher.handle(f.request(a.value, f.saveOf()));
    expect(response).toMatchObject({ ok: true, value: { operation: 'documents.save' } });
    const [specId, documentId, input, owned] = f.save.mock.calls[0]!;
    expect([specId, documentId]).toEqual(['S1', 'notes']);
    expect(input.operationId).toBe(brokerOperationId('inv-a', 'request-0001'));
    // The actor comes from the binding: the Turn's provider, model and Session.
    expect(owned).toEqual({
      operationId: 'inv-a',
      actor: {
        class: 'agent',
        details: { provider: 'claude', model: 'm1', sessionId: 'session-inv-a' },
      },
    });
  });

  it('answers the Turn’s scope', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    expect(await f.dispatcher.handle(f.request(a.value, { name: 'scope.describe' }))).toEqual({
      ok: true,
      value: {
        operation: 'scope.describe',
        scope: {
          kind: 'ad-hoc',
          specId: 'S1',
          operations: [
            'scope.describe',
            'documents.create',
            'documents.save',
            'documents.classify',
            'documents.accept-initial',
            'documents.authoring',
            'tasks.create',
            'notes.add',
            'notes.resolve',
            'notes.reject',
            'notes.reopen',
            'notes.retarget',
            'notes.escalate',
          ],
        },
      },
    });
  });

  it("refuses a Task attempt's save of task.md unless its step lets it change the scope, and tells it in its scope", async () => {
    const f = fixture();
    const taskTurn = (invocationId: string, taskScopeEditable: boolean) => {
      const handle = f.registry.mint({
        invocationId,
        sessionId: 'session-' + invocationId,
        turnId: 'turn-' + invocationId,
        specId: 'S1',
        workspace: '/work/one',
        scope: deriveAgentScope({
          kind: 'attempt',
          specId: 'S1',
          taskId: 'T1',
          attemptId: '00000000-0000-4000-8000-000000000003',
          step: 'implement',
          attempt: 1,
          producesTasks: false,
          taskScopeEditable,
        }),
        actor: {
          class: 'agent',
          details: { provider: 'claude', model: 'm1', sessionId: 'session-' + invocationId },
        },
      });
      handle.activate();

      return handle;
    };

    const saveTask = { ...f.saveOf(), taskId: 'T1', documentId: 'task' };

    const readOnly = taskTurn('inv-read', false);
    expect(
      await f.dispatcher.handle(f.request(readOnly.value, { name: 'scope.describe' })),
    ).toMatchObject({ ok: true, value: { scope: { taskId: 'T1', taskScope: 'read-only' } } });
    expect(await f.dispatcher.handle(f.request(readOnly.value, saveTask))).toMatchObject({
      ok: false,
      error: {
        code: 'AGENT_SCOPE_REFUSED',
        details: { reason: 'task-scope-read-only', operation: 'documents.save' },
      },
    });
    const refusal = await f.dispatcher.handle(f.request(readOnly.value, saveTask));
    expect(refusal.ok === false && refusal.error.message).toMatch(
      /task\.md is the scope of Task T1 and is read-only/,
    );
    expect(f.save).not.toHaveBeenCalled();
    // Its other documents stay writable.
    expect(
      await f.dispatcher.handle(f.request(readOnly.value, { ...f.saveOf(), taskId: 'T1' })),
    ).toMatchObject({ ok: true });

    const editable = taskTurn('inv-edit', true);
    expect(
      await f.dispatcher.handle(f.request(editable.value, { name: 'scope.describe' })),
    ).toMatchObject({ ok: true, value: { scope: { taskScope: 'editable' } } });
    expect(await f.dispatcher.handle(f.request(editable.value, saveTask))).toMatchObject({
      ok: true,
    });
    expect(f.save.mock.calls.at(-1)!.slice(0, 2)).toEqual(['S1', 'task']);

    // The Engine's own refusal (it resolves the document itself) reaches the agent as it is.
    f.save.mockRejectedValueOnce(
      new DocumentError('DOCUMENT_PROTECTED', 'task.md is read-only in this step.', {
        reason: 'protected',
        cause: 'task-scope-read-only',
      }),
    );
    expect(await f.dispatcher.handle(f.request(editable.value, saveTask))).toMatchObject({
      ok: false,
      error: { code: 'DOCUMENT_PROTECTED', details: { cause: 'task-scope-read-only' } },
    });
  });

  it.each([
    ['missing', undefined, 'unknown'],
    ['unknown', 'nvcap_' + 'z'.repeat(43), 'unknown'],
  ])('refuses a %s capability', async (_label, capability, reason) => {
    const f = fixture();
    f.turn('inv-a', 'S1');
    const frame = JSON.stringify({
      protocol: 1,
      ...(capability !== undefined ? { capability } : {}),
      requestId: 'request-0001',
      operation: f.saveOf(),
    });
    expect(await f.dispatcher.handle(frame)).toMatchObject({
      ok: false,
      error: { code: 'AGENT_CAPABILITY_INVALID', details: { reason } },
    });
    expect(f.save).not.toHaveBeenCalled();
  });

  it('refuses a capability before its claim is dispatched and after its Turn ended', async () => {
    const f = fixture();
    const pending = f.registry.mint({
      invocationId: 'inv-p',
      sessionId: 's',
      turnId: 't',
      specId: 'S1',
      workspace: '/work/one',
      scope: deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' }),
      actor: { class: 'agent', details: { provider: 'claude', sessionId: 's' } },
    });
    expect(await f.dispatcher.handle(f.request(pending.value, f.saveOf()))).toMatchObject({
      error: { code: 'AGENT_CAPABILITY_INVALID', details: { reason: 'not-dispatched' } },
    });
    pending.activate();
    await pending.revoke();
    pending.activate();
    expect(await f.dispatcher.handle(f.request(pending.value, f.saveOf()))).toMatchObject({
      error: { code: 'AGENT_CAPABILITY_INVALID', details: { reason: 'ended' } },
    });
    expect(f.save).not.toHaveBeenCalled();
  });

  it('acts only as the invocation whose capability is presented, never as another', async () => {
    const f = fixture();
    f.turn('inv-a', 'S1');
    const b = f.turn('inv-b', 'S2');
    // B's capability cannot reach A's Specification.
    expect(await f.dispatcher.handle(f.request(b.value, f.saveOf('S1')))).toMatchObject({
      error: { code: 'AGENT_SCOPE_REFUSED', details: { reason: 'other-specification' } },
    });
    expect(await f.dispatcher.handle(f.request(b.value, f.saveOf('S2')))).toMatchObject({
      ok: true,
    });
    expect(f.save.mock.calls[0]![3].operationId).toBe('inv-b');
  });

  it.each([
    ['actor', { actor: { class: 'human' } }],
    ['ignoreClaims', { ignoreClaims: true }],
    ['claimId', { operation: { claimId: 'x' } }],
    ['ownedExecution', { operation: { ownedExecution: { operationId: 'x' } } }],
    ['operationId', { operation: { operationId: '00000000-0000-4000-8000-000000000000' } }],
    ['owner', { operation: { documents: [{ owner: 'me' }] } }],
  ])('refuses, not ignores, a body that names %s', async (field, extra) => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    const body = JSON.parse(f.request(a.value, f.saveOf())) as Record<string, unknown>;
    const merged = {
      ...body,
      ...extra,
      ...('operation' in extra
        ? { operation: { ...(body.operation as object), ...(extra.operation as object) } }
        : {}),
    };
    expect(await f.dispatcher.handle(JSON.stringify(merged))).toMatchObject({
      ok: false,
      error: { code: 'AGENT_REQUEST_REFUSED', details: { field } },
    });
    expect(f.save).not.toHaveBeenCalled();
  });

  it('derives another operation id for the same request id under another invocation', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1', 'session-1');
    const b = f.turn('inv-b', 'S1', 'session-2');
    await f.dispatcher.handle(f.request(a.value, f.saveOf()));
    await f.dispatcher.handle(f.request(b.value, f.saveOf()));
    const [first, second] = f.save.mock.calls.map((call) => call[2].operationId);
    expect(first).toBe(brokerOperationId('inv-a', 'request-0001'));
    expect(second).toBe(brokerOperationId('inv-b', 'request-0001'));
    expect(first).not.toBe(second);
    expect(f.save.mock.calls[1]![3].operationId).toBe('inv-b');
  });

  it('refuses a write whose Turn ended while the broker waited, before the Engine runs', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    let release!: (root: string) => void;
    f.workspaceOf.mockImplementationOnce(
      () => new Promise<string>((resolve) => (release = resolve)),
    );
    const pending = f.dispatcher.handle(f.request(a.value, f.saveOf()));
    await vi.waitFor(() => expect(f.workspaceOf).toHaveBeenCalled());
    let revoked = false;
    const revocation = a.revoke().then(() => (revoked = true));
    await Promise.resolve();
    // The call is still counted: the claim must not settle yet.
    expect(revoked).toBe(false);
    release('/work/one');
    expect(await pending).toMatchObject({
      ok: false,
      error: { code: 'AGENT_CAPABILITY_INVALID', details: { reason: 'ended' } },
    });
    await revocation;
    expect(f.save).not.toHaveBeenCalled();
  });

  it('lets a write already in the Engine finish before the revocation resolves', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    const order: string[] = [];
    let finish!: () => void;
    f.save.mockImplementationOnce(
      (_specId, documentId, input) =>
        new Promise((resolve) => {
          finish = () => {
            order.push('engine-done');
            resolve({
              operationId: input.operationId,
              document: { id: documentId, path: 'notes.md', revision: 'r2' },
              commit,
            });
          };
        }),
    );
    const pending = f.dispatcher.handle(f.request(a.value, f.saveOf()));
    await vi.waitFor(() => expect(f.save).toHaveBeenCalled());
    const revocation = a.revoke().then(() => order.push('revoked'));
    finish();
    expect(await pending).toMatchObject({ ok: true });
    await revocation;
    expect(order).toEqual(['engine-done', 'revoked']);
  });

  it("passes the Engine's foreign-author refusal to the agent with its remedy", async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    f.save.mockRejectedValueOnce(
      new DocumentError('DOCUMENT_COMMITS_PENDING', 'Ask the owner to commit them first.', {
        cause: 'foreign-uncommitted',
        paths: ['specs/active/one/notes.md'],
      }),
    );
    expect(await f.dispatcher.handle(f.request(a.value, f.saveOf()))).toEqual({
      ok: false,
      error: {
        code: 'DOCUMENT_COMMITS_PENDING',
        message: 'Ask the owner to commit them first.',
        details: { cause: 'foreign-uncommitted', paths: ['specs/active/one/notes.md'] },
      },
    });
  });

  it.each([
    [{ name: 'tasks.edit', specId: 'S1' }, 'operation-not-in-scope'],
    [{ name: 'tasks.remove', specId: 'S1' }, 'operation-not-in-scope'],
    [{ name: 'workflow.finish' }, 'operation-not-in-scope'],
  ])('refuses %o as out of scope with an actionable reason', async (operation, reason) => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    const response = await f.dispatcher.handle(f.request(a.value, operation));
    expect(response).toMatchObject({
      ok: false,
      error: { code: 'AGENT_SCOPE_REFUSED', details: { reason } },
    });
    expect(!response.ok && response.error.message).toMatch(/may run only: documents\.create/);
  });

  it('refuses a write once the Specification left the claimed workspace', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    f.workspaceOf.mockResolvedValueOnce('/elsewhere');
    expect(await f.dispatcher.handle(f.request(a.value, f.saveOf()))).toMatchObject({
      error: { code: 'AGENT_SCOPE_REFUSED', details: { reason: 'workspace-changed' } },
    });
    expect(f.save).not.toHaveBeenCalled();
  });

  it('refuses frames that are not requests of the protocol', async () => {
    const f = fixture();
    const a = f.turn('inv-a', 'S1');
    expect(await f.dispatcher.handle('{not json')).toMatchObject({
      error: { code: 'AGENT_REQUEST_INVALID' },
    });
    expect(
      await f.dispatcher.handle(f.request(a.value, { ...f.saveOf(), content: 42 })),
    ).toMatchObject({ error: { code: 'AGENT_REQUEST_INVALID' } });
  });

  describe('a later attempt of a step that produces Tasks', () => {
    const drafting = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      attemptId: '00000000-0000-4000-8000-000000000002',
      step: 'breakdown',
      attempt: 2,
      producesTasks: true,
      taskScopeEditable: false,
    });

    function attemptFixture(refuseDraft?: Error, scope = drafting, planning = false) {
      const registry = createCapabilityRegistry();
      const save = vi.fn((_spec: string, documentId: string, input: { operationId: string }) =>
        Promise.resolve({
          operationId: input.operationId,
          document: { id: documentId, path: 'task.md', revision: 'r2' },
          commit,
        }),
      );
      const operate = vi.fn<BrokerDocuments['operate']>().mockImplementation((_spec, input) =>
        Promise.resolve({
          operationId: input.operationId,
          revision: 'tree',
          documents: [],
          removedDocumentIds: [],
          folders: [],
          commit,
        }),
      );
      const documents: BrokerDocuments = {
        workspaceOf: () => Promise.resolve('/work/one'),
        create: vi.fn(() => Promise.reject(new Error('unused'))),
        save,
        operate,
      };
      const assertDraftTask = vi.fn(() =>
        refuseDraft ? Promise.reject(refuseDraft) : Promise.resolve(),
      );
      const removeTask = vi.fn((_binding: unknown, input: { taskId: string }) =>
        Promise.resolve({ taskId: input.taskId }),
      );
      const addNote = vi.fn((_binding: unknown, noteId: string) =>
        Promise.resolve({ noteId, kind: 'recorded' as const }),
      );
      const changeNote = vi.fn((_binding: unknown, eventId: string, noteId: string) =>
        Promise.resolve({ noteId, eventId, kind: 'recorded' as const, state: noteState }),
      );
      const propose = vi.fn(() => Promise.reject(new Error('unused')));
      const proposeTaskChange = vi.fn((_binding: unknown, proposalId: string) =>
        Promise.resolve({ kind: 'recorded' as const, proposalId }),
      );
      const workflow: BrokerWorkflow = {
        proposeTaskChange,
        createTask: vi.fn(() => Promise.reject(new Error('unused'))),
        editTask: vi.fn(() => Promise.reject(new Error('unused'))),
        removeTask,
        assertDraftTask,
        propose,
        addNote,
        changeNote,
      };
      const dispatcher = createBrokerDispatcher({
        registry,
        documents,
        workflow,
        refusalOf: (error) =>
          error instanceof Error && error.name === 'WorkflowRefusal'
            ? { code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED', message: error.message }
            : undefined,
      });
      const handle = registry.mint({
        invocationId: 'inv-b',
        sessionId: 'session-b',
        turnId: 'turn-b',
        specId: 'S1',
        workspace: '/work/one',
        scope,
        actor: {
          class: 'agent',
          details: { provider: 'claude', model: 'm1', sessionId: 'session-b' },
        },
        ...(planning ? { planning: true as const } : {}),
      });
      handle.activate();
      const request = (operation: object) =>
        JSON.stringify({
          protocol: 1,
          capability: handle.value,
          requestId: 'request-0002',
          operation,
        });

      return {
        save,
        operate,
        assertDraftTask,
        removeTask,
        addNote,
        changeNote,
        propose,
        proposeTaskChange,
        dispatcher,
        request,
      };
    }

    const draftSave = {
      name: 'documents.save',
      specId: 'S1',
      taskId: 'api',
      documentId: 'task',
      content: 'reworked',
      expectedRevision: 'r1',
    };

    it("saves a draft Task's document once the Engine confirms it is the step's draft", async () => {
      const f = attemptFixture();
      expect(await f.dispatcher.handle(f.request(draftSave))).toMatchObject({ ok: true });
      expect(f.assertDraftTask).toHaveBeenCalledWith(expect.anything(), 'S1', 'api');
      expect(f.save.mock.calls[0]!.slice(0, 2)).toEqual(['S1', 'task']);
    });

    it("accepts a draft Task's initial task.md in that Task's registry once the Engine confirms the draft", async () => {
      const f = attemptFixture();
      const accepted = await f.dispatcher.handle(
        f.request({
          name: 'documents.accept-initial',
          specId: 'S1',
          taskId: 'api',
          documentId: 'task',
          expectedRevision: 'r1',
        }),
      );
      expect(accepted).toMatchObject({
        ok: true,
        value: { operation: 'documents.accept-initial' },
      });
      expect(f.assertDraftTask).toHaveBeenCalledWith(expect.anything(), 'S1', 'api');
      expect(f.operate).toHaveBeenCalledWith(
        'S1',
        expect.objectContaining({
          action: 'accept-initial',
          kind: 'document',
          documentId: 'task',
          expectedRevision: 'r1',
        }),
        expect.anything(),
        'api',
      );
    });

    it('refuses the document of a Task that is not a draft of the step, and writes nothing', async () => {
      const refusal = Object.assign(new Error('"api" is ready, so leave it as it is.'), {
        name: 'WorkflowRefusal',
      });
      const f = attemptFixture(refusal);
      expect(await f.dispatcher.handle(f.request(draftSave))).toMatchObject({
        ok: false,
        error: { code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED', message: /leave it as it is/ },
      });
      expect(f.save).not.toHaveBeenCalled();
    });

    it('refuses the finish of a Turn that only plans, and still runs its other writes', async () => {
      const f = attemptFixture(undefined, drafting, true);
      const finish = { name: 'workflow.finish', specId: 'S1', step: 'breakdown', stepAttempt: 2 };
      expect(await f.dispatcher.handle(f.request(finish))).toEqual({
        ok: false,
        error: {
          code: 'AGENT_SCOPE_REFUSED',
          message: PLAN_FINISH_REFUSED,
          details: { reason: 'plan-mode', operation: 'workflow.finish' },
        },
      });
      expect(f.propose).not.toHaveBeenCalled();
      // The owner approved the command that sent it.
      expect(await f.dispatcher.handle(f.request(draftSave))).toMatchObject({ ok: true });

      const working = attemptFixture();
      await working.dispatcher.handle(working.request(finish));
      expect(working.propose).toHaveBeenCalled();
    });

    it('removes a draft Task of the step', async () => {
      const f = attemptFixture();
      expect(
        await f.dispatcher.handle(
          f.request({ name: 'tasks.remove', specId: 'S1', taskId: 'api', expectedRevision: 'r1' }),
        ),
      ).toEqual({ ok: true, value: { operation: 'tasks.remove', result: { taskId: 'api' } } });
      expect(f.removeTask).toHaveBeenCalledWith(expect.anything(), {
        specId: 'S1',
        taskId: 'api',
        expectedRevision: 'r1',
      });
    });

    it("proposes a change of the attempt's own Task, and of no other (ADR 0026 D24)", async () => {
      const f = attemptFixture(
        undefined,
        deriveAgentScope({
          kind: 'attempt',
          specId: 'S1',
          taskId: 'api',
          attemptId: '00000000-0000-4000-8000-000000000002',
          step: 'implement',
          attempt: 2,
          producesTasks: false,
          taskScopeEditable: false,
        }),
      );
      const input = {
        taskId: 'api',
        content: '# API\n',
        expectedRevision: 'r1',
        reason: 'It names a removed table.',
      };
      const change = { name: 'tasks.propose-change', specId: 'S1', ...input };
      const proposalId = brokerOperationId('inv-b', 'request-0002');
      expect(await f.dispatcher.handle(f.request(change))).toEqual({
        ok: true,
        value: { operation: change.name, result: { kind: 'recorded', proposalId } },
      });
      expect(f.proposeTaskChange).toHaveBeenCalledWith(
        expect.objectContaining({ invocationId: 'inv-b' }),
        proposalId,
        input,
      );

      expect(await f.dispatcher.handle(f.request({ ...change, taskId: 'web' }))).toMatchObject({
        ok: false,
        error: { code: 'AGENT_SCOPE_REFUSED' },
      });
      expect(f.proposeTaskChange).toHaveBeenCalledTimes(1);
    });

    it("adds an agent note as the bound attempt's, with the request's derived id (ADR 0031)", async () => {
      const f = attemptFixture();
      const note = {
        name: 'notes.add',
        specId: 'S1',
        kind: 'issue',
        title: 'Login ignores the locale',
        body: 'Dates are formatted in en-US.',
        targetTaskId: 'api',
        refs: [{ path: 'src/login.ts', line: 3 }],
      };
      const noteId = brokerOperationId('inv-b', 'request-0002');
      expect(await f.dispatcher.handle(f.request(note))).toEqual({
        ok: true,
        value: { operation: 'notes.add', result: { noteId, kind: 'recorded' } },
      });
      const { name: _name, specId: _spec, ...input } = note;
      expect(f.addNote).toHaveBeenCalledWith(
        expect.objectContaining({ invocationId: 'inv-b' }),
        noteId,
        input,
      );
      // Its source is the broker's: a request naming the attempt or the Session is refused.
      expect(
        await f.dispatcher.handle(f.request({ ...note, source: { sessionId: 'forged' } })),
      ).toMatchObject({ ok: false, error: { code: 'AGENT_REQUEST_REFUSED' } });
    });

    it.each([
      [
        'notes.resolve',
        { resolution: 'task-created', reason: 'Drafted it.', taskId: 'api' },
        { kind: 'resolve', resolution: 'task-created', reason: 'Drafted it.', taskId: 'api' },
      ],
      ['notes.reject', { reason: 'Duplicate.' }, { kind: 'reject', reason: 'Duplicate.' }],
      ['notes.reopen', { reason: 'Not fixed.' }, { kind: 'reopen', reason: 'Not fixed.' }],
      ['notes.retarget', { targetTaskId: null }, { kind: 'retarget', targetTaskId: null }],
    ])(
      "changes a note's lifecycle (%s) with the request's derived id, whatever Task it names (ADR 0032)",
      async (name, input, change) => {
        const f = attemptFixture();
        const eventId = brokerOperationId('inv-b', 'request-0002');
        expect(
          await f.dispatcher.handle(f.request({ name, specId: 'S1', noteId: NOTE_ID, ...input })),
        ).toEqual({
          ok: true,
          value: {
            operation: name,
            result: { noteId: NOTE_ID, eventId, kind: 'recorded', state: noteState },
          },
        });
        expect(f.changeNote).toHaveBeenCalledWith(
          expect.objectContaining({ invocationId: 'inv-b' }),
          eventId,
          NOTE_ID,
          change,
        );
      },
    );

    it('refuses a note change naming its author or without its reason, before the Engine', async () => {
      const f = attemptFixture();
      const resolve = {
        name: 'notes.resolve',
        specId: 'S1',
        noteId: NOTE_ID,
        resolution: 'implemented',
        reason: 'Fixed.',
      };
      expect(
        await f.dispatcher.handle(f.request({ ...resolve, author: { kind: 'owner' } })),
      ).toMatchObject({ ok: false, error: { code: 'AGENT_REQUEST_INVALID' } });
      expect(await f.dispatcher.handle(f.request({ ...resolve, actor: {} }))).toMatchObject({
        ok: false,
        error: { code: 'AGENT_REQUEST_REFUSED' },
      });
      const { reason: _reason, ...withoutReason } = resolve;
      expect(await f.dispatcher.handle(f.request(withoutReason))).toMatchObject({
        ok: false,
        error: { code: 'AGENT_REQUEST_INVALID' },
      });
      expect(f.changeNote).not.toHaveBeenCalled();
    });

    // #468: `task` instead of `taskId` in a Task decision was answered with an innocent field.
    it.each<[string, object, string]>([
      [
        'an unknown key of a Task decision',
        {
          feedback: 'Not needed.',
          tasks: [],
          taskDecisions: [{ task: 'api', status: 'cancelled' }],
        },
        '/taskDecisions/0: missing "taskId"; /taskDecisions/0: unknown field "task"; allowed: taskId, status, reason',
      ],
      [
        'a wrong status',
        { taskDecisions: [{ taskId: 'api', status: 'done' }] },
        '/taskDecisions/0/status: must be one of "ready", "on-hold", "cancelled"',
      ],
      ['a wrapped list', { taskDecisions: { decisions: [] } }, '/taskDecisions: must be array'],
      ['a wrong type', { feedback: 42 }, '/feedback: must be string'],
    ])('names the real field of an invalid finish: %s', async (_case, input, problems) => {
      const f = attemptFixture();
      const response = await f.dispatcher.handle(
        f.request({
          name: 'workflow.finish',
          specId: 'S1',
          step: 'breakdown',
          stepAttempt: 2,
          ...input,
        }),
      );
      expect(response).toEqual({
        ok: false,
        error: {
          code: 'AGENT_REQUEST_INVALID',
          message: `The workflow.finish request is not valid: ${problems}.`,
        },
      });
    });

    // A union is judged by the member the request names, never by the others.
    it.each<[string, unknown, string]>([
      [
        'a misspelled field of a valid kind',
        [{ kind: 'specification-document', id: 'design', requird: true }],
        '/context/0: missing "required"; /context/0: unknown field "requird"; allowed: kind, id, required, note, artifact, section',
      ],
      [
        'a kind per entry',
        [
          { kind: 'path', path: 5, required: true },
          { kind: 'instructions', required: true },
        ],
        '/context/0/path: must be string; /context/1: missing "text"',
      ],
      [
        'an unknown kind',
        [{ kind: 's3cret', id: 'design', required: true }],
        '/context/0/kind: must be one of KINDS',
      ],
      ['no kind', [{ id: 's3cret', required: true }], '/context/0: missing "kind" (one of KINDS)'],
      ['no object', ['s3cret'], '/context/0: must be object'],
    ])('blames only the union member a request names: %s', async (_case, context, problems) => {
      const f = attemptFixture();
      const response = await f.dispatcher.handle(
        f.request({
          name: 'tasks.create',
          specId: 'S1',
          taskId: 'export',
          title: 'Export',
          type: 'implementation',
          context,
        }),
      );
      const kinds = TASK_CONTEXT_KINDS.map((kind) => JSON.stringify(kind)).join(', ');
      expect(response).toEqual({
        ok: false,
        error: {
          code: 'AGENT_REQUEST_INVALID',
          message: `The tasks.create request is not valid: ${problems.replace('KINDS', kinds)}.`,
        },
      });
    });

    it('bounds the problems and the field names it repeats, and names unknown fields of the operation', async () => {
      const f = attemptFixture();
      const long = 'x'.repeat(5_000);
      const response = await f.dispatcher.handle(
        f.request({
          name: 'workflow.finish',
          specId: 'S1',
          step: 'breakdown',
          stepAttempt: 2,
          [long]: 1,
          taskDecisions: Array.from({ length: 50 }, () => ({ taskId: 'api' })),
        }),
      );
      const message = response.ok ? '' : response.error.message;
      expect(message).toMatch(/; and \d+ more\.$/u);
      expect(message.length).toBeLessThan(1_000);
      expect(message).not.toContain(long);
    });

    it('escapes and bounds every part of a refusal that comes from the request', async () => {
      const f = attemptFixture();
      const hidden = 'a\u001b[31m\n\u202e"b';
      const messageOf = async (operation: object) => {
        const response = await f.dispatcher.handle(f.request(operation));

        return response.ok ? '' : response.error.message;
      };

      const unknownName = await messageOf({ name: hidden });
      expect(unknownName).toContain('may not run a\\u{1b}[31m\\u{a}\\u{202e}\\u{22}b;');
      const unknownField = await messageOf({
        name: 'workflow.finish',
        specId: 'S1',
        step: 'breakdown',
        stepAttempt: 2,
        [hidden]: 1,
      });
      expect(unknownField).toContain('unknown field "a\\u{1b}[31m\\u{a}\\u{202e}\\u{22}b"');
      for (const message of [unknownName, unknownField]) {
        expect(message).not.toMatch(/[\p{Cc}\p{Cf}]/u);
        expect(message.length).toBeLessThan(1_000);
      }
    });

    it('escapes and bounds the path of a problem', () => {
      const open = Type.Record(Type.String(), Type.Number());
      const [problem = ''] = schemaProblems(open, { [`\u202e${'x'.repeat(5_000)}`]: 'no' });

      expect(problem).toMatch(/^\/\\u\{202e\}x+…: must be number$/u);
      expect(problem.length).toBeLessThan(300);
    });

    it('refuses a finish that accepts the risk of a finding: only the owner does', async () => {
      const f = attemptFixture();
      const finish = (entry: object) =>
        f.dispatcher.handle(
          f.request({
            name: 'workflow.finish',
            specId: 'S1',
            step: 'breakdown',
            stepAttempt: 2,
            findings: [{ id: 'F1', addressed: 'Fixed.' }, entry],
          }),
        );

      expect(await finish({ id: 'F2', 'risk-accepted': 'It is fine.' })).toMatchObject({
        ok: false,
        error: { code: 'AGENT_SCOPE_REFUSED', details: { reason: 'owner-decision' } },
      });
      expect(f.propose).not.toHaveBeenCalled();

      await finish({ id: 'F2', disputed: 'The caller checks it.' });
      expect(f.propose).toHaveBeenCalledOnce();
    });

    it('takes a finish that settles several hundred findings', async () => {
      const f = attemptFixture();
      const findings = Array.from({ length: 300 }, (_, index) => ({
        id: `F${String(index + 1)}`,
        verified: 'Read the change.',
      }));
      await f.dispatcher.handle(
        f.request({
          name: 'workflow.finish',
          specId: 'S1',
          step: 'breakdown',
          stepAttempt: 2,
          findings,
        }),
      );

      expect(f.propose).toHaveBeenCalledOnce();
    });

    it('refuses notes.decide: only the owner decides, never through the broker (#328 S2)', async () => {
      const f = attemptFixture();
      const decide = {
        name: 'notes.decide',
        specId: 'S1',
        noteId: NOTE_ID,
        instruction: 'Add the export Task.',
        route: { kind: 'in-place' },
      };

      expect(await f.dispatcher.handle(f.request(decide))).toMatchObject({
        ok: false,
        error: { code: 'AGENT_SCOPE_REFUSED' },
      });
      expect(f.changeNote).not.toHaveBeenCalled();
    });
  });

  describe("an ad-hoc Turn of a Specification's Session (ADR 0031)", () => {
    function adHocFixture() {
      const registry = createCapabilityRegistry();
      const addNote = vi.fn((_binding: CapabilityBinding, noteId: string) =>
        Promise.resolve({
          noteId,
          kind: 'recorded' as const,
          commit: { state: 'pending' as const, reason: 'settling' },
        }),
      );
      const unused = vi.fn(() => Promise.reject(new Error('unused')));
      const dispatcher = createBrokerDispatcher({
        registry,
        documents: {
          workspaceOf: () => Promise.resolve('/work/one'),
          create: unused,
          save: unused,
          operate: unused,
        },
        workflow: {
          proposeTaskChange: unused,
          createTask: unused,
          editTask: unused,
          removeTask: unused,
          assertDraftTask: unused,
          propose: unused,
          addNote,
          changeNote: unused,
        },
      });
      const handle = registry.mint({
        invocationId: 'inv-chat',
        sessionId: 'session-chat',
        turnId: 'turn-chat',
        specId: 'S1',
        workspace: '/work/one',
        scope: deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' }),
        actor: {
          class: 'agent',
          details: { provider: 'claude', model: 'm1', sessionId: 'session-chat' },
        },
      });
      handle.activate();
      const request = (operation: object) =>
        JSON.stringify({
          protocol: 1,
          capability: handle.value,
          requestId: 'request-0003',
          operation,
        });

      return { addNote, dispatcher, request, unused };
    }

    const note = {
      name: 'notes.add',
      specId: 'S1',
      kind: 'idea',
      title: 'Share the refresh helper',
      body: 'Both clients repeat it.',
      targetTaskId: 'api',
    };

    it('adds a note as the Session’s, with the request’s derived id and the commit state', async () => {
      const f = adHocFixture();
      const noteId = brokerOperationId('inv-chat', 'request-0003');
      expect(await f.dispatcher.handle(f.request(note))).toEqual({
        ok: true,
        value: {
          operation: 'notes.add',
          result: { noteId, kind: 'recorded', commit: { state: 'pending', reason: 'settling' } },
        },
      });
      const { name: _name, specId: _spec, ...input } = note;
      expect(f.addNote).toHaveBeenCalledWith(
        expect.objectContaining({
          sessionId: 'session-chat',
          scope: expect.objectContaining({ kind: 'ad-hoc' }) as unknown,
        }),
        noteId,
        input,
      );
    });

    it('refuses to remove a Task, to finish a step and to add a Task to another Specification', async () => {
      const f = adHocFixture();
      const draft = { taskId: 'export', title: 'Export', type: 'implementation', document: '# E' };
      for (const operation of [
        { name: 'tasks.remove', specId: 'S1', taskId: 'api', expectedRevision: '0' },
        {
          name: 'workflow.finish',
          specId: 'S1',
          taskId: 'api',
          step: 'implement',
          stepAttempt: 1,
        },
        { name: 'tasks.create', specId: 'S2', ...draft },
      ]) {
        expect(await f.dispatcher.handle(f.request(operation)), operation.name).toMatchObject({
          ok: false,
          error: { code: 'AGENT_SCOPE_REFUSED' },
        });
      }

      expect(f.unused).not.toHaveBeenCalled();
    });

    it('refuses a forged source, and a note for another Specification, before the Engine', async () => {
      const f = adHocFixture();
      for (const forged of [
        { ...note, source: { kind: 'session', sessionId: 'forged' } },
        { ...note, sessionId: 'forged' },
        { ...note, attempt: 1 },
        { ...note, actor: { provider: 'forged' } },
      ]) {
        expect(await f.dispatcher.handle(f.request(forged))).toMatchObject({
          ok: false,
          error: { code: 'AGENT_REQUEST_REFUSED' },
        });
      }

      expect(await f.dispatcher.handle(f.request({ ...note, specId: 'S2' }))).toMatchObject({
        ok: false,
        error: { code: 'AGENT_SCOPE_REFUSED', details: { reason: 'other-specification' } },
      });
      expect(f.addNote).not.toHaveBeenCalled();
    });
  });
});
