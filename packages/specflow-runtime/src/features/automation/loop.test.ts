import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import {
  SpecificationError,
  type AgentOption,
  type AutomationDecision,
  type AutomationInput,
  type OpenAgentAttempt,
  type WorkflowSubject,
} from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RequestAuthorization } from '../auth';
import { createAutomationLoop, type AutomationAgents, type AutomationLoop } from './loop';
import { createFileAutomationStore, type AutomationStore } from './store';
import type { AutomationView } from './view';

const SPEC = 'spec-1';
const task = (taskId: string): WorkflowSubject => ({ kind: 'task', specId: SPEC, taskId });
const available: AgentOption = {
  kind: 'available',
  launch: { archetype: 'any', provider: 'p', model: 'm', effort: 'high' },
};

const loops: AutomationLoop[] = [];
let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'automation-'));
});
afterEach(async () => {
  for (const loop of loops.splice(0)) {
    loop.stop();
  }

  await rm(directory, { recursive: true, force: true });
});

interface Attempt {
  readonly step: string;
  readonly sequence: number;
  readonly requestId: string;
  /** Made by a person who works on the step themselves. */
  readonly person?: true;
  /** The journal of the attempt is gone. */
  unrecorded?: true;
  /** `unsent`: recorded, but its Turn was never sent. */
  turn:
    | 'working'
    | 'asks'
    | 'starting'
    | 'unsent'
    | 'finished'
    | { readonly end: AgentTurnEnd }
    | { readonly turn: 'unknown' };
}

/**
 * One Task with steps that follow each other, its run and its agent. The Task ends when no step is
 * left. `loop()` is a Runtime over the same files.
 */
