import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import {
  type AgentOption,
  type AutomationCarryOut,
  type AutomationDecision,
  type AutomationInput,
  type OpenAgentAttempt,
  type UnfinishedGitOperation,
  type WorkflowSubject,
} from '@nevo/specflow-engine';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import type { RequestAuthorization } from '../auth';
import type { AutomationAgents, AutomationLoopDependencies } from './dependencies';
import { createAutomationLoop, type AutomationLoop } from './loop';
import { createFileAutomationStore, type AutomationStore, type StoredAutomation } from './store';
import type { AutomationView } from './view';

export const SPEC = 'spec-1';
export const task = (taskId: string): WorkflowSubject => ({ kind: 'task', specId: SPEC, taskId });
export const available: AgentOption = {
  kind: 'available',
  launch: { archetype: 'any', provider: 'p', model: 'm', effort: 'high' },
};

const loops: AutomationLoop[] = [];
/** Has the cleanup stop the loop and wait for its looks. */
export function untilCleanup(loop: AutomationLoop): AutomationLoop {
  loops.push(loop);

  return loop;
}

const cuts: (() => void)[] = [];
/** For a start cut short by a stop of the Runtime: it never goes on in the test, and fails after it. */
export const cutShort = () =>
  new Promise<never>((_resolve, reject) => {
    cuts.push(() => reject(new Error('the test is over')));
  });

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'automation-'));
});
afterEach(async () => {
  const stopped = loops.splice(0);
  for (const loop of stopped) {
    loop.stop();
  }

  for (const cut of cuts.splice(0)) {
    cut();
  }

  // A look under way still writes its record; a stopped loop waits for it here and begins no other.
  await Promise.all(stopped.map((loop) => loop.lookAtAll()));
  await rm(directory, { recursive: true, force: true });
});

export interface Attempt {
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
    /** Ended its Turn for the owner's answer to the change of its Task. */
    | 'asks for its Task'
    | 'starting'
    | 'unsent'
    | 'finished'
    | { readonly end: AgentTurnEnd }
    | { readonly turn: 'unknown' };
}

/** For a loop that meets no decision. */
export const noDecisions: AutomationLoopDependencies['decisions'] = {
  carryOut: () => Promise.reject(new Error('no decision to carry out')),
  leaveToOwner: () => Promise.reject(new Error('no decision to carry out')),
};

/**
 * One Task with steps that follow each other, its run and its agent. The Task ends when no step is
 * left. `loop()` is a Runtime over the same files.
 */
