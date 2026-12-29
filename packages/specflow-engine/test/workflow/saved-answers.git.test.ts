// Integration (real project, real Git, real agent attempts): the owner's answers to agents' results
// while another agent has the checkout (ADR 0049). They are saved outside the checkout, so the working
// agent's commit takes nothing of them; each is applied after its Turn with a commit of its own, also
// after the Engine was opened again, and no agent is admitted before them.
import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { expect, it, vi } from 'vitest';

import {
  abandonSpecification,
  admitWorkspaceExecution,
  applyTaskDocumentChange,
  applySavedAnswers,
  commitCheckoutFiles,
  confirmAgentResult,
  createTask,
  inspectActions,
  openAgentAttempts,
  openSpecFlowEngine,
  openWorkflow,
  readCheckoutGitState,
  rejectAgentResult,
  withdrawSavedAnswer,
  type WorkflowSubject,
} from '../../src/testing';
import { withProjectControlLock } from '../../src/project/control-lock';
import { sha256Hex } from '../../src/hash';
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
import { readTaskDocuments } from '../../src/specs/documents/task-document-reader';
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
  toBreakdownReview,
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

/** The owner gives an answer while an agent works on another Specification of the checkout. */
async function whileAgentWorks(answer: (agent: Agent) => Promise<unknown>): Promise<Agent> {
  const agent = await openAgentAttempts(engine);
  const busy = await newSpecification(`Busy ${randomUUID().slice(0, 8)}`, ONE_STEP);
  const working = await agentAttempt(busy, {
    ...RESULT,
    archetype: 'spec-writer',
    work: async () => {
      expect(await answer(agent)).toMatchObject({ answer: { state: 'saved' } });
    },
  });
  await working.finalize(working.agent);

  return agent;
}

type Agent = Awaited<ReturnType<typeof openAgentAttempts>>;

const rejection = (subject: WorkflowSubject, step: string = RESULT.step) => ({
  step,
  attempt: 1,
  subject,
  actor: owner,
  requestId: randomUUID(),
  feedback: 'Say it shorter.',
});

/** What the owner sees of the checkout, read as after a restart. */
const gitStateOf = async ({ specId }: Pick<Spec, 'specId'>) => {
  const state = await readCheckoutGitState(engine, await openAgentAttempts(engine), specId);
  if (state.git !== 'on') {
    throw new Error('Git is off.');
  }

  return state;
};

/** The owner's commit of `paths` (all files when absent) with the button of the Repository. */
async function commitOf(spec: Pick<Spec, 'specId'>, paths?: readonly string[]) {
  const { files, revision } = await gitStateOf(spec);

  return commitCheckoutFiles(engine, await openAgentAttempts(engine), {
    specId: spec.specId,
    operationId: randomUUID(),
    paths: paths ?? files.map(({ path }) => path),
    revision,
    message: 'What was left out',
    principal: 'local:owner',
  });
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

it('gives an answer back when the commit of a document of its Task failed', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Failed commit');
  await toBreakdownReview(spec);
  const REVIEW = { subject: spec.subject, step: 'breakdown-review', attempt: 1 } as const;
  const review = await agentAttempt(spec, {
    step: REVIEW.step,
    archetype: 'reviewer',
    input: { result: 'pass', feedback: 'Ready.' },
    work: () => Promise.resolve(),
  });
  expect(await review.finalize(review.agent)).toMatchObject({ kind: 'awaiting-confirmation' });

  const agent = await openAgentAttempts(engine);
  const working = await agentAttempt(await newSpecification('Busy', ONE_STEP), {
    ...RESULT,
    archetype: 'spec-writer',
    work: async () => {
      const shown = await positionOf(spec);
      const saved = await confirmAgentResult(agent, {
        ...REVIEW,
        actor: owner,
        requestId: randomUUID(),
        confirmsDigest: shown.kind === 'awaiting-confirmation' ? shown.confirmsDigest : '',
      });
      expect(saved).toMatchObject({ answer: { state: 'saved' } });
    },
  });
  await working.finalize(working.agent);

  // The owner changes a drafted Task and takes it back, so Confirm still approves what they saw. The
  // checkout is on no branch when Git has to commit the second change.
  await autoCommitDocuments(true);
  const { documents } = await readTaskDocuments(engine, spec.specId, 'api');
  const { id: documentId, path, file } = documents[0]!;
  const text = await readFile(join(root, spec.directory, 'tasks', 'api', path), 'utf8');
  const save = async (content: string, expectedRevision: string) => {
    await applyTaskDocumentChange(engine, spec.specId, 'api', randomUUID(), {
      action: 'save',
      documentId,
      content,
      expectedRevision,
    });
  };

  const queue = () => runQueueOnce(engine, isolatedQueue(), undefined, { flush: true });
  const changed = `${text}\nWith tests.\n`;
  await save(changed, file!.revision);
  await queue();
  await save(text, sha256Hex(changed));
  const branch = git(root, 'branch', '--show-current');
  git(root, 'checkout', '--detach');
  await queue();
  git(root, 'checkout', branch);

  const reason = {
    code: 'WORKFLOW_TASK_BUSY',
    message: expect.stringContaining('"api" could not be committed') as string,
  };
  expect((await applySavedAnswers(agent)).answers).toMatchObject([
    { subject: spec.subject, outcome: { kind: 'needs-review', reason } },
  ]);
  expect(await positionOf(spec)).toMatchObject({ answer: { state: 'needs-review', reason } });
}, 600_000);

