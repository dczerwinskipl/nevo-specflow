import { isDeepStrictEqual } from 'node:util';

import type { AutomationCause } from '@nevo/specflow-contracts/automation';
import {
  GIT_OPERATION_IN_PROGRESS,
  SpecificationError,
  type AutomationCarryOut,
  type AutomationStart,
} from '@nevo/specflow-engine';

import type { RequestAuthorization } from '../auth';
import type { AutomationLoopDependencies } from './dependencies';
import type { AutomationRecord } from './record';
import {
  foundIn,
  progressOf,
  standingOf,
  switchedOff,
  type Standing,
  type Standings,
} from './standing';
import type { StartJudgement } from './start';
import type { Starter } from './starter';
import { DAMAGED, type StoredAutomation } from './store';
import { turnsOf } from './turns';
import { readOutsideGitOperation, type AutomationView } from './view';

/** What one look did. */
export type Look = 'done' | 'started' | 'changed';

/** What the last looks at a Specification saw; it only matters while this Runtime runs. */
export interface Seen {
  /** Looks that failed one after another. */
  failures: number;
  /** An open attempt whose Turn was not sent yet: a start being made, or one that was cut short. */
  unsent?: string;
  /** The attempt whose start was completed with an error: an unsent Turn of it is no start being made. */
  failedStart?: string;
  /** The start the uncommitted changes refused, with the digest of the checkout then. */
  refused?: { readonly start: string; readonly changes: string };
}

/**
 * How long automation goes by the last reading of the providers while a Task waits for one. A reading can
 * start their programs, so it is not made at every look.
 */
const RECHECK_PROVIDERS_MS = 5 * 60_000;

