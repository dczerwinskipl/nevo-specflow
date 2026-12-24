import { describe, expect, it } from 'vitest';

import { decide, type WorkflowCommand } from './coordinator';
import { checkDefinition, type WorkflowDefinition } from '../definitions/definition';
import { handoffOf, isPositionJustified, lastArrival } from './replay';
import { abandonRun, newRun, type ActorRecord, type WorkflowRun } from './run';

/**
 * A host that is not SpecFlow: a draft (agent or person), a human-only review gate, and a wait step
 * completed by host events the core does not know.
 */
const DEFINITION: WorkflowDefinition = {
  id: 'publish',
  version: 1,
  title: 'Publish',
  description: 'Draft, review, wait for the items.',
  entryStep: 'draft',
  annotations: {},
  steps: [
    {
      id: 'draft',
      kind: 'work',
      title: 'Draft',
      purpose: 'Write it.',
      executors: ['agent', 'human'],
      annotations: {},
      transitions: [
        {
          id: 'drafted',
          target: { kind: 'step', step: 'review' },
          continuation: 'auto',
          feedback: 'optional',
          annotations: {},
        },
      ],
    },
    {
      id: 'review',
      kind: 'work',
      title: 'Review',
      purpose: 'Sign off.',
      executors: ['human'],
      annotations: {},
      transitions: [
        {
          id: 'pass',
          result: 'pass',
          target: { kind: 'step', step: 'collect' },
          continuation: 'owner-action',
          feedback: 'optional',
          annotations: {},
        },
        {
          id: 'fail',
          result: 'fail',
          target: { kind: 'step', step: 'draft' },
          continuation: 'auto',
          feedback: 'required',
          annotations: {},
        },
      ],
    },
    {
      id: 'collect',
      kind: 'wait',
      title: 'Collect',
      purpose: 'Wait for the items.',
      annotations: {},
      transitions: [
        {
          id: 'collected',
          on: 'items-done',
          target: { kind: 'terminal', outcome: 'completed' },
          continuation: 'auto',
          feedback: 'optional',
          annotations: {},
        },
        {
          id: 'stopped',
          on: 'item-stopped',
          target: { kind: 'step', step: 'draft' },
          continuation: 'owner-action',
          feedback: 'required',
          annotations: {},
        },
      ],
    },
  ],
  returns: [{ step: 'draft', feedback: 'required', annotations: {} }],
};

const AT = '2026-11-11T10:00:00.000Z';
const agent: ActorRecord = { class: 'agent', details: { provider: 'p', sessionId: 's1' } };
const person: ActorRecord = { class: 'human', details: { id: 'owner' } };

const start = (actor: ActorRecord): WorkflowCommand => ({ kind: 'start', at: AT, actor });
const finish = (
  step: string,
  attempt: number,
  actor: ActorRecord,
  extra: Partial<Extract<WorkflowCommand, { kind: 'finish' }>> = {},
): WorkflowCommand => ({ kind: 'finish', at: AT, step, attempt, actor, ...extra });

/** Apply commands in order, each on the run the previous one decided. */
function run(...commands: WorkflowCommand[]): WorkflowRun {
  return commands.reduce<WorkflowRun>(
    (current, command) => decide(DEFINITION, current, command).nextRun,
    newRun(DEFINITION),
  );
}

const draftedByAgent = [start(agent), finish('draft', 1, agent)];
const inWait = [...draftedByAgent, start(person), finish('review', 1, person, { result: 'pass' })];

describe('the neutral definition rules', () => {
  it('accept the example and name broken rules', () => {
    expect(checkDefinition(DEFINITION)).toEqual([]);
    const broken: WorkflowDefinition = {
      ...DEFINITION,
      entryStep: 'collect',
      steps: DEFINITION.steps.map((step) =>
        step.kind === 'work' ? { ...step, executors: [] } : step,
      ),
      returns: [{ step: 'collect', feedback: 'optional', annotations: {} }],
    };
    expect(checkDefinition(broken).map((problem) => problem.location)).toEqual([
      '/entryStep',
      '/steps/0/executors',
      '/steps/1/executors',
      '/returns/0/step',
    ]);
  });
});