it('leaves the commit of an applied answer to the owner once Git refused it again', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(ONE_STEP, '        to: { terminal: completed }\n');
  const spec = await finished('Refused commit');
  const agent = await openAgentAttempts(engine);
  const working = await agentAttempt(await newSpecification('Busy', ONE_STEP), {
    ...RESULT,
    archetype: 'spec-writer',
    work: async () => {
      const saved = await rejectAgentResult(agent, {
        ...RESULT,
        subject: spec.subject,
        actor: owner,
        requestId: randomUUID(),
        feedback: 'Say it shorter.',
      });
      expect(saved).toMatchObject({ answer: { state: 'saved' } });
    },
  });
  await working.finalize(working.agent);
  const gitState = async () =>
    readCheckoutGitState(engine, await openAgentAttempts(engine), spec.specId);
  const refused = [{ outcome: { kind: 'applied', postActions: [{ status: 'failed' }] } }];

  // Another Git program holds the repository.
  const lock = join(root, '.git', 'index.lock');
  await writeFile(lock, '');
  expect((await applySavedAnswers(agent)).answers).toMatchObject(refused);
  // It may pass by itself: nobody is asked for anything yet.
  expect(await gitState()).toHaveProperty('waits', {});
  expect(await gitState()).not.toHaveProperty('uncommittedDecisions');

  // The Runtime was started again meanwhile.
  const reopened = await openAgentAttempts(await openSpecFlowEngine({ cwd: root }));
  expect((await applySavedAnswers(reopened)).answers).toMatchObject(refused);
  expect(await gitState()).toMatchObject({
    uncommittedDecisions: [{ ...RESULT, decision: 'reject', code: 'COMMIT_BLOCKED' }],
    waits: { runWithAgent: 'uncommitted-files' },
  });

  // The owner's own commit does not help while the lock is there.
  await expect(commitOf(spec)).rejects.toMatchObject({ code: 'COMMIT_BLOCKED' });

  // The owner commits in a terminal: it ends at once, and nothing is left to try.
  await rm(lock);
  git(root, 'add', '-A');
  commitStaged(root, 'by hand');
  const head = git(root, 'rev-parse', 'HEAD');
  expect(await gitState()).toHaveProperty('files', []);
  expect(await gitState()).not.toHaveProperty('uncommittedDecisions');
  await applySavedAnswers(reopened);
  expect((await applySavedAnswers(reopened)).answers).toEqual([]);
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
}, 600_000);

