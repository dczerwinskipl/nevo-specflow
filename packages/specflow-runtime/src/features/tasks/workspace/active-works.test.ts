import type { AttentionItem } from '@nevo/specflow-engine';
import {
  ActiveWorkSchema,
  WorkspaceAttentionSchema,
} from '@nevo/specflow-contracts/specs/workspace';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import type { InspectionBasis } from '../engine/projection';
import {
  ATTEMPT_INTERRUPTED,
  ATTEMPT_OUTCOME_UNKNOWN,
  activeWorksOf,
  openAgentAttemptsOf,
  openOwnerAttemptsOf,
  specificationAttemptAttentionOf,
  type AgentTurnActivity,
  type OpenAgentAttempt,
} from './active-works';

const actor = { provider: 'claude', providerTitle: 'Claude Code', model: 'claude-opus-5-5' };

const attempt = (taskId: string, overrides: Partial<OpenAgentAttempt> = {}): OpenAgentAttempt => ({
  taskId,
  taskTitle: `Task ${taskId}`,
  step: { id: 'implement', title: 'Implementation' },
  attempt: 1,
  position: 'active',
  actor,
  sessionId: `session-${taskId}`,
  startedAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

const turn = (overrides: Partial<AgentTurnActivity> = {}): AgentTurnActivity => ({
  step: 'implement',
  attempt: 1,
  turn: 'working',
  startedAt: '2026-12-01T10:05:00.000Z',
  ...overrides,
});

const confirmation = (taskId: string): AttentionItem => ({
  subject: { kind: 'task', specId: 'spec', taskId },
  step: 'implement',
  stepTitle: 'Implementation',
  confirmationAttempt: { step: 'implement', attempt: 1 },
  reason: 'awaiting-confirmation',
  actor: 'owner',
  action: 'confirm-result',
  secondaryAction: 'reject-result',
  message: 'The agent finished: confirm or reject its result.',
});

const savedAt = '2026-12-01T12:00:00.000Z';
const reason = { code: 'COMMIT_BLOCKED', message: 'No commit right now. (index-locked)' };
/** The owner's saved answer to the result of the attempt `answered`. */
const answers = new Map([
  ['answered', { state: 'saved', decision: 'confirm', requestId: 'request', savedAt }],
]);

describe('activeWorksOf', () => {
  it.each(['working', 'ended'] as const)(
    'waits for the owner once while the agent asks for a change of its Task (its Turn: %s)',
    (state) => {
      const { works, attention } = activeWorksOf({
        attempts: [attempt('a')],
        attention: [],
        turns: new Map([
          [
            'a',
            turn({
              turn: state,
              taskChangeAt: '2026-12-01T10:07:00.000Z',
              ...(state === 'ended'
                ? { endedAt: '2026-12-01T10:08:00.000Z', end: { cause: 'no-result' as const } }
                : {}),
            }),
          ],
        ]),
      });

      expect(works).toMatchObject([
        {
          state: 'waiting-for-owner',
          needsOwner: true,
          sessionId: 'session-a',
          activityAt: '2026-12-01T10:07:00.000Z',
        },
      ]);
      // Only an ended Turn leaves nothing to stop.
      expect(works[0]?.turnEnded).toBe(state === 'ended' ? true : undefined);
      // The Session's own item names it; not a stopped agent as well.
      expect(attention).toEqual([]);
    },
  );

  it('asks for the owner’s answer when the agent ended its Turn without a result, and only then', () => {
    const itemOf = (cause: 'no-result' | 'owner-stopped') =>
      activeWorksOf({
        attempts: [attempt('a')],
        attention: [],
        turns: new Map([
          ['a', turn({ turn: 'ended', endedAt: '2026-12-01T10:08:00.000Z', end: { cause } })],
        ]),
      }).attention[0];

    expect(itemOf('no-result')).toMatchObject({
      code: 'attempt-interrupted',
      action: 'answer-session',
      reason: 'The agent is waiting for your answer: reply in its session.',
    });
    expect(itemOf('owner-stopped')).toMatchObject({ code: 'attempt-interrupted' });
    expect(itemOf('owner-stopped')).not.toHaveProperty('action');
  });

  it('reads a running Turn as working, since the Turn started', () => {
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn()]]),
    });

    expect(works).toEqual([
      {
        taskId: 'a',
        taskTitle: 'Task a',
        step: { id: 'implement', title: 'Implementation' },
        attempt: 1,
        state: 'working',
        needsOwner: false,
        actor,
        activityAt: '2026-12-01T10:05:00.000Z',
        sessionId: 'session-a',
      },
    ]);
    expect(attention).toEqual([]);
    // Real Session ids are UUIDs.
    const sessionId = '0193a5f2-6a1b-7c3d-8e4f-0123456789ab';
    expect(Value.Check(ActiveWorkSchema, { ...works[0], sessionId })).toBe(true);
  });

  it('reads a stopped Turn whose process has not ended as stopping, not needing the owner', () => {
    const { works } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn({ turn: 'stopping' })]]),
    });

    expect(works[0]).toMatchObject({ state: 'stopping', needsOwner: false });
  });

  it('reads a Turn whose proposed result is being applied as working', () => {
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([
        ['a', turn({ turn: 'ended', applying: true, endedAt: '2026-12-01T10:20:00.000Z' })],
      ]),
    });

    expect(works[0]).toMatchObject({ state: 'working', activityAt: '2026-12-01T10:20:00.000Z' });
    expect(attention).toEqual([]);
  });

  it.each([
    ['ended', { turn: 'ended', endedAt: '2026-12-01T10:30:00.000Z' }, '2026-12-01T10:30:00.000Z'],
    ['session-missing', { turn: 'session-missing' }, '2026-12-01T10:05:00.000Z'],
  ] as const)(
    'reads a %s Turn as interrupted, with its Task’s Requires attention item',
    (_name, given, at) => {
      const { works, attention } = activeWorksOf({
        attempts: [attempt('a')],
        attention: [],
        turns: new Map([['a', turn(given)]]),
      });

      expect(works[0]).toMatchObject({ state: 'stopped', needsOwner: true, activityAt: at });
      expect(attention).toEqual([
        expect.objectContaining({
          id: 'task-attention.a',
          kind: 'task',
          targetId: 'a',
          code: ATTEMPT_INTERRUPTED,
          stepTitle: 'Implementation',
          actor: 'owner',
        }),
      ]);
      expect(Value.Check(WorkspaceAttentionSchema, attention[0])).toBe(true);
    },
  );

  it('carries why an interrupted Turn stopped, as its Session recorded it', () => {
    const end = {
      cause: 'provider-limit',
      limit: { kind: 'usage', resetsAt: '2026-12-01T15:00:00.000Z' },
    } as const;
    const { works } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn({ turn: 'ended', endedAt: '2026-12-01T10:30:00.000Z', end })]]),
    });

    expect(works[0]).toMatchObject({ state: 'stopped', stop: end });
    // The fixture's Session id is not a UUID: only the stop is checked against the contract.
    const { sessionId: _sessionId, ...work } = works[0]!;
    expect(Value.Check(ActiveWorkSchema, work)).toBe(true);
  });

  it('carries a refused resume of the last Turn, so the row sees Resume agent refused', () => {
    const end = { cause: 'native-resume-refused' } as const;
    const { works } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn({ turn: 'ended', endedAt: '2026-12-01T10:30:00.000Z', end })]]),
    });

    expect(works[0]).toMatchObject({ state: 'stopped', stop: end });
    const { sessionId: _sessionId, ...work } = works[0]!;
    expect(Value.Check(ActiveWorkSchema, work)).toBe(true);
  });

  it('reads an attempt without a record as outcome unknown, never as working', () => {
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn({ turn: 'unrecorded' })]]),
    });

    expect(works[0]).toMatchObject({
      state: 'outcome-unknown',
      needsOwner: true,
      unrecorded: true,
    });
    expect(attention).toMatchObject([{ code: 'attempt-outcome-unknown' }]);
  });

  it('reads a Turn whose process may still run as outcome unknown, never as stopped', () => {
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [],
      turns: new Map([['a', turn({ turn: 'unknown' })]]),
    });

    expect(works[0]).toMatchObject({
      state: 'outcome-unknown',
      needsOwner: true,
      activityAt: '2026-12-01T10:05:00.000Z',
    });
    expect(attention).toEqual([
      expect.objectContaining({
        id: 'task-attention.a',
        targetId: 'a',
        code: ATTEMPT_OUTCOME_UNKNOWN,
      }),
    ]);
    expect(attention[0]?.reason).not.toMatch(/stopped/);
    expect(Value.Check(WorkspaceAttentionSchema, attention[0])).toBe(true);
  });

  it('adds no second item to a Task the Engine already names', () => {
    const held: AttentionItem = {
      subject: { kind: 'task', specId: 'spec', taskId: 'a' },
      reason: 'task-escalated',
      actor: 'owner',
      action: 'resume-task',
      message: 'It escalated.',
    };
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [held],
      turns: new Map([['a', turn({ turn: 'ended' })]]),
    });

    expect(works[0]).toMatchObject({ state: 'stopped', needsOwner: true });
    expect(attention).toEqual([]);
  });

  it('ignores a Turn reading of another attempt and keeps the attempt working', () => {
    const { works } = activeWorksOf({
      attempts: [attempt('a', { attempt: 2 })],
      attention: [],
      turns: new Map([['a', turn({ turn: 'ended' })]]),
    });

    expect(works[0]).toMatchObject({ state: 'working', activityAt: '2026-12-01T10:00:00.000Z' });
  });

  it('lists a result whose answer is saved, which needs nobody', () => {
    const { works, attention } = activeWorksOf({
      attempts: [
        attempt('a', {
          position: 'awaiting-confirmation',
          answer: { state: 'saved', decision: 'reject', savedAt, reason },
        }),
      ],
      attention: [],
      turns: new Map(),
    });

    expect(works).toMatchObject([
      {
        state: 'answer-saved',
        needsOwner: false,
        activityAt: savedAt,
        answer: { state: 'saved', decision: 'reject', reason },
      },
    ]);
    // Real Session ids are UUIDs.
    const sessionId = '0193a5f2-6a1b-7c3d-8e4f-0123456789ab';
    expect(Value.Check(ActiveWorkSchema, { ...works[0], sessionId })).toBe(true);
    expect(attention).toEqual([]);
  });

  it('marks a result whose answer could not be applied, which waits for the owner again', () => {
    const answer = { state: 'needs-review', decision: 'confirm', reason } as const;
    const { works } = activeWorksOf({
      attempts: [
        attempt('a', { position: 'awaiting-confirmation', answer: { ...answer, savedAt } }),
      ],
      attention: [confirmation('a')],
      turns: new Map(),
    });

    expect(works).toMatchObject([{ state: 'awaiting-confirmation', needsOwner: true, answer }]);
    expect(Value.Check(ActiveWorkSchema.properties.answer, works[0]!.answer)).toBe(true);
  });

  it('lists a result waiting for confirmation exactly when the attention projection has its item', () => {
    const waiting = attempt('a', {
      position: 'awaiting-confirmation',
      endedAt: '2026-12-01T11:00:00.000Z',
    });
    const listed = activeWorksOf({
      attempts: [waiting],
      attention: [confirmation('a')],
      turns: new Map(),
    });
    expect(listed.works[0]).toMatchObject({
      state: 'awaiting-confirmation',
      needsOwner: true,
      activityAt: '2026-12-01T11:00:00.000Z',
    });
    expect(listed.attention).toEqual([]);

    // A Task the Engine does not list (on hold, cancelled) is not an active work either.
    expect(activeWorksOf({ attempts: [waiting], attention: [], turns: new Map() }).works).toEqual(
      [],
    );
  });

  it('lists an active attempt whose suspension waits for the owner as awaiting confirmation (#328)', () => {
    const { works, attention } = activeWorksOf({
      attempts: [attempt('a')],
      attention: [confirmation('a')],
      turns: new Map([['a', turn({ turn: 'ended', endedAt: '2026-12-01T11:00:00.000Z' })]]),
    });

    expect(works[0]).toMatchObject({
      state: 'awaiting-confirmation',
      needsOwner: true,
      activityAt: '2026-12-01T11:00:00.000Z',
    });
    // The Engine's item stands for it: no interrupted item besides.
    expect(attention).toEqual([]);
  });

  it('keeps one entry per Task for parallel attempts', () => {
    const { works } = activeWorksOf({
      attempts: [attempt('a'), attempt('b'), attempt('c')],
      attention: [],
      turns: new Map([
        ['a', turn()],
        ['b', turn({ turn: 'ended' })],
        ['c', turn({ turn: 'stopping' })],
      ]),
    });

    expect(works.map((work) => [work.taskId, work.state])).toEqual([
      ['a', 'working'],
      ['b', 'stopped'],
      ['c', 'stopping'],
    ]);
  });

  it("lists a person's own attempt as the owner working since it started, needing no one", () => {
    const { works, attention } = activeWorksOf({
      attempts: [],
      ownerAttempts: [
        {
          taskId: 'a',
          taskTitle: 'Task a',
          step: { id: 'implement', title: 'Implementation' },
          attempt: 2,
          actorId: 'local:dominik',
          startedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      attention: [],
      turns: new Map(),
    });

    expect(works).toEqual([
      {
        taskId: 'a',
        taskTitle: 'Task a',
        step: { id: 'implement', title: 'Implementation' },
        attempt: 2,
        state: 'owner-working',
        needsOwner: false,
        actor: { actorId: 'local:dominik' },
        activityAt: '2026-12-01T10:00:00.000Z',
      },
    ]);
    expect(attention).toEqual([]);
    expect(Value.Check(ActiveWorkSchema, works[0])).toBe(true);
  });
});