function world(steps: string[] = ['one', 'two']) {
  const attempts: Attempt[] = [];
  const state = {
    specificationReturn: 0,
    manage: true,
    option: available,
    /** The agent of a second Task `b` of one step, which may start while `a` is passed over. */
    other: undefined as AgentOption | undefined,
    /** The Task is left to the owner for this reason. */
    needs: undefined as AutomationDecision['needsYou'][number] | undefined,
    /** Runs when a start is sent, before the run records it; it may throw. */
    onSend: undefined as (() => void | Promise<void>) | undefined,
    /** Runs once the run recorded the attempt; it may throw. */
    onRecorded: undefined as (() => void | Promise<void>) | undefined,
    /** Runs before each answer about the agent of an open attempt. */
    onActivity: undefined as (() => void) | undefined,
    onCheck: undefined as (() => void | Promise<void>) | undefined,
    now: '2026-12-24T12:00:00.000Z',
    /** The Specification cannot be read. */
    unreadable: undefined as Error | undefined,
    changes: 'some',
  };
  const count = { views: 0, checks: 0, rechecks: 0 };
  const sent: Parameters<AutomationAgents['startAgentStepExecution']>[0][] = [];
  const failures: unknown[] = [];
  const last = () => attempts.at(-1);
  const openAttempt = (): OpenAgentAttempt[] => {
    const attempt = last();

    return attempt && !attempt.person && attempt.turn !== 'finished'
      ? [
          {
            subject: task(attempt.step === 'other' ? 'b' : 'a'),
            step: attempt.step,
            attempt: attempt.sequence,
            sequence: attempt.sequence,
            attemptId: `attempt-${String(attempt.sequence)}`,
          },
        ]
      : [];
  };

  const position = () =>
    steps[attempts.filter((entry) => entry.turn === 'finished' && entry.step !== 'other').length];

  function decide(
    [open]: readonly OpenAgentAttempt[],
    { scope, turns, leftToOwner, passedOver }: Omit<AutomationInput, 'reading'>,
  ): AutomationDecision {
    const step = position();
    const base = { needsYou: [], queued: [], missing: [] };
    if (open) {
      const turn = turns.get(open.attemptId!) ?? 'unknown';

      return {
        ...base,
        standing:
          turn === 'working'
            ? { kind: 'running' }
            : turn === 'asks'
              ? { kind: 'waiting', cause: 'agent-asks', source: open.attemptId! }
              : { kind: 'stopped', cause: 'agent-ended', source: open.attemptId! },
      };
    }

    if (step === undefined) {
      return { ...base, standing: { kind: 'finished' } };
    }

    if (!scope.tasks.includes('a')) {
      return { ...base, standing: { kind: 'waiting', cause: 'context-awaited' } };
    }

    if (passedOver?.has('a')) {
      const free =
        state.other !== undefined &&
        !passedOver.has('b') &&
        !attempts.some((entry) => entry.step === 'other');

      return {
        ...base,
        standing: { kind: 'running' },
        ...(free ? { next: { subject: task('b'), step: 'other', kind: 'first', after: 0 } } : {}),
      };
    }

    const left = leftToOwner?.get('a');
    const person = last()?.person && last()?.turn !== 'finished';
    const needs =
      (person ? { taskId: 'a', cause: 'person-working' as const } : undefined) ??
      state.needs ??
      (left ? { taskId: 'a', cause: left } : undefined);

    return needs
      ? { ...base, needsYou: [needs], standing: { kind: 'waiting', cause: 'tasks-need-you' } }
      : {
          ...base,
          queued: ['a'],
          standing: { kind: 'running' },
          next: { subject: task('a'), step, kind: 'continue', after: last()?.sequence ?? 0 },
        };
  }

  const view = (open = openAttempt()): AutomationView => ({
    ended: false,
    specificationReturn: state.specificationReturn,
    open,
    attemptSince({ step, after }) {
      const found = attempts.find((entry) => entry.step === step && entry.sequence > after);

      return (
        found && {
          sequence: found.sequence,
          ...(found.person ? {} : { attemptId: `attempt-${String(found.sequence)}` }),
        }
      );
    },
    decide: (input) => decide(open, input),
    completed: (tasks) => (position() === undefined && tasks.includes('a') ? 1 : 0),
    tasks: () => [
      { taskId: 'a', title: 'A', waitsFor: [] },
      { taskId: 'b', title: 'B', waitsFor: [] },
      { taskId: 'draft', title: 'Draft', unavailable: 'draft', waitsFor: [] },
    ],
  });
  const agents: AutomationAgents = {
    async check(subject) {
      count.checks += 1;
      await state.onCheck?.();
      if (subject.kind === 'task' && subject.taskId === 'b') {
        return { position: { step: 'other' }, agent: state.other! };
      }

      const step = position();

      return step === undefined
        ? Promise.reject(new Error('nothing to start'))
        : { position: { step }, agent: state.option };
    },
    async startAgentStepExecution(request) {
      sent.push(request);
      await state.onSend?.();
      const known = last();
      if (known?.requestId === request.requestId) {
        known.turn = 'working';
      } else {
        const { step } = request.expected;
        if ((known && known.turn !== 'finished') || (step !== position() && step !== 'other')) {
          throw new Refusal('WORKFLOW_ATTEMPT_MISMATCH');
        }

        await request.stillWanted?.();
        attempts.push({
          step,
          sequence: (known?.sequence ?? 0) + 1,
          requestId: request.requestId,
          turn: 'unsent',
        });
        await state.onRecorded?.();
        last()!.turn = 'working';
      }

      return {} as never;
    },
    startedBy(attemptId, requestId) {
      const made = attempts.find((entry) => `attempt-${String(entry.sequence)}` === attemptId);

      return Promise.resolve(made?.unrecorded !== true && made?.requestId === requestId);
    },
    turnActivity() {
      state.onActivity?.();
      const [open] = openAttempt();
      const attempt = last()!;
      const turn = attempt.turn;

      return Promise.resolve(
        open && {
          step: open.step,
          attempt: open.attempt,
          startedAt: 't',
          ...(turn === 'working'
            ? { turn: 'working' }
            : turn === 'asks'
              ? { turn: 'working', waitingForOwner: true }
              : turn === 'starting'
                ? { turn: 'working', starting: true }
                : turn === 'unsent'
                  ? { turn: 'session-missing' }
                  : { turn: 'ended', endedAt: 't', ...(typeof turn === 'object' ? turn : {}) }),
        },
      );
    },
    refusal: (error) =>
      error instanceof Refusal
        ? { code: error.code, ...(error.agent ? { agent: error.agent } : {}) }
        : undefined,
  };

  return {
    attempts,
    state,
    sent,
    failures,
    count,
    /** The agent finished its step. */
    finish: () => {
      last()!.turn = 'finished';
    },
    /** A start the owner makes by hand. */
    startByHand: (by: Partial<Attempt> = {}) => {
      attempts.push({
        step: position()!,
        sequence: (last()?.sequence ?? 0) + 1,
        requestId: 'by-hand',
        turn: 'working',
        ...by,
      });
    },
    /** `lookAgainAfterMs`: absent, the timer never comes in a test. */
    loop(store: AutomationStore = files(), lookAgainAfterMs?: number): AutomationLoop {
      const loop = createAutomationLoop({
        store,
        views: () => {
          count.views += 1;

          return state.unreadable ? Promise.reject(state.unreadable) : Promise.resolve(view());
        },
        changesDigest: () => Promise.resolve(state.changes),
        recheckProviders: () => {
          count.rechecks += 1;
        },
        ...(lookAgainAfterMs !== undefined ? { lookAgainAfterMs } : {}),
        agents,
        authorizePrincipal: () => ({ can: () => state.manage }) as unknown as RequestAuthorization,
        onFailure: (_specId, error) => failures.push(error),
        now: () => new Date(state.now),
      });
      loops.push(loop);

      return loop;
    },
  };
}

class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly agent?: AgentOption,
  ) {
    super(code);
  }
}

const refused = (cause: 'provider-limit' | 'agent-unavailable') =>
  ({ kind: 'unavailable', reason: 'provider-not-ready', cause }) as AgentOption;

const files = () => createFileAutomationStore(() => directory);
const record = async () => (await files().read(SPEC))!;
const switchOn = async (loop: AutomationLoop, expectedRevision = 0) => {
  await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision }, 'someone');
  await loop.look(SPEC);
};

const standing = (expected: object) =>
  vi.waitFor(async () => expect((await record()).standing).toMatchObject(expected));
/** No look comes by itself. */
const quiet = async (w: ReturnType<typeof world>) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { views } = w.count;
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(w.count.views).toBe(views);
};

const pause = async (loop: AutomationLoop) =>
  loop.set(
    SPEC,
    { state: 'paused', tasks: ['a'], expectedRevision: (await record()).revision },
    'someone',
  );

