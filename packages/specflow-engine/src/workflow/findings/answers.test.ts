import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FindingEntry } from '@nevo/specflow-contracts/documents';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { inspectActions } from '../operations/actions';
import { answerFinding, type AnswerFindingInput } from '../operations/answer-finding';
import { decideFinding, listFindings } from '../operations/decide-finding';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import {
  agent,
  claude,
  memoryDependencies,
  owner,
  runToBreakdown,
  seedExecutionCatalogue,
  SPEC,
  specification,
  specificationWithTasks,
  startSpecification,
  task,
  TWO_TASKS,
  work,
} from '../operations/operations.test-support';
import { finishStep } from '../operations/finish';
import { returnToStep } from '../operations/return';
import { startTaskExecution } from '../operations/start';
import { setTaskStatus } from '../operations/task-status';
import { createFilesystemWorkflowStore } from '../state/filesystem-store';
import type { AttemptRecord, OwnerActor, WorkflowActor } from '../state/model';
import { foldFindings } from './fold';

/** The answers a person saves in the step they work on, before they finish it (ADR 0040). */

let catalogue: ExecutionCatalogue;
let dependencies: WorkflowDependencies;
const API = task('api');
const codex = agent('codex', 'session-r');
const colleague: OwnerActor = {
  class: 'human',
  details: { actorId: 'user:ann', trust: 'authenticated' },
};
const folders: string[] = [];

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const A: FindingEntry = { place: 'src/a.ts:12', severity: 'blocking', text: 'The check is gone.' };
const B: FindingEntry = { place: 'src/b.ts:3', severity: 'blocking', text: 'No test covers it.' };

/** The first review raised F1 and F2. */
beforeEach(async () => {
  dependencies = memoryDependencies(catalogue);
  await reviewed(dependencies);
});

afterEach(async () => {
  for (const folder of folders.splice(0)) {
    await rm(folder, { recursive: true, force: true });
  }
});

async function reviewed(on: WorkflowDependencies) {
  await specificationWithTasks(on);
  await work(on, API, { result: 'done' });
  await work(on, API, { result: 'fail', feedback: 'See the findings.', findings: [A, B] }, codex);
}

const start = (actor: WorkflowActor = owner, on = dependencies) =>
  startTaskExecution(on, { specId: SPEC, taskId: 'api', actor });
const fixed = (text?: string) =>
  ({ kind: 'addressed', ...(text !== undefined ? { text } : {}) }) as const;
const disputed = { kind: 'disputed', text: 'The contract test covers it.' } as const;
const answer = (
  finding: string,
  said: AnswerFindingInput['answer'],
  over: Partial<AnswerFindingInput> = {},
  on = dependencies,
) => answerFinding(on, { subject: API, finding, answer: said, actor: owner, ...over });
const findingsNow = async (on = dependencies) => (await listFindings(on, API)).findings;
const answersOf = async (finding: string, on = dependencies) =>
  (await findingsNow(on)).find(({ id }) => id === finding)!.answers;

