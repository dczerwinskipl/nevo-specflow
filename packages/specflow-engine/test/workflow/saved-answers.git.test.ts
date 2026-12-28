// Integration (real project, real Git, real agent attempts): the owner's answers to agents' results
// while another agent has the checkout (ADR 0049). They are saved outside the checkout, so the working
// agent's commit takes nothing of them; each is applied after its Turn with a commit of its own, also
// after the Engine was opened again, and no agent is admitted before them.
import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { expect, it } from 'vitest';

import {
  abandonSpecification,
  admitWorkspaceExecution,
  applySavedAnswers,
  confirmAgentResult,
  inspectActions,
  openAgentAttempts,
  openSpecFlowEngine,
  openWorkflow,
  rejectAgentResult,
  type WorkflowSubject,
} from '../../src/testing';
import { withProjectControlLock } from '../../src/project/control-lock';
import {
  encodeBatchPaths,
  type DocumentBatchRecord,
} from '../../src/specs/documents/changes/journal';
import {
  publishDocumentBatch,
  removeDocumentBatch,
  writeBatchPaths,
} from '../../src/specs/documents/queue/batch-store';
import { runQueueOnce } from '../../src/specs/documents/queue/worker';
import {
  ONE_STEP,
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  commitsSince,
  dirty,
  engine,
  filesOf,
  newSpecification,
  owner,
  ownerStep,
  put,
  root,
  subjectOf,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { isolatedQueue } from '../support/document-queue';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-saved-answers-');

const RESULT = { step: 'write', attempt: 1 } as const;

const finished = async (title: string) => {
  const spec = await newSpecification(title, ONE_STEP);
  const attempt = await agentAttempt(spec, {
    ...RESULT,
    archetype: 'spec-writer',
    work: () => Promise.resolve(),
  });
  expect(await attempt.finalize(attempt.agent)).toMatchObject({ kind: 'awaiting-confirmation' });

  return spec;
};

const positionOf = async (spec: Pick<Spec, 'subject'> | { readonly subject: WorkflowSubject }) =>
  (await inspectActions(await openWorkflow(engine), spec.subject)).position;

/** From now on the owner confirms the transition of `workflow` that has `marker`. */
async function confirmedByOwner(workflow: string, marker: string): Promise<void> {
  const path = join('.nevo', 'definitions', 'workflow', `${workflow}.yaml`);
  const definition = `${git(root, 'show', `HEAD:${path.replaceAll('\\', '/')}`).trimEnd()}\n`;
  expect(definition.split(marker)).toHaveLength(2);
  await put(path, definition.replace(marker, `${marker}        confirmation: owner\n`));
  git(root, 'add', '-A');
  commitStaged(root, 'confirm the result');
}

it('applies the answers of two Specifications after the working agent’s Turn, one of them refused', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(ONE_STEP, '        to: { terminal: completed }\n');

  const [first, second] = [await finished('First'), await finished('Second')];
  const busy = await newSpecification('Busy', ONE_STEP);
  const head = git(root, 'rev-parse', 'HEAD');
  const agent = await openAgentAttempts(engine);
  const given = (spec: Spec) => ({
    ...RESULT,
    subject: spec.subject,
    actor: owner,
    requestId: randomUUID(),
  });

  const working = await agentAttempt(busy, {
    ...RESULT,
    archetype: 'spec-writer',
    work: async () => {
      const before = dirty();
      const shown = await positionOf(first);
      const confirmsDigest = shown.kind === 'awaiting-confirmation' ? shown.confirmsDigest : '';
      expect(await confirmAgentResult(agent, { ...given(first), confirmsDigest })).toMatchObject({
        answer: { state: 'saved', decision: 'confirm', waitsFor: 'agent-turn' },
      });
      expect(
        await rejectAgentResult(agent, { ...given(second), feedback: 'Say it shorter.' }),
      ).toMatchObject({ answer: { state: 'saved', decision: 'reject', waitsFor: 'agent-turn' } });
      expect(dirty()).toEqual(before);
      await put('src/app.ts', 'export const app = 2;\n');
    },
  });
  await working.finalize(working.agent);
  const [own, ...others] = attemptCommits(working.attemptId);
  expect(others).toEqual([]);
  expect(filesOf(own!)).toContain('src/app.ts');
  for (const { directory } of [first, second]) {
    expect(filesOf(own!).filter((path) => path.startsWith(`${directory}/`))).toEqual([]);
  }

  // The owner ends the first Specification before its answer is applied.
  await abandonSpecification(await openWorkflow(engine), {
    specId: first.specId,
    reason: 'Not needed.',
    actor: owner,
  });

  // Another process: everything is read from the disk again.
  const reopened = await openSpecFlowEngine({ cwd: root });
  const { workspaceId } = reopened.workspace;
  const target = { workspaceId, specId: busy.specId };
  const intent = () => ({
    operationId: randomUUID(),
    ownerId: 'session-next',
    binding: 'a'.repeat(64),
  });
  const refused = await admitWorkspaceExecution(reopened, intent(), target).catch(
    (error: unknown) => error,
  );
  expect(refused).toMatchObject({ code: 'WORKFLOW_ANSWER_SAVED' });

  const merge = join(root, '.git', 'MERGE_HEAD');
  await writeFile(merge, `${head}\n`);
  const waiting = await applySavedAnswers(await openAgentAttempts(reopened));
  expect(waiting.answers.map(({ outcome }) => outcome)).toEqual([
    { kind: 'waits', waitsFor: 'git-operation' },
    { kind: 'waits', waitsFor: 'git-operation' },
  ]);
  await rm(merge);

  const applied = await applySavedAnswers(await openAgentAttempts(reopened));
  expect(applied.answers).toMatchObject([
    { subject: first.subject, outcome: { kind: 'needs-review' } },
    {
      subject: second.subject,
      outcome: { kind: 'applied', postActions: [{ status: 'completed' }] },
    },
  ]);
  expect(await positionOf(second)).toMatchObject({ kind: 'ready' });
  expect(subjectOf('HEAD')).toContain('reject the result of');
  expect(filesOf('HEAD').every((path) => path.startsWith(`${second.directory}/`))).toBe(true);
  // The agent's commit and the one of the applied answer; the end of the first is not committed here.
  expect(commitsSince(head)).toEqual([git(root, 'rev-parse', 'HEAD'), own]);
  expect(dirty().every((path) => path.startsWith(`${first.directory}/`))).toBe(true);
  await admitWorkspaceExecution(reopened, intent(), target);
}, 600_000);