describe('decide', () => {
  it.each<[string, WorkflowCommand[], WorkflowCommand, object]>([
    [
      'start activates the entry step',
      [],
      start(agent),
      { kind: 'execute', step: 'draft', attempt: 1, resumed: false },
    ],
    [
      'a repeated start resumes',
      [start(agent)],
      start(agent),
      { kind: 'execute', step: 'draft', attempt: 1, resumed: true },
    ],
    [
      'a finish makes the next step ready',
      [start(agent)],
      finish('draft', 1, agent),
      { kind: 'ready', step: 'review', continuation: 'auto' },
    ],
    [
      'a finish into a wait step enters it',
      [...draftedByAgent, start(person)],
      finish('review', 1, person, { result: 'pass' }),
      {
        kind: 'await-event',
        step: 'collect',
        attempt: 1,
        triggers: ['items-done', 'item-stopped'],
      },
    ],
    [
      'an event completes the wait step',
      inWait,
      { kind: 'event', at: AT, name: 'items-done' },
      { kind: 'terminal', outcome: 'completed' },
    ],
    [
      'an undeclared event leaves it waiting',
      inWait,
      { kind: 'event', at: AT, name: 'other' },
      { kind: 'await-event', step: 'collect' },
    ],
    [
      'a return makes a reached step ready for the owner',
      inWait,
      { kind: 'return', at: AT, step: 'draft', feedback: 'Again.' },
      { kind: 'ready', step: 'draft', continuation: 'owner-action' },
    ],
  ])('%s', (_name, before, command, intent) => {
    const decision = decide(DEFINITION, run(...before), command);
    expect(decision.intent).toMatchObject(intent);
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);
  });

  it.each<[string, WorkflowCommand[], WorkflowCommand, string]>([
    [
      'an agent on the human-only gate',
      draftedByAgent,
      start(agent),
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
    [
      'a person finishing the agent attempt',
      [start(agent)],
      finish('draft', 1, person),
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
    [
      'an agent resuming a person attempt',
      [start(person)],
      start(agent),
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
    ['a start of a wait step', inWait, start(agent), 'WORKFLOW_POSITION_INVALID'],
    ['a finish of a wait step', inWait, finish('collect', 1, agent), 'WORKFLOW_POSITION_INVALID'],
    [
      'a finish of another attempt',
      [start(agent)],
      finish('draft', 2, agent),
      'WORKFLOW_ATTEMPT_MISMATCH',
    ],
    [
      'a finish without an active step',
      draftedByAgent,
      finish('review', 1, person, { result: 'pass' }),
      'WORKFLOW_POSITION_INVALID',
    ],
    [
      'an unknown result',
      [...draftedByAgent, start(person)],
      finish('review', 1, person, { result: 'maybe' }),
      'WORKFLOW_INPUT_INVALID',
    ],
    [
      'missing required feedback',
      [...draftedByAgent, start(person)],
      finish('review', 1, person, { result: 'fail' }),
      'WORKFLOW_INPUT_INVALID',
    ],
    [
      'an event that requires feedback without it',
      inWait,
      { kind: 'event', at: AT, name: 'item-stopped' },
      'WORKFLOW_INPUT_INVALID',
    ],
    [
      'an event outside a wait step',
      [start(agent)],
      { kind: 'event', at: AT, name: 'items-done' },
      'WORKFLOW_POSITION_INVALID',
    ],
    [
      'a return to a step not reached',
      [],
      { kind: 'return', at: AT, step: 'draft', feedback: 'x' },
      'WORKFLOW_RETURN_NOT_ALLOWED',
    ],
    [
      'a return without required feedback',
      [start(agent)],
      { kind: 'return', at: AT, step: 'draft' },
      'WORKFLOW_INPUT_INVALID',
    ],
  ])('refuses %s', (_name, before, command, code) => {
    expect(() => decide(DEFINITION, run(...before), command)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('names the allowed results, with whether each needs feedback, when a finish guesses one', () => {
    expect(() =>
      decide(
        DEFINITION,
        run(...draftedByAgent, start(person)),
        finish('review', 1, person, { result: 'approved' }),
      ),
    ).toThrow(
      'The step "review" needs one of the results pass (feedback optional), fail (feedback required); got "approved".',
    );
    expect(() =>
      decide(DEFINITION, run(start(person)), finish('draft', 1, person, { result: 'done' })),
    ).toThrow(
      'The step "draft" takes no result, but "done" was given; finish it without a result.',
    );
  });

  it('lets a person do a step an agent may also do, and records who did it', () => {
    const decided = decide(DEFINITION, run(start(person)), finish('draft', 1, person));
    expect(decided.finished).toMatchObject({ actor: person, finishedBy: person });
    expect(decided.declaredEffects).toEqual([
      { source: 'transition', step: 'draft', transition: DEFINITION.steps[0]?.transitions[0] },
    ]);
  });

  it('records wait attempts without an actor and hands the event feedback over', () => {
    const stopped = decide(DEFINITION, run(...inWait), {
      kind: 'event',
      at: AT,
      name: 'item-stopped',
      feedback: ' Item b stopped. ',
    }).nextRun;
    const wait = stopped.attempts.find((record) => record.step === 'collect');
    expect(wait?.actor).toBeUndefined();
    expect(stopped.position).toEqual({ state: 'ready', step: 'draft' });
    expect(handoffOf(stopped)).toMatchObject({ kind: 'transition', feedback: 'Item b stopped.' });
  });

  it('fails closed on a run of another definition', () => {
    const other = { ...DEFINITION, title: 'Changed' };
    expect(() => decide(other, run(), start(agent))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_DEFINITION_CHANGED' }),
    );
  });
});

describe('replay', () => {
  const started = run(start(agent));
  const [first] = started.attempts;
  it.each<[string, WorkflowRun]>([
    ['a position ahead of the history', { ...run(), position: { state: 'ready', step: 'review' } }],
    [
      'an actor of a class the step does not allow',
      {
        ...run(...draftedByAgent, start(person)),
        attempts: run(...draftedByAgent, start(person)).attempts.map((record) =>
          record.step === 'review' ? { ...record, actor: agent } : record,
        ),
      },
    ],
    [
      'a work attempt without an actor',
      { ...started, attempts: [{ ...first!, actor: undefined }] },
    ],
    [
      'a finish by another class',
      {
        ...run(...draftedByAgent),
        attempts: run(...draftedByAgent).attempts.map((record) => ({
          ...record,
          finishedBy: person,
        })),
      },
    ],
    [
      'a wait attempt with an actor',
      {
        ...run(...inWait),
        attempts: run(...inWait).attempts.map((record) =>
          record.step === 'collect' ? { ...record, actor: agent } : record,
        ),
      },
    ],
    [
      'a wait attempt with host data',
      {
        ...run(...inWait),
        attempts: run(...inWait).attempts.map((record) =>
          record.step === 'collect' ? { ...record, hostData: { id: 'x' } } : record,
        ),
      },
    ],
    [
      'a transition into a wait step that was not entered',
      {
        ...run(...inWait),
        position: { state: 'ready', step: 'collect' },
        attempts: run(...inWait).attempts.filter((record) => record.step !== 'collect'),
      },
    ],
    [
      'two records with one sequence',
      {
        ...run(...inWait),
        attempts: run(...inWait).attempts.map((record) =>
          record.step === 'collect' ? { ...record, sequence: 1 } : record,
        ),
      },
    ],
    [
      'two attempts with one number',
      {
        ...run(
          start(agent),
          finish('draft', 1, agent),
          start(person),
          finish('review', 1, person, { result: 'fail', feedback: 'No.' }),
          start(agent),
        ),
        attempts: run(
          start(agent),
          finish('draft', 1, agent),
          start(person),
          finish('review', 1, person, { result: 'fail', feedback: 'No.' }),
          start(agent),
        ).attempts.map((record) =>
          record.step === 'draft' && record.sequence === 3 ? { ...record, attempt: 1 } : record,
        ),
        position: { state: 'active', step: 'draft', attempt: 1 },
      },
    ],
  ])('rejects %s', (_name, value) => {
    expect(isPositionJustified(value, DEFINITION)).toBe(false);
    expect(() => decide(DEFINITION, value, start(agent))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }),
    );
  });
});

describe('abandoning a run', () => {
  const abandon = (value: WorkflowRun) =>
    abandonRun(value, { at: AT, actor: person, reason: 'Out of scope.' });

  it.each<[string, WorkflowRun]>([
    ['not started', run()],
    ['active', run(start(agent))],
    ['ready', run(...draftedByAgent)],
    ['waiting', run(...inWait)],
  ])('ends a %s run as abandoned, justified by its history', (_name, value) => {
    const abandoned = abandon(value);
    expect(abandoned.position).toEqual({ state: 'terminal', outcome: 'abandoned' });
    expect(abandoned.abandonment).toMatchObject({ from: value.position, reason: 'Out of scope.' });
    expect(isPositionJustified(abandoned, DEFINITION)).toBe(true);
    expect(decide(DEFINITION, abandoned, start(agent)).intent).toEqual({
      kind: 'terminal',
      outcome: 'abandoned',
    });
  });

  it('refuses an ended run and an empty reason, and rejects an abandonment before the last record', () => {
    expect(() => abandon(abandon(run()))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_POSITION_INVALID' }),
    );
    expect(() => abandonRun(run(), { at: AT, actor: person, reason: ' ' })).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }),
    );
    const abandoned = abandon(run(start(agent)));
    expect(
      isPositionJustified(
        { ...abandoned, abandonment: { ...abandoned.abandonment!, sequence: 1 } },
        DEFINITION,
      ),
    ).toBe(false);
    expect(isPositionJustified({ ...abandoned, abandonment: undefined }, DEFINITION)).toBe(false);
  });
});

