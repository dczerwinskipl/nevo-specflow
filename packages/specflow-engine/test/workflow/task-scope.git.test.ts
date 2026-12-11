// Integration (real project, real Git, real agent attempts): a Task's scope is its main document
// `task.md`. A Task attempt's save of it goes through the Engine's Task document write, which
// resolves the attempt from the Turn's execution (its intent, the attempt journal, the pinned step)
// and refuses it unless the step declares `taskScope: edit`. Its other writes stay admitted, and a
// `produces: tasks` step still writes its own drafts' task.md.
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { sha256Hex } from '../../src/hash';
import { applyTaskDocumentChange, createTask, openWorkflow } from '../../src/testing';
import {
  agentAttempt,
  autoCommitDocuments,
  engine,
  newSpecification,
  ownerStep,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-task-scope-');

/** The owner's steps up to approved Tasks: the breakdown drafts Tasks `a` and `b`, the review passes. */
async function approvedTask(spec: Spec) {
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, {
    tasks: [
      { id: 'a', title: 'A', type: 'implementation' },
      { id: 'b', title: 'B', type: 'implementation' },
    ],
  });
  await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });

  return { kind: 'task', specId: spec.specId, taskId: 'a' } as const;
}

/** The Turn's save of a document of Task `taskId`, as the broker's `documents.save` does. */
async function saveTaskDocument(
  spec: Spec,
  taskId: string,
  documentId: string,
  path: string,
  content: string,
  owned: { readonly ownedExecution: { readonly operationId: string } },
) {
  const current = await readFile(join(root, spec.directory, 'tasks', taskId, path), 'utf8');

  return applyTaskDocumentChange(
    engine,
    spec.specId,
    taskId,
    randomUUID(),
    { action: 'save', documentId, content, expectedRevision: sha256Hex(current) },
    owned,
  );
}

it("refuses a Task attempt's save of its own task.md by default and of another Task's, and admits its other writes", async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Read-only scope');
  const subject = await approvedTask(spec);
  const taskMd = join(root, spec.directory, 'tasks', 'a', 'task.md');
  const before = await readFile(taskMd, 'utf8');

  await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    propose: false,
    work: async (owned) => {
      const refused = { code: 'DOCUMENT_PROTECTED', details: { cause: 'task-scope-read-only' } };
      await expect(
        saveTaskDocument(spec, 'a', 'task', 'task.md', '# Changed scope\n', owned),
      ).rejects.toMatchObject(refused);
      // A batch save that names it is refused whole.
      await expect(
        applyTaskDocumentChange(
          engine,
          spec.specId,
          'a',
          randomUUID(),
          {
            action: 'save-all',
            documents: [
              { documentId: 'task', content: '# Changed\n', expectedRevision: sha256Hex(before) },
            ],
          },
          owned,
        ),
      ).rejects.toMatchObject(refused);
      // Another Task's scope is never its to change, whatever its step declares.
      await expect(
        saveTaskDocument(spec, 'b', 'task', 'task.md', '# Changed B\n', owned),
      ).rejects.toMatchObject({
        code: 'DOCUMENT_PROTECTED',
        details: { cause: 'task-scope-not-own' },
      });

      // Results go to another document of the Task: a new one, then saved again.
      await applyTaskDocumentChange(
        engine,
        spec.specId,
        'a',
        randomUUID(),
        {
          action: 'create',
          documents: [{ path: 'findings.md', content: '# Findings\n', type: 'note' }],
          folders: [],
        },
        owned,
      );
      await saveTaskDocument(spec, 'a', 'note', 'findings.md', '# Findings\n\nMore.\n', owned);
    },
  });

  expect(await readFile(taskMd, 'utf8')).toBe(before);
}, 600_000);

it('admits the save of task.md when the step declares taskScope: edit', async () => {
  // The project's Task workflow lets its implement step change the scope (committed, so the
  // checkout stays clean for the agent's start).
  const definition = join(root, '.nevo', 'definitions', 'workflow', 'task-standard.yaml');
  const text = await readFile(definition, 'utf8');
  await writeFile(
    definition,
    text.replace(
      '    sessionGroup: implement\n',
      '    sessionGroup: implement\n    taskScope: edit\n',
    ),
  );
  expect(await readFile(definition, 'utf8')).toContain('taskScope: edit');
  git(root, 'add', '.nevo/definitions');
  commitStaged(root, 'task scope editable');
  await autoCommitDocuments(false);
  const spec = await newSpecification('Editable scope');
  const subject = await approvedTask(spec);

  await agentAttempt(spec, {
    subject,
    step: 'implement',
    archetype: 'implementer',
    propose: false,
    work: async (owned) => {
      await saveTaskDocument(spec, 'a', 'task', 'task.md', '# Sharper scope\n', owned);
    },
  });

  expect(await readFile(join(root, spec.directory, 'tasks', 'a', 'task.md'), 'utf8')).toBe(
    '# Sharper scope\n',
  );
}, 600_000);

it("keeps a producing step's write of its own draft's task.md", async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Draft scope');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await agentAttempt(spec, {
    step: 'breakdown',
    archetype: 'task-planner',
    propose: false,
    work: async (owned) => {
      await createTask(await openWorkflow(engine, { ownedExecution: owned.ownedExecution }), {
        specId: spec.specId,
        taskId: 'api',
        title: 'API',
        type: 'implementation',
        actor: owned.turn.actor,
        agentAttempt: { attemptId: owned.turn.attemptId },
      });
      await saveTaskDocument(spec, 'api', 'task', 'task.md', '# API scope\n', owned);
    },
  });

  expect(await readFile(join(root, spec.directory, 'tasks', 'api', 'task.md'), 'utf8')).toBe(
    '# API scope\n',
  );
}, 600_000);