describe('automation of a Specification', () => {
  it('starts one step after another with the recommended agent and switches itself off at the end', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    expect(w.sent).toMatchObject([
      {
        subject: task('a'),
        principal: 'someone',
        expected: { step: 'one', after: 0 },
        session: { kind: 'fresh' },
        provider: 'p',
        model: 'm',
        effort: 'high',
        asRecommended: true,
      },
    ]);
    expect(await record()).toMatchObject({ state: 'on', standing: { kind: 'running', number: 1 } });

    w.finish();
    await loop.look(SPEC);
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);

    w.finish();
    await loop.look(SPEC);
    expect(await record()).toMatchObject({
      state: 'off',
      standing: { kind: 'finished', number: 2 },
      progress: { completed: 1, total: 1 },
      started: [{ sequence: 1 }, { sequence: 2 }],
    });
    expect(w.sent).toHaveLength(2);
  });

  it('shows the end of a step before the check of the next start, and counts each start', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    expect(await record()).toMatchObject({ queued: [], started: [{ sequence: 1 }] });

    let checked: Awaited<ReturnType<typeof record>> | undefined;
    w.state.onCheck = async () => {
      checked = await record();
    };

    w.finish();
    await loop.look(SPEC);
    expect(checked).toMatchObject({
      queued: ['a'],
      started: [{ sequence: 1 }],
      standing: { kind: 'running', number: 1 },
    });
    expect(await record()).toMatchObject({
      queued: [],
      started: [{ sequence: 1 }, { sequence: 2 }],
      standing: { kind: 'running', number: 1 },
    });
  });

  it('continues a Session without naming its agent', async () => {
    const w = world();
    w.state.option = {
      ...available,
      session: {
        preferred: { kind: 'reuse', sessionId: 's' },
        canStartFresh: true,
        canReuseCurrent: true,
        reuse: [],
      },
    };
    await switchOn(w.loop());
    expect(w.sent[0]).toMatchObject({ session: { kind: 'reuse', sessionId: 's' } });
    expect(w.sent[0]).not.toHaveProperty('provider');
  });

  it('makes one start for looks at the same time', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    await Promise.all([loop.look(SPEC), loop.lookAtAll(), loop.look(SPEC)]);
    expect(w.sent).toHaveLength(1);
  });
});

it('sees a Turn that ends while a look is being put away', async () => {
  const w = world();
  const store = files();
  const reads = { count: 0, holdAt: 0, held: () => undefined as void, release: Promise.resolve() };
  const loop = w.loop({
    ...store,
    async read(specId) {
      reads.count += 1;
      if (reads.count === reads.holdAt) {
        reads.held();
        await reads.release;
      }

      return store.read(specId);
    },
  });
  await switchOn(loop);
  expect(w.sent).toHaveLength(1);
  // A look while the agent works, to know which read of it is the last.
  reads.count = 0;
  await loop.look(SPEC);
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  Object.assign(reads, {
    holdAt: reads.count,
    count: 0,
    held: held.resolve,
    release: release.promise,
  });
  const looking = loop.look(SPEC);
  await held.promise;
  w.finish();
  const ended = loop.look(SPEC);
  release.resolve();
  await Promise.all([looking, ended]);
  expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
});

