import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type {
  AutomationCause,
  AutomationStanding,
  SetAutomationRequest,
} from '@nevo/specflow-contracts/automation';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import {
  SpecificationError,
  WorkflowError,
  type AutomationDecision,
  type AutomationStart,
  type AutomationTurn,
  type OpenAgentAttempt,
} from '@nevo/specflow-engine';

import type { AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import { specScope } from '../specs';
import { attemptOf, endCause, judgeOption, judgeRefusal, type StartJudgement } from './start';
import type { AutomationStore, PendingStart, StoredAutomation } from './store';
import type { AutomationView, AutomationViews } from './view';

/** The one way an agent starts, with its check. The composition supplies agent step execution. */
export interface AutomationAgents extends Pick<
  AgentStepExecution,
  'check' | 'startAgentStepExecution' | 'turnActivity' | 'startedBy'
> {
  /** A refusal in the workflow vocabulary; `undefined` for an unexpected failure. */
  refusal(error: unknown): Parameters<typeof judgeRefusal>[0];
}

export interface AutomationLoopDependencies {
  readonly store: AutomationStore;
  readonly views: AutomationViews;
  readonly agents: AutomationAgents;
  readonly projectId?: () => string | undefined;
  /** The current rights of the person automation starts agents for. */
  readonly authorizePrincipal: (principal: string) => RequestAuthorization | undefined;
  /** Tells cheaply whether the checkout's commit or uncommitted paths changed. */
  readonly changesDigest: (specId: string) => Promise<string | undefined>;
  /**
   * Has the providers read again; never awaited. A start asks its provider itself, but none is made on
   * one that is known not to be ready, and nobody may have a page open that reads them.
   */
  readonly recheckProviders?: () => void;
  readonly onFailure: (specId: string, error: unknown) => void;
  readonly now?: () => Date;
  /** Test seam: how long after a look that found a hold it looks again. */
  readonly lookAgainAfterMs?: number;
}

export interface AutomationLoop {
  /**
   * Looks at the Specification and makes the next start, if there is one. One look at a time: a call
   * during a look makes it look once more. It never rejects.
   */
  look(specId: string): Promise<void>;
  /** `look` at every Specification with automation: the places for agents are shared. */
  lookAtAll(): Promise<void>;
  /** The owner's change. The caller looks afterwards. */
  set(specId: string, request: SetAutomationRequest, principal: string): Promise<StoredAutomation>;
  /** A start is being made now: until it is taken back, fails or its agent works. */
  starting(specId: string): boolean;
  /** The Runtime is shutting down: no further look and start. */
  stop(): void;
}

/** What one look did. */
type Look = 'done' | 'started' | 'changed';

/** The open attempts with what their agents do, from the Sessions. */
interface Turns {
  readonly states: ReadonlyMap<string, AutomationTurn>;
  readonly ends: ReadonlyMap<string, AutomationCause>;
  /** Attempts whose first Turn was never sent. */
  readonly unsent: ReadonlySet<string>;
  /** An attempt whose Turn is being sent now. It counts as working, but its start may still fail. */
  readonly starting?: string;
  /** An attempt ended while they were read, so what they say is about another state of the run. */
  readonly outdated: boolean;
}

/** What the last looks at a Specification saw; it only matters while this Runtime runs. */
interface Seen {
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
 * A change outside this Runtime (the CLI, Git in a terminal, a provider signed in again) and a look
 * that failed announce nothing, so a Specification that waits is looked at again after this time.
 */
const LOOK_AGAIN_MS = 60_000;

/**
 * How long automation goes by the last reading of the providers while a Task waits for one. A reading can
 * start their programs, so it is not made at every look.
 */
const RECHECK_PROVIDERS_MS = 5 * 60_000;

/** Failed looks in a row before the owner is told. */
const FAILED_LOOKS_MAX = 3;

/** Looks made again because the run changed in between, before that is said as a refused start. */
const CHANGED_LOOKS_MAX = 3;

export function createAutomationLoop(dependencies: AutomationLoopDependencies): AutomationLoop {
  const { store, views, agents } = dependencies;
  const now = () => (dependencies.now?.() ?? new Date()).toISOString();
  const looks = new Map<string, { again: boolean; timed: boolean; done: Promise<void> }>();
  const seenOf = new Map<string, Seen>();
  /** The Specifications to look at again, and the one timer for all of them. */
  const held = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let recheckedAt = Number.NEGATIVE_INFINITY;
  const writes = new Map<string, Promise<unknown>>();
  /** The Specifications with a start being made. A look makes one at a time. */
  const startingIn = new Set<string>();
  let stopping = false;

  /**
   * Reads, changes and writes the record of a Specification, one change at a time. The owner's Pause
   * waits only for such a change, never for a start. `change` returns nothing to leave it as it is.
   */
  function update(
    specId: string,
    change: (record: StoredAutomation | undefined) => StoredAutomation | undefined,
  ): Promise<StoredAutomation | undefined> {
    const run = (writes.get(specId) ?? Promise.resolve()).then(async () => {
      const stored = await store.read(specId);
      const changed = change(stored);
      if (changed && !isDeepStrictEqual(changed, stored)) {
        await store.write(changed);
      }

      return changed;
    });
    const tail = run.catch(() => undefined);
    writes.set(specId, tail);
    void tail.then(() => {
      if (writes.get(specId) === tail) {
        writes.delete(specId);
      }
    });

    return run;
  }

  /** `update` of the record a look goes by; nothing once the owner changed it meanwhile. */
  const updateLooked = (
    looked: StoredAutomation,
    change: (record: StoredAutomation) => StoredAutomation,
  ) =>
    update(looked.specId, (record) =>
      record?.state === looked.state && record.revision === looked.revision
        ? change(record)
        : undefined,
    );

  /** `timed`: nothing is known to have changed, so an expensive check may be left out. */
  function look(specId: string, timed = false): Promise<void> {
    const running = looks.get(specId);
    if (running) {
      running.again = true;
      running.timed &&= timed;

      return running.done;
    }

    const entry = { again: true, timed, done: Promise.resolve() };
    looks.set(specId, entry);
    entry.done = lookUntilSettled(specId, entry);

    return entry.done;
  }

  async function lookUntilSettled(
    specId: string,
    entry: { again: boolean; timed: boolean },
  ): Promise<void> {
    const seen = seenOf.get(specId) ?? { failures: 0 };
    seenOf.set(specId, seen);
    let changed = 0;
    try {
      do {
        while (entry.again && !stopping) {
          const { timed } = entry;
          entry.again = false;
          entry.timed = true;
          try {
            const result = await lookOnce(specId, seen, timed, changed >= CHANGED_LOOKS_MAX);
            seen.failures = 0;
            changed = result === 'changed' ? changed + 1 : 0;
            if (result !== 'done') {
              entry.again = true;
              entry.timed = false;
            }
          } catch (error) {
            await failed(specId, seen, error);
          }
        }

        await lookAgainLater(specId, seen);
      } while (entry.again && !stopping);
    } finally {
      // Nothing may be awaited since the last check of `again`: a look asked for in between is lost.
      looks.delete(specId);
    }
  }

  /**
   * Reports a failed look. One that keeps failing also becomes the standing the owner reads, and so does
   * the first one after a switch-on, which the owner waits for.
   */
  async function failed(specId: string, seen: Seen, error: unknown): Promise<void> {
    seen.failures += 1;
    if (seen.failures <= FAILED_LOOKS_MAX) {
      dependencies.onFailure(specId, error);
    }

    await update(specId, (stored) =>
      stored?.state === 'on' && (seen.failures >= FAILED_LOOKS_MAX || !stored.standing)
        ? stood(stored, { kind: 'stopped', cause: 'look-failed' }, stored.needsYou)
        : undefined,
    ).catch((unwritten: unknown) => {
      if (seen.failures === FAILED_LOOKS_MAX) {
        dependencies.onFailure(specId, unwritten);
      }
    });
  }

  /**
   * Keeps the timer for a Specification while something holds its automation, or its last look failed.
   * Not while an agent works (its Turn announces its end), and not while automation is paused or off.
   */
  async function lookAgainLater(specId: string, seen: Seen): Promise<void> {
    const record = await store.read(specId).catch(() => undefined);
    const holds =
      record?.state === 'on' &&
      (seen.unsent !== undefined ||
        (record.standing?.kind !== 'running' && record.standing?.kind !== 'finished'));
    if (holds || (seen.failures > 0 && (record === undefined || record.state === 'on'))) {
      held.add(specId);
    } else {
      held.delete(specId);
    }

    if (held.size === 0 || stopping) {
      clearTimeout(timer);
      timer = undefined;
    } else {
      timer ??= setTimeout(() => {
        timer = undefined;
        const again = [...held];
        held.clear();
        for (const heldId of again) {
          void look(heldId, true);
        }
      }, dependencies.lookAgainAfterMs ?? LOOK_AGAIN_MS).unref();
    }
  }

  async function lookOnce(
    specId: string,
    seen: Seen,
    timed: boolean,
    lastTry: boolean,
  ): Promise<Look> {
    let record = await store.read(specId);
    if (!record || record.state === 'off') {
      return 'done';
    }

    const view = await views(specId).catch((error: unknown) => {
      if (error instanceof SpecificationError && error.code === 'SPEC_NOT_FOUND') {
        return undefined;
      }

      throw error;
    });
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
    const turns = await turnsOf(view.open);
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
      const { next } = view.decide({ ...input, passedOver });
      // What is said keeps the Tasks passed over: automation starts them itself later.
      const decision = view.decide(input);
      const say = (standing: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>) =>
        updateLooked(record, (stored) => said(stored, decision, standing, progress));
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

        await say(standingOf(decision, turns));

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
          ? await dependencies.changesDigest(specId).catch(() => undefined)
          : undefined;
      if (
        changes !== undefined &&
        seen.refused?.start === same &&
        seen.refused.changes === changes
      ) {
        await say({ kind: 'stopped', cause: 'uncommitted-changes' });

        return 'done';
      }

      const judged = await prepare(next, authz);
      const outcome =
        judged.kind !== 'start'
          ? judged
          : (await stillNext(record, next, { ...input, passedOver }))
            ? await start(record, next, judged.start)
            : ({ kind: 'changed' } as const);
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

  /** What the person automation starts agents for may do now, if they may run agents. */
  function authorized({ principal, specId }: StoredAutomation): RequestAuthorization | undefined {
    const authz = dependencies.authorizePrincipal(principal);

    return authz?.can({
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.Manage,
      scope: specScope(dependencies.projectId?.(), specId),
    }) === true
      ? authz
      : undefined;
  }

  function recheckProviders(): void {
    const at = Date.parse(now());
    // Also after the clock was set back, instead of waiting until it has caught up.
    if (Math.abs(at - recheckedAt) >= RECHECK_PROVIDERS_MS) {
      recheckedAt = at;
      dependencies.recheckProviders?.();
    }
  }

  /** The decision made again just before the start: a request or a return may have come meanwhile. */
  async function stillNext(
    record: StoredAutomation,
    next: AutomationStart,
    input: Parameters<AutomationView['decide']>[0],
  ): Promise<boolean> {
    const view = await views(record.specId);

    return (
      !view.ended &&
      view.specificationReturn <= record.specificationReturn &&
      isDeepStrictEqual(view.decide(input).next, next)
    );
  }

  async function turnsOf(open: readonly OpenAgentAttempt[]): Promise<Turns> {
    const states = new Map<string, AutomationTurn>();
    const ends = new Map<string, AutomationCause>();
    const unsent = new Set<string>();
    let starting: string | undefined;
    let outdated = false;
    for (const { attemptId, subject, step, attempt } of open) {
      if (attemptId === undefined) {
        continue;
      }

      const turn = await agents.turnActivity(subject, { waiting: true });
      if (turn?.step !== step || turn.attempt !== attempt) {
        outdated = true;
        continue;
      }

      if (turn.turn === 'working' || turn.turn === 'stopping' || turn.applying) {
        states.set(attemptId, turn.waitingForOwner ? 'asks' : 'working');
        if (turn.starting) {
          starting = attemptId;
        }
      } else if (turn.turn !== 'unknown' && turn.turn !== 'unrecorded') {
        states.set(attemptId, 'ended');
        ends.set(attemptId, endCause(turn));
        if (!turn.end && turn.endedAt === undefined) {
          unsent.add(attemptId);
        }
      }
    }

    return { states, ends, unsent, outdated, ...(starting !== undefined ? { starting } : {}) };
  }

  /**
   * What became of the last start, from the run: its own newer attempt of the step means that it
   * happened, and it is never made again. When its Turn was never sent, the same request completes it,
   * once; a busy checkout or no free place is no such try, and the entry stays.
   * Without such an attempt nothing was started, and the decision is simply made again.
   */
  async function settle(
    record: StoredAutomation,
    pending: PendingStart,
    view: AutomationView,
    turns: Turns,
    seen: Seen,
  ): Promise<StoredAutomation | 'started' | 'changed' | Extract<StartJudgement, { kind: 'held' }>> {
    const found = await attemptOf(pending, view, agents.startedBy);
    const cutShort = turns.unsent.has(found?.attemptId ?? '');
    if (cutShort && !(await mayGoOn(record))) {
      return 'changed';
    }

    // Asked last: the right may have been taken away while the look read the rest.
    const authz = cutShort ? authorized(record) : undefined;
    let completed = false;
    if (authz) {
      try {
        await send(record, pending, authz);
        completed = true;
      } catch (error) {
        if (error instanceof NotWanted) {
          return 'changed';
        }

        const judged = judgeRefusal(agents.refusal(error));
        if (judged.kind === 'held' && NO_PLACE.has(judged.cause)) {
          return judged;
        }

        // Not tried again. The next look says so, unless the Turn was sent before the error.
        dependencies.onFailure(record.specId, error);
        seen.failedStart = found?.attemptId;
      }
    }

    const settled = await updateLooked(record, ({ pending: _settled, ...stored }) => ({
      ...stored,
      started: found
        ? [
            ...stored.started,
            { subject: pending.subject, step: pending.step, sequence: found.sequence },
          ]
        : stored.started,
    }));
    if (!settled || (authz && !completed)) {
      return 'changed';
    }

    return completed ? 'started' : settled;
  }

  /** The state just before something is sent: the owner may have paused it since the look began. */
  const mayGoOn = async (record: StoredAutomation): Promise<boolean> =>
    !stopping && (await updateLooked(record, (stored) => stored)) !== undefined;

  /** The recommended agent and Session of the start, judged now as the start dialog judges them. */
  async function prepare(
    next: AutomationStart,
    authz: RequestAuthorization,
  ): Promise<StartJudgement> {
    try {
      const { position, agent } = await agents.check(next.subject, authz);

      return position.step === next.step && position.attempt === undefined
        ? judgeOption(agent)
        : { kind: 'changed' };
    } catch (error) {
      return judgeError(next.subject.specId, error);
    }
  }

  function judgeError(specId: string, error: unknown): StartJudgement {
    const refusal = agents.refusal(error);
    if (!refusal) {
      dependencies.onFailure(specId, error);
    }

    return judgeRefusal(refusal);
  }

  /**
   * Writes the start down, unless the owner paused or changed the choice meanwhile, and makes it if the
   * person may still run agents. Both are asked again right before the attempt is recorded.
   */
  async function start(
    record: StoredAutomation,
    next: AutomationStart,
    chosen: Pick<PendingStart, 'session' | 'provider' | 'model' | 'effort'>,
  ): Promise<{ readonly kind: 'started' } | StartJudgement> {
    const pending: PendingStart = {
      requestId: randomUUID(),
      subject: next.subject,
      step: next.step,
      after: next.after,
      ...chosen,
    };
    const written = stopping
      ? undefined
      : await updateLooked(record, (stored) => ({ ...stored, pending }));
    if (!written) {
      return { kind: 'changed' };
    }

    const withdraw = () =>
      update(record.specId, (stored) => {
        if (stored?.pending?.requestId !== pending.requestId) {
          return undefined;
        }

        const { pending: _withdrawn, ...rest } = stored;

        return rest;
      });
    const authz = authorized(record);
    if (!authz) {
      await withdraw();

      return { kind: 'held', standing: 'stopped', cause: 'not-allowed' };
    }

    try {
      await send(record, pending, authz);

      return { kind: 'started' };
    } catch (error) {
      if (error instanceof NotWanted) {
        // Nothing was started, and nothing failed: the next look says what holds now.
        await withdraw();

        return { kind: 'changed' };
      }

      // An error can come after the attempt was recorded: only the run says whether it was.
      if (await attemptOf(pending, await views(record.specId), agents.startedBy)) {
        dependencies.onFailure(record.specId, error);

        return { kind: 'started' };
      }

      await withdraw();

      return judgeError(record.specId, error);
    }
  }

  /** The one start under way. */
  async function send(
    record: StoredAutomation,
    pending: PendingStart,
    authz: RequestAuthorization,
  ): Promise<void> {
    startingIn.add(record.specId);
    try {
      await agents.startAgentStepExecution(requestOf(record, pending, authz));
    } finally {
      startingIn.delete(record.specId);
    }
  }

  const requestOf = (
    record: StoredAutomation,
    { requestId, subject, step, after, session, provider, model, effort }: PendingStart,
    authz: RequestAuthorization,
  ): Parameters<AutomationAgents['startAgentStepExecution']>[0] => ({
    subject,
    principal: record.principal,
    authz,
    requestId,
    expected: { step, after },
    session,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    asRecommended: true,
    // A start takes seconds; the owner may pause, switch off or choose again until it is recorded.
    stillWanted: async () => {
      if (!(await mayGoOn(record)) || !authorized(record)) {
        throw new NotWanted();
      }
    },
  });

  /** The record with what a look found. Automation switches itself off once every Task is completed. */
  function said(
    stored: StoredAutomation,
    decision: AutomationDecision,
    standing: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>,
    progress: StoredAutomation['progress'],
  ): StoredAutomation {
    return {
      ...stood(stored, standing, needsOf(decision)),
      ...foundIn(decision),
      progress,
      ...(standing.kind === 'finished'
        ? { state: 'off' as const, revision: stored.revision + 1 }
        : {}),
    };
  }

  /** The standing gets a new number only when it says something else. */
  function stood(
    stored: StoredAutomation,
    { kind, cause, source }: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>,
    needsYou: StoredAutomation['needsYou'],
  ): StoredAutomation {
    const { standing: before, lastNumber, ...rest } = stored;
    const same =
      before?.kind === kind &&
      before.cause === cause &&
      before.source === source &&
      needsKey(stored.needsYou) === needsKey(needsYou);

    return same
      ? stored
      : {
          ...rest,
          needsYou,
          standing: {
            number: (before?.number ?? lastNumber ?? 0) + 1,
            kind,
            ...(cause !== undefined ? { cause } : {}),
            ...(source !== undefined ? { source } : {}),
            since: now(),
          },
        };
  }

  return {
    look: (specId) => look(specId),
    async lookAtAll() {
      await Promise.all((await store.list()).map((specId) => look(specId)));
    },
    async set(specId, { state, tasks, expectedRevision }, principal) {
      const known = await store.read(specId);
      const added = tasks.filter((taskId) => !known?.scope.tasks.includes(taskId));
      const sameChoice = added.length === 0 && known?.scope.tasks.length === tasks.length;
      // Pause and off with the same choice never wait for a reading of the workflow. Another choice has
      // its own progress. Without a record the reading also refuses a Specification that does not exist.
      const view = state === 'on' || !sameChoice ? await views(specId) : undefined;
      if (view) {
        refuseChoice(view, state, tasks, added);
      }

      const changed = await update(specId, (stored) => {
        if ((stored?.revision ?? 0) !== expectedRevision) {
          throw new WorkflowError(
            'WORKFLOW_STATE_CONFLICT',
            'Automation of this Specification changed meanwhile; read it again.',
          );
        }

        if (state === 'paused' && (stored?.state ?? 'off') === 'off') {
          throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'Automation is not on.');
        }

        const base = stored ?? {
          version: 1 as const,
          specId,
          started: [],
          needsYou: [],
          missing: [],
          progress: { completed: 0, total: 0 },
        };
        const { pausedBy, standing, ...rest } = base as Partial<StoredAutomation> & typeof base;

        return {
          ...rest,
          revision: expectedRevision + 1,
          principal: state === 'on' || !stored ? principal : stored.principal,
          state,
          ...(state === 'paused' ? { pausedBy: pausedBy ?? 'owner' } : {}),
          // What the last look found says nothing about this choice: `on` waits for its first look.
          ...(standing && (state === 'on' ? { lastNumber: standing.number } : { standing })),
          scope: { tasks: [...tasks], specificationSteps: [] },
          specificationReturn: view?.specificationReturn ?? stored?.specificationReturn ?? 0,
          queued: [],
          progress: view ? progressOf(view, tasks) : base.progress,
        };
      });

      return changed!;
    },
    starting: (specId) => startingIn.has(specId),
    stop() {
      stopping = true;
      clearTimeout(timer);
    },
  };
}

function refuseChoice(
  view: AutomationView,
  state: SetAutomationRequest['state'],
  tasks: readonly string[],
  added: readonly string[],
): void {
  if (state === 'on' && (tasks.length === 0 || view.ended)) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      view.ended ? 'The Specification has no open work.' : 'Choose at least one Task.',
    );
  }

  const options = new Map(view.tasks().map((task) => [task.taskId, task]));
  const refused = added.find((taskId) => options.get(taskId)?.unavailable ?? !options.has(taskId));
  if (refused !== undefined) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `The Task "${refused}" cannot be chosen: ${options.get(refused)?.unavailable ?? 'it is not a Task of this Specification'}.`,
    );
  }
}