describe('openAgentAttemptsOf', () => {
  const agentActor = {
    class: 'agent',
    details: { ...actor, modelTitle: 'Opus 5.5', sessionId: 'session-a' },
  } as const;
  const record = (step: string, extra: object = {}) => ({
    step,
    attempt: 1,
    sequence: 1,
    startedAt: '2026-12-01T10:00:00.000Z',
    ...extra,
  });
  const definition = {
    steps: [
      { id: 'implement', title: 'Implementation' },
      { id: 'review', title: 'Review' },
    ],
  };
  const task = (taskId: string, run: object | undefined, definitionChanged = false) => ({
    record: {
      taskId,
      title: `Task ${taskId}`,
      type: 'feature',
      run: run && { ...run, definition },
    },
    definitionChanged,
  });
  const basis = (tasks: readonly object[]) =>
    ({
      reading: { inspection: { tasks }, answers },
      catalogue: {
        taskType: () => undefined,
      },
    }) as unknown as Pick<InspectionBasis, 'reading' | 'catalogue'>;
  const pin = { id: 'feature', version: '1' };

  it('reads agent attempts that are active or wait for confirmation, with the agent and its effort', () => {
    const attempts = openAgentAttemptsOf(
      basis([
        task('a', {
          workflow: pin,
          position: { state: 'active', step: 'implement', attempt: 1 },
          attempts: [
            record('implement', {
              actor: agentActor,
              hostData: {
                kind: 'agent-attempt',
                attemptId: 'x',
                workspaceId: 'w',
                launch: { session: 'fresh', effort: 'high' },
              },
            }),
          ],
        }),
        task('b', {
          workflow: pin,
          position: { state: 'awaiting-confirmation', step: 'implement', attempt: 1 },
          attempts: [
            record('implement', {
              actor: agentActor,
              endedAt: '2026-12-01T11:00:00.000Z',
              hostData: { kind: 'agent-attempt', attemptId: 'answered', workspaceId: 'w' },
            }),
          ],
        }),
        // A person's attempt (see openOwnerAttemptsOf), a Task not started, a changed workflow:
        // none is an agent attempt.
        task('c', {
          workflow: pin,
          position: { state: 'active', step: 'implement', attempt: 1 },
          attempts: [
            record('implement', {
              actor: { class: 'human', details: { actorId: 'me', trust: 'local' } },
            }),
          ],
        }),
        task('d', undefined),
        task(
          'e',
          {
            workflow: pin,
            position: { state: 'active', step: 'implement', attempt: 1 },
            attempts: [record('implement', { actor: agentActor })],
          },
          true,
        ),
      ]),
    );

    expect(attempts).toEqual([
      {
        taskId: 'a',
        taskTitle: 'Task a',
        step: { id: 'implement', title: 'Implementation' },
        attempt: 1,
        position: 'active',
        actor: { ...actor, modelTitle: 'Opus 5.5', effort: 'high' },
        sessionId: 'session-a',
        startedAt: '2026-12-01T10:00:00.000Z',
      },
      expect.objectContaining({
        taskId: 'b',
        position: 'awaiting-confirmation',
        endedAt: '2026-12-01T11:00:00.000Z',
        answer: { state: 'saved', decision: 'confirm', savedAt },
      }),
    ]);
  });
});