describe('no start is made twice', () => {
  /** The Runtime stopped after the entry was written; what is on disk stays. */
  async function crashed(w: ReturnType<typeof world>, when: 'onSend' | 'onRecorded') {
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    const reached = Promise.withResolvers<void>();
    if (when === 'onSend') {
      w.state.onSend = () => {
        reached.resolve();

        return new Promise(() => undefined);
      };

      void loop.look(SPEC);
      await reached.promise;
      w.state.onSend = undefined;
    } else {
      // Recorded and its agent started, and nothing after that was written.
      const written = (await files().read(SPEC))!;
      await loop.look(SPEC);
      await files().write({
        ...written,
        pending: {
          requestId: w.sent[0]!.requestId,
          subject: task('a'),
          step: 'one',
          after: 0,
          session: { kind: 'fresh' },
        },
      });
    }

    expect((await record()).pending).toBeDefined();
    w.sent.length = 0;
  }

  it('starts once after a stop between the entry and the start', async () => {
    const w = world();
    await crashed(w, 'onSend');
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(1);
    expect((await record()).pending).toBeUndefined();
  });

  it('starts nothing after a stop when the attempt was made', async () => {
    const w = world();
    await crashed(w, 'onRecorded');
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ started: [{ step: 'one', sequence: 1 }] });
  });

  it('counts a finished attempt as the old start and starts the step again only as a new one', async () => {
    const w = world(['one', 'one']);
    await crashed(w, 'onRecorded');
    w.finish();
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.requestId).not.toBe(w.attempts[0]!.requestId);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }, { sequence: 2 }] });
  });

  it('completes an attempt whose Turn was never sent with the same request, once', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onRecorded = () => {
      throw new Error('the Session could not be made');
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.requestId).toBe(w.sent[0]!.requestId);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ standing: { kind: 'running' } });
  });

  it('gives up after that one time', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        throw new Error('still not');
      };

      throw new Error('the Session could not be made');
    };

    await switchOn(loop);
    await standing({ kind: 'stopped', cause: 'start-refused', source: 'attempt-1' });
    expect(w.sent).toHaveLength(2);
  });

  it('keeps the entry when another agent has the checkout or the last place', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', {
          kind: 'unavailable',
          reason: 'agent-limit',
        });
      };

      throw new Error('the Session could not be made');
    };

    await switchOn(loop);
    await standing({ kind: 'waiting', cause: 'agent-limit' });
    expect((await record()).pending).toBeDefined();

    w.state.onSend = undefined;
    await standing({ kind: 'running' });
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(new Set(w.sent.map((entry) => entry.requestId)).size).toBe(1);
    expect((await record()).pending).toBeUndefined();
  });

  it('says a start by hand without its Turn only when it is still so later', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.startByHand();
    w.attempts[0]!.turn = 'unsent';
    await loop.look(SPEC);
    await loop.look(SPEC);
    expect((await record()).standing).toBeUndefined();

    void w.loop(files(), 10).look(SPEC);
    await standing({ kind: 'stopped', cause: 'start-refused' });
  });

  it('never says that a start still being made stopped, and says it once that failed', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.startByHand();
    w.attempts[0]!.turn = 'starting';
    await loop.look(SPEC);
    const { views } = w.count;
    await vi.waitFor(() => expect(w.count.views).toBeGreaterThan(views + 2));
    expect((await record()).standing).toMatchObject({ kind: 'running' });

    // Nothing tells of the failure: the timer has to be running still.
    w.attempts[0]!.turn = 'unsent';
    await standing({ kind: 'stopped', cause: 'start-refused' });
  });

  it.each<[string, (w: ReturnType<typeof world>) => void, object]>([
    [
      'the agent of another Session asks the owner',
      // Of another Task in the choice; the start in hand is of `a`.
      (w) => {
        w.startByHand({ step: 'other', turn: 'asks' });
      },
      { standing: { kind: 'waiting', cause: 'agent-asks', source: 'attempt-1' } },
    ],
    [
      'a decision request holds the Task',
      (w) => {
        w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-1' };
      },
      {
        standing: { kind: 'waiting', cause: 'tasks-need-you' },
        needsYou: [{ taskId: 'a', cause: 'decision-request', source: 'note-1' }],
      },
    ],
  ])('starts nothing when, while its check still runs, %s', async (_name, happens, said) => {
    const w = world();
    const loop = w.loop();
    const checking = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    w.state.onCheck = () => {
      checking.resolve();

      return answer.promise;
    };

    await loop.set(SPEC, { state: 'on', tasks: ['a', 'b'], expectedRevision: 0 }, 'someone');
    const looking = loop.look(SPEC);
    await checking.promise;
    happens(w);
    answer.resolve();
    await looking;
    expect(w.count.checks).toBe(1);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ ...said, started: [] });
    expect((await record()).pending).toBeUndefined();
  });

  it('lets a start made by hand at the same moment win', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onSend = () => {
      w.state.onSend = undefined;
      w.startByHand();
    };

    await switchOn(loop);
    expect(w.attempts.map((entry) => entry.requestId)).toEqual(['by-hand']);
    expect(await record()).toMatchObject({ started: [] });
    expect((await record()).pending).toBeUndefined();

    w.finish();
    await loop.look(SPEC);
    expect(w.attempts.at(-1)).toMatchObject({ step: 'two' });
    expect(await record()).toMatchObject({ started: [{ step: 'two', sequence: 2 }] });
  });

  it.each<[string, Partial<Attempt>, object]>([
    ['whose agent works', {}, { kind: 'running' }],
    ['whose Turn was not sent', { turn: 'unsent' }, {}],
    ['of a person', { person: true }, { cause: 'tasks-need-you' }],
  ])(
    'takes no start by hand for its own after a stop in between: one %s',
    async (_name, by, said) => {
      const w = world();
      await crashed(w, 'onSend');
      w.startByHand(by);
      await w.loop().look(SPEC);
      expect(w.sent).toHaveLength(0);
      const { pending, started, standing: found } = await record();
      expect({ pending, started }).toEqual({ pending: undefined, started: [] });
      expect(found ?? {}).toMatchObject(said);
    },
  );

  it('neither repeats nor counts a start whose attempt has no journal any more', async () => {
    const w = world();
    await crashed(w, 'onRecorded');
    Object.assign(w.attempts[0]!, { turn: 'unsent', unrecorded: true });
    await w.loop().look(SPEC);
    expect(w.sent).toHaveLength(0);
    expect(w.attempts).toHaveLength(1);
    const { pending, started } = await record();
    expect({ pending, started }).toEqual({ pending: undefined, started: [] });
  });

  it.each<[string, Error]>([
    ['fails', new Error('still not')],
    ['is refused', new Refusal('WORKFLOW_AGENT_UNAVAILABLE', refused('provider-limit'))],
  ])('says at once that its second try %s, and why goes to the log', async (_name, error) => {
    const w = world();
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        throw error;
      };

      throw new Error('the Session could not be made');
    };

    // No timer: nothing else would look again.
    await switchOn(w.loop());
    expect(await record()).toMatchObject({
      standing: { kind: 'stopped', cause: 'start-refused', source: 'attempt-1' },
      started: [{ sequence: 1 }],
    });
    expect((await record()).pending).toBeUndefined();
    expect(w.failures).toContain(error);
    expect(w.sent).toHaveLength(2);
  });

  it('goes by the agent when the second try fails after its Turn was sent', async () => {
    const w = world();
    w.state.onRecorded = () => {
      w.state.onSend = () => {
        w.attempts[0]!.turn = 'working';

        throw new Error('the answer was lost');
      };

      throw new Error('the Session could not be made');
    };

    await switchOn(w.loop());
    expect(await record()).toMatchObject({
      standing: { kind: 'running' },
      started: [{ sequence: 1 }],
    });
    expect(w.sent).toHaveLength(2);
  });

  it('says a start that keeps being refused, instead of repeating it for ever', async () => {
    const w = world();
    w.state.onSend = () => {
      throw new Refusal('WORKFLOW_ATTEMPT_MISMATCH');
    };

    await switchOn(w.loop());
    expect(w.sent.length).toBeLessThan(6);
    expect(await record()).toMatchObject({ standing: { kind: 'stopped', cause: 'start-refused' } });
    expect(w.attempts).toHaveLength(0);
  });
});

