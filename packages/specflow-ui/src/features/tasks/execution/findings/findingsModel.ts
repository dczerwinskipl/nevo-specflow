import type {
  Finding,
  FindingChange,
  FinishWorkflowRequest,
  RunFindings,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';

/** Where an open finding stands: who said something about it last. */
export type FindingStanding =
  | { readonly kind: 'not-fixed'; readonly text: string }
  | {
      readonly kind: 'disputed';
      readonly text: string;
      readonly by: { readonly step: string; readonly attempt: number };
    }
  | { readonly kind: 'reported-fixed'; readonly text: string }
  | { readonly kind: 'waiting' };

export function findingStandingOf(finding: Finding): FindingStanding {
  const answer = finding.answers.at(-1);
  const remark = finding.remarks.at(-1);
  if (remark && (!answer || remark.sequence > answer.sequence)) {
    return { kind: 'not-fixed', text: remark.text };
  }

  if (!answer) {
    return { kind: 'waiting' };
  }

  return answer.kind === 'disputed'
    ? {
        kind: 'disputed',
        text: answer.text,
        by: { step: answer.step, attempt: answer.attempt },
      }
    : { kind: 'reported-fixed', text: answer.text };
}

export type RaisedFinding = Extract<FindingChange, { change: 'raised' }>;
export type PendingChange = Exclude<FindingChange, { change: 'raised' }>;

export interface FindingGroups {
  readonly blocking: readonly Finding[];
  readonly minor: readonly Finding[];
  /** Raised by a result that waits for the owner's confirmation: not a finding of the run yet. */
  readonly pending: readonly RaisedFinding[];
  readonly closed: number;
}

export function findingGroupsOf(findings: RunFindings): FindingGroups {
  return {
    blocking: findings.open.filter((finding) => finding.severity === 'blocking'),
    minor: findings.open.filter((finding) => finding.severity === 'minor'),
    pending: (findings.pending ?? []).filter(
      (change): change is RaisedFinding => change.change === 'raised',
    ),
    closed: findings.closed.verified + findings.closed.rejected + findings.closed['risk-accepted'],
  };
}

/** What the result that waits for confirmation would do to an open finding. */
export function pendingChangeOf(findings: RunFindings, id: string): PendingChange | undefined {
  return findings.pending?.find(
    (change): change is PendingChange => change.change !== 'raised' && change.id === id,
  );
}

type TurnKey =
  | 'agentWorking'
  | 'agentChecking'
  | 'agentWaiting'
  | 'agentStopping'
  | 'agentUnknown'
  | 'agentStopped'
  | 'agentHeld'
  | 'personWorking'
  | 'youWorking'
  | 'youChecking'
  | 'youCheckingNone'
  | 'confirm'
  | 'ready'
  | 'blocked'
  | 'tasks'
  | 'ended'
  | 'closed';

/** Whose turn it is, for the screen's introduction (`workflowExecution.findings.intro.turn.*`). */
export interface FindingsTurn {
  readonly key: TurnKey;
  /** The title of the step the sentence names. */
  readonly step?: string;
  /** The recorded id of the person who works on the step, when it is not the viewer. */
  readonly actorId?: string;
}

const titleOf = (step: { readonly id: string; readonly title: string }) => step.title || step.id;

/**
 * Whose turn it is with the findings now, from the projection alone. `isViewer` tells whether a
 * recorded person is the one who looks.
 */
export function findingsTurnOf(
  projection: Pick<
    WorkflowActionProjection,
    'position' | 'agentAttempt' | 'heldSuspension' | 'findings'
  >,
  isViewer: (actorId: string) => boolean,
): FindingsTurn | undefined {
  const { position, agentAttempt, findings } = projection;
  if (position.kind === 'terminal') {
    return { key: 'ended' };
  }

  if (position.kind === 'awaiting-confirmation') {
    return { key: 'confirm', step: titleOf(position.step) };
  }

  const open = findings?.open ?? [];
  if (open.length === 0) {
    return findings ? { key: 'closed' } : undefined;
  }

  switch (position.kind) {
    case 'active': {
      const step = titleOf(position.step);
      const own = open.filter((finding) => finding.step === position.step.id);
      const { actor } = position.attempt;
      if (actor.class === 'human') {
        if (!isViewer(actor.details.actorId)) {
          return { key: 'personWorking', step, actorId: actor.details.actorId };
        }

        return own.length === 0
          ? { key: 'youWorking', step }
          : own.some((finding) => finding.severity === 'blocking')
            ? { key: 'youChecking', step }
            : { key: 'youCheckingNone', step };
      }

      if (projection.heldSuspension) {
        return { key: 'agentHeld', step };
      }

      switch (agentAttempt?.turn.state) {
        case 'stopping':
          return { key: 'agentStopping', step };
        case 'unknown':
          return { key: 'agentUnknown', step };
        case 'ended':
        case 'session-missing':
          return { key: 'agentStopped', step };
        default:
          return agentAttempt?.turn.waitingForOwner
            ? { key: 'agentWaiting', step }
            : { key: own.length > 0 ? 'agentChecking' : 'agentWorking', step };
      }
    }

    case 'ready':
      return { key: 'ready', step: titleOf(position.next.step) };
    case 'waiting':
      return { key: 'tasks' };
    default:
      return { key: 'blocked' };
  }
}

/**
 * Why the owner cannot decide a finding now, before they try (`workflowExecution.findings.hold.*`):
 * the Engine refuses the decision then. Undefined: they can.
 */
export type DecisionHold = 'agentWorking' | 'otherAgent' | 'unknown' | 'commit' | 'ended';

export function decisionHoldOf(
  projection: Pick<
    WorkflowActionProjection,
    'position' | 'agentAttempt' | 'checkoutHold' | 'attemptCommit'
  >,
): DecisionHold | undefined {
  const { position, agentAttempt, checkoutHold, attemptCommit } = projection;
  if (position.kind === 'terminal') {
    return 'ended';
  }

  switch (agentAttempt?.turn.state) {
    case 'working':
    case 'stopping':
      return 'agentWorking';
    case 'unknown':
      return 'unknown';
    default:
      break;
  }

  if (checkoutHold) {
    return checkoutHold.kind === 'agent-working' ? 'otherAgent' : 'unknown';
  }

  return attemptCommit ? 'commit' : undefined;
}

/** The attempts of a run by step and number, as far as the history is read. */
export function attemptIn(
  history: WorkflowHistory | undefined,
  { step, attempt }: { readonly step: string; readonly attempt: number },
) {
  return history?.items.find(
    (item): item is Extract<WorkflowHistory['items'][number], { kind: 'attempt' }> =>
      item.kind === 'attempt' && item.step === step && item.attempt === attempt,
  );
}

/** What the owner says of one open finding when they finish with a result it holds back. */
export type FindingOutcome = 'verified' | 'rejected' | 'risk-accepted';
export const FINDING_OUTCOMES = [
  'verified',
  'rejected',
  'risk-accepted',
] as const satisfies readonly FindingOutcome[];

export interface FindingOutcomeDraft {
  readonly outcome?: FindingOutcome;
  readonly reason: string;
}

export const EMPTY_OUTCOME: FindingOutcomeDraft = { reason: '' };

/**
 * The record of a finding the owner marked Fixed: the finish requires a text, the dialog asks for
 * none, so the history says exactly that. Stored data, read by agents and the CLI: not translated.
 */
export const MARKED_FIXED = 'Marked as fixed when finishing the step, without a note.';

/** What is missing in one outcome (`undefined`: nothing). */
export function outcomeProblem(
  draft: FindingOutcomeDraft,
  maxLength: number,
): 'outcome' | 'reason' | 'reason-too-long' | undefined {
  if (!draft.outcome) {
    return 'outcome';
  }

  if (draft.outcome === 'verified') {
    return undefined;
  }

  const length = draft.reason.trim().length;

  return length === 0 ? 'reason' : length > maxLength ? 'reason-too-long' : undefined;
}

/** The entries a finish sends for the findings that hold its result back. */
export function outcomeEntries(
  ids: readonly string[],
  drafts: Readonly<Record<string, FindingOutcomeDraft>>,
): NonNullable<FinishWorkflowRequest['findings']> {
  return ids.flatMap((id): NonNullable<FinishWorkflowRequest['findings']> => {
    const draft = drafts[id];
    switch (draft?.outcome) {
      case 'verified':
        return [{ id, verified: MARKED_FIXED }];
      case 'rejected':
        return [{ id, rejected: draft.reason.trim() }];
      case 'risk-accepted':
        return [{ id, 'risk-accepted': draft.reason.trim() }];
      default:
        return [];
    }
  });
}