describe('openOwnerAttemptsOf', () => {
  const agentActor = { class: 'agent', details: { ...actor, sessionId: 'session-a' } } as const;
  const owner = { class: 'human', details: { actorId: 'local:dominik', trust: 'local' } } as const;
  const basis = (tasks: readonly object[]) =>
    ({
      reading: { inspection: { tasks }, answers },
      catalogue: {
        taskType: () => undefined,
      },
    }) as unknown as Pick<InspectionBasis, 'reading' | 'catalogue'>;
  const definition = {
    steps: [
      { id: 'implement', title: 'Implementation' },
      { id: 'review', title: 'Review' },
    ],
  };
  const task = (taskId: string, run: object | undefined, definitionChanged = false) => ({
    record: {
      taskId,
      title: `Task ${taskId}`,
      type: 'feature',
      run: run && { ...run, definition },
    },
    definitionChanged,
  });
  const pin = { id: 'feature', version: '1' };
  const agentAttempt = {
    step: 'implement',
    attempt: 1,
    sequence: 1,
    startedAt: '2026-12-01T10:00:00.000Z',
    actor: agentActor,
  };
  // The Tasks' active works as the workspace composes them from one reading.
  const worksOf = (tasks: readonly object[]) => {
    const reading = basis(tasks);

    return activeWorksOf({
      attempts: openAgentAttemptsOf(reading),
      ownerAttempts: openOwnerAttemptsOf(reading),
      attention: [],
      turns: new Map([['a', turn()]]),
    });
  };

  it('reads the attempts people work on, started by them or taken over, and no other', () => {
    const attempts = openOwnerAttemptsOf(
      basis([
        // Started by the owner in person.
        task('a', {
          workflow: pin,
          position: { state: 'active', step: 'implement', attempt: 1 },
          attempts: [
            {
              step: 'implement',
              attempt: 1,
              sequence: 1,
              startedAt: '2026-12-01T09:00:00.000Z',
              actor: owner,
            },
          ],
        }),
        // An agent's attempt, a step ready but not started, a changed workflow: none is listed.
        task('b', {
          workflow: pin,
          position: { state: 'active', step: 'implement', attempt: 1 },
          attempts: [agentAttempt],
        }),
        task('c', {
          workflow: pin,
          position: { state: 'ready', step: 'implement' },
          attempts: [],
        }),
        task(
          'd',
          {
            workflow: pin,
            position: { state: 'active', step: 'implement', attempt: 1 },
            attempts: [{ ...agentAttempt, actor: owner }],
          },
          true,
        ),
      ]),
    );

    expect(attempts).toEqual([
      {
        taskId: 'a',
        taskTitle: 'Task a',
        step: { id: 'implement', title: 'Implementation' },
        attempt: 1,
        actorId: 'local:dominik',
        startedAt: '2026-12-01T09:00:00.000Z',
      },
    ]);
  });

  it('keeps the Task active from the agent through Take over to the owner, until the owner finishes', () => {
    // The agent works on attempt 1.
    expect(
      worksOf([
        task('a', {
          workflow: pin,
          position: { state: 'active', step: 'implement', attempt: 1 },
          attempts: [agentAttempt],
        }),
      ]).works.map((work) => [work.state, work.attempt, work.sessionId]),
    ).toEqual([['working', 1, 'session-a']]);

    // The owner took it over: attempt 1 ended, the owner's attempt 2 is the active one.
    const takenOver = {
      ...agentAttempt,
      endedAt: '2026-12-01T10:30:00.000Z',
      outcome: { kind: 'taken-over' },
    };
    const ownerAttempt = {
      step: 'implement',
      attempt: 2,
      sequence: 2,
      startedAt: '2026-12-01T10:30:00.000Z',
      actor: owner,
    };
    const afterTakeOver = worksOf([
      task('a', {
        workflow: pin,
        position: { state: 'active', step: 'implement', attempt: 2 },
        attempts: [takenOver, ownerAttempt],
      }),
    ]);
    expect(afterTakeOver.works).toEqual([
      {
        taskId: 'a',
        taskTitle: 'Task a',
        step: { id: 'implement', title: 'Implementation' },
        attempt: 2,
        state: 'owner-working',
        needsOwner: false,
        actor: { actorId: 'local:dominik' },
        activityAt: '2026-12-01T10:30:00.000Z',
      },
    ]);
    expect(afterTakeOver.attention).toEqual([]);

    // The owner finished the step: the next one is ready, nothing is active.
    expect(
      worksOf([
        task('a', {
          workflow: pin,
          position: { state: 'ready', step: 'review' },
          attempts: [
            takenOver,
            {
              ...ownerAttempt,
              endedAt: '2026-12-01T11:00:00.000Z',
              finishedBy: owner,
              outcome: { kind: 'transition', transition: 'done', artifacts: [] },
            },
          ],
        }),
      ]).works,
    ).toEqual([]);
  });
});

