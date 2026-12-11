import { describe, expect, it, vi } from 'vitest';

import type { AgentTaskScope, SpecFlowEngine } from '../../../application';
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

function engineWith(scope: AgentTaskScope | undefined) {
  const agentTaskScope = vi.fn(() => Promise.resolve(scope));

  return { engine: { agentTaskScope } as unknown as SpecFlowEngine, agentTaskScope };
}

const readOnly: AgentTaskScope = { specId: 'S1', taskId: 'T1', editable: false };
const taskMd = { id: 'task', path: 'task.md' };
const review = { id: 'review', path: 'review.md' };

describe("a Task attempt's write of the Task's scope (task.md)", () => {
  it('is refused when the step does not declare taskScope: edit, for a save and a batch save', async () => {
    const { engine } = engineWith(readOnly);
    for (const documents of [[taskMd], [review, taskMd]]) {
      const refusal = await assertTaskScopeWritable(engine, task, plan(documents), owned).catch(
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(DocumentError);
      expect(refusal).toMatchObject({
        code: 'DOCUMENT_PROTECTED',
        details: { reason: 'protected', cause: 'task-scope-read-only' },
      });
      expect((refusal as DocumentError).message).toMatch(/read-only in this step/);
    }
  });

  it('is judged by the resolved document, not by the id the request named', async () => {
    const { engine } = engineWith(readOnly);
    await expect(
      assertTaskScopeWritable(engine, task, plan([{ id: 'other', path: 'TASK.md' }]), owned),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
    await expect(
      assertTaskScopeWritable(engine, task, plan([], ['task']), owned),
    ).rejects.toMatchObject({ details: { cause: 'task-scope-read-only' } });
  });

  it('is admitted when the step declares taskScope: edit', async () => {
    const { engine } = engineWith({ ...readOnly, editable: true });
    await expect(assertTaskScopeWritable(engine, task, plan([taskMd]), owned)).resolves.toBe(
      undefined,
    );
  });

  it("admits the attempt's other documents and new documents without asking", async () => {
    const { engine, agentTaskScope } = engineWith(readOnly);
    await assertTaskScopeWritable(engine, task, plan([review]), owned);
    await assertTaskScopeWritable(engine, task, plan([{ id: 'note', path: 'note.md' }]), owned);
    expect(agentTaskScope).not.toHaveBeenCalled();
  });

  it("leaves the owner's writes and the Specification's documents alone", async () => {
    const { engine, agentTaskScope } = engineWith(readOnly);
    await assertTaskScopeWritable(engine, task, plan([taskMd]), undefined);
    await assertTaskScopeWritable(
      engine,
      { kind: 'specification', specId: 'S1' },
      plan([{ id: 'overview', path: 'overview.md' }], [], undefined),
      owned,
    );
    expect(agentTaskScope).not.toHaveBeenCalled();
  });

  it("admits a write that is not the Task's own attempt's: a producing step's draft, an ad hoc Turn, another Task", async () => {
    // A Specification attempt (a `produces: tasks` step writing its draft) and an ad hoc Turn have
    // no Task subject: the port answers nothing.
    await expect(
      assertTaskScopeWritable(engineWith(undefined).engine, task, plan([taskMd]), owned),
    ).resolves.toBe(undefined);
    await expect(
      assertTaskScopeWritable(
        engineWith({ ...readOnly, taskId: 'T2' }).engine,
        task,
        plan([taskMd]),
        owned,
      ),
    ).resolves.toBe(undefined);
    // No workflow composed: no agent attempt exists.
    await expect(
      assertTaskScopeWritable({} as SpecFlowEngine, task, plan([taskMd]), owned),
    ).resolves.toBe(undefined);
  });
});