describe('the timer', () => {
  it('sees what another process changed, and stops once an agent works', async () => {
    const w = world();
    w.state.needs = { taskId: 'a', cause: 'awaiting-confirmation' };
    await switchOn(w.loop(files(), 10));
    expect(w.sent).toHaveLength(0);

    w.state.needs = undefined;
    await standing({ kind: 'running' });
    expect(w.sent).toHaveLength(1);
    await quiet(w);
  });

  it('does not run while automation is paused or off', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.needs = { taskId: 'a', cause: 'awaiting-confirmation' };
    await switchOn(loop);
    await pause(loop);
    await quiet(w);

    const { revision } = await record();
    await loop.set(SPEC, { state: 'off', tasks: ['a'], expectedRevision: revision }, 'someone');
    await quiet(w);
  });

  it('keeps what it said through two failed looks and says the third', async () => {
    const w = world();
    // Without the timer: its looks would count too.
    const loop = w.loop();
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    w.state.unreadable = new Error('disk');
    for (const cause of ['provider-limit', 'provider-limit', 'look-failed']) {
      await loop.look(SPEC);
      expect((await record()).standing).toMatchObject({ cause });
    }
  });

  it('looks again after failed looks, until one succeeds', async () => {
    const w = world();
    const loop = w.loop(files(), 10);
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    w.state.unreadable = new Error('disk');
    await standing({ kind: 'stopped', cause: 'look-failed' });
    w.state.option = available;

    w.state.unreadable = undefined;
    await standing({ kind: 'running' });
    expect(w.sent).toHaveLength(1);
    // The same failure is not logged every minute.
    expect(w.failures).toHaveLength(3);
  });

  it('checks a start that uncommitted changes refused again only once they changed', async () => {
    const w = world();
    w.state.option = { kind: 'unavailable', reason: 'dirty-baseline' };
    await switchOn(w.loop(files(), 10));
    const looked = w.count.views;
    await vi.waitFor(() => expect(w.count.views).toBeGreaterThan(looked + 5));
    // The first one, and one that learned the state of the checkout.
    expect(w.count.checks).toBe(2);

    w.state.option = available;
    w.state.changes = 'none';
    await standing({ kind: 'running' });
  });
});

describe('Pause', () => {
  it('lets a working agent finish and starts nothing after it, also after a restart', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    await pause(loop);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);

    w.finish();
    await loop.look(SPEC);
    await w.loop().lookAtAll();
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({ state: 'paused', pausedBy: 'owner' });
  });

  it('wins between the decision and the start', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onCheck = async () => {
      await pause(loop);
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect((await record()).pending).toBeUndefined();
  });

  it('wins while the start is prepared, for the next step too', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.finish();
    w.state.onCheck = async () => {
      w.state.onCheck = undefined;
      await pause(loop);
    };

    await loop.look(SPEC);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({ state: 'paused' });
  });

  it.each<[string, (loop: AutomationLoop, revision: number) => Promise<unknown>, object]>([
    ['paused', (loop) => pause(loop), { state: 'paused' }],
    [
      'switched off',
      (loop, expectedRevision) =>
        loop.set(SPEC, { state: 'off', tasks: ['a'], expectedRevision }, 'someone'),
      { state: 'off' },
    ],
    [
      'given another choice',
      (loop, expectedRevision) =>
        loop.set(SPEC, { state: 'on', tasks: ['b'], expectedRevision }, 'someone'),
      { state: 'on', scope: { tasks: ['b'] } },
    ],
  ])('takes back a start under way when automation is %s', async (_name, change, after) => {
    const w = world();
    const loop = w.loop();
    w.state.onSend = async () => {
      w.state.onSend = undefined;
      const stored = await record();
      expect(stored.pending).toBeDefined();
      await change(loop, stored.revision);
    };

    await switchOn(loop);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(0);
    const stored = await record();
    expect(stored).toMatchObject({ ...after, started: [] });
    expect(stored.pending).toBeUndefined();
    expect(stored.standing?.kind).not.toBe('stopped');
    expect(w.failures).toEqual([]);
  });

  it('lets a start go on whose attempt is recorded', async () => {
    const w = world();
    const loop = w.loop();
    let paused: Promise<unknown> | undefined;
    w.state.onRecorded = () => {
      paused = pause(loop);
    };

    await switchOn(loop);
    await paused;
    await loop.look(SPEC);
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ state: 'paused' });
  });

  it('says that a start is still being made until its agent works, without Continue', async () => {
    const w = world();
    const loop = w.loop();
    const recorded = Promise.withResolvers<void>();
    const launch = Promise.withResolvers<void>();
    w.state.onRecorded = () => {
      recorded.resolve();

      return launch.promise;
    };

    const looking = switchOn(loop);
    await recorded.promise;
    await pause(loop);
    expect(loop.starting(SPEC)).toBe(true);

    launch.resolve();
    await looking;
    expect(loop.starting(SPEC)).toBe(false);
    expect(await record()).toMatchObject({ state: 'paused' });

    // The start counts once automation goes on.
    await switchOn(loop, (await record()).revision);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }] });
    expect(w.sent).toHaveLength(1);
  });

  it('sends nothing for a start a stop cut short, until Continue completes it', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onRecorded = () => {
      w.state.onRecorded = undefined;

      return new Promise(() => undefined);
    };

    void switchOn(loop);
    await vi.waitFor(() => expect(w.attempts).toHaveLength(1));
    await pause(loop);

    const next = w.loop();
    await next.lookAtAll();
    expect(next.starting(SPEC)).toBe(false);
    expect(w.sent).toHaveLength(1);

    await switchOn(next, (await record()).revision);
    expect(w.sent.map(({ requestId }) => requestId)).toEqual(
      Array(2).fill(w.attempts[0]!.requestId),
    );
    expect(w.attempts).toMatchObject([{ turn: 'working' }]);
    expect(await record()).toMatchObject({ started: [{ sequence: 1 }] });
  });

  it('is ended by the owner alone', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    await pause(loop);
    w.finish();
    await switchOn(loop, 2);
    expect(w.attempts).toHaveLength(2);
  });

  it('follows a return of the Specification, and stays when the work is prepared again', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.finish();
    w.state.specificationReturn = 7;
    await loop.look(SPEC);
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({
      state: 'paused',
      pausedBy: 'specification-returned',
      standing: { kind: 'stopped', cause: 'specification-returned' },
    });

    await switchOn(loop, (await record()).revision);
    expect(w.sent).toHaveLength(2);
  });
});