/** One look at a Specification: what is next, and at most one start. */
export function createLook({
  store,
  views,
  agents,
  changesDigest,
  gitOperation,
  recheckProviders: recheck,
  now,
  updateLooked,
  said,
  stood,
  authorized,
  starter: { start, carryOut: startForDecision, settle },
}: Pick<
  AutomationLoopDependencies,
  'store' | 'views' | 'agents' | 'changesDigest' | 'gitOperation' | 'recheckProviders'
> &
  Pick<AutomationRecord, 'updateLooked'> &
  Standings & {
    readonly now: () => string;
    readonly authorized: (record: StoredAutomation) => RequestAuthorization | undefined;
    readonly starter: Starter;
  }) {
  let recheckedAt = Number.NEGATIVE_INFINITY;

  async function lookOnce(
    specId: string,
    seen: Seen,
    timed: boolean,
    lastTry: boolean,
  ): Promise<Look> {
    let record = await store.read(specId);
    if (record === undefined || record === DAMAGED || record.state === 'off') {
      return 'done';
    }

    const read = await readOutsideGitOperation({ views, gitOperation }, specId);
    if (read.kind === 'git-operation') {
      // Paused has nothing to say about it.
      if (record.state === 'on') {
        await updateLooked(record, (stored) =>
          stood(stored, { kind: 'waiting', cause: GIT_OPERATION_IN_PROGRESS }, stored.needsYou),
        );
      }

      return 'done';
    }

    if (read.kind === 'failed' && !isMissing(read.error)) {
      throw read.error;
    }

    const view = read.kind === 'view' ? read.view : undefined;
    if (!view) {
      await updateLooked(record, (stored) => switchedOff(stored, stored.progress));

      return 'done';
    }

    const progress = progressOf(view, record.scope.tasks);
    if (record.state === 'paused') {
      // A step an agent finishes while paused still counts.
      if (record.progress.completed !== progress.completed) {
        await updateLooked(record, (stored) => ({ ...stored, progress }));
      }

      return 'done';
    }

    if (view.ended) {
      await updateLooked(record, (stored) => switchedOff(stored, progress));

      return 'done';
    }

    if (view.specificationReturn > record.specificationReturn) {
      await updateLooked(record, (stored) => ({
        ...stood(stored, { kind: 'stopped', cause: 'specification-returned' }, []),
        revision: stored.revision + 1,
        state: 'paused',
        pausedBy: 'specification-returned',
        specificationReturn: view.specificationReturn,
        queued: [],
        missing: [],
        progress,
      }));

      return 'done';
    }

    const authz = authorized(record);
    const turns = await turnsOf(agents, view.open);
    if (turns.outdated && !lastTry) {
      return 'changed';
    }

    const before = seen.unsent;
    seen.unsent = [...turns.unsent][0] ?? turns.starting;
    if (record.pending) {
      const settled = await settle(record, record.pending, view, turns, seen);
      if (settled === 'started' || settled === 'changed') {
        return settled;
      }

      if ('cause' in settled) {
        const { standing: kind, cause } = settled;
        const decision = view.decide({
          scope: record.scope,
          turns: turns.states,
          started: record.started,
        });
        await updateLooked(record, (stored) => said(stored, decision, { kind, cause }, progress));

        return 'done';
      }

      record = settled;
    }

    const left = new Map<string, 'agent-not-chosen' | 'session-unavailable'>();
    /** Tasks whose own agent cannot start now: others may, with another one. */
    const passed = new Map<string, Extract<StartJudgement, { kind: 'held' }>>();
    for (;;) {
      const input = {
        scope: record.scope,
        turns: turns.states,
        started: record.started,
        leftToOwner: left,
      };
      const passedOver = new Set(passed.keys());
      const { next, carryOut } = view.decide({ ...input, passedOver });
      // What is said keeps the Tasks passed over: automation starts them itself later.
      const decision = view.decide(input);
      const say = (standing: Standing) =>
        updateLooked(record, (stored) => said(stored, decision, standing, progress));
      if (carryOut) {
        const outcome = await startForDecision(record, carryOut, () =>
          stillNext(record, { carryOut }, input),
        );
        if (outcome.kind === 'started') {
          return 'started';
        }

        if (outcome.kind === 'held') {
          if (WAITS_FOR_PROVIDER.has(outcome.cause)) {
            recheckProviders();
          }

          await say({ kind: outcome.standing, cause: outcome.cause });

          return 'done';
        }

        if (lastTry) {
          await say({ kind: 'stopped', cause: 'start-refused' });

          return 'done';
        }

        return 'changed';
      }

      const [unready] = passed.values();
      if (!next && unready) {
        await say({ kind: unready.standing, cause: unready.cause });

        return 'done';
      }

      if (!next) {
        const { source } = decision.standing;
        if (
          source !== undefined &&
          turns.unsent.has(source) &&
          seen.failedStart !== source &&
          !(timed && before === source)
        ) {
          // Perhaps a start made by hand just now: it is a stop only when it still is one later.
          return 'done';
        }

        await say(standingOf(decision, turns.ends));

        return 'done';
      }

      if (!authz) {
        await say({ kind: 'stopped', cause: 'not-allowed' });

        return 'done';
      }

      // The check can take a while, and a reader follows by this what ended before it. A Task that the
      // last check left to the owner is not queued before this one says otherwise.
      await updateLooked(record, (stored) => {
        const found = foundIn(decision);
        const leftBefore = new Set(
          stored.needsYou.flatMap(({ taskId, cause }) =>
            cause === 'agent-not-chosen' || cause === 'session-unavailable' ? [taskId] : [],
          ),
        );

        return {
          ...stored,
          ...found,
          queued: found.queued.filter((taskId) => !leftBefore.has(taskId)),
          progress,
        };
      });

      const same = JSON.stringify(next);
      const changes =
        timed && record.standing?.cause === 'uncommitted-changes'
          ? await changesDigest(specId).catch(() => undefined)
          : undefined;
      if (
        changes !== undefined &&
        seen.refused?.start === same &&
        seen.refused.changes === changes
      ) {
        await say({ kind: 'stopped', cause: 'uncommitted-changes' });

        return 'done';
      }

      const looked = record;
      const outcome = await start(looked, next, authz, () =>
        stillNext(looked, { next }, { ...input, passedOver }),
      );
      if (outcome.kind === 'started') {
        return 'started';
      }

      if ('cause' in outcome && WAITS_FOR_PROVIDER.has(outcome.cause)) {
        recheckProviders();
      }

      if (outcome.kind === 'left' && next.subject.kind === 'task') {
        left.set(next.subject.taskId, outcome.cause);
        continue;
      }

      if (
        outcome.kind === 'held' &&
        next.subject.kind === 'task' &&
        AGENT_NOT_READY.has(outcome.cause)
      ) {
        passed.set(next.subject.taskId, outcome);
        continue;
      }

      if (outcome.kind === 'held') {
        seen.refused =
          outcome.cause === 'uncommitted-changes' && changes !== undefined
            ? { start: same, changes }
            : undefined;
        await say({ kind: outcome.standing, cause: outcome.cause });

        return 'done';
      }

      if (lastTry) {
        await say({ kind: 'stopped', cause: 'start-refused' });

        return 'done';
      }

      return 'changed';
    }
  }

  function recheckProviders(): void {
    const at = Date.parse(now());
    // Also after the clock was set back, instead of waiting until it has caught up.
    if (Math.abs(at - recheckedAt) >= RECHECK_PROVIDERS_MS) {
      recheckedAt = at;
      recheck?.();
    }
  }

  /** The decision made again just before the start: a request or a return may have come meanwhile. */
  async function stillNext(
    record: StoredAutomation,
    expected: { readonly next?: AutomationStart; readonly carryOut?: AutomationCarryOut },
    input: Parameters<AutomationView['decide']>[0],
  ): Promise<boolean> {
    const view = await views(record.specId);
    const { next, carryOut } = view.decide(input);

    return (
      !view.ended &&
      view.specificationReturn <= record.specificationReturn &&
      isDeepStrictEqual({ next, carryOut }, { next: undefined, carryOut: undefined, ...expected })
    );
  }

  return lookOnce;
}

const isMissing = (error: unknown) =>
  error instanceof SpecificationError && error.code === 'SPEC_NOT_FOUND';

/** The agent of one Task cannot start: that says nothing about a Task with another agent. */
const AGENT_NOT_READY: ReadonlySet<AutomationCause> = new Set([
  'provider-limit',
  'agent-unavailable',
]);

/** What another reading of the providers may end. */
const WAITS_FOR_PROVIDER: ReadonlySet<AutomationCause> = new Set([
  ...AGENT_NOT_READY,
  'provider-checking',
  'agent-not-chosen',
]);