it('applies the second answer once a document commit in its way ended', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(
    'task-standard',
    '        to: { step: review }\n        continuation: auto\n',
  );
  const spec = await newSpecification('Two Tasks');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, {
    tasks: ['a', 'b'].map((id) => ({ id, title: id, type: 'implementation' })),
  });
  await ownerStep(spec, { result: 'pass' });
  const tasks = ['a', 'b'].map(
    (taskId) => ({ kind: 'task', specId: spec.specId, taskId }) as const,
  );
  for (const subject of tasks) {
    const attempt = await agentAttempt(spec, {
      step: 'implement',
      archetype: 'implementer',
      subject,
      work: () => Promise.resolve(),
    });
    expect(await attempt.finalize(attempt.agent)).toMatchObject({ kind: 'awaiting-confirmation' });
  }

  const agent = await openAgentAttempts(engine);
  const working = await agentAttempt(await newSpecification('Busy', ONE_STEP), {
    ...RESULT,
    archetype: 'spec-writer',
    work: async () => {
      for (const subject of tasks) {
        const saved = await rejectAgentResult(agent, {
          subject,
          step: 'implement',
          attempt: 1,
          actor: owner,
          requestId: randomUUID(),
          feedback: 'Say it shorter.',
        });
        expect(saved).toMatchObject({ answer: { state: 'saved' } });
      }
    },
  });
  await working.finalize(working.agent);

  // The change of the first answer is committed automatically; a commit of the queue that also holds the
  // second Task's run runs beside it for a moment.
  await autoCommitDocuments(true);
  let committed: Promise<unknown> | undefined;
  const { context } = engine;
  const commitInTheWay = async () => {
    const began = Promise.withResolvers<void>();
    const beforeCommit = async (batch: DocumentBatchRecord) => {
      const batchId = randomUUID();
      const path = `${spec.directory}/.execution/tasks/b.yaml`;
      const state = { sha256: 'a'.repeat(64), bytes: 1 };
      const encoded = encodeBatchPaths([{ path, pre: null, post: state }]);
      const { sha256, bytes, pathCount } = encoded;
      const paths = { sha256, bytes, pathCount };
      await withProjectControlLock(context, async () => {
        await writeBatchPaths(context, batchId, encoded);
        await publishDocumentBatch(context, {
          ...batch,
          operationId: batchId,
          memberIds: [batchId],
          paths,
        });
      });
      began.resolve();
      await delay(1_000);
      await withProjectControlLock(context, () => removeDocumentBatch(context, batchId));
    };

    committed = runQueueOnce(engine, isolatedQueue({ hooks: { beforeCommit } }), undefined, {
      flush: true,
    });
    await Promise.race([began.promise, committed]);
  };

  const { workflow } = agent;
  const beside: typeof agent = {
    ...agent,
    workflow: {
      ...workflow,
      postActions: {
        ...workflow.postActions!,
        async afterOwnerChange(change) {
          const done = await workflow.postActions!.afterOwnerChange!(change);
          await (committed === undefined ? commitInTheWay() : undefined);

          return done;
        },
      },
    },
  };
  const { answers } = await applySavedAnswers(beside);
  expect(answers).toMatchObject(
    tasks.map((subject) => ({ subject, outcome: { kind: 'applied' } })),
  );
  expect(await committed).toMatchObject({ status: 'committed' });
  await runQueueOnce(engine, isolatedQueue(), undefined, { flush: true });
  for (const subject of tasks) {
    expect(await positionOf({ subject })).toMatchObject({ kind: 'ready' });
  }

  expect(dirty()).toEqual([]);
}, 600_000);
