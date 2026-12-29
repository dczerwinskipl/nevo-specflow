import type { AgentNoteChange, DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { addAgentNote } from '../notes/add';
import { changeAgentNote, type AgentNoteChanger } from '../notes/change';
import {
  SPEC,
  claude,
  memoryDependencies,
  owner,
  runToBreakdown,
  seedExecutionCatalogue,
  specification,
  startSpecification,
  task,
  work,
  type Dependencies,
} from '../operations/operations.test-support';
import { finishStep, planFinish, type FinishStepInput } from '../operations/finish';
import { returnToStep } from '../operations/return';
import { startTaskExecution } from '../operations/start';
import { setTaskStatus } from '../operations/task-status';
import type { AgentActor, WorkflowActor, WorkflowRun } from '../state/model';
import type { ResultAnswer } from '../state/result-answer';
import {
  decideAutomation,
  openAgentAttemptsOf,
  readAutomation,
  specificationReturnOf,
  type AutomationInput,
  type AutomationReading,
} from '.';

let catalogue: ExecutionCatalogue;

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOTE = id(1);
const as = (archetype: string, sessionId: string): AgentActor => ({
  class: 'agent',
  details: { archetype, provider: 'claude', model: 'model', sessionId },
});
const implementer = as('implementer', 'session-i');
const reviewer = as('reviewer', 'session-r');
const asked = { kind: 'issue' as const, title: 'Which format?', body: 'The scope names none.' };

/** `a`; `b` needs it, `c` needs `b`; `d` and `e` stand alone. */
const TASKS = [
  { id: 'a', title: 'A', type: 'implementation' },
  { id: 'b', title: 'B', type: 'implementation', dependsOn: ['a'] },
  { id: 'c', title: 'C', type: 'implementation', dependsOn: ['b'] },
  { id: 'd', title: 'D', type: 'implementation' },
  { id: 'e', title: 'E', type: 'implementation' },
];
const ALL = TASKS.map((entry) => entry.id);

/** A Specification that waits for its approved Tasks. */
async function started(tasks: readonly object[] = TASKS): Promise<Dependencies> {
  const workflow = memoryDependencies(catalogue);
  await runToBreakdown(workflow);
  await finishStep(workflow, {
    subject: specification,
    step: 'breakdown',
    attempt: 1,
    input: { tasks: tasks as never },
    actor: claude,
  });
  await work(workflow, specification, { result: 'pass' }, owner);

  return workflow;
}

type Options = Partial<Omit<AutomationInput, 'reading' | 'scope'>> & {
  readonly tasks?: readonly string[];
  readonly specificationSteps?: readonly string[];
  readonly edit?: (reading: AutomationReading) => AutomationReading;
};

async function decided(workflow: Dependencies, options: Options = {}) {
  const { tasks = ALL, specificationSteps = [], edit = (reading) => reading, ...input } = options;

  return decideAutomation({
    reading: edit(await readAutomation(workflow, SPEC)),
    scope: { tasks, specificationSteps },
    turns: new Map(),
    started: [],
    ...input,
  });
}

const start = (
  workflow: Dependencies,
  taskId: string,
  actor: WorkflowActor = claude,
  attemptId?: string,
) =>
  startTaskExecution(workflow, {
    specId: SPEC,
    taskId,
    actor,
    ...(attemptId === undefined
      ? {}
      : {
          admit: () =>
            Promise.resolve({
              attemptData: { kind: 'agent-attempt' as const, attemptId, workspaceId: id(9) },
            }),
        }),
  });

const returned = async (workflow: Dependencies, taskId: string, times: number) => {
  for (let round = 0; round < times; round += 1) {
    await work(workflow, task(taskId), {}, implementer);
    await work(workflow, task(taskId), { result: 'fail', feedback: 'Not yet.' }, reviewer);
  }
};

const complete = async (workflow: Dependencies, taskId: string) => {
  await work(workflow, task(taskId), {}, implementer);
  await work(workflow, task(taskId), { result: 'pass' }, reviewer);
};

/** The finish of an attempt of `a` the Runtime started, as its Turn's settlement applies it. */
async function finishBound(
  workflow: Dependencies,
  step: string,
  input: FinishStepInput['input'],
  actor: AgentActor,
) {
  const plan = await planFinish(
    workflow,
    await workflow.store.read(SPEC),
    { subject: task('a'), step, attempt: 1, input, actor },
    { agentProposal: true },
  );
  if (plan.kind === 'planned') {
    await workflow.store.apply(SPEC, plan.change);
  }
}

/** What the agent of an open attempt of `a` writes the note as. */
const byAttempt = (actor: AgentActor) => ({
  attemptId: id(50),
  subject: task('a'),
  sessionId: actor.details.sessionId!,
  actor,
});
const session: AgentNoteChanger = {
  kind: 'session',
  specId: SPEC,
  sessionId: 's-chat',
  actor: claude as AgentActor,
};
const byOwner = { kind: 'owner' as const, specId: SPEC, actor: owner };

const change = (
  workflow: Dependencies,
  n: number,
  by: Parameters<typeof changeAgentNote>[1]['by'],
  what: AgentNoteChange,
) => changeAgentNote(workflow, { by, noteId: NOTE, eventId: id(n), change: what });

const next = (taskId: string, step: string, kind: 'first' | 'continue') => ({
  subject: task(taskId),
  step,
  kind,
});

/** The reading with the run of a Task changed, for a state another process makes. */
const withRun =
  (taskId: string, patch: (run: WorkflowRun) => WorkflowRun) =>
  (reading: AutomationReading): AutomationReading => ({
    ...reading,
    inspection: {
      ...reading.inspection,
      tasks: reading.inspection.tasks.map((entry) =>
        entry.record.taskId === taskId
          ? { ...entry, record: { ...entry.record, run: patch(entry.record.run!) } }
          : entry,
      ),
    },
  });

/**
 * The run of Task `a` after one return, with this history instead and a step `second` that takes what
 * `review` passed. With `judges: false` its results send the work back without a verdict.
 */
const withSecond = (history: readonly string[], { judges = true } = {}) =>
  withRun('a', (run) => {
    const [work, judged] = run.attempts;
    const review = run.definition!.steps.find((step) => step.id === 'review')!;
    const transitionOf = (verdict: string) =>
      review.transitions.find((transition) => transition.annotations.verdict === verdict)!;
    const second = {
      ...review,
      id: 'second',
      transitions: review.transitions.map((transition) => {
        const { verdict: _verdict, ...annotations } = transition.annotations;

        return judges ? transition : { ...transition, feedback: 'optional' as const, annotations };
      }),
    };
    const steps = run.definition!.steps.map((step) =>
      step.id === 'review'
        ? {
            ...step,
            transitions: step.transitions.map((transition) =>
              transition.id === transitionOf('passes').id
                ? { ...transition, target: { kind: 'step', step: 'second' } }
                : transition,
            ),
          }
        : step,
    );
    const counts = new Map<string, number>();

    return {
      ...run,
      definition: { ...run.definition!, steps: [...steps, second] as never },
      attempts: history.map((entry, index) => {
        const [step = '', verdict] = entry.split(':');
        const attempt = (counts.get(step) ?? 0) + 1;
        counts.set(step, attempt);
        const record = verdict === undefined ? work! : judged!;

        return {
          ...record,
          step,
          attempt,
          sequence: index + 1,
          outcome:
            verdict === undefined
              ? record.outcome!
              : ({
                  ...record.outcome!,
                  transition: transitionOf(verdict).id,
                  result: transitionOf(verdict).result,
                } as never),
        };
      }),
    };
  });

describe('the next start', () => {
  it('starts chosen Tasks in their order, and the ones they need first', async () => {
    const decision = await decided(await started(), { tasks: ['c', 'e', 'b', 'a'] });

    expect(decision).toMatchObject({
      next: { ...next('e', 'implement', 'first'), after: 0 },
      standing: { kind: 'running' },
      needsYou: [],
      queued: ['e', 'a'],
      missing: [],
    });
  });

  it('goes on with a started Task before it starts another one', async () => {
    const workflow = await started();
    await work(workflow, task('d'), {}, implementer);

    const decision = await decided(workflow);
    expect(decision.next).toMatchObject({ ...next('d', 'review', 'continue'), after: 1 });
    expect(decision.queued).toEqual(['a', 'd', 'e']);
  });

  it('goes on after a result that sends the work back', async () => {
    const workflow = await started();
    await returned(workflow, 'd', 1);

    expect((await decided(workflow)).next).toMatchObject(next('d', 'implement', 'continue'));
  });

  it('starts a dependent once its dependency completed', async () => {
    const workflow = await started();
    await complete(workflow, 'a');

    expect((await decided(workflow, { tasks: ['a', 'b'] })).next).toMatchObject(
      next('b', 'implement', 'first'),
    );
  });

  it('treats a chosen step of the Specification like a Task', async () => {
    const workflow = memoryDependencies(catalogue);
    await work(workflow, specification);

    expect(
      await decided(workflow, { tasks: [], specificationSteps: ['specification'] }),
    ).toMatchObject({
      next: { subject: specification, step: 'specification', kind: 'continue', after: 1 },
      standing: { kind: 'running' },
    });
    expect(await decided(workflow, { tasks: [] })).toMatchObject({
      standing: { kind: 'finished' },
    });
  });
});

describe('what holds everything', () => {
  it.each([
    ['working' as const, { kind: 'running' }],
    ['asks' as const, { kind: 'waiting', cause: 'agent-asks', source: id(7) }],
    ['ended' as const, { kind: 'stopped', cause: 'agent-ended', source: id(7) }],
    ['unknown' as const, { kind: 'stopped', cause: 'agent-outcome-unknown', source: id(7) }],
  ])('an open agent attempt whose Turn is %s', async (turn, standing) => {
    const workflow = await started();
    await start(workflow, 'd', claude, id(7));

    const decision = await decided(workflow, { turns: new Map([[id(7), turn]]) });
    expect(decision.next).toBeUndefined();
    expect(decision.standing).toEqual(standing);
    expect(decision.queued).toEqual(['a', 'e']);
    expect(decision.needsYou).toEqual([]);
  });

  it('an open agent attempt the Runtime did not start, also of a Task that was not chosen', async () => {
    const workflow = await started();
    await start(workflow, 'e');

    expect(openAgentAttemptsOf(await readAutomation(workflow, SPEC))).toHaveLength(1);
    expect((await decided(workflow, { tasks: ['a'] })).standing).toMatchObject({
      kind: 'stopped',
      cause: 'agent-outcome-unknown',
    });
  });

  it('a commit that waits or failed, and a suspension held for the owner', async () => {
    const workflow = await started();
    const wait = { attemptId: id(7), subject: { specId: SPEC }, step: 's', attempt: 1 };
    const at = (reason: string) => ({ ...wait, stepTitle: 'S', reason }) as never;

    const standing = async (edit: Options['edit']) =>
      (await decided(workflow, { ...(edit ? { edit } : {}) })).standing;
    expect(
      await standing((reading) => ({ ...reading, attemptCommit: at('attempt-commit-failed') })),
    ).toEqual({ kind: 'stopped', cause: 'attempt-commit-failed', source: id(7) });
    expect(
      await standing((reading) => ({ ...reading, attemptCommit: at('attempt-commit-pending') })),
    ).toMatchObject({ kind: 'waiting', cause: 'attempt-commit-pending' });
    expect(
      await standing((reading) => ({ ...reading, heldSuspensions: [at('held-suspension')] })),
    ).toEqual({ kind: 'waiting', cause: 'held-suspension', source: id(7) });
  });

  it('a result of the Specification that waits for Confirm', async () => {
    const edit = (reading: AutomationReading): AutomationReading => {
      const { specification: entry } = reading.inspection;
      const position = { state: 'awaiting-confirmation' as const, step: 'breakdown', attempt: 2 };

      return {
        ...reading,
        inspection: {
          ...reading.inspection,
          specification: {
            ...entry!,
            record: { ...entry!.record, run: { ...entry!.record.run, position } },
          },
        },
      };
    };

    expect((await decided(await started(), { edit })).standing).toEqual({
      kind: 'waiting',
      cause: 'awaiting-confirmation',
      source: 'breakdown#2',
    });
  });

  it('notes that do not read back', async () => {
    const edit = (reading: AutomationReading): AutomationReading => ({
      ...reading,
      notes: { entries: [], unreadable: [{ path: 'x' } as never] },
    });

    expect((await decided(await started(), { edit })).standing).toEqual({
      kind: 'stopped',
      cause: 'notes-unreadable',
    });
  });
});

describe('decision requests', () => {
  const everything = { kind: 'waiting', cause: 'decision-request', source: NOTE };
  const ofA = [{ taskId: 'a', cause: 'decision-request', source: NOTE }];
  const add = (workflow: Dependencies, turn: unknown, decision?: { recommendedReturn?: string }) =>
    addAgentNote(workflow, {
      turn: turn as never,
      noteId: NOTE,
      input: {
        ...asked,
        ...(decision
          ? {
              decision:
                decision.recommendedReturn !== undefined
                  ? { recommendation: { text: 'Return.', reason: 'Why.' }, ...decision }
                  : turn === byOwner
                    ? {}
                    : { recommendation: 'none' },
            }
          : {}),
      },
    });

  /** The implementer of `a` writes the note and finishes its step. */
  const addByA = async (workflow: Dependencies, decision?: { recommendedReturn?: string }) => {
    await start(workflow, 'a', implementer, id(50));
    await add(workflow, byAttempt(implementer), decision);
    await finishBound(workflow, 'implement', {}, implementer);
  };

  it('of a Task holds that Task and those that depend on it, also when it completed', async () => {
    const workflow = await started();
    await work(workflow, task('a'), {}, implementer);
    await start(workflow, 'a', reviewer, id(50));
    await add(workflow, byAttempt(reviewer), {});
    await finishBound(workflow, 'review', { result: 'pass' }, reviewer);

    // `b` could start for the Engine.
    const reading = await readAutomation(workflow, SPEC);
    expect(reading.facts.get('b')?.startable).toBe(true);
    const decision = await decided(workflow);
    expect(decision).toMatchObject({ next: next('d', 'implement', 'first'), needsYou: ofA });
    expect(decision.queued).toEqual(['d', 'e']);
    expect(await decided(workflow, { tasks: ['c'] })).toMatchObject({
      needsYou: ofA,
      standing: { kind: 'waiting', cause: 'tasks-need-you' },
      missing: ['b'],
    });

    await change(workflow, 2, byOwner, {
      kind: 'resolve',
      resolution: 'implemented',
      reason: 'Done.',
    });
    expect(await decided(workflow)).toMatchObject({
      next: next('b', 'implement', 'first'),
      needsYou: [],
    });
  });

  it.each([{}, { recommendedReturn: 'solution' }])(
    'decided in place holds nothing, and holds again when it is given back (%o)',
    async (request) => {
      const workflow = await started();
      await addByA(workflow, request);
      await change(workflow, 2, byOwner, {
        kind: 'decide',
        instruction: 'CSV.',
        route: { kind: 'in-place' },
      });
      expect(await decided(workflow)).toMatchObject({
        next: next('a', 'review', 'continue'),
        needsYou: [],
      });

      await change(workflow, 3, session, {
        kind: 'escalate',
        reason: 'CSV cannot hold it.',
        recommendation: 'none',
        decision: id(2),
      });
      expect((await decided(workflow)).standing).toEqual(everything);
    },
  );

  describe('decided in place, which no step carries out', () => {
    const decidedByOwner = async () => {
      const workflow = await started();
      await addByA(workflow, {});
      await change(workflow, 2, byOwner, {
        kind: 'decide',
        instruction: 'CSV.',
        route: { kind: 'in-place' },
      });

      return workflow;
    };

    const carriedBy =
      (carrier: DecisionCarrier): NonNullable<Options['edit']> =>
      (reading) => ({
        ...reading,
        notes: {
          unreadable: [],
          entries: reading.notes!.entries.map((entry) => ({
            ...entry,
            state: { ...entry.state, decision: { ...entry.state.decision!, carrier } },
          })),
        },
      });
    const atWork = {
      kind: 'session',
      startedBy: 'automation',
      sessionId: 's',
      provider: 'claude',
      startedAt: '2026-12-25T10:00:00.000Z',
    } as const;

    it.each([['a', 'd'], []])(
      'is carried out before anything else starts (%s)',
      async (...tasks) => {
        const workflow = await decidedByOwner();
        const decision = await decided(workflow, {
          tasks,
          edit: carriedBy({ kind: 'automation' }),
        });
        expect(decision.next).toBeUndefined();
        expect(decision).toMatchObject({
          carryOut: { noteId: NOTE, decisionId: expect.any(String) as unknown },
          standing: { kind: 'running' },
        });
      },
    );

    it('waits for an agent at work, and goes before a request that is not decided', async () => {
      const workflow = await decidedByOwner();
      const edit = carriedBy({ kind: 'automation' });
      await start(workflow, 'd', claude, id(7));
      const working = await decided(workflow, { edit, turns: new Map([[id(7), 'working']]) });
      expect(working.carryOut).toBeUndefined();

      const other = await decided(await decidedByOwner(), {
        edit: (reading) => {
          const marked = edit(reading);
          const [entry] = marked.notes!.entries;
          const { current: _current, carrier: _carrier, ...request } = entry!.state.decision!;

          return {
            ...marked,
            notes: {
              unreadable: [],
              entries: [
                {
                  ...entry!,
                  note: { ...entry!.note, id: id(90) },
                  state: {
                    ...entry!.state,
                    decision: { ...request, phase: 'awaiting-owner' as const },
                  },
                },
                entry!,
              ],
            },
          };
        },
      });
      expect(other.carryOut?.noteId).toBe(NOTE);
    });

    it.each([
      ['working', { kind: 'running' }],
      ['asks', { kind: 'waiting', cause: 'agent-asks', source: NOTE }],
    ] as const)('holds everything while its agent %s', async (state, standing) => {
      const workflow = await decidedByOwner();
      for (const tasks of [['a', 'd'], []]) {
        const decision = await decided(workflow, {
          tasks,
          edit: carriedBy({ ...atWork, state }),
        });
        expect(decision.next).toBeUndefined();
        expect(decision.carryOut).toBeUndefined();
        expect(decision.standing).toEqual(standing);
      }
    });

    it.each(['not-carried-out', 'no-agent'] as const)(
      'holds what it is about again when its agent did not do it (%s)',
      async (reason) => {
        const decision = await decided(await decidedByOwner(), {
          edit: carriedBy({ kind: 'owner', reason }),
        });
        expect(decision).toMatchObject({
          next: next('d', 'implement', 'first'),
          needsYou: [{ taskId: 'a', cause: 'decision-not-carried-out', source: NOTE }],
        });
      },
    );
  });

  it('given to a Task that does it holds nothing', async () => {
    const workflow = await started();
    await addByA(workflow, {});
    await change(workflow, 2, byOwner, {
      kind: 'resolve',
      resolution: 'task-updated',
      taskId: 'e',
      reason: 'In E.',
    });

    expect((await decided(workflow)).needsYou).toEqual([]);
  });

  it('that recommends a return, or is decided with one, holds everything', async () => {
    const recommending = await started();
    await addByA(recommending, { recommendedReturn: 'solution' });
    expect(await decided(recommending)).toMatchObject({ standing: everything, needsYou: [] });

    const decidedSo = await started();
    await addByA(decidedSo, {});
    await change(decidedSo, 2, byOwner, {
      kind: 'decide',
      instruction: 'Design it again.',
      route: { kind: 'return', step: 'solution' },
    });
    expect((await decided(decidedSo)).standing).toEqual(everything);
  });

  it('of a Session or the owner holds everything', async () => {
    for (const by of [session, byOwner]) {
      const workflow = await started();
      await add(workflow, by, {});
      expect((await decided(workflow)).standing).toEqual(everything);
    }
  });

  it('an ordinary note holds nothing until a Session makes it a request', async () => {
    const workflow = await started();
    await addByA(workflow);
    expect((await decided(workflow)).next).toMatchObject(next('a', 'review', 'continue'));

    await change(workflow, 2, session, {
      kind: 'escalate',
      reason: 'The owner has to say.',
      recommendation: 'none',
    });
    expect((await decided(workflow)).standing).toEqual(everything);
  });
});

describe('what holds one Task and those that depend on it', () => {
  it('an agent that cannot start now, without leaving the Task to the owner', async () => {
    const decision = await decided(await started(), { passedOver: new Set(['a']) });
    expect(decision).toMatchObject({ next: next('d', 'implement', 'first'), needsYou: [] });
    expect(decision.queued).toEqual(['d', 'e']);
  });

  it('its work sent back three times, until the owner starts one more round', async () => {
    const workflow = await started();
    await returned(workflow, 'a', 3);

    const decision = await decided(workflow);
    expect(decision).toMatchObject({
      next: next('d', 'implement', 'first'),
      needsYou: [{ taskId: 'a', cause: 'findings-repeat' }],
    });
    expect(decision.queued).toEqual(['d', 'e']);

    // Its review follows by itself, and the next return is another cause.
    await work(workflow, task('a'), {}, implementer);
    expect((await decided(workflow)).next).toMatchObject(next('a', 'review', 'continue'));
    await work(workflow, task('a'), { result: 'fail', feedback: 'No.' }, reviewer);
    const again = await decided(workflow);
    expect(again.needsYou[0]).toMatchObject({ cause: 'findings-repeat' });
    expect(again.needsYou[0]?.source).not.toBe(decision.needsYou[0]?.source);
  });

  it('its work returned three times by one step that another one passes every round', async () => {
    const workflow = await started();
    await returned(workflow, 'a', 1);
    const round = ['implement', 'review:passes', 'second:returns'];
    const edit = (rounds: number) => withSecond(Array.from({ length: rounds }, () => round).flat());

    expect((await decided(workflow, { edit: edit(2) })).next).toMatchObject(
      next('a', 'implement', 'continue'),
    );
    expect((await decided(workflow, { edit: edit(3) })).needsYou).toMatchObject([
      { taskId: 'a', cause: 'findings-repeat' },
    ]);
  });

  it('a return by the owner', async () => {
    const workflow = await started();
    await work(workflow, task('a'), {}, implementer);
    await returnToStep(workflow, {
      subject: task('a'),
      step: 'implement',
      feedback: 'Again.',
      actor: owner,
    });

    expect((await decided(workflow)).needsYou).toMatchObject([
      { taskId: 'a', cause: 'owner-action' },
    ]);
  });

  it('an attempt the owner interrupted', async () => {
    const workflow = await started();
    await returned(workflow, 'a', 1);
    const edit = withRun('a', (run) => ({
      ...run,
      attempts: [
        ...run.attempts,
        {
          step: 'implement',
          attempt: 2,
          sequence: 3,
          startedAt: run.attempts[1]!.endedAt!,
          endedAt: run.attempts[1]!.endedAt!,
          actor: implementer,
          outcome: { kind: 'interrupted' },
        },
      ],
    }));

    expect((await decided(workflow, { edit })).needsYou).toMatchObject([
      { taskId: 'a', cause: 'owner-action' },
    ]);
  });

  it('a result whose answer is saved, without leaving it to the owner', async () => {
    const workflow = await started();
    await start(workflow, 'a', implementer, id(7));
    const answer = { decision: 'confirm' as const, requestId: id(8), savedAt: '2026-12-28' };
    const answered =
      (given: ResultAnswer) =>
      (reading: AutomationReading): AutomationReading => ({
        ...withRun('a', (run) => ({
          ...run,
          position: { state: 'awaiting-confirmation', step: 'implement', attempt: 1 },
        }))(reading),
        answers: new Map([[id(7), given]]),
      });
    const saved = answered({ ...answer, state: 'saved' });

    // The other Tasks go on; `b` and `c` need `a`.
    const decision = await decided(workflow, { edit: saved });
    expect(decision).toMatchObject({ needsYou: [], queued: ['d', 'e'] });
    expect(decision.next).toMatchObject(next('d', 'implement', 'first'));
    expect(await decided(workflow, { edit: saved, tasks: ['a', 'b'] })).toMatchObject({
      needsYou: [],
      queued: [],
      standing: { kind: 'waiting', cause: 'answer-saved', source: 'implement#1' },
    });
    const review = answered({
      ...answer,
      state: 'needs-review',
      reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'It changed.' },
    });
    expect((await decided(workflow, { edit: review })).needsYou).toMatchObject([
      { taskId: 'a', cause: 'awaiting-confirmation' },
    ]);
  });

  it('a result that waits for Confirm, and a person who works on it', async () => {
    const workflow = await started();
    await start(workflow, 'a', owner);
    expect((await decided(workflow)).needsYou).toEqual([
      { taskId: 'a', cause: 'person-working', source: 'implement#1' },
    ]);

    const edit = withRun('a', (run) => ({
      ...run,
      position: { state: 'awaiting-confirmation', step: 'implement', attempt: 1 },
    }));
    const decision = await decided(workflow, { edit });
    expect(decision.needsYou).toEqual([
      { taskId: 'a', cause: 'awaiting-confirmation', source: 'implement#1' },
    ]);
    expect(decision.next).toMatchObject(next('d', 'implement', 'first'));
  });

  it('a hold, and an agent the owner has to choose', async () => {
    const workflow = await started();
    await setTaskStatus(workflow, {
      specId: SPEC,
      taskId: 'a',
      status: 'on-hold',
      actor: owner,
    } as never);

    expect(
      await decided(workflow, { leftToOwner: new Map([['d', 'agent-not-chosen']]) }),
    ).toMatchObject({
      next: next('e', 'implement', 'first'),
      needsYou: [
        { taskId: 'a', cause: 'task-on-hold' },
        { taskId: 'd', cause: 'agent-not-chosen' },
      ],
    });
  });

  it('a dependency that was cancelled, and a broken Task', async () => {
    const workflow = await started();
    await setTaskStatus(workflow, {
      specId: SPEC,
      taskId: 'a',
      status: 'cancelled',
      actor: owner,
    } as never);
    const edit = (reading: AutomationReading): AutomationReading => ({
      ...reading,
      inspection: {
        ...reading.inspection,
        tasks: reading.inspection.tasks.filter((entry) => entry.record.taskId !== 'd'),
        brokenTasks: ['d'],
      },
    });

    expect((await decided(workflow, { edit })).needsYou).toEqual([
      { taskId: 'b', cause: 'dependency-unsatisfiable', source: 'a' },
      { taskId: 'd', cause: 'task-broken' },
    ]);
  });
});

