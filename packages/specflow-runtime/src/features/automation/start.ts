import type { AutomationCause } from '@nevo/specflow-contracts/automation';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import type { AgentOption } from '@nevo/specflow-engine';

import type { PendingStart } from './store';
import type { AttemptSince, AutomationView } from './view';

/**
 * What the check of a start, or its refusal, means for automation:
 *
 * - `start`: the default it accepts;
 * - `left`: the owner has to choose, so that Task is left to them;
 * - `held`: nothing starts now; `waiting` passes by itself, `stopped` needs a repair;
 * - `changed`: the run or the default is another one by now, so the decision is made again.
 */
export type StartJudgement =
  | {
      readonly kind: 'start';
      readonly start: Pick<PendingStart, 'session' | 'provider' | 'model' | 'effort'>;
    }
  | {
      readonly kind: 'left';
      readonly cause: 'agent-not-chosen' | 'session-unavailable';
    }
  | {
      readonly kind: 'held';
      readonly standing: 'waiting' | 'stopped';
      readonly cause: AutomationCause;
    }
  | { readonly kind: 'changed' };

/**
 * The attempt `pending` made. A person may have started the step at the same moment, so the first newer
 * attempt is only its own when the journal names the Turn of this request. Without a journal nothing
 * proves it: the attempt is then nobody's here, and its history still refuses a second start.
 */
export async function attemptOf(
  pending: PendingStart,
  view: Pick<AutomationView, 'attemptSince'>,
  startedBy: (attemptId: string, requestId: string) => Promise<boolean>,
): Promise<AttemptSince | undefined> {
  const found = view.attemptSince(pending);

  return found?.attemptId !== undefined && (await startedBy(found.attemptId, pending.requestId))
    ? found
    : undefined;
}

const waiting = (cause: AutomationCause): StartJudgement => ({
  kind: 'held',
  standing: 'waiting',
  cause,
});
const stopped = (cause: AutomationCause): StartJudgement => ({
  kind: 'held',
  standing: 'stopped',
  cause,
});

/** The default of a start as its check gives it. Automation has no choice of its own. */
export function judgeOption(option: AgentOption): StartJudgement {
  if (option.kind === 'unavailable') {
    return judgeUnavailable(option);
  }

  const preferred = option.session?.preferred ?? { kind: 'fresh' as const };
  if (preferred.kind === 'reuse') {
    const session = option.session?.reuse.find((entry) => entry.sessionId === preferred.sessionId);
    if (session && !session.available) {
      return session.reason === 'session-busy'
        ? waiting('checkout-busy')
        : session.reason === 'session-outcome-unknown'
          ? stopped('agent-outcome-unknown')
          : session.reason === 'provider-not-ready'
            ? stopped(session.cause ?? 'agent-unavailable')
            : { kind: 'left', cause: 'session-unavailable' };
    }

    return { kind: 'start', start: { session: preferred } };
  }

  // Every agent of the role that can run, or that did not do the work to judge, has used its limit. That
  // passes by itself.
  if (
    option.recommendation?.cause === 'limits-used-up' ||
    option.recommendation?.suitableAfterLimit
  ) {
    return stopped('provider-limit');
  }

  const { provider, model, effort } = option.launch;

  return option.providerRequired || option.modelRequired || !provider || !model
    ? { kind: 'left', cause: 'agent-not-chosen' }
    : {
        kind: 'start',
        start: {
          session: preferred,
          provider,
          model,
          ...(effort !== undefined ? { effort } : {}),
        },
      };
}

function judgeUnavailable(option: Extract<AgentOption, { kind: 'unavailable' }>): StartJudgement {
  switch (option.reason) {
    case 'git-operation-in-progress':
      return waiting(option.reason);
    case 'checkout-busy':
    case 'agent-limit':
      // Nobody knows whether that agent still works, so waiting does not free the place.
      return option.holder?.kind === 'agent-outcome-unknown' ||
        option.cause === 'holder-outcome-unknown' ||
        option.cause === 'attempt-outcome-unknown'
        ? stopped('agent-outcome-unknown')
        : waiting(option.reason);
    case 'provider-not-ready':
      return option.checking
        ? waiting('provider-checking')
        : stopped(option.cause === 'provider-limit' ? 'provider-limit' : 'agent-unavailable');
    case 'dirty-baseline':
    case 'baseline-changed':
    case 'owner-work-uncommitted':
    case 'owner-state-uncommitted':
      return stopped('uncommitted-changes');
    case 'recommendation-changed':
      return { kind: 'changed' };
    case 'session-unavailable':
      return { kind: 'left', cause: 'session-unavailable' };
    case 'not-an-executor':
    case 'archetype-missing':
    case 'provider-not-chosen':
    case 'model-missing':
      return { kind: 'left', cause: 'agent-not-chosen' };
    case 'attempt-commit-pending':
      return waiting('attempt-commit-pending');
    case 'attempt-commit-failed':
      return stopped('attempt-commit-failed');
    case 'held-suspension':
      return waiting('held-suspension');
    default:
      return stopped('start-refused');
  }
}

/** A refused check or start in the workflow vocabulary; without a refusal it is a defect. */
export function judgeRefusal(
  refusal: { readonly code: string; readonly agent?: AgentOption } | undefined,
): StartJudgement {
  if (refusal?.agent?.kind === 'unavailable') {
    return judgeUnavailable(refusal.agent);
  }

  switch (refusal?.code) {
    case 'WORKFLOW_ATTEMPT_MISMATCH':
    case 'WORKFLOW_POSITION_INVALID':
    case 'WORKFLOW_STATE_CONFLICT':
      return { kind: 'changed' };
    // The owner decided again, or somebody else carries the decision out.
    case 'WORKFLOW_NOTE_STATE_INVALID':
      return { kind: 'changed' };
    case 'WORKFLOW_GIT_OPERATION_IN_PROGRESS':
      return waiting('git-operation-in-progress');
    case 'WORKFLOW_SPECIFICATION_BUSY':
    case 'WORKFLOW_TASK_BUSY':
      return waiting('checkout-busy');
    case 'WORKFLOW_ANSWER_SAVED':
      return waiting('answer-saved');
    case 'WORKFLOW_DIRTY_BASELINE':
    case 'WORKFLOW_BASELINE_CHANGED':
    case 'WORKFLOW_OWNER_WORK_UNCOMMITTED':
    case 'WORKFLOW_OWNER_STATE_UNCOMMITTED':
      return stopped('uncommitted-changes');
    default:
      return stopped('start-refused');
  }
}

const END_CAUSES: Record<AgentTurnEnd['cause'], AutomationCause> = {
  'owner-stopped': 'agent-stopped',
  'runtime-interrupted': 'agent-interrupted',
  'process-stopped': 'agent-interrupted',
  interrupted: 'agent-interrupted',
  'provider-limit': 'provider-limit',
  'provider-auth': 'agent-unavailable',
  'provider-error': 'agent-failed',
  'native-resume-refused': 'agent-failed',
  failed: 'agent-failed',
  // No agent ran. Automation never continues an attempt, so it does not wait for the operation.
  'git-operation-in-progress': 'start-refused',
  'no-result': 'agent-no-result',
};

/** Why an open attempt has no working agent. */
export function endCause(turn: {
  readonly end?: AgentTurnEnd;
  readonly endedAt?: string;
}): AutomationCause {
  if (turn.end) {
    return END_CAUSES[turn.end.cause];
  }

  // Ended with a result that was refused, or its Turn was never sent: no agent ran that could fail.
  return turn.endedAt !== undefined ? 'agent-no-result' : 'start-refused';
}
