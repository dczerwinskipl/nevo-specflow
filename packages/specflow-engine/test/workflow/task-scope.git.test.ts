// Integration (real project, real Git, real agent attempts): a Task's scope is its main document
// `task.md`. A Task attempt's save of it goes through the Engine's Task document write, which
// resolves the attempt from the Turn's execution (its intent, the attempt journal, the pinned step)
// and refuses it unless the step declares `taskScope: edit`. Its other writes stay admitted, and a
// `produces: tasks` step still writes its own drafts' task.md.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { sha256Hex } from '../../src/hash';
import {
  applyTaskDocumentChange,
  createTask,
  finishStep,
  openWorkflow,
  startSpecificationExecution,
} from '../../src/testing';
import {
  agentAttempt,
  autoCommitDocuments,
  engine,
  newSpecification,
  owner,
  ownerStep,
  root,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';
import { withWorkflowGate, workflowGate } from '../../src/definitions/testing-gates';
import {
  SEED_BREAKDOWN_WORKFLOW,
  shippedSeedDefinitionFiles,
} from '../../src/workflow/operations/operations.test-support';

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
      // Accepting its initial content is a change of the scope as well: refused the same way.
      await expect(
        applyTaskDocumentChange(
          engine,
          spec.specId,
          'a',
          randomUUID(),
          { action: 'accept-initial', documentId: 'task', expectedRevision: sha256Hex(before) },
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

/**
 * The Breakdown's drafts gate as the Engine ships it (#361), back in the project (the fixture removes
 * it for the cases that finish with a Task list), committed.
 */
async function gateTheBreakdown(): Promise<void> {
  const definition = join(root, '.nevo', 'definitions', SEED_BREAKDOWN_WORKFLOW);
  const seed = (await shippedSeedDefinitionFiles())[SEED_BREAKDOWN_WORKFLOW] ?? '';
  const text = await readFile(definition, 'utf8');
  expect(text).not.toContain('id: draft-scopes');
  await writeFile(
    definition,
    withWorkflowGate(text, 'breakdown', workflowGate(seed, 'draft-scopes')),
  );
  expect(await readFile(definition, 'utf8')).toContain('scope: drafts');
  git(root, 'add', '.nevo/definitions');
  commitStaged(root, 'breakdown drafts gate');
}

/** What a refused finish must leave as it was: HEAD, the worktree status and the Specification's files. */
async function checkoutState(spec: Spec) {
  const run = join(root, spec.directory, '.execution', 'specification.yaml');

  return {
    head: git(root, 'rev-parse', 'HEAD'),
    status: git(root, 'status', '--porcelain', '--untracked-files=all'),
    run: await readFile(run, 'utf8'),
    tasks: existsSync(join(root, spec.directory, 'tasks')),
  };
}

it("refuses the owner's breakdown finish whose new drafts have only their generated task.md, writing nothing", async () => {
  await gateTheBreakdown();
  await autoCommitDocuments(false);
  const spec = await newSpecification('Gated breakdown');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  const workflow = await openWorkflow(engine);
  const started = await startSpecificationExecution(workflow, {
    specId: spec.specId,
    archetype: spec.archetype,
    actor: owner,
  });
  expect(started).toMatchObject({ context: { step: { id: 'breakdown' } } });
  const before = await checkoutState(spec);

  await expect(
    finishStep(workflow, {
      subject: spec.subject,
      step: 'breakdown',
      attempt: 1,
      input: { tasks: [{ id: 'api', title: 'API', type: 'implementation' }] },
      actor: owner,
    }),
  ).rejects.toMatchObject({
    code: 'WORKFLOW_GATE_UNSATISFIED',
    gates: [{ drafts: [{ taskId: 'api', documentId: 'task', reason: 'content-baseline' }] }],
  });
  // No Task folder, no run change, no commit, nothing new in the worktree.
  expect(await checkoutState(spec)).toEqual(before);
  expect(before.tasks).toBe(false);
}, 600_000);

it("lets the planner accept its draft's initial content, and refuses its proposal for a draft only the list creates", async () => {
  await gateTheBreakdown();
  await autoCommitDocuments(false);
  const spec = await newSpecification('Accepted scope');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  const taskMd = join(root, spec.directory, 'tasks', 'api', 'task.md');
  let generated = '';
  await expect(
    agentAttempt(spec, {
      step: 'breakdown',
      archetype: 'task-planner',
      input: {
        tasks: [
          { id: 'api', title: 'API', type: 'implementation' },
          { id: 'cli', title: 'CLI', type: 'implementation' },
        ],
      },
      work: async (owned) => {
        await createTask(await openWorkflow(engine, { ownedExecution: owned.ownedExecution }), {
          specId: spec.specId,
          taskId: 'api',
          title: 'API',
          type: 'implementation',
          actor: owned.turn.actor,
          agentAttempt: { attemptId: owned.turn.attemptId },
        });
        generated = await readFile(taskMd, 'utf8');
        // The generated task.md is enough for `api`: the planner accepts it as it is.
        await applyTaskDocumentChange(
          engine,
          spec.specId,
          'api',
          randomUUID(),
          { action: 'accept-initial', documentId: 'task', expectedRevision: sha256Hex(generated) },
          owned,
        );
      },
    }),
  ).rejects.toMatchObject({
    code: 'WORKFLOW_GATE_UNSATISFIED',
    gates: [{ drafts: [{ taskId: 'cli', documentId: 'task', reason: 'content-baseline' }] }],
  });

  // `api` was accepted: its bytes are unchanged, its registry no longer records a baseline.
  expect(await readFile(taskMd, 'utf8')).toBe(generated);
  const manifest = await readFile(join(root, spec.directory, 'tasks', 'api', 'task.yaml'), 'utf8');
  expect(manifest).not.toContain('baselineRevision');
  // The refused proposal created nothing: no `cli` folder.
  expect(existsSync(join(root, spec.directory, 'tasks', 'cli'))).toBe(false);
}, 600_000);