describe('an answer saved before the step is finished', () => {
  it('counts at once with its author and time, and closes and ends nothing', async () => {
    await start();
    const saved = await answer('F1', fixed());
    await answer('F2', { kind: 'disputed', text: '  The contract test covers it. ' });

    expect(saved.finding).toMatchObject({ id: 'F1', state: 'open' });
    const [first, second] = await findingsNow();
    expect(first?.answers).toEqual([
      {
        kind: 'addressed',
        step: 'implement',
        attempt: 2,
        sequence: 3,
        actor: owner,
        at: expect.stringMatching(/^2026-11-05T10:/u) as unknown,
      },
    ]);
    expect(second?.answers).toMatchObject([disputed]);
    const projection = await inspectActions(dependencies, API);
    expect(projection.position).toMatchObject({ kind: 'active', attempt: { number: 2 } });
    expect(projection.findings?.open.map(({ answers }) => answers.length)).toEqual([1, 1]);
  });

  it('is replaced and removed by its author until the attempt ends', async () => {
    await start();
    await answer('F1', fixed('The check is back.'));
    await answer('F1', disputed);
    expect(await answersOf('F1')).toMatchObject([disputed]);
    expect(await answersOf('F1')).toHaveLength(1);

    await answer('F1', null);
    expect(await answersOf('F1')).toEqual([]);
    // The attempt is again as it started.
    const run = (await dependencies.store.read(SPEC)).runs[0]!.value.run;
    expect(run.attempts.at(-1)).not.toHaveProperty('hostData');
    await expect(answer('F1', null)).resolves.toMatchObject({ replayed: true });

    await answer('F1', fixed());
    const attempt = { step: 'implement', attempt: 2 };
    await returnToStep(dependencies, {
      subject: API,
      step: 'implement',
      feedback: 'Later.',
      actor: owner,
    });
    await expect(answer('F1', null, { attempt })).rejects.toMatchObject({
      code: 'WORKFLOW_ATTEMPT_MISMATCH',
      message: expect.stringContaining('has ended') as unknown,
    });
    await start();
    // Nothing of the new attempt to remove; the old answer is history.
    await expect(answer('F1', null)).resolves.toMatchObject({ replayed: true });
    expect(await answersOf('F1')).toMatchObject([{ kind: 'addressed', attempt: 2 }]);
  });

  it('is never changed by another person or an agent', async () => {
    await start();
    await answer('F1', fixed());
    await expect(answer('F1', null, { actor: colleague })).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
    await expect(answer('F1', null, { actor: claude as never })).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
    // Another person adds their own beside it.
    await answer('F1', disputed, { actor: colleague });
    expect(await answersOf('F1')).toMatchObject([
      { kind: 'addressed', actor: owner },
      { ...disputed, actor: colleague },
    ]);
    // Two named people of different clones are two people, though both are only trusted locally.
    const otherClone: OwnerActor = {
      class: 'human',
      details: { actorId: 'local:bob', trust: 'local' },
    };
    await expect(answer('F1', null, { actor: otherClone })).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    });
    // The command line and the app of one installation are the same person.
    await answer('F1', null, {
      actor: { class: 'human', details: { actorId: 'runtime:trusted-local', trust: 'local' } },
    });
    expect(await answersOf('F1')).toMatchObject([{ actor: colleague }]);
  });

  it('needs a started step of a person, an open finding of another step and a reason to dispute', async () => {
    await expect(answer('F1', fixed())).rejects.toMatchObject({
      code: 'WORKFLOW_POSITION_INVALID',
      message: expect.stringContaining('Start it first') as unknown,
    });
    await start();
    await expect(answer('F1', { kind: 'disputed', text: ' ' })).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });
    await expect(answer('F9', fixed())).rejects.toMatchObject({
      code: 'WORKFLOW_SUBJECT_NOT_FOUND',
    });
    await decideFinding(dependencies, {
      subject: API,
      finding: 'F2',
      state: 'risk-accepted',
      reason: 'Known.',
      actor: owner,
    });
    await expect(answer('F2', fixed())).rejects.toMatchObject({
      code: 'WORKFLOW_FINDING_STATE_INVALID',
    });
    await work(dependencies, API, { result: 'done' }, owner);

    await start();
    await expect(answer('F1', fixed())).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
      message: expect.stringContaining('"review" raised F1') as unknown,
    });
  });

  it('is refused in the attempt of an agent, which answers with its result', async () => {
    await start(claude);
    await expect(answer('F1', fixed())).rejects.toMatchObject({
      code: 'WORKFLOW_EXECUTOR_NOT_ALLOWED',
      message: expect.stringContaining('Take the step over') as unknown,
    });
  });

  it('of one device is seen by the other, which never overwrites it unseen', async () => {
    await start();
    const attempt = { step: 'implement', attempt: 2 };
    const phone = { attempt, expectedAt: null };
    const saved = await answer('F1', fixed('From the computer.'), { attempt, expectedAt: null });
    const at = saved.finding.answers[0]!.at;

    await expect(answer('F1', disputed, phone)).rejects.toMatchObject({
      code: 'WORKFLOW_STATE_CONFLICT',
    });
    expect(await answersOf('F1')).toMatchObject([{ text: 'From the computer.' }]);
    // The same answer again is a retry, whatever the caller saw.
    await expect(answer('F1', fixed('From the computer.'), phone)).resolves.toMatchObject({
      replayed: true,
    });
    await answer('F1', disputed, { attempt, expectedAt: at });
    expect(await answersOf('F1')).toMatchObject([disputed]);
  });
});