it('gives an answer back on a branch that has its Specification but not its Task', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(
    'task-standard',
    '        to: { step: review }\n        continuation: auto\n',
  );
  const spec = await newSpecification('Two branches');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  const branch = git(root, 'branch', '--show-current');
  git(root, 'branch', 'without-tasks');
  await ownerStep(spec, {
    tasks: ['a', 'b'].map((id) => ({ id, title: id, type: 'implementation' })),
  });
  await ownerStep(spec, { result: 'pass' });
  const [a, b] = ['a', 'b'].map(
    (taskId) => ({ kind: 'task', specId: spec.specId, taskId }) as const,
  );
  for (const subject of [a!, b!]) {
    const attempt = await agentAttempt(spec, {
      step: 'implement',
      archetype: 'implementer',
      subject,
      work: () => Promise.resolve(),
    });
    expect(await attempt.finalize(attempt.agent)).toMatchObject({ kind: 'awaiting-confirmation' });
  }

  const [first, second] = [rejection(a!, 'implement'), rejection(b!, 'implement')];
  const agent = await whileAgentWorks(async () => {
    const answering = await openAgentAttempts(engine);
    await rejectAgentResult(answering, first);

    return rejectAgentResult(answering, second);
  });
  expect(dirty()).toEqual([]);
  const head = git(root, 'rev-parse', 'HEAD');

  git(root, 'checkout', 'without-tasks');
  // Also before it was tried: the workflow reads and has no such Task, so it was not applied.
  expect(await withdrawSavedAnswer(agent, first)).toMatchObject({
    answer: { decision: 'reject', feedback: first.feedback },
  });
  expect((await applySavedAnswers(agent)).answers).toMatchObject([
    {
      subject: b,
      outcome: { kind: 'needs-review', reason: { code: 'WORKFLOW_SUBJECT_NOT_FOUND' } },
    },
  ]);
  // Nothing holds the agents of this branch any more.
  await admitWorkspaceExecution(
    engine,
    { operationId: randomUUID(), ownerId: 'session-next', binding: 'a'.repeat(64) },
    { workspaceId: engine.workspace.workspaceId, specId: spec.specId },
  );
  expect(await withdrawSavedAnswer(agent, second)).toMatchObject({
    answer: { decision: 'reject', feedback: second.feedback },
  });

  git(root, 'checkout', branch);
  expect((await applySavedAnswers(agent)).answers).toEqual([]);
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  for (const subject of [a!, b!]) {
    expect(await positionOf({ subject })).toMatchObject({ kind: 'awaiting-confirmation' });
  }
}, 600_000);

it('applies an answer once, also when its branch is left before its commit was seen', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(ONE_STEP, '        to: { terminal: completed }\n');
  const branch = git(root, 'branch', '--show-current');
  git(root, 'branch', 'before');
  const [other, spec] = [await finished('Taken back'), await finished('Left branch')];
  const [takenBack, answer] = [rejection(other.subject), rejection(spec.subject)];
  const agent = await whileAgentWorks(async (answering) => {
    await rejectAgentResult(answering, takenBack);

    return rejectAgentResult(answering, answer);
  });

  // The Specification itself is not on this branch: nothing of it was applied here.
  git(root, 'checkout', 'before');
  expect(await withdrawSavedAnswer(agent, takenBack)).toMatchObject({
    answer: { decision: 'reject', feedback: takenBack.feedback },
  });
  git(root, 'checkout', branch);

  const lock = join(root, '.git', 'index.lock');
  await writeFile(lock, '');
  expect((await applySavedAnswers(agent)).answers).toMatchObject([
    { outcome: { kind: 'applied', uncommitted: { code: 'COMMIT_BLOCKED' } } },
  ]);
  await rm(lock);
  git(root, 'add', '-A');
  commitStaged(root, 'by hand');
  const head = git(root, 'rev-parse', 'HEAD');

  git(root, 'checkout', 'before');
  // Its run is not here, and still it is no answer that could be taken back.
  await expect(withdrawSavedAnswer(agent, answer)).rejects.toMatchObject({
    code: 'WORKFLOW_ATTEMPT_MISMATCH',
    decision: 'reject',
  });
  await applySavedAnswers(agent);

  git(root, 'checkout', branch);
  expect((await applySavedAnswers(agent)).answers).toEqual([]);
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect(await positionOf(spec)).toMatchObject({ kind: 'ready' });
  expect(dirty()).toEqual([]);
}, 600_000);

