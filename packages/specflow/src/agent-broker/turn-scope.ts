import type { AgentBrokerScope } from '@nevo/specflow-contracts/runtime';

import {
  AgentBrokerClientError,
  stableRequestId,
  type AgentBrokerTransport,
  type BrokerOperation,
} from './client';

/**
 * The scope of the running agent Turn as the Runtime derived it (`scope.describe`), or `undefined`
 * when the broker does not answer it: a caller then grants nothing and says less, never more.
 */
export async function turnScope(
  transport: AgentBrokerTransport,
): Promise<AgentBrokerScope | undefined> {
  const operation: BrokerOperation = { name: 'scope.describe' };
  try {
    const response = await transport.send(stableRequestId(operation), operation);

    return response.ok && response.value.operation === 'scope.describe'
      ? response.value.scope
      : undefined;
  } catch (error) {
    if (error instanceof AgentBrokerClientError) {
      return undefined;
    }

    throw error;
  }
}

/** The Turn is an agent attempt that ends with a finish, which carries the files it changed. */
export function mayChangeFiles(scope: AgentBrokerScope | undefined): boolean {
  return scope?.kind === 'attempt' && scope.operations.includes('workflow.finish');
}

/** The Turn's finish may propose Task status decisions: only a Specification step's does. */
export function mayProposeTaskDecisions(scope: AgentBrokerScope | undefined): boolean {
  return mayChangeFiles(scope) && scope?.taskId === undefined;
}

/** How an agent of a Specification step proposes what `tasks status` does for the owner. */
export const TASK_DECISIONS_IN_FINISH =
  'propose Task status decisions (approve or resume: ready, hold: on-hold, cancel: cancelled) in the finish of your Specification step: --task-decisions-file <file> with a list of { taskId, status, reason? }. They wait for the owner, who confirms the result.';