describe('rounds no judged result sends back', () => {
  it('are held when they repeat since the last return, also where another step judges', async () => {
    const workflow = await started();
    await returned(workflow, 'a', 1);
    const round = ['implement', 'review:passes', 'second:returns'];
    const edit = withSecond(['implement', 'review:returns', ...round, ...round, ...round], {
      judges: false,
    });
    const starts = (without?: number) =>
      Array.from({ length: 11 }, (_, index) => index + 1)
        .filter((sequence) => sequence !== without)
        .map((sequence) => ({
          subject: task('a'),
          step: [1, 3, 6, 9].includes(sequence) ? 'implement' : 'review',
          sequence,
        }));

    const hold = await decided(workflow, { edit, started: starts() });
    expect(hold.needsYou).toMatchObject([{ taskId: 'a', cause: 'started-repeatedly' }]);
    // The owner started the second of the three.
    const free = await decided(workflow, { edit, started: starts(6) });
    expect(free.next).toMatchObject(next('a', 'implement', 'continue'));
  });

  it('are not started more often than the limit since the last action of someone else', async () => {
    const workflow = await started();
    await returned(workflow, 'a', 3);
    // The same history, with a definition that judges nothing.
    const edit = withRun('a', (run) => ({
      ...run,
      definition: {
        ...run.definition!,
        steps: run.definition!.steps.map((step) => ({
          ...step,
          transitions: step.transitions.map((transition) => {
            const { verdict: _verdict, ...annotations } = transition.annotations as {
              verdict?: string;
            };

            return { ...transition, feedback: 'optional', annotations };
          }),
        })) as never,
      },
    }));
    const starts = (sequences: readonly number[]) =>
      sequences.map((sequence) => ({
        subject: task('a'),
        step: sequence % 2 === 1 ? 'implement' : 'review',
        sequence,
      }));

    const hold = await decided(workflow, { edit, started: starts([1, 2, 3, 4, 5, 6]) });
    expect(hold.needsYou).toMatchObject([{ taskId: 'a', cause: 'started-repeatedly' }]);
    // The owner started the third attempt.
    const free = await decided(workflow, { edit, started: starts([1, 2, 4, 5, 6]) });
    expect(free.next).toMatchObject(next('a', 'implement', 'continue'));
  });
});