export function world(steps: string[] = ['one', 'two'], specId = SPEC) {
  const taskHere = (taskId: string): WorkflowSubject => ({ kind: 'task', specId, taskId });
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
    /** A decision that waits for an agent of its own. */
    carryOut: undefined as AutomationCarryOut | undefined,
    /** Runs when an agent is asked for the decision, before it is still wanted; it may throw. */
    onCarryOut: undefined as (() => void | Promise<void>) | undefined,
    /** No agent ran for the start of automation before. */
    carriedOutAgain: false,
    now: '2026-12-24T12:00:00.000Z',
    /** The Specification cannot be read. */
    unreadable: undefined as Error | undefined,
    /** Its checkout is in the middle of it. */
    gitOperation: undefined as UnfinishedGitOperation | undefined,
    /** Runs when the workflow is read. */
    onRead: undefined as (() => void | Promise<void>) | undefined,
    changes: 'some',
  };
  const count = { views: 0, checks: 0, rechecks: 0 };
  const sent: Parameters<AutomationAgents['startAgentStepExecution']>[0][] = [];
  const carriedOut: Parameters<AutomationLoopDependencies['decisions']['carryOut']>[0][] = [];
  const leftToOwner: string[] = [];
  const failures: unknown[] = [];
  const last = () => attempts.at(-1);
  const openAttempt = (): OpenAgentAttempt[] => {
    const attempt = last();

    return attempt && !attempt.person && attempt.turn !== 'finished'
      ? [
          {
            subject: taskHere(attempt.step === 'other' ? 'b' : 'a'),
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

    if (state.carryOut) {
      return { ...base, standing: { kind: 'running' }, carryOut: state.carryOut };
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
        ...(free
          ? { next: { subject: taskHere('b'), step: 'other', kind: 'first', after: 0 } }
          : {}),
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
          next: { subject: taskHere('a'), step, kind: 'continue', after: last()?.sequence ?? 0 },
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
    turnAdmitted: () => Promise.resolve(),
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
              : turn === 'asks for its Task'
                ? {
                    turn: 'ended',
                    endedAt: 't',
                    end: { cause: 'no-result' },
                    waitingForOwner: true,
                  }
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

  const decisions: AutomationLoopDependencies['decisions'] = {
    async carryOut(request) {
      await state.onCarryOut?.();
      await request.stillWanted?.();
      carriedOut.push(request);
      state.carryOut = undefined;

      return {
        sessionId: 'session',
        turnId: 'turn',
        ...(state.carriedOutAgain ? { again: true as const } : {}),
      };
    },
    leaveToOwner(_specId, _noteId, decisionId) {
      leftToOwner.push(decisionId);
      state.carryOut = undefined;

      return Promise.resolve();
    },
  };

  return {
    /** For a loop over more than one Specification. */
    view,
    agents,
    attempts,
    state,
    sent,
    /** The starts for decisions. */
    carriedOut,
    leftToOwner,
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
      return untilCleanup(
        createAutomationLoop({
          store,
          views: async () => {
            count.views += 1;
            await state.onRead?.();
            if (state.unreadable) {
              throw state.unreadable;
            }

            return view();
          },
          changesDigest: () => Promise.resolve(state.changes),
          gitOperation: () => Promise.resolve(state.gitOperation),
          recheckProviders: () => {
            count.rechecks += 1;
          },
          ...(lookAgainAfterMs !== undefined ? { lookAgainAfterMs } : {}),
          agents,
          decisions,
          authorizePrincipal: () =>
            ({ can: () => state.manage }) as unknown as RequestAuthorization,
          onFailure: (_specId, error) => failures.push(error),
          now: () => new Date(state.now),
        }),
      );
    },
  };
}

export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly agent?: AgentOption,
  ) {
    super(code);
  }
}

export const refused = (cause: 'provider-limit' | 'agent-unavailable') =>
  ({ kind: 'unavailable', reason: 'provider-not-ready', cause }) as AgentOption;

/** The files of this test, also for a write that comes after it. */
export const files = () => {
  const own = directory;

  return createFileAutomationStore(() => own);
};

export const record = async (specId = SPEC) => (await files().read(specId)) as StoredAutomation;
/** Puts `text` in place of the record. */
export const damage = (text = '{"version":1,') => writeFile(join(directory, `${SPEC}.json`), text);
const copy = () => join(directory, `${SPEC}.json.damaged`);
export const damagedCopy = () => readFile(copy(), 'utf8');
/** Something else stands where the copy would go. */
export const blockDamagedCopy = () => mkdir(copy());
export const switchOn = async (loop: AutomationLoop, expectedRevision = 0) => {
  await loop.set(SPEC, { state: 'on', tasks: ['a'], expectedRevision }, 'someone');
  await loop.look(SPEC);
};

export const standing = (expected: object) =>
  vi.waitFor(async () => expect((await record()).standing).toMatchObject(expected));
/** No look comes by itself. */
export const quiet = async (w: ReturnType<typeof world>) => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const { views } = w.count;
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(w.count.views).toBe(views);
};

export const pause = async (loop: AutomationLoop) =>
  loop.set(
    SPEC,
    { state: 'paused', tasks: ['a'], expectedRevision: (await record()).revision },
    'someone',
  );