describe('a repeated finish (F16)', () => {
  const finishOnce = [start(agent), finish('draft', 1, agent, { requestDigest: 'd1' })];

  it('returns the recorded result without a change for the same digest and actor', () => {
    const before = run(...finishOnce);
    const retry = decide(DEFINITION, before, finish('draft', 1, agent, { requestDigest: 'd1' }));
    expect(retry.replayed).toBe(true);
    expect(retry.nextRun).toBe(before);
    expect(retry.finished?.outcome).toMatchObject({ transition: 'drafted' });
    expect(retry.intent).toEqual({ kind: 'ready', step: 'review', continuation: 'auto' });
  });

  it('still recognizes the retry after the finish entered a wait step', () => {
    const before = run(
      ...draftedByAgent,
      start(person),
      finish('review', 1, person, { result: 'pass', requestDigest: 'r1' }),
    );
    expect(
      decide(
        DEFINITION,
        before,
        finish('review', 1, person, { result: 'pass', requestDigest: 'r1' }),
      ).replayed,
    ).toBe(true);
  });

  it.each<[string, WorkflowCommand]>([
    ['another digest', finish('draft', 1, agent, { requestDigest: 'd2' })],
    ['no digest', finish('draft', 1, agent)],
    [
      'another actor',
      finish(
        'draft',
        1,
        { ...agent, details: { provider: 'p', sessionId: 's2' } },
        { requestDigest: 'd1' },
      ),
    ],
  ])('refuses %s with WORKFLOW_ATTEMPT_MISMATCH', (_name, command) => {
    expect(() => decide(DEFINITION, run(...finishOnce), command)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_ATTEMPT_MISMATCH' }),
    );
  });

  const review = finish('review', 1, person, { result: 'pass', requestDigest: 'r1' });
  const reviewed = [...draftedByAgent, start(person), review];
  const back: WorkflowCommand = { kind: 'return', at: AT, step: 'draft', feedback: 'Again.' };

  it.each<[string, WorkflowCommand[], WorkflowCommand]>([
    [
      'a later finish, with nothing active',
      [
        ...finishOnce,
        start(person),
        finish('review', 1, person, { result: 'fail', feedback: 'No.' }),
      ],
      finish('draft', 1, agent, { requestDigest: 'd1' }),
    ],
    [
      'a later start',
      [...finishOnce, start(person)],
      finish('draft', 1, agent, { requestDigest: 'd1' }),
    ],
    ['an owner return from the wait step it entered', [...reviewed, back], review],
    [
      'an owner return from a ready step',
      [...finishOnce, back],
      finish('draft', 1, agent, { requestDigest: 'd1' }),
    ],
  ])('is a stale finish, not a retry, after %s', (_name, before, command) => {
    expect(() => decide(DEFINITION, run(...before), command)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_ATTEMPT_MISMATCH' }),
    );
  });
});

