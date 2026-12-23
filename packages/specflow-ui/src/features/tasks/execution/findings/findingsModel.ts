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
  | 'agentWaiting'
  | 'agentStopped'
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

/**
 * Why the owner cannot decide a finding now, before they try (`workflowExecution.findings.hold.*`):
 * the Engine refuses the decision then. Undefined: they can.
 */
export type DecisionHold =
  'agentWorking' | 'agentStopping' | 'otherAgent' | 'unknown' | 'commit' | 'ended';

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
      return 'agentWorking';
    case 'stopping':
      return 'agentStopping';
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

/**
 * Whose turn it is with the findings and what to do, only where the projection states it for
 * certain. In any other state it says nothing: the introduction then gives the hold's reason, which
 * is also the menu's ({@link decisionHoldOf}), or only what the list is. `isViewer` tells whether a
 * recorded person is the one who looks.
 */
export function findingsTurnOf(
  projection: WorkflowActionProjection,
  isViewer: (actorId: string) => boolean,
): FindingsTurn | undefined {
  const { position, findings } = projection;
  if (position.kind === 'terminal') {
    return { key: 'ended' };
  }

  if (!findings) {
    return undefined;
  }

  if (findings.open.length === 0 && !findings.pending?.length) {
    return { key: 'closed' };
  }

  const hold = decisionHoldOf(projection);
  if (hold !== undefined && hold !== 'agentWorking') {
    return undefined;
  }

  switch (position.kind) {
    case 'awaiting-confirmation':
      return named('confirm', position.step);
    case 'active':
      return position.attempt.actor.class === 'human'
        ? personTurnOf(projection, position, position.attempt.actor.details.actorId, isViewer)
        : agentTurnOf(projection, position);
    case 'ready':
      return projection.actions.start &&
        !projection.actions.start.unavailable &&
        !projection.interrupted
        ? named('ready', position.next.step)
        : undefined;
    case 'waiting':
      return { key: 'tasks' };
    case 'blocked':
      return { key: 'blocked' };
    default:
      return undefined;
  }
}

/** A sentence that names its step: without a title there is none (an id says nothing to the owner). */
const named = (
  key: TurnKey,
  step: { readonly title: string },
  rest: Pick<FindingsTurn, 'actorId'> = {},
): FindingsTurn | undefined => (step.title ? { key, step: step.title, ...rest } : undefined);

type ActivePosition = Extract<WorkflowActionProjection['position'], { kind: 'active' }>;

function personTurnOf(
  { actions, findings }: WorkflowActionProjection,
  { step }: ActivePosition,
  actorId: string,
  isViewer: (actorId: string) => boolean,
): FindingsTurn | undefined {
  if (!isViewer(actorId)) {
    return named('personWorking', step, { actorId });
  }

  if (!actions.finish) {
    return undefined;
  }

  if (actions.finish.transitions.some((transition) => transition.openFindings?.length)) {
    return named('youChecking', step);
  }

  return named(
    findings?.open.some((finding) => finding.step === step.id) ? 'youCheckingNone' : 'youWorking',
    step,
  );
}

/** A proposal or a held suspension is a result on its way, not an agent that works or stopped. */
function agentTurnOf(
  { agentAttempt, heldSuspension }: WorkflowActionProjection,
  { step }: ActivePosition,
): FindingsTurn | undefined {
  if (!agentAttempt || agentAttempt.proposal || heldSuspension) {
    return undefined;
  }

  switch (agentAttempt.turn.state) {
    case 'working':
      return named(agentAttempt.turn.waitingForOwner ? 'agentWaiting' : 'agentWorking', step);
    case 'ended':
      return named('agentStopped', step);
    default:
      return undefined;
  }
}

/** Whether the projection could not read the run, so it says nothing about its findings. */
export const findingsUnreadable = ({
  findings,
  position,
}: Pick<WorkflowActionProjection, 'findings' | 'position'>): boolean =>
  !findings &&
  position.kind === 'blocked' &&
  position.blockers.some(({ kind }) => kind === 'definition-changed' || kind === 'broken');

/**
 * What the projection knows of the run's attempts and findings, as one value: when it changes, the
 * history (who answered, the titles of the steps) is behind and is read again.
 */
export function findingsMarkOf({
  position,
  findings,
}: Pick<WorkflowActionProjection, 'position' | 'findings'>): string {
  const attempt =
    position.kind === 'active' || position.kind === 'awaiting-confirmation'
      ? `${position.step.id}:${position.attempt.number}`
      : position.kind;
  const said = (findings?.open ?? []).flatMap((finding) => [
    finding.sequence,
    ...finding.answers.map(({ sequence }) => sequence),
    ...finding.remarks.map(({ sequence }) => sequence),
  ]);

  return [attempt, Math.max(0, ...said), ...(findings ? Object.values(findings.closed) : [])].join(
    '|',
  );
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
