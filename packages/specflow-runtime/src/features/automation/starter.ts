import { randomUUID } from 'node:crypto';

import type { AutomationCause } from '@nevo/specflow-contracts/automation';
import type { AutomationCarryOut, AutomationStart } from '@nevo/specflow-engine';

import type { RequestAuthorization } from '../auth';
import { mayCarryOut } from '../decision-sessions';
import type { AutomationAgents, AutomationLoopDependencies } from './dependencies';
import type { AutomationRecord } from './record';
import { attemptOf, judgeOption, judgeRefusal, type StartJudgement } from './start';
import { createStartQueue, type HoldTurn } from './start-queue';
import type { PendingStart, StoredAutomation } from './store';
import { turnsOf, type Turns } from './turns';
import type { AutomationView } from './view';

export type Starter = ReturnType<typeof createStarter>;

/** Makes a start at most once: the entry `pending` first, then the start, then what became of it. */
export function createStarter({
  agents,
  decisions,
  views,
  onFailure,
  projectId,
  updateLooked,
  update,
  authorized,
  stopping,
}: Pick<AutomationLoopDependencies, 'agents' | 'decisions' | 'views' | 'onFailure' | 'projectId'> &
  AutomationRecord & {
    /** What the person automation starts agents for may do now, if they may run agents. */
    readonly authorized: (record: StoredAutomation) => RequestAuthorization | undefined;
    /** Aborted when the Runtime shuts down. */
    readonly stopping: AbortSignal;
  }) {
  /** The Specifications with a start being made. A look makes one at a time. */
  const startingIn = new Set<string>();
  const inTurn = createStartQueue(stopping);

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
    /** What the looks remember; a start completed with an error is noted here. */
    seen: { failedStart?: string },
  ): Promise<StoredAutomation | 'started' | 'changed' | Held> {
    const found = await attemptOf(pending, view, agents.startedBy);
    const cutShort = found?.attemptId;
    const again =
      cutShort !== undefined && turns.unsent.has(cutShort)
        ? ((await inTurn((hold) => complete(record, pending, cutShort, hold))) ?? 'changed')
        : 'not-sent';
    if (again === 'changed' || typeof again === 'object') {
      return again;
    }

    if (again === 'failed') {
      seen.failedStart = found?.attemptId;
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
    if (!settled || again === 'failed') {
      return 'changed';
    }

    return again === 'sent' ? 'started' : settled;
  }

  /** Sends the request of a start that was cut short once more. */
  async function complete(
    record: StoredAutomation,
    pending: PendingStart,
    attemptId: string,
    hold: HoldTurn,
  ): Promise<'sent' | 'not-sent' | 'changed' | 'failed' | Held> {
    // The owner may have continued the attempt while this waited for the starts before it.
    const { unsent } = await turnsOf(agents, (await views(record.specId)).open);
    if (!unsent.has(attemptId) || !(await mayGoOn(record))) {
      return 'changed';
    }

    // Asked last: the right may have been taken away while the look read the rest.
    const authz = authorized(record);
    if (!authz) {
      return 'not-sent';
    }

    try {
      await send(record, pending, authz, hold);

      return 'sent';
    } catch (error) {
      if (error instanceof NotWanted) {
        return 'changed';
      }

      const judged = judgeRefusal(agents.refusal(error));
      if (judged.kind === 'held' && NO_PLACE.has(judged.cause)) {
        return judged;
      }

      // Not tried again. The next look says so, unless the Turn was sent before the error.
      onFailure(record.specId, error);

      return 'failed';
    }
  }

  /** The state just before something is sent: the owner may have paused it since the look began. */
  const mayGoOn = async (record: StoredAutomation): Promise<boolean> =>
    !stopping.aborted && (await updateLooked(record, (stored) => stored)) !== undefined;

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
      onFailure(specId, error);
    }

    return judgeRefusal(refusal);
  }

  /**
   * Checks the start and makes it, while no other start is made: two Specifications can share a checkout,
   * and both would find it free. `stillNext` is asked after the check.
   */
  async function start(
    record: StoredAutomation,
    next: AutomationStart,
    authz: RequestAuthorization,
    stillNext: () => Promise<boolean>,
  ): Promise<Started | StartJudgement> {
    const outcome = await inTurn(async (hold) => {
      const judged = await prepare(next, authz);
      if (judged.kind !== 'start') {
        return judged;
      }

      return (await stillNext()) ? make(record, next, judged.start, hold) : undefined;
    });

    return outcome ?? { kind: 'changed' };
  }

  /**
   * Starts an agent for a decision no step carries out, once per decision (a start no agent ran for is
   * made again). The decision Sessions write the start down before it is made.
   */
  async function carryOut(
    record: StoredAutomation,
    { noteId, decisionId }: AutomationCarryOut,
    stillNext: () => Promise<boolean>,
  ): Promise<Started | StartJudgement> {
    const { specId, principal } = record;
    const outcome = await inTurn(async (hold): Promise<Started | StartJudgement> => {
      const mayStart = () => {
        const authz = authorized(record);

        return authz && mayCarryOut(authz, projectId?.(), specId) ? authz : undefined;
      };

      const authz = mayStart();
      if (!authz) {
        return { kind: 'held', standing: 'stopped', cause: 'not-allowed' };
      }

      try {
        const { turnId, again } = await decisions.carryOut({
          specId,
          noteId,
          decisionId,
          requestId: decisionId,
          startedBy: 'automation',
          principal,
          authz,
          stillWanted: async () => {
            if (!(await mayGoOn(record)) || !mayStart() || !(await stillNext())) {
              throw new NotWanted();
            }
          },
        });
        hold(agents.turnAdmitted(turnId));
        // No agent ran for the start before, so the two count as one.
        if (!again) {
          await update(specId, (stored) => ({
            ...stored,
            decisionStarts: (stored.decisionStarts ?? 0) + 1,
          }));
        }

        return { kind: 'started' };
      } catch (error) {
        if (error instanceof NotWanted) {
          return { kind: 'changed' };
        }

        const judged = judgeError(specId, error);
        if (judged.kind === 'left') {
          await decisions.leaveToOwner(specId, noteId, decisionId);

          return { kind: 'changed' };
        }

        return judged;
      }
    });

    return outcome ?? { kind: 'changed' };
  }

  /**
   * Writes the start down, unless the owner paused or changed the choice meanwhile, and makes it if the
   * person may still run agents. Both are asked again right before the attempt is recorded.
   */
  async function make(
    record: StoredAutomation,
    next: AutomationStart,
    chosen: Pick<PendingStart, 'session' | 'provider' | 'model' | 'effort'>,
    hold: HoldTurn,
  ): Promise<Started | StartJudgement> {
    const pending: PendingStart = {
      requestId: randomUUID(),
      subject: next.subject,
      step: next.step,
      after: next.after,
      ...chosen,
    };
    const written = stopping.aborted
      ? undefined
      : await updateLooked(record, (stored) => ({ ...stored, pending }));
    if (!written) {
      return { kind: 'changed' };
    }

    const withdraw = () =>
      update(record.specId, (stored) => {
        if (stored.pending?.requestId !== pending.requestId) {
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
      await send(record, pending, authz, hold);

      return { kind: 'started' };
    } catch (error) {
      if (error instanceof NotWanted) {
        // Nothing was started, and nothing failed: the next look says what holds now.
        await withdraw();

        return { kind: 'changed' };
      }

      // An error can come after the attempt was recorded: only the run says whether it was.
      if (await attemptOf(pending, await views(record.specId), agents.startedBy)) {
        onFailure(record.specId, error);

        return { kind: 'started' };
      }

      await withdraw();

      return judgeError(record.specId, error);
    }
  }

  /** The one start under way. Its Turn takes the checkout only after the start answered. */
  async function send(
    record: StoredAutomation,
    pending: PendingStart,
    authz: RequestAuthorization,
    hold: HoldTurn,
  ): Promise<void> {
    startingIn.add(record.specId);
    try {
      const { turnId } = await agents.startAgentStepExecution(requestOf(record, pending, authz));
      hold(agents.turnAdmitted(turnId));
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
    executionOrigin: 'automation',
    // A start takes seconds; the owner may pause, switch off or choose again until it is recorded.
    stillWanted: async () => {
      if (!(await mayGoOn(record)) || !authorized(record)) {
        throw new NotWanted();
      }
    },
  });

  return {
    start,
    carryOut,
    settle,
    starting: (specId: string) => startingIn.has(specId),
  };
}

type Held = Extract<StartJudgement, { kind: 'held' }>;
interface Started {
  readonly kind: 'started';
}

/** The owner or a changed right took a start back before its attempt was recorded. */
class NotWanted extends Error {}

/**
 * Refusals of a start that say nothing about it: a Git operation or another agent has the checkout, the
 * last place is taken, or a saved answer of the owner comes first.
 */
const NO_PLACE: ReadonlySet<AutomationCause> = new Set([
  'git-operation-in-progress',
  'checkout-busy',
  'agent-limit',
  'agent-outcome-unknown',
  'answer-saved',
]);
