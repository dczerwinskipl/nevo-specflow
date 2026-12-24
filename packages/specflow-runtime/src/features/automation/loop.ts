import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type {
  AutomationCause,
  AutomationStanding,
  SetAutomationRequest,
} from '@nevo/specflow-contracts/automation';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import {
  WorkflowError,
  type AutomationDecision,
  type AutomationStart,
  type AutomationTurn,
  type OpenAgentAttempt,
} from '@nevo/specflow-engine';

import type { AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import { specScope } from '../specs';
import { endCause, judgeOption, judgeRefusal, type StartJudgement } from './start';
import type { AutomationStore, PendingStart, StoredAutomation } from './store';
import type { AutomationView, AutomationViews } from './view';

/** The one way an agent starts, with its check. The composition supplies agent step execution. */
export interface AutomationAgents extends Pick<
  AgentStepExecution,
  'check' | 'startAgentStepExecution' | 'turnActivity'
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
  readonly onFailure: (specId: string, error: unknown) => void;
  readonly now?: () => Date;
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
  /** The Runtime is shutting down: no further start. */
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
}

/** Looks made again because the run changed in between, before that is said as a refused start. */
const CHANGED_LOOKS_MAX = 3;

export function createAutomationLoop(dependencies: AutomationLoopDependencies): AutomationLoop {
  const { store, views, agents } = dependencies;
  const now = () => (dependencies.now?.() ?? new Date()).toISOString();
  const looks = new Map<string, { again: boolean; done: Promise<void> }>();
  const writes = new Map<string, Promise<unknown>>();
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

  function look(specId: string): Promise<void> {
    const running = looks.get(specId);
    if (running) {
      running.again = true;

      return running.done;
    }

    const entry = { again: true, done: Promise.resolve() };
    looks.set(specId, entry);
    entry.done = lookUntilSettled(specId, entry).finally(() => looks.delete(specId));

    return entry.done;
  }

  async function lookUntilSettled(specId: string, entry: { again: boolean }): Promise<void> {
    let changed = 0;
    while (entry.again && !stopping) {
      entry.again = false;
      try {
        const result = await lookOnce(specId, changed >= CHANGED_LOOKS_MAX);
        changed = result === 'changed' ? changed + 1 : 0;
        entry.again ||= result !== 'done';
      } catch (error) {
        dependencies.onFailure(specId, error);
      }
    }
  }

  async function lookOnce(specId: string, lastTry: boolean): Promise<Look> {
    let record = await store.read(specId);
    if (!record || record.state === 'off') {
      return 'done';
    }

    const view = await views(specId);
    const progress = progressOf(view, record.scope.tasks);
    if (record.state === 'paused') {
      // A step an agent finishes while paused still counts.
      if (record.progress.completed !== progress.completed) {
        await updateLooked(record, (stored) => ({ ...stored, progress }));
      }

      return 'done';
    }

    if (view.ended) {
      await updateLooked(record, (stored) => ({
        ...stored,
        revision: stored.revision + 1,
        state: 'off',
        needsYou: [],
        queued: [],
        missing: [],
        progress,
      }));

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

    const authz = dependencies.authorizePrincipal(record.principal);
    const allowed =
      authz?.can({
        resource: SpecCapabilities,
        capability: SpecCapabilities.capabilities.Manage,
        scope: specScope(dependencies.projectId?.(), specId),
      }) === true;
    const turns = await turnsOf(view.open);
    if (record.pending) {
      const settled = await settle(
        record,
        record.pending,
        view,
        turns,
        allowed ? authz : undefined,
      );
      if (settled === 'started' || settled === 'changed') {
        return settled;
      }

      record = settled;
    }

    const left = new Map<string, 'agent-not-chosen' | 'session-unavailable'>();
    for (;;) {
      const decision = view.decide({
        scope: record.scope,
        turns: turns.states,
        started: record.started,
        leftToOwner: left,
      });
      const { next } = decision;
      const say = (standing: Pick<AutomationStanding, 'kind' | 'cause' | 'source'>) =>
        updateLooked(record, (stored) => said(stored, decision, standing, progress));
      if (!next) {
        await say(standingOf(decision, turns));

        return 'done';
      }

      if (!allowed) {
        await say({ kind: 'stopped', cause: 'not-allowed' });

        return 'done';
      }

      const judged = await prepare(next, authz);
      if (judged.kind === 'left' && next.subject.kind === 'task') {
        left.set(next.subject.taskId, judged.cause);
        continue;
      }

      const outcome =
        judged.kind === 'start' ? await start(record, next, judged.start, authz) : judged;
      if (outcome.kind === 'started') {
        return 'started';
      }

      if (outcome.kind === 'held') {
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

  async function turnsOf(open: readonly OpenAgentAttempt[]): Promise<Turns> {
    const states = new Map<string, AutomationTurn>();
    const ends = new Map<string, AutomationCause>();
    const unsent = new Set<string>();
    for (const { attemptId, subject } of open) {
      const turn =
        attemptId === undefined ? undefined : await agents.turnActivity(subject, { waiting: true });
      if (attemptId === undefined || !turn) {
        continue;
      }

      if (turn.turn === 'working' || turn.turn === 'stopping' || turn.applying) {
        states.set(attemptId, turn.waitingForOwner ? 'asks' : 'working');
      } else if (turn.turn !== 'unknown') {
        states.set(attemptId, 'ended');
        ends.set(attemptId, endCause(turn));
        if (!turn.end && turn.endedAt === undefined) {
          unsent.add(attemptId);
        }
      }
    }

    return { states, ends, unsent };
  }

  /**
   * What became of the last start, from the run: a newer attempt of the step means that it happened,
   * and it is never made again. When its Turn was never sent, the same request completes it, once.
   * Without such an attempt nothing was started, and the decision is simply made again.
   */
  async function settle(
    record: StoredAutomation,
    pending: PendingStart,
    view: AutomationView,
    turns: Turns,
    authz: RequestAuthorization | undefined,
  ): Promise<StoredAutomation | 'started' | 'changed'> {
    const found = view.attemptSince(pending);
    const cutShort = turns.unsent.has(found?.open?.attemptId ?? '') && authz !== undefined;
    if (cutShort) {
      if (!(await mayGoOn(record))) {
        return 'changed';
      }

      await agents
        .startAgentStepExecution(requestOf(record, pending, authz))
        .catch((error: unknown) => dependencies.onFailure(record.specId, error));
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
    if (!settled) {
      return 'changed';
    }

    return cutShort ? 'started' : settled;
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

  /** Writes the start down, unless the owner paused meanwhile, and makes it. */
  async function start(
    record: StoredAutomation,
    next: AutomationStart,
    chosen: Pick<PendingStart, 'session' | 'provider' | 'model' | 'effort'>,
    authz: RequestAuthorization,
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

    try {
      await agents.startAgentStepExecution(requestOf(record, pending, authz));

      return { kind: 'started' };
    } catch (error) {
      // An error can come after the attempt was recorded: only the run says whether it was.
      if ((await views(record.specId)).attemptSince(pending)) {
        dependencies.onFailure(record.specId, error);

        return { kind: 'started' };
      }

      await update(record.specId, (stored) => {
        if (stored?.pending?.requestId !== pending.requestId) {
          return undefined;
        }

        const { pending: _refused, ...rest } = stored;

        return rest;
      });

      return judgeError(record.specId, error);
    }
  }

  const requestOf = (
    { principal }: StoredAutomation,
    { requestId, subject, step, session, provider, model, effort }: PendingStart,
    authz: RequestAuthorization,
  ): Parameters<AutomationAgents['startAgentStepExecution']>[0] => ({
    subject,
    principal,
    authz,
    requestId,
    expected: { step },
    session,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
    asRecommended: true,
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
      queued: [...decision.queued],
      missing: [...decision.missing],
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
    const before = stored.standing;
    const same =
      before?.kind === kind &&
      before.cause === cause &&
      before.source === source &&
      needsKey(stored.needsYou) === needsKey(needsYou);

    return same
      ? stored
      : {
          ...stored,
          needsYou,
          standing: {
            number: (before?.number ?? 0) + 1,
            kind,
            ...(cause !== undefined ? { cause } : {}),
            ...(source !== undefined ? { source } : {}),
            since: now(),
          },
        };
  }

  return {
    look,
    async lookAtAll() {
      await Promise.all((await store.list()).map((specId) => look(specId)));
    },
    async set(specId, { state, tasks, expectedRevision }, principal) {
      const known = await store.read(specId);
      const added = tasks.filter((taskId) => !known?.scope.tasks.includes(taskId));
      // Pause and off never wait for a reading of the workflow.
      const view = state === 'on' || added.length > 0 ? await views(specId) : undefined;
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
        const { pausedBy, ...rest } = base as Partial<StoredAutomation> & typeof base;

        return {
          ...rest,
          revision: expectedRevision + 1,
          principal: state === 'on' || !stored ? principal : stored.principal,
          state,
          ...(state === 'paused' ? { pausedBy: pausedBy ?? 'owner' } : {}),
          scope: { tasks: [...tasks], specificationSteps: [] },
          specificationReturn: view?.specificationReturn ?? stored?.specificationReturn ?? 0,
          queued: [],
          progress: view
            ? progressOf(view, tasks)
            : { completed: base.progress.completed, total: tasks.length },
        };
      });

      return changed!;
    },
    stop() {
      stopping = true;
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

const progressOf = (view: AutomationView, tasks: readonly string[]) => ({
  completed: view.completed(tasks),
  total: tasks.length,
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