it('writes an applied answer once: undone in Git, it is not applied again', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(ONE_STEP, '        to: { terminal: completed }\n');
  const lock = join(root, '.git', 'index.lock');
  /** The Reject is applied, and Git refused its commit twice. */
  const refusedTwice = async (title: string) => {
    const spec = await finished(title);
    const waiting = git(root, 'rev-parse', 'HEAD');
    const agent = await whileAgentWorks((answering) =>
      rejectAgentResult(answering, rejection(spec.subject)),
    );
    await writeFile(lock, '');
    for (let run = 0; run < 2; run += 1) {
      expect((await applySavedAnswers(agent)).answers).toMatchObject([
        { outcome: { kind: 'applied', uncommitted: { code: 'COMMIT_BLOCKED' } } },
      ]);
    }

    await rm(lock);

    return { spec, agent, waiting };
  };

  const leftAlone = async ({ spec, agent }: Awaited<ReturnType<typeof refusedTwice>>) => {
    const head = git(root, 'rev-parse', 'HEAD');
    expect(await positionOf(spec)).toMatchObject({ kind: 'awaiting-confirmation' });
    expect((await applySavedAnswers(agent)).answers).toMatchObject([
      { subject: spec.subject, outcome: { kind: 'withdrawn' } },
    ]);
    expect((await applySavedAnswers(agent)).answers).toEqual([]);
    expect(await positionOf(spec)).toMatchObject({ kind: 'awaiting-confirmation' });
    expect(dirty()).toEqual([]);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  };

  const stashed = await refusedTwice('Stashed');
  git(root, 'stash', 'push', '--include-untracked');
  await leftAlone(stashed);
  // The decision is back as an uncommitted save of SpecFlow, which the owner commits like any other.
  git(root, 'stash', 'pop');
  expect(await positionOf(stashed.spec)).toMatchObject({ kind: 'ready' });
  expect((await applySavedAnswers(stashed.agent)).answers).toEqual([]);
  const { files } = await gitStateOf(stashed.spec);
  expect(files.map(({ path }) => path)).toEqual(dirty());
  expect(files.every(({ kind }) => kind === 'saved')).toBe(true);
  await commitOf(stashed.spec);
  expect(dirty()).toEqual([]);

  const switched = await refusedTwice('Switched');
  const branch = git(root, 'branch', '--show-current');
  git(root, 'add', '-A');
  commitStaged(root, 'by hand');
  git(root, 'checkout', '-b', 'still-waiting', switched.waiting);
  await leftAlone(switched);
  // The result waits here, and the owner can answer it.
  await rejectAgentResult(switched.agent, rejection(switched.spec.subject));
  expect(await positionOf(switched.spec)).toMatchObject({ kind: 'ready' });
  git(root, 'add', '-A');
  commitStaged(root, 'by hand here too');
  git(root, 'checkout', branch);
  expect(await positionOf(switched.spec)).toMatchObject({ kind: 'ready' });
}, 600_000);