describe('specificationAttemptAttentionOf', () => {
  const own = { step: { id: 'implement', title: 'Implementation' }, attempt: 1, startedAt: 'x' };
  const input = (overrides: Partial<Parameters<typeof specificationAttemptAttentionOf>[0]>) =>
    specificationAttemptAttentionOf({
      specId: 'spec',
      specificationTitle: 'Spec',
      attempt: own,
      turn: turn({ turn: 'ended' }),
      attention: [],
      ...overrides,
    });

  it('says an interrupted or unknown attempt on the Specification, by its step', () => {
    expect(input({})).toMatchObject({
      kind: 'specification',
      targetId: 'spec',
      code: ATTEMPT_INTERRUPTED,
      stepTitle: 'Implementation',
    });
    expect(input({ turn: turn({ turn: 'unknown' }) })).toMatchObject({
      code: ATTEMPT_OUTCOME_UNKNOWN,
    });
    expect(Value.Check(WorkspaceAttentionSchema, input({}))).toBe(true);
  });

  it('adds nothing while it works, for another step, or when the Engine names that step already', () => {
    expect(input({ turn: turn() })).toBeUndefined();
    expect(input({ turn: turn({ turn: 'ended', step: 'review' }) })).toBeUndefined();
    expect(input({ attempt: undefined })).toBeUndefined();
    expect(
      input({
        attention: [
          {
            subject: { kind: 'specification', specId: 'spec' },
            step: 'implement',
            reason: 'step-ready',
            actor: 'owner',
            action: 'start-step',
            message: 'Start Implementation.',
          } as unknown as AttentionItem,
        ],
      }),
    ).toBeUndefined();
  });
});