describe('a saved answer after its attempt', () => {
  it('stays when the finish says nothing, and gives way to what the finish says', async () => {
    await start();
    await answer('F1', fixed('By hand.'));
    await answer('F2', fixed());
    await work(
      dependencies,
      API,
      { result: 'done', findings: [{ id: 'F2', disputed: 'Not needed after all.' }] },
      owner,
    );

    expect(await answersOf('F1')).toMatchObject([{ kind: 'addressed', text: 'By hand.' }]);
    expect(await answersOf('F2')).toMatchObject([
      { kind: 'disputed', text: 'Not needed after all.', actor: owner },
    ]);
    expect(await answersOf('F2')).toHaveLength(1);
  });

  it.each(['taken-over', 'returned', 'interrupted', 'abandoned'] as const)(
    'stays when the attempt ended without a result (%s)',
    async (kind) => {
      await start();
      await answer('F1', fixed('By hand.'));
      const run = (await dependencies.store.read(SPEC)).runs[0]!.value.run;
      const ended = run.attempts.map((record): AttemptRecord =>
        record.outcome
          ? record
          : {
              ...record,
              endedAt: '2026-11-05T12:00:00.000Z',
              outcome: kind === 'returned' ? { kind, to: 'implement' } : { kind },
            },
      );

      expect(foldFindings({ attempts: ended }, [])[0]?.answers).toMatchObject([
        { kind: 'addressed', text: 'By hand.', attempt: 2, actor: owner },
      ]);
    },
  );

  it('never passes the work: the review still settles each blocking finding', async () => {
    await start();
    await answer('F1', fixed());
    await answer('F2', fixed());
    await work(dependencies, API, { result: 'done' }, owner);

    await start(codex);
    const { finish } = (await inspectActions(dependencies, API)).actions;
    expect(finish).toBeUndefined();
    await expect(work(dependencies, API, { result: 'pass' }, codex)).rejects.toMatchObject({
      code: 'WORKFLOW_FINDINGS_OPEN',
      message: expect.stringMatching(/F1 .*F2 /u) as unknown,
    });
    await expect(
      work(
        dependencies,
        API,
        {
          result: 'pass',
          findings: [
            { id: 'F1', verified: 'Read.' },
            { id: 'F2', verified: 'Ran it.' },
          ],
        },
        codex,
      ),
    ).resolves.toMatchObject({ position: { state: 'terminal' } });
  });

  it('never lets the Specification be accepted while a blocking finding of it or of a Task is open', async () => {
    const on = memoryDependencies(catalogue);
    const next = () => startSpecification(on, owner);
    const answerAll = async (subject: typeof specification) => {
      for (const finding of ['F1', 'F2']) {
        await answerFinding(on, { subject, finding, answer: fixed(), actor: owner });
      }
    };

    const verified = ['F1', 'F2'].map((id) => ({ id, verified: 'Read.' }));
    const step = async () => (await inspectActions(on, specification)).position;

    // The review of the Specification's own work: its answered findings still hold the approval.
    await runToBreakdown(on);
    await finishStep(on, {
      ...{ subject: specification, step: 'breakdown', attempt: 1, actor: claude },
      input: { tasks: TWO_TASKS },
    });
    await work(on, specification, { result: 'fail', feedback: 'See.', findings: [A, B] }, codex);
    await next();
    await answerAll(specification);
    await work(on, specification, { tasks: TWO_TASKS }, owner);
    await next();
    await expect(work(on, specification, { result: 'pass' }, owner)).rejects.toMatchObject({
      code: 'WORKFLOW_FINDINGS_OPEN',
    });
    await work(on, specification, { result: 'pass', findings: verified }, owner);

    // The review of a Task: the Task stays open, so the Specification does not reach its acceptance.
    await work(on, API, { result: 'done' });
    await work(on, API, { result: 'fail', feedback: 'See.', findings: [A, B] }, codex);
    await start(owner, on);
    await answerAll(API);
    await work(on, API, { result: 'done' }, owner);
    await start(codex, on);
    await expect(work(on, API, { result: 'pass' }, codex)).rejects.toMatchObject({
      code: 'WORKFLOW_FINDINGS_OPEN',
    });
    await setTaskStatus(on, { specId: SPEC, taskId: 'screen', status: 'cancelled', actor: owner });
    expect(await step()).toMatchObject({ step: { id: 'implementation' } });
    await expect(next()).rejects.toMatchObject({ code: 'WORKFLOW_POSITION_INVALID' });

    await work(on, API, { result: 'pass', findings: verified }, codex);
    expect(await step()).toMatchObject({ next: { step: { id: 'acceptance' } } });
    await expect(work(on, specification, {}, owner)).resolves.toMatchObject({
      position: { state: 'terminal', outcome: 'completed' },
    });
  });

  it('is answered again by an agent that says the fix does not hold; both stay visible', async () => {
    await start();
    await answer('F1', fixed('By hand.'));
    await work(dependencies, API, { result: 'done' }, owner);
    const signalKinds = async () =>
      (await inspectActions(dependencies, API)).findings?.signals?.map(({ kind }) => kind) ?? [];
    const keepOpen = { id: 'F1', 'still-open': 'The retry path misses it.' };
    await work(
      dependencies,
      API,
      { result: 'fail', feedback: 'Not yet.', findings: [keepOpen] },
      codex,
    );
    expect(await signalKinds()).toEqual([]);

    await start();
    await answer('F1', fixed('Again.'));
    await returnToStep(dependencies, {
      subject: API,
      step: 'implement',
      feedback: 'The agent goes on.',
      actor: owner,
    });
    await work(
      dependencies,
      API,
      { result: 'done', findings: [{ id: 'F1', disputed: 'The refactoring removed it again.' }] },
      claude,
    );
    expect(await answersOf('F1')).toMatchObject([
      { kind: 'addressed', text: 'By hand.', actor: owner, attempt: 2 },
      { kind: 'addressed', text: 'Again.', actor: owner, attempt: 3 },
      { kind: 'disputed', actor: claude, attempt: 4 },
    ]);

    // A fix was reported in both rounds, so the finding is reported as still open after two fixes.
    await work(
      dependencies,
      API,
      { result: 'fail', feedback: 'Not yet.', findings: [keepOpen] },
      codex,
    );
    expect(await signalKinds()).toEqual(['returned-repeatedly', 'still-open-after-fixes']);
  });

  it('is read back after a restart, in the open attempt and in the history', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'workflow-answers-')));
    folders.push(root);
    await mkdir(join(root, 'state'));
    const opened = (): WorkflowDependencies => ({
      ...memoryDependencies(catalogue),
      store: createFilesystemWorkflowStore({
        stateRoot: join(root, 'state'),
        specificationDirectory: async (specId) => {
          const directory = join(root, 'specs', specId);
          await mkdir(directory, { recursive: true });

          return directory;
        },
      }),
    });
    const before = opened();
    await reviewed(before);
    await start(owner, before);
    await answer('F1', fixed(), {}, before);
    await answer('F2', disputed, {}, before);

    const after = opened();
    expect(await findingsNow(after)).toEqual(await findingsNow(before));
    expect(await answersOf('F1', after)).toMatchObject([{ kind: 'addressed', actor: owner }]);
    await answer('F2', null, {}, after);
    await work(after, API, { result: 'done' }, owner);

    expect(await answersOf('F1', opened())).toMatchObject([{ kind: 'addressed', attempt: 2 }]);
    expect(await answersOf('F2', opened())).toEqual([]);
  });
});