it('tells the owner at once when the commit of an answer leaves files of it out', async () => {
  await autoCommitDocuments(false);
  const REVIEW = { step: 'breakdown-review', attempt: 1 } as const;
  const held = async (title: string) => {
    const spec = await newSpecification(title);
    await toBreakdownReview(spec);
    const review = await agentAttempt(spec, {
      step: REVIEW.step,
      archetype: 'reviewer',
      input: { result: 'pass', feedback: 'Ready.' },
      work: () => Promise.resolve(),
    });
    expect(await review.finalize(review.agent)).toMatchObject({ kind: 'awaiting-confirmation' });
    // A draft that Confirm approves too, and that the owner did not commit.
    await createTask(await openWorkflow(engine), {
      specId: spec.specId,
      taskId: 'docs',
      title: 'Docs',
      type: 'implementation',
      actor: owner,
    });
    const agent = await whileAgentWorks(async (answering) => {
      const shown = await positionOf(spec);

      return confirmAgentResult(answering, {
        ...REVIEW,
        subject: spec.subject,
        actor: owner,
        requestId: randomUUID(),
        confirmsDigest: shown.kind === 'awaiting-confirmation' ? shown.confirmsDigest : '',
      });
    });
    const head = git(root, 'rev-parse', 'HEAD');
    expect((await applySavedAnswers(agent)).answers).toMatchObject([
      {
        outcome: {
          kind: 'applied',
          postActions: [{ status: 'completed', held: { inseparable: expect.any(Array) as [] } }],
          uncommitted: { code: 'COMMIT_HELD' },
        },
      },
    ]);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(await gitStateOf(spec)).toMatchObject({
      uncommittedDecisions: [{ ...REVIEW, decision: 'confirm', code: 'COMMIT_HELD' }],
      waits: { runWithAgent: 'uncommitted-files' },
    });

    return { spec, agent };
  };

  const ended = async ({ spec, agent }: Awaited<ReturnType<typeof held>>) => {
    expect(await gitStateOf(spec)).not.toHaveProperty('uncommittedDecisions');
    const head = git(root, 'rev-parse', 'HEAD');
    await applySavedAnswers(agent);
    expect((await applySavedAnswers(agent)).answers).toEqual([]);
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(dirty()).toEqual([]);
  };

  // The button takes what the commit left out.
  const button = await held('Held, then the button');
  await commitOf(button.spec);
  await ended(button);

  const terminal = await held('Held, then a terminal');
  git(root, 'add', '-A');
  commitStaged(root, 'by hand');
  await ended(terminal);
}, 600_000);

it('tells the owner when Git keeps refusing the automatic commit of an answer', async () => {
  await autoCommitDocuments(false);
  await confirmedByOwner(ONE_STEP, '        to: { terminal: completed }\n');
  const spec = await finished('Refused automatic commit');
  await autoCommitDocuments(true);
  const agent = await whileAgentWorks((answering) =>
    rejectAgentResult(answering, rejection(spec.subject)),
  );
  await runQueueOnce(engine, isolatedQueue(), undefined, { flush: true });
  const applied = (code: string) => [{ outcome: { kind: 'applied', uncommitted: { code } } }];

  expect((await applySavedAnswers(agent)).answers).toMatchObject(applied('COMMIT_QUEUED'));
  expect(await gitStateOf(spec)).not.toHaveProperty('uncommittedDecisions');
  const lock = join(root, '.git', 'index.lock');
  await writeFile(lock, '');

  // The queue tries it on its own schedule.
  const refusals = async () =>
    Math.max(
      0,
      ...((await agent.boundary.facts(engine.workspace.workspaceId))?.paths ?? []).flatMap(
        ({ engine: writes = [] }) => writes.map((write) => write.refusals ?? 0),
      ),
    );
  await vi.waitUntil(
    async () => {
      await runQueueOnce(engine, isolatedQueue(), undefined, { flush: true });

      return (await refusals()) > 1;
    },
    { timeout: 30_000, interval: 500 },
  );
  expect((await applySavedAnswers(agent)).answers).toMatchObject(applied('COMMIT_BLOCKED'));
  const told = await gitStateOf(spec);
  expect(told).toMatchObject({
    uncommittedDecisions: [{ ...RESULT, decision: 'reject', code: 'COMMIT_BLOCKED' }],
    waits: { commit: 'document-save-pending' },
  });
  // The queue makes the commit, so no agent is told to wait for the owner's.
  expect(told.waits).not.toHaveProperty('runWithAgent');

  await rm(lock);
  await vi.waitUntil(
    async () => {
      await runQueueOnce(engine, isolatedQueue(), undefined, { flush: true });

      return dirty().length === 0;
    },
    { timeout: 30_000, interval: 500 },
  );
  expect(await gitStateOf(spec)).not.toHaveProperty('uncommittedDecisions');
  await applySavedAnswers(agent);
  expect((await applySavedAnswers(agent)).answers).toEqual([]);
}, 600_000);