describe('the end', () => {
  it('names the Tasks that were not chosen and are needed, over two levels', async () => {
    const decision = await decided(await started(), { tasks: ['c'] });

    expect(decision).toMatchObject({
      standing: { kind: 'cannot-go-on' },
      missing: ['a', 'b'],
      queued: [],
      needsYou: [],
    });
    expect(decision.next).toBeUndefined();
  });

  it('is finished when no chosen Task is open, whatever else waits', async () => {
    const workflow = await started();
    await complete(workflow, 'd');
    await addAgentNote(workflow, {
      turn: byOwner,
      noteId: NOTE,
      input: { ...asked, decision: {} },
    });

    expect((await decided(workflow, { tasks: ['d'] })).standing).toEqual({ kind: 'finished' });
  });

  it('knows the last return of the Specification', async () => {
    const workflow = await started();
    expect(specificationReturnOf(await readAutomation(workflow, SPEC))).toBe(0);
    await returnToStep(workflow, {
      subject: specification,
      step: 'solution',
      feedback: 'Again.',
      actor: owner,
    });
    const seen = specificationReturnOf(await readAutomation(workflow, SPEC));
    expect(seen).toBeGreaterThan(0);
    await startSpecification(workflow);
    expect(specificationReturnOf(await readAutomation(workflow, SPEC))).toBe(seen);
  });
});
