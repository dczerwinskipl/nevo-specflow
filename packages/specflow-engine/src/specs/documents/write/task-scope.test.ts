import { describe, expect, it, vi } from 'vitest';

import type { AgentTaskScopeWrite, SpecFlowEngine } from '../../../application';
import { DocumentError } from '../../document-rules/errors';
import type { DocumentChangePlan } from '../changes/plan/model';
import { assertTaskScopeWritable } from './task-scope';

const task = { kind: 'task', specId: 'S1', taskId: 'T1' } as const;
const owned = { operationId: 'turn-1' };

/** A plan of the Task T1 that writes `documents` (and removes `removed`). */
function plan(
  documents: readonly { id: string; path: string }[],
  removed: readonly string[] = [],
  taskId: string | undefined = 'T1',
): DocumentChangePlan {
  return {
    version: 1,
    action: 'save',
    specId: 'S1',
    slug: 's1',
    ...(taskId !== undefined ? { taskId } : {}),
    directory: 'specs/active/s1/tasks/T1',
    paths: [],
    documents: documents.map((document) => ({ ...document, sha256: 'a'.repeat(64), bytes: 1 })),
    removedDocumentIds: removed,
    folders: [],
    allocatedIds: [],
    templates: [],
  };
}

function engineWith(verdict: AgentTaskScopeWrite) {
  const agentTaskScopeWrite = vi.fn(() => Promise.resolve(verdict));

  return { engine: { agentTaskScopeWrite } as unknown as SpecFlowEngine, agentTaskScopeWrite };
}

const taskMd = { id: 'task', path: 'task.md' };
const review = { id: 'review', path: 'review.md' };

async function refusalOf(promise: Promise<void>): Promise<DocumentError> {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(DocumentError);

  return error as DocumentError;
}

describe("an agent execution's write of a Task's scope (task.md)", () => {
  it('asks the workflow about the written Task and refuses a read-only scope, for a save and a batch save', async () => {
    const { engine, agentTaskScopeWrite } = engineWith({ kind: 'read-only' });
    for (const documents of [[taskMd], [review, taskMd]]) {
      const refusal = await refusalOf(
        assertTaskScopeWritable(engine, task, plan(documents), owned),
      );
      expect(refusal).toMatchObject({
        code: 'DOCUMENT_PROTECTED',
        details: { reason: 'protected', cause: 'task-scope-read-only' },
      });
      expect(refusal.message).toMatch(/read-only in this step/);
    }

    expect(agentTaskScopeWrite).toHaveBeenCalledWith('turn-1', task);
  });

  it('is judged by the resolved document, not by the id the request named', async () => {
    const { engine } = engineWith({ kind: 'read-only' });
    await expect(
      assertTaskScopeWritable(engine, task, plan([{ id: 'other', path: 'TASK.md' }]), owned),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
    await expect(
      assertTaskScopeWritable(engine, task, plan([], ['task']), owned),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
  });

  it("refuses another Task's scope and a Task that is not a draft of the step", async () => {
    const other = await refusalOf(
      assertTaskScopeWritable(
        engineWith({ kind: 'other-task', ownTaskId: 'T2' }).engine,
        task,
        plan([taskMd]),
        owned,
      ),
    );
    expect(other).toMatchObject({
      code: 'DOCUMENT_PROTECTED',
      details: { cause: 'task-scope-not-own' },
    });
    expect(other.message).toMatch(/works on Task T2; the scope \(task\.md\) of Task T1/);

    const notDraft = await refusalOf(
      assertTaskScopeWritable(
        engineWith({ kind: 'not-a-draft' }).engine,
        task,
        plan([taskMd]),
        owned,
      ),
    );
    expect(notDraft).toMatchObject({ details: { cause: 'task-scope-not-own' } });
    expect(notDraft.message).toMatch(/not a draft of this attempt's step/);
  });

  it('fails closed when the attempt or its step cannot be resolved', async () => {
    const refusal = await refusalOf(
      assertTaskScopeWritable(
        engineWith({ kind: 'unresolved' }).engine,
        task,
        plan([taskMd]),
        owned,
      ),
    );
    expect(refusal).toMatchObject({
      code: 'DOCUMENT_PROTECTED',
      details: { cause: 'task-scope-unresolved' },
    });
  });

  it('admits what the workflow allows and a Turn without an attempt', async () => {
    for (const kind of ['allowed', 'not-an-attempt'] as const) {
      await expect(
        assertTaskScopeWritable(engineWith({ kind }).engine, task, plan([taskMd]), owned),
      ).resolves.toBe(undefined);
    }
  });

  it("admits other documents, the owner's writes and the Specification's documents without asking", async () => {
    const { engine, agentTaskScopeWrite } = engineWith({ kind: 'read-only' });
    await assertTaskScopeWritable(engine, task, plan([review]), owned);
    await assertTaskScopeWritable(engine, task, plan([{ id: 'note', path: 'note.md' }]), owned);
    await assertTaskScopeWritable(engine, task, plan([taskMd]), undefined);
    await assertTaskScopeWritable(
      engine,
      { kind: 'specification', specId: 'S1' },
      plan([{ id: 'overview', path: 'overview.md' }], [], undefined),
      owned,
    );
    expect(agentTaskScopeWrite).not.toHaveBeenCalled();
  });

  it('fails closed without the workflow port for an agent write, and admits the owner', async () => {
    const unchecked = {} as SpecFlowEngine;
    const refusal = await refusalOf(
      assertTaskScopeWritable(unchecked, task, plan([taskMd]), owned),
    );
    expect(refusal).toMatchObject({
      code: 'DOCUMENT_PROTECTED',
      details: { reason: 'protected', cause: 'task-scope-unresolved' },
    });
    expect(refusal.message).toMatch(/cannot check the scope rule/);

    await expect(assertTaskScopeWritable(unchecked, task, plan([taskMd]), undefined)).resolves.toBe(
      undefined,
    );
    await expect(assertTaskScopeWritable(unchecked, task, plan([review]), owned)).resolves.toBe(
      undefined,
    );
  });
});
