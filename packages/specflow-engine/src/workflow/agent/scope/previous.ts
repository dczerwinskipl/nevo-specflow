import { findStep } from '@nevo/workflow';

import { runReadRequest } from '../../../project/request-verification-memo';
import { loadSubject, type WorkflowDependencies } from '../../operations/loaded-execution';
import { interruptedChainBefore } from '../../operations/prior-work';
import type { AgentAttemptDependencies } from '../dependencies';
import { readsPredecessor } from './attempt';

/**
 * One interrupted attempt whose conversation a continuing attempt may read (`workflow previous`,
 * ADR 0036): where it ran and exactly which Turns were its own. A Session may hold other attempts'
 * or ad-hoc Turns; only `turnIds` are ever shown.
 */
export interface PreviousAgentAttempt {
  readonly agentAttemptId: string;
  readonly step: string;
  readonly attempt: number;
  readonly provider: string;
  readonly model?: string;
  readonly sessionId: string;
  /** The Turns its journal bound, in binding order. */
  readonly turnIds: readonly string[];
}

export type AgentPreviousChain =
  | {
      readonly admitted: true;
      /** Newest first: the first is the immediate predecessor. */
      readonly attempts: readonly PreviousAgentAttempt[];
      /** How many interrupted attempts the chain has in all (only the newest are readable). */
      readonly total: number;
    }
  | {
      readonly admitted: false;
      readonly reason: 'no-attempt' | 'independent' | 'no-predecessor';
      /** What the agent can do instead. */
      readonly message: string;
    };

/**
 * The interrupted attempts the agent attempt `attemptId` continues, as the conversation read may
 * show them: derived from the run records of that attempt (the same chain its continuation brief
 * names, at most `INTERRUPTED_CHAIN_MAX`) and each predecessor's journal, never from anything the
 * agent sent. Refused for an independent archetype (`sessionPolicy` `own` or `fresh`, ADR 0030):
 * it never reads its predecessor's conversation. Read-only.
 */
export function agentPreviousChain(
  dependencies: Pick<AgentAttemptDependencies, 'journal'> & {
    readonly workflow: Pick<WorkflowDependencies, 'catalogue' | 'store'>;
  },
  attemptId: string,
): Promise<AgentPreviousChain> {
  return runReadRequest(async () => {
    const journal = await dependencies.journal.read(attemptId);
    if (!journal) {
      return {
        admitted: false,
        reason: 'no-attempt',
        message:
          'This Turn has no agent attempt; read the previous conversation in the Session view.',
      };
    }

    const { workflow } = dependencies;
    const snapshot = await workflow.store.read(journal.subject.specId);
    const { definition, run } = loadSubject(workflow.catalogue, snapshot, journal.subject);
    if (!readsPredecessor(workflow.catalogue, findStep(definition, journal.step))) {
      return {
        admitted: false,
        reason: 'independent',
        message:
          "This step's agent judges independently (its archetype's sessionPolicy is own or fresh), so it never reads a previous attempt's conversation. Its work, notes and history are in `workflow context`.",
      };
    }

    const record = run.attempts.find(
      (candidate) => candidate.step === journal.step && candidate.attempt === journal.attempt,
    );
    const chain = record ? interruptedChainBefore(workflow.catalogue, run, record) : undefined;
    const attempts: PreviousAgentAttempt[] = [];
    for (const entry of chain?.attempts ?? []) {
      const previous =
        entry.agentAttemptId !== undefined
          ? await dependencies.journal.read(entry.agentAttemptId)
          : undefined;
      const sessionId = previous?.actor.details.sessionId;
      if (!previous || sessionId === undefined) {
        continue;
      }

      attempts.push({
        agentAttemptId: previous.operationId,
        step: previous.step,
        attempt: previous.attempt,
        provider: previous.actor.details.provider,
        ...(previous.actor.details.model !== undefined
          ? { model: previous.actor.details.model }
          : {}),
        sessionId,
        turnIds: previous.turns.map((turn) => turn.turnId),
      });
    }

    if (!chain || attempts.length === 0) {
      return {
        admitted: false,
        reason: 'no-predecessor',
        message:
          'This attempt continues no interrupted attempt of its step, so there is no previous conversation to read. Prior work is in `workflow context`.',
      };
    }

    return { admitted: true, attempts, total: chain.total };
  });
}