/** The owner or a changed right took a start back before its attempt was recorded. */
class NotWanted extends Error {}

/** Refusals of a start that say nothing about it: another agent has the checkout or the last place. */
const NO_PLACE: ReadonlySet<AutomationCause> = new Set([
  'checkout-busy',
  'agent-limit',
  'agent-outcome-unknown',
]);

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

/** The Specification has no work any more. */
const switchedOff = (
  stored: StoredAutomation,
  progress: StoredAutomation['progress'],
): StoredAutomation => ({
  ...stored,
  revision: stored.revision + 1,
  state: 'off',
  needsYou: [],
  queued: [],
  missing: [],
  progress,
});

const progressOf = (view: AutomationView, tasks: readonly string[]) => ({
  completed: view.completed(tasks),
  total: tasks.length,
});

const foundIn = ({ queued, missing }: AutomationDecision) => ({
  queued: [...queued],
  missing: [...missing],
});

/** An open attempt holds everything, never one Task, so its end is no cause here. */
const needsOf = ({ needsYou }: AutomationDecision): StoredAutomation['needsYou'] =>
  needsYou.map(({ cause, ...need }) => ({
    ...need,
    cause: cause === 'agent-ended' ? 'agent-failed' : cause,
  }));

const needsKey = (needs: StoredAutomation['needsYou']): string =>
  JSON.stringify(needs.map(({ taskId, cause, source }) => [taskId, cause, source ?? null]));

/** The Engine's standing with why the Turn of an open attempt ended, which only the Runtime knows. */
function standingOf(
  { standing: { kind, cause, source } }: AutomationDecision,
  { ends }: Turns,
): Pick<AutomationStanding, 'kind' | 'cause' | 'source'> {
  return {
    kind,
    ...(cause !== undefined
      ? {
          cause:
            cause === 'agent-ended' ? (ends.get(source ?? '') ?? 'agent-outcome-unknown') : cause,
        }
      : {}),
    ...(source !== undefined ? { source } : {}),
  };
}