describe('an attempt that ends while its agent is read', () => {
  it('is never told by the agent of the next one', async () => {
    const w = world(['one', 'one', 'one']);
    const loop = w.loop();
    await switchOn(loop);
    w.state.onActivity = () => {
      w.state.onActivity = undefined;
      w.finish();
      w.startByHand({ turn: { end: { cause: 'provider-limit' } } });
    };

    await loop.look(SPEC);
    expect(await record()).toMatchObject({
      standing: { number: 2, cause: 'provider-limit', source: 'attempt-2' },
    });
  });

  it('is not said to have an unknown outcome', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.state.onActivity = () => {
      w.state.onActivity = undefined;
      w.finish();
    };

    await loop.look(SPEC);
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
    expect(await record()).toMatchObject({ standing: { kind: 'running', number: 1 } });
  });
});

describe('stops', () => {
  it('goes on by itself after the answer', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.attempts[0]!.turn = 'asks';
    await loop.look(SPEC);
    expect(await record()).toMatchObject({ standing: { kind: 'waiting', cause: 'agent-asks' } });

    w.finish();
    await loop.look(SPEC);
    expect(w.attempts).toHaveLength(2);
  });

  it('goes on by itself once the unknown outcome of its agent is settled', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.attempts[0]!.turn = { turn: 'unknown' };
    await loop.lookAtAll();
    expect(w.sent).toHaveLength(1);
    expect(await record()).toMatchObject({
      state: 'on',
      standing: { kind: 'stopped', cause: 'agent-outcome-unknown' },
    });

    // Settled late (Sessions announce it as the end of a Turn): the step the agent finished counts.
    w.finish();
    await loop.lookAtAll();
    expect(w.attempts.map((entry) => entry.step)).toEqual(['one', 'two']);
    expect(await record()).toMatchObject({ standing: { kind: 'running' } });
  });

  it('never resumes an ended attempt, and keeps its cause and number over a restart', async () => {
    const w = world();
    await switchOn(w.loop());
    w.attempts[0]!.turn = { end: { cause: 'runtime-interrupted' } };
    await w.loop().lookAtAll();
    const first = await record();
    expect(first.standing).toMatchObject({
      number: 2,
      kind: 'stopped',
      cause: 'agent-interrupted',
      source: 'attempt-1',
    });

    await w.loop().lookAtAll();
    expect(await record()).toEqual(first);
    expect(w.sent).toHaveLength(1);
  });

  it('leaves a Task without a default agent to the owner', async () => {
    const w = world();
    w.state.option = {
      ...available,
      launch: { archetype: 'any', provider: '', model: '' },
      providerRequired: true,
    };
    const loop = w.loop();
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({
      standing: { kind: 'waiting', cause: 'tasks-need-you' },
      needsYou: [{ taskId: 'a', cause: 'agent-not-chosen' }],
    });

    let checked: Awaited<ReturnType<typeof record>> | undefined;
    w.state.onCheck = async () => {
      checked = await record();
    };

    await loop.look(SPEC);
    expect(checked).toMatchObject({ queued: [] });
  });

  it.each(['its check', 'its start'])(
    'starts a Task with another agent while the provider of the first refuses at %s',
    async (at) => {
      const w = world();
      const loop = w.loop();
      w.state.other = available;
      if (at === 'its check') {
        w.state.option = refused('provider-limit');
      } else {
        w.state.onSend = () => {
          if (w.sent.length === 1) {
            throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', refused('provider-limit'));
          }
        };
      }

      await switchOn(loop);
      expect(w.sent.at(-1)).toMatchObject({ subject: task('b') });
      expect(await record()).toMatchObject({ standing: { kind: 'running' }, needsYou: [] });
      expect((await record()).pending?.subject ?? task('b')).toEqual(task('b'));

      // Nothing else is left to start: now the limit is what is said.
      w.state.option = refused('provider-limit');
      w.finish();
      await loop.look(SPEC);
      expect(await record()).toMatchObject({
        standing: { kind: 'stopped', cause: 'provider-limit' },
        needsYou: [],
        queued: ['a'],
      });

      w.state.option = available;
      await loop.look(SPEC);
      expect(w.sent.at(-1)).toMatchObject({ subject: task('a') });
    },
  );

  it.each(['agent-unavailable', 'provider-limit'] as const)(
    'has the providers read again now and then while it waits for one (%s), and starts by itself',
    async (cause) => {
      const w = world();
      w.state.option = refused(cause);
      await switchOn(w.loop(undefined, 10));
      expect(w.count.rechecks).toBe(1);

      // The timer goes on, but not every look of it reads the providers.
      const { checks } = w.count;
      await vi.waitFor(() => expect(w.count.checks).toBeGreaterThan(checks + 2));
      expect(w.count.rechecks).toBe(1);
      expect((await record()).standing).toMatchObject({ kind: 'stopped', cause, number: 1 });

      w.state.now = '2026-12-24T12:05:00.000Z';
      await vi.waitFor(() => expect(w.count.rechecks).toBe(2));

      // A clock set back does not end the readings.
      w.state.now = '2026-12-24T11:05:00.000Z';
      await vi.waitFor(() => expect(w.count.rechecks).toBe(3));

      // What that reading or the reset changed is seen by the next look.
      w.state.option = available;
      await vi.waitFor(() => expect(w.sent).toHaveLength(1));
    },
  );

  it.each<[string, AgentOption, object]>([
    ['another Task goes on', available, { kind: 'running' }],
    [
      'something else holds the next Task',
      { kind: 'unavailable', reason: 'checkout-busy' },
      { cause: 'checkout-busy' },
    ],
  ])('has them read again also while %s', async (_name, other, said) => {
    const w = world();
    w.state.option = refused('provider-limit');
    w.state.other = other;
    await switchOn(w.loop());
    expect(w.count.rechecks).toBe(1);
    expect((await record()).standing).toMatchObject(said);
  });

  it.each([
    ['every agent has used its limit', { cause: 'limits-used-up' as const }],
    [
      'every agent but the author of the judged work has',
      { cause: 'none-suitable' as const, suitableAfterLimit: true as const },
    ],
  ])('stops while %s, and starts after the reset', async (_name, why) => {
    const w = world();
    const loop = w.loop();
    w.state.option = {
      ...available,
      launch: { archetype: 'any', provider: '', model: '' },
      providerRequired: true,
      recommendation: {
        state: 'none',
        ...why,
        excluded: [{ provider: 'one', reason: 'limit-used-up' }],
      },
    };
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    const { standing, needsYou } = await record();
    expect(standing).toMatchObject({ kind: 'stopped', cause: 'provider-limit' });
    expect(needsYou).toEqual([]);

    w.state.option = available;
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
  });

  it.each([
    ['checkout-busy', {}, 'waiting', 'checkout-busy'],
    [
      'checkout-busy',
      { holder: { kind: 'agent-outcome-unknown', redacted: true } },
      'stopped',
      'agent-outcome-unknown',
    ],
    ['checkout-busy', { cause: 'holder-outcome-unknown' }, 'stopped', 'agent-outcome-unknown'],
    ['agent-limit', {}, 'waiting', 'agent-limit'],
    ['agent-limit', { cause: 'holder-outcome-unknown' }, 'stopped', 'agent-outcome-unknown'],
    ['provider-not-ready', { checking: true }, 'waiting', 'provider-checking'],
    ['provider-not-ready', { cause: 'provider-limit' }, 'stopped', 'provider-limit'],
    ['provider-not-ready', { cause: 'agent-unavailable' }, 'stopped', 'agent-unavailable'],
    ['dirty-baseline', {}, 'stopped', 'uncommitted-changes'],
  ])('holds a start for %s %o', async (reason, extra, kind, cause) => {
    const w = world();
    const loop = w.loop();
    w.state.option = { kind: 'unavailable', reason, ...extra } as AgentOption;
    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ standing: { kind, cause } });

    w.state.option = available;
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
  });

  it('starts nothing for a person who may not run agents any more', async () => {
    const w = world();
    w.state.manage = false;
    await switchOn(w.loop());
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ standing: { kind: 'stopped', cause: 'not-allowed' } });
  });

  it('starts nothing when that right is taken away while the start is prepared', async () => {
    const w = world();
    w.state.onCheck = () => {
      w.state.manage = false;
    };

    await switchOn(w.loop());
    expect(w.sent).toHaveLength(0);
    const { pending, standing: said } = await record();
    expect(pending).toBeUndefined();
    expect(said).toMatchObject({ kind: 'stopped', cause: 'not-allowed' });
  });

  it('takes back a start under way when that right is taken away', async () => {
    const w = world();
    w.state.onSend = () => {
      w.state.manage = false;
    };

    await switchOn(w.loop());
    expect(w.sent).toHaveLength(1);
    expect(w.attempts).toHaveLength(0);
    const { pending, standing: said } = await record();
    expect(pending).toBeUndefined();
    expect(said).toMatchObject({ kind: 'stopped', cause: 'not-allowed' });
    expect(w.failures).toEqual([]);
  });

  it('starts nothing for a Task taken out of the choice while its start is prepared', async () => {
    const w = world();
    const loop = w.loop();
    w.state.onCheck = async () => {
      w.state.onCheck = undefined;
      const { revision } = await record();
      await loop.set(SPEC, { state: 'on', tasks: ['b'], expectedRevision: revision }, 'someone');
    };

    await switchOn(loop);
    expect(w.sent).toHaveLength(0);
    expect(await record()).toMatchObject({ state: 'on', scope: { tasks: ['b'] } });
    expect((await record()).pending).toBeUndefined();
  });

  it('has no standing from a switch-on until the first look, which counts on', async () => {
    const w = world();
    const loop = w.loop();
    w.state.option = refused('provider-limit');
    await switchOn(loop);
    expect((await record()).standing).toMatchObject({ cause: 'provider-limit', number: 1 });

    const again = { state: 'on' as const, tasks: ['a'], expectedRevision: 1 };
    expect(await loop.set(SPEC, again, 'someone')).not.toHaveProperty('standing');
    await loop.look(SPEC);
    expect((await record()).standing).toMatchObject({ cause: 'provider-limit', number: 2 });

    // A pause keeps what was found.
    expect((await pause(loop)).standing).toMatchObject({ number: 2 });
  });

  it('says that the first look after each switch-on failed, however often it failed before', async () => {
    const w = world();
    const loop = w.loop();
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 0 }, 'someone');
    w.state.unreadable = new Error('git');
    for (let look = 1; look <= 5; look += 1) {
      await loop.look(SPEC);
      expect((await record()).standing).toMatchObject({ cause: 'look-failed', number: 1 });
    }

    w.state.unreadable = undefined;
    await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision: 1 }, 'someone');
    w.state.unreadable = new Error('git');
    await loop.look(SPEC);
    expect((await record()).standing).toMatchObject({ cause: 'look-failed', number: 2 });
    expect(w.failures).toHaveLength(3);
  });

  it('counts another request as another standing', async () => {
    const w = world();
    const loop = w.loop();
    w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-1' };
    await switchOn(loop);
    await loop.look(SPEC);
    expect((await record()).standing?.number).toBe(1);

    w.state.needs = { taskId: 'a', cause: 'decision-request', source: 'note-2' };
    await loop.look(SPEC);
    expect((await record()).standing?.number).toBe(2);
  });

  it('reports a look that failed and does not reject', async () => {
    const w = world();
    const store = files();
    const loop = w.loop({ ...store, read: () => Promise.reject(new Error('disk')) });
    await loop.look(SPEC);
    expect(w.failures).toHaveLength(1);
  });
});