describe('taking an attempt over', () => {
  const takeOver = (attempt = 1): WorkflowCommand => ({
    kind: 'take-over',
    at: AT,
    step: 'draft',
    attempt,
    actor: person,
    hostData: { by: 'owner' },
  });

  it('ends the attempt taken-over and starts the next attempt of the step for the new actor', () => {
    const decision = decide(DEFINITION, run(start(agent)), takeOver());

    expect(decision.intent).toEqual({ kind: 'execute', step: 'draft', attempt: 2, resumed: false });
    expect(decision.declaredEffects).toEqual([]);
    expect(decision.nextRun.position).toEqual({ state: 'active', step: 'draft', attempt: 2 });
    expect(decision.nextRun.attempts).toMatchObject([
      { step: 'draft', attempt: 1, actor: agent, endedAt: AT, outcome: { kind: 'taken-over' } },
      { step: 'draft', attempt: 2, actor: person, hostData: { by: 'owner' } },
    ]);
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);
    // The new attempt is the person's: they finish it, and the agent's attempt cannot be finished.
    const finished = decide(DEFINITION, decision.nextRun, finish('draft', 2, person));
    expect(finished.intent).toMatchObject({ kind: 'ready', step: 'review' });
    expect(() => decide(DEFINITION, decision.nextRun, finish('draft', 1, agent))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_ATTEMPT_MISMATCH' }),
    );
  });

  it('hands the new attempt what the attempt taken over received', () => {
    const returned = run(...inWait, {
      kind: 'event',
      at: AT,
      name: 'item-stopped',
      feedback: 'Item 3 is gone.',
    });
    const taken = decide(DEFINITION, run(start(agent)), takeOver()).nextRun;
    expect(handoffOf(taken)).toBeUndefined();
    const again = decide(
      DEFINITION,
      decide(DEFINITION, returned, start(agent)).nextRun,
      takeOver(2),
    );
    expect(handoffOf(again.nextRun)).toMatchObject({
      kind: 'transition',
      feedback: 'Item 3 is gone.',
    });
  });

  it.each<[string, WorkflowCommand[], WorkflowCommand, string]>([
    ['without an active step', draftedByAgent, takeOver(), 'WORKFLOW_POSITION_INVALID'],
    ['of another attempt', [start(agent)], takeOver(2), 'WORKFLOW_ATTEMPT_MISMATCH'],
    [
      'by an actor the step does not allow',
      [...draftedByAgent, start(person)],
      { kind: 'take-over', at: AT, step: 'review', attempt: 1, actor: agent },
      'WORKFLOW_EXECUTOR_NOT_ALLOWED',
    ],
  ])('refuses a take-over %s', (_name, before, command, code) => {
    expect(() => decide(DEFINITION, run(...before), command)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('rejects a taken-over attempt that no attempt of its step follows', () => {
    const taken = decide(DEFINITION, run(start(agent)), takeOver()).nextRun;
    const [first] = taken.attempts;
    const alone: WorkflowRun = {
      ...taken,
      position: { state: 'ready', step: 'draft' },
      attempts: [first!],
    };
    expect(isPositionJustified(alone, DEFINITION)).toBe(false);
    const returnedBetween: WorkflowRun = {
      ...alone,
      returns: [
        {
          sequence: 2,
          at: AT,
          from: { state: 'ready', step: 'draft' },
          to: 'draft',
          feedback: 'x',
        },
      ],
    };
    expect(isPositionJustified(returnedBetween, DEFINITION)).toBe(false);
  });
});

describe('interrupting an attempt', () => {
  const interrupt = (attempt = 1, step = 'draft'): WorkflowCommand => ({
    kind: 'interrupt',
    at: AT,
    step,
    attempt,
  });

  it('ends the attempt interrupted and rests ready at its step for the owner', () => {
    const decision = decide(DEFINITION, run(start(agent)), interrupt());

    expect(decision.intent).toEqual({ kind: 'ready', step: 'draft', continuation: 'owner-action' });
    expect(decision.declaredEffects).toEqual([]);
    expect(decision.nextRun.position).toEqual({ state: 'ready', step: 'draft' });
    expect(decision.nextRun.attempts).toMatchObject([
      { step: 'draft', attempt: 1, actor: agent, endedAt: AT, outcome: { kind: 'interrupted' } },
    ]);
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);
    expect(lastArrival(decision.nextRun, DEFINITION)).toEqual({
      kind: 'interrupted',
      step: 'draft',
    });
  });

  it('is followed by a new attempt of the step, a return or the abandonment', () => {
    const interrupted = run(start(agent), interrupt());
    const next = decide(DEFINITION, interrupted, start(person));
    expect(next.intent).toEqual({ kind: 'execute', step: 'draft', attempt: 2, resumed: false });
    expect(isPositionJustified(next.nextRun, DEFINITION)).toBe(true);
    const again = run(start(agent), interrupt(), start(agent), interrupt(2), start(person));
    expect(again.position).toEqual({ state: 'active', step: 'draft', attempt: 3 });
    const returned = decide(DEFINITION, interrupted, {
      kind: 'return',
      at: AT,
      step: 'draft',
      feedback: 'Start over.',
    });
    expect(isPositionJustified(returned.nextRun, DEFINITION)).toBe(true);
    const abandoned = abandonRun(interrupted, { at: AT, actor: person, reason: 'Not needed.' });
    expect(isPositionJustified(abandoned, DEFINITION)).toBe(true);
  });

  it('passes the handoff the interrupted attempt received through to the next attempt', () => {
    expect(handoffOf(run(start(agent), interrupt()))).toBeUndefined();
    const returned = run(...inWait, {
      kind: 'event',
      at: AT,
      name: 'item-stopped',
      feedback: 'Item 3 is gone.',
    });
    const interrupted = run(
      ...inWait,
      { kind: 'event', at: AT, name: 'item-stopped', feedback: 'Item 3 is gone.' },
      start(agent),
      interrupt(2),
    );
    expect(handoffOf(interrupted)).toEqual(handoffOf(returned));
  });

  it.each<[string, WorkflowCommand[], WorkflowCommand, string]>([
    ['without an active step', draftedByAgent, interrupt(), 'WORKFLOW_POSITION_INVALID'],
    ['of another attempt', [start(agent)], interrupt(2), 'WORKFLOW_ATTEMPT_MISMATCH'],
    ['of a wait step', inWait, interrupt(1, 'collect'), 'WORKFLOW_POSITION_INVALID'],
  ])('refuses an interrupt %s', (_name, before, command, code) => {
    expect(() => decide(DEFINITION, run(...before), command)).toThrow(
      expect.objectContaining({ code }),
    );
  });

  it('rejects an interrupted attempt followed by an attempt of another step', () => {
    const interrupted = run(start(agent), interrupt());
    const forged: WorkflowRun = {
      ...interrupted,
      position: { state: 'active', step: 'review', attempt: 1 },
      attempts: [
        ...interrupted.attempts,
        { step: 'review', attempt: 1, sequence: 2, startedAt: AT, actor: person },
      ],
    };
    expect(isPositionJustified(forged, DEFINITION)).toBe(false);
    const wait = run(...inWait);
    const waitInterrupted: WorkflowRun = {
      ...wait,
      position: { state: 'ready', step: 'collect' },
      attempts: wait.attempts.map((record) =>
        record.step === 'collect'
          ? { ...record, endedAt: AT, outcome: { kind: 'interrupted' } }
          : record,
      ),
    };
    expect(isPositionJustified(waitInterrupted, DEFINITION)).toBe(false);
  });
});

describe('host data of an attempt', () => {
  it('is recorded by the start that activates the attempt and kept by a resume and a finish', () => {
    const started = decide(DEFINITION, newRun(DEFINITION), {
      kind: 'start',
      at: AT,
      actor: agent,
      hostData: { binding: 'b1' },
    }).nextRun;
    expect(started.attempts[0]?.hostData).toEqual({ binding: 'b1' });

    const resumed = decide(DEFINITION, started, {
      kind: 'start',
      at: AT,
      actor: agent,
      hostData: { binding: 'b2' },
    });
    expect(resumed.nextRun).toBe(started);

    const finished = decide(
      DEFINITION,
      started,
      finish('draft', 1, agent, { hostData: { found: 1 } }),
    ).nextRun;
    expect(finished.attempts[0]?.hostData).toEqual({ binding: 'b1' });
    expect(finished.attempts[0]?.outcome).toMatchObject({ hostData: { found: 1 } });
    expect(isPositionJustified(finished, DEFINITION)).toBe(true);
  });
});

describe('a finish held for a confirmation', () => {
  const held = finish('draft', 1, agent, {
    feedback: 'Drafted.',
    requestDigest: 'f1',
    hostData: { found: 2 },
    confirmation: { hostData: { decisions: 1 } },
  });
  const confirm = (digest?: string): WorkflowCommand => ({
    kind: 'confirm',
    at: AT,
    step: 'draft',
    attempt: 1,
    actor: person,
    ...(digest !== undefined ? { requestDigest: digest } : {}),
  });
  const reject = (feedback: string, digest?: string): WorkflowCommand => ({
    kind: 'reject',
    at: AT,
    step: 'draft',
    attempt: 1,
    actor: person,
    feedback,
    ...(digest !== undefined ? { requestDigest: digest } : {}),
  });

  it('ends the attempt and waits at the transition, taking nothing and handing nothing on', () => {
    const decision = decide(DEFINITION, run(start(agent)), held);
    expect(decision.nextRun.position).toEqual({
      state: 'awaiting-confirmation',
      step: 'draft',
      attempt: 1,
    });
    expect(decision.intent).toEqual({
      kind: 'await-confirmation',
      step: 'draft',
      attempt: 1,
      transition: 'drafted',
    });
    expect(decision.declaredEffects).toEqual([]);
    expect(decision.nextRun.attempts[0]).toMatchObject({
      endedAt: AT,
      finishedBy: agent,
      outcome: {
        kind: 'transition',
        transition: 'drafted',
        feedback: 'Drafted.',
        hostData: { found: 2 },
      },
      confirmation: { state: 'pending', hostData: { decisions: 1 } },
    });
    expect(handoffOf(decision.nextRun)).toBeUndefined();
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);
    // The same finish again is its retry; start, return and another finish are refused.
    expect(decide(DEFINITION, decision.nextRun, held).replayed).toBe(true);
    for (const [command, code] of [
      [start(agent), 'WORKFLOW_POSITION_INVALID'],
      [{ kind: 'return', at: AT, step: 'draft', feedback: 'x' }, 'WORKFLOW_POSITION_INVALID'],
      [finish('draft', 1, agent), 'WORKFLOW_ATTEMPT_MISMATCH'],
    ] as const) {
      expect(() => decide(DEFINITION, decision.nextRun, command)).toThrow(
        expect.objectContaining({ code }),
      );
    }
  });

  it('takes the transition on confirm, with its effect, and recognizes the retry', () => {
    const awaiting = run(start(agent), held);
    const decision = decide(DEFINITION, awaiting, confirm('c1'));
    expect(decision.nextRun.position).toEqual({ state: 'ready', step: 'review' });
    expect(decision.intent).toEqual({ kind: 'ready', step: 'review', continuation: 'auto' });
    expect(decision.declaredEffects).toMatchObject([
      { source: 'transition', step: 'draft', transition: { id: 'drafted' } },
    ]);
    expect(decision.nextRun.attempts[0]?.confirmation).toEqual({
      state: 'confirmed',
      hostData: { decisions: 1 },
      at: AT,
      actor: person,
      requestDigest: 'c1',
    });
    expect(handoffOf(decision.nextRun)).toMatchObject({ kind: 'transition', feedback: 'Drafted.' });
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);

    const retry = decide(DEFINITION, decision.nextRun, confirm('c1'));
    expect(retry.replayed).toBe(true);
    expect(retry.nextRun).toBe(decision.nextRun);
    for (const command of [confirm('c2'), confirm(), reject('No.', 'c1')]) {
      expect(() => decide(DEFINITION, decision.nextRun, command)).toThrow(
        expect.objectContaining({ code: 'WORKFLOW_ATTEMPT_MISMATCH' }),
      );
    }
  });

  it('returns to the step on reject, with the feedback as its handoff', () => {
    const awaiting = run(start(agent), held);
    expect(() => decide(DEFINITION, awaiting, reject('  '))).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }),
    );
    const decision = decide(DEFINITION, awaiting, reject('List the sources.', 'r1'));
    expect(decision.nextRun.position).toEqual({ state: 'ready', step: 'draft' });
    expect(decision.intent).toEqual({ kind: 'ready', step: 'draft', continuation: 'owner-action' });
    expect(decision.declaredEffects).toEqual([]);
    expect(handoffOf(decision.nextRun)).toEqual({
      kind: 'return',
      at: AT,
      feedback: 'List the sources.',
    });
    expect(isPositionJustified(decision.nextRun, DEFINITION)).toBe(true);
    expect(decide(DEFINITION, decision.nextRun, reject('List the sources.', 'r1')).replayed).toBe(
      true,
    );

    // The step starts again as a new attempt; the rejected one stays in the history.
    const again = decide(DEFINITION, decision.nextRun, start(person)).nextRun;
    expect(again.position).toEqual({ state: 'active', step: 'draft', attempt: 2 });
    expect(isPositionJustified(again, DEFINITION)).toBe(true);
  });

  it('refuses a confirm with nothing waiting, and replays a hand-edited confirmation as corrupt', () => {
    expect(() => decide(DEFINITION, run(start(agent)), confirm())).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_POSITION_INVALID' }),
    );
    const awaiting = run(start(agent), held);
    const moved: WorkflowRun = { ...awaiting, position: { state: 'ready', step: 'review' } };
    expect(isPositionJustified(moved, DEFINITION)).toBe(false);
    const abandoned = abandonRun(awaiting, { at: AT, actor: person, reason: 'Stop.' });
    expect(isPositionJustified(abandoned, DEFINITION)).toBe(true);
  });
});

describe('two runs of one definition', () => {
  it('keep separate histories under the same pin', () => {
    const first = run(start(agent), finish('draft', 1, agent));
    const second = run(start(person));
    expect(first.workflow).toEqual(second.workflow);
    expect(first.position).toEqual({ state: 'ready', step: 'review' });
    expect(second.position).toEqual({ state: 'active', step: 'draft', attempt: 1 });
    expect(decide(DEFINITION, second, finish('draft', 1, person)).nextRun.attempts).toHaveLength(1);
    expect(first.attempts[0]?.actor).toEqual(agent);
  });
});