describe('a Specification that does not exist', () => {
  const missing = new SpecificationError('SPEC_NOT_FOUND', 'none');

  it('is refused, whatever the change, and nothing is written', async () => {
    const w = world();
    w.state.unreadable = missing;
    for (const state of ['on', 'paused', 'off'] as const) {
      await expect(
        w.loop().set(SPEC, { state, tasks: [], expectedRevision: 0 }, 'someone'),
      ).rejects.toBe(missing);
    }

    expect(await files().list()).toEqual([]);
  });

  it('switches automation off', async () => {
    const w = world();
    const loop = w.loop();
    await switchOn(loop);
    w.state.unreadable = missing;
    await loop.look(SPEC);
    expect(await record()).toMatchObject({ state: 'off', revision: 2 });
    expect(w.failures).toEqual([]);
  });
});

describe('the choice', () => {
  it('refuses a Task that is not approved, an unknown one, none, and an old revision', async () => {
    const loop = world().loop();
    const set = (tasks: string[], expectedRevision = 0) =>
      loop.set(SPEC, { state: 'on', tasks, expectedRevision }, 'someone');
    await expect(set(['draft'])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set(['other'])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set([])).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
    await expect(set(['a'], 4)).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
    expect(await files().list()).toEqual([]);
  });

  it('counts the completed Tasks again when the choice changes, and only then', async () => {
    const w = world(['one']);
    const loop = w.loop();
    const change = async (state: 'on' | 'paused' | 'off', tasks: string[]) => {
      const { revision } = await record();
      const { progress } = await loop.set(
        SPEC,
        { state, tasks, expectedRevision: revision },
        'someone',
      );
      expect(progress.completed).toBeLessThanOrEqual(progress.total);

      return progress;
    };

    await loop.set(SPEC, { state: 'on', tasks: ['a', 'b'], expectedRevision: 0 }, 'someone');
    await loop.look(SPEC);
    await change('paused', ['a', 'b']);
    w.finish();
    await loop.look(SPEC);
    expect((await record()).progress).toEqual({ completed: 1, total: 2 });

    // Neither waits for the workflow, which may not even be readable.
    w.state.unreadable = new Error('git');
    expect(await change('paused', ['a', 'b'])).toEqual({ completed: 1, total: 2 });
    expect(await change('off', ['b', 'a'])).toEqual({ completed: 1, total: 2 });

    w.state.unreadable = undefined;
    expect(await change('on', ['a', 'b'])).toEqual({ completed: 1, total: 2 });
    expect(await change('paused', ['b'])).toEqual({ completed: 0, total: 1 });
    expect(await change('paused', ['b', 'a'])).toEqual({ completed: 1, total: 2 });
    expect(await change('off', [])).toEqual({ completed: 0, total: 0 });
  });

  it('keeps the person of the last switch-on when another one pauses', async () => {
    const loop = world().loop();
    await switchOn(loop);
    const paused = await loop.set(
      SPEC,
      { state: 'paused', tasks: ['a'], expectedRevision: 1 },
      'another',
    );
    expect(paused.principal).toBe('someone');
  });
});
