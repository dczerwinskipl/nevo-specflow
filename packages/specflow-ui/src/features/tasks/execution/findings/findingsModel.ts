import type {
  Finding,
  FindingAnswer,
  FindingChange,
  FindingSignal,
  FinishWorkflowRequest,
  RunFindings,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import {
  agentStageOf,
  continueRefusal,
  openTaskChangeOf,
  waitsForAnswer,
} from '../agent/agentAttempt';

/** Where an open finding stands: who said something about it last. */
export type FindingStanding =
  | { readonly kind: 'not-fixed'; readonly text: string }
  /** No text: a person marked it fixed without a note. */
  | { readonly kind: 'disputed' | 'reported-fixed'; readonly answer: FindingAnswer }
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

  return { kind: answer.kind === 'disputed' ? 'disputed' : 'reported-fixed', answer };
}

/**
 * The dispute a check has answered since: the finding stands as not fixed, but whoever answered it last
 * does not agree. A dispute that is still the newest word is the standing itself.
 */
export function answeredDisputeOf(finding: Finding): FindingAnswer | undefined {
  const answer = finding.answers.at(-1);

  return answer?.kind === 'disputed' && findingStandingOf(finding).kind === 'not-fixed'
    ? answer
    : undefined;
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

const NO_FINDINGS: RunFindings = {
  open: [],
  closed: { verified: 0, rejected: 0, 'risk-accepted': 0 },
};

/**
 * The run's findings with what waits for the owner's Confirm: a result's (`findings.pending`) or, the
 * same, a held suspension's. The first findings of a run may be only in the latter, so a run without
 * `findings` has them then.
 */
export function findingsToConfirmIn<
  T extends Pick<WorkflowActionProjection, 'findings' | 'heldSuspension'>,
>(projection: T): T {
  const held = projection.heldSuspension?.findings;

  return held
    ? { ...projection, findings: { ...(projection.findings ?? NO_FINDINGS), pending: held } }
    : projection;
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

/** A pattern in the findings themselves; how often the work was sent back is about the run. */
export type RepeatingSignal = FindingSignal & {
  readonly kind: Exclude<FindingSignal['kind'], 'returned-repeatedly'>;
};

const repeats = (signal: FindingSignal): signal is RepeatingSignal =>
  signal.kind !== 'returned-repeatedly';

/** The patterns the Engine reports that name this finding: each says why it needs the owner's look. */
export const signalsOf = (findings: RunFindings, id: string): readonly RepeatingSignal[] =>
  (findings.signals ?? []).filter(repeats).filter((signal) => signal.findings.includes(id));

/** The findings of each signal the screen is opened for; the first signal is the one its sentence tells. */
export type NamedFindings = readonly (readonly string[])[];

/**
 * The finding the sentence leads to: its first open one, in its own order (a place may have closed
 * ones before it), else its first closed one. `closed` is empty until they are read.
 */
export function leadFindingOf(
  [told = []]: NamedFindings,
  open: readonly Finding[],
  closed: readonly Finding[],
): string | undefined {
  const firstIn = (list: readonly Finding[]) =>
    told.find((id) => list.some((finding) => finding.id === id));

  return firstIn(open) ?? firstIn(closed);
}

export type FindingGroupKey = 'open' | 'blocking' | 'minor' | 'pending' | 'closed';

/**
 * The groups that are open before the reader touches one: the blocking ones and those a result
 * waiting for confirmation raises, the first group that has any (the screen is never only headers),
 * and the group of the finding the screen was opened for.
 */
export function openGroupsOf(
  groups: readonly (readonly [FindingGroupKey, count: number, named: boolean])[],
): ReadonlySet<FindingGroupKey> {
  const first = groups.find(([, count]) => count > 0)?.[0];

  return new Set(
    groups
      .filter(([key, , named]) => key === first || key === 'blocking' || key === 'pending' || named)
      .map(([key]) => key),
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
  | 'answered'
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

/** The turns the owner is expected to act in: only these lead somewhere from the introduction. */
const OWNERS_TURNS: ReadonlySet<TurnKey> = new Set<TurnKey>([
  'agentWaiting',
  'agentStopped',
  'youWorking',
  'youChecking',
  'youCheckingNone',
  'confirm',
  'ready',
  'blocked',
]);

/**
 * Why the owner cannot decide a finding now, before they try (`workflowExecution.findings.hold.*`):
 * the Engine refuses the decision then. Undefined: they can.
 */
export type DecisionHold =
  | 'agentWorking'
  | 'agentStopping'
  | 'otherAgent'
  | 'unknown'
  | 'commitPending'
  | 'commitFailed'
  | 'stashPending'
  | 'stashFailed'
  | 'discardPending'
  | 'discardFailed'
  | 'ended';

/** What the finished attempt's work waits for (`attemptCommit.action`): its commit, or the owner's
 * Stash or Discard. */
const WORK_HOLDS = {
  'attempt-commit': { pending: 'commitPending', failed: 'commitFailed' },
  'work-set-aside': { pending: 'stashPending', failed: 'stashFailed' },
  'work-discard': { pending: 'discardPending', failed: 'discardFailed' },
} as const;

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

  return attemptCommit
    ? WORK_HOLDS[attemptCommit.action ?? 'attempt-commit'][
        attemptCommit.reason === 'attempt-commit-failed' ? 'failed' : 'pending'
      ]
    : undefined;
}

/**
 * Where a state of the findings is dealt with (`workflowExecution.findings.way.*`): the subject's
 * step in Now (`step`, or `why` when only its reason is there), the commit in Now, an agent's
 * Session, or the step of another subject whose agent holds the checkout.
 */
export type FindingsWay =
  | { readonly kind: 'step' | 'why' | 'commit' }
  | { readonly kind: 'session'; readonly sessionId: string }
  | {
      readonly kind: 'step';
      readonly subject: { readonly specId: string; readonly taskId?: string };
    };

/** The way out of what holds the owner's decision back; undefined where no target is known. */
export function wayOutOf(
  projection: Pick<
    WorkflowActionProjection,
    'position' | 'agentAttempt' | 'checkoutHold' | 'attemptCommit'
  >,
): FindingsWay | undefined {
  const { agentAttempt, checkoutHold } = projection;
  switch (decisionHoldOf(projection)) {
    case 'agentWorking':
      return agentAttempt?.turn.state === 'working' &&
        (agentAttempt.turn.waitingForOwner || openTaskChangeOf(agentAttempt))
        ? { kind: 'session', sessionId: agentAttempt.sessionId }
        : { kind: 'step' };
    case 'unknown':
    case 'otherAgent':
      if (!checkoutHold) {
        return { kind: 'step' };
      }

      if (!('subject' in checkoutHold)) {
        return undefined;
      }

      // An outcome is checked at its step; a Session's own Turn has no step, and an agent that
      // only works is seen in its Session.
      return checkoutHold.sessionTurn || checkoutHold.kind === 'agent-working'
        ? { kind: 'session', sessionId: checkoutHold.sessionId }
        : { kind: 'step', subject: checkoutHold.subject };
    case 'commitPending':
    case 'commitFailed':
      return { kind: 'commit' };
    case 'stashPending':
    case 'stashFailed':
    case 'discardPending':
    case 'discardFailed':
      return { kind: 'step' };
    default:
      return undefined;
  }
}

/**
 * What the introduction adds when findings repeat: that they do, how many open ones, and what the
 * owner can do about it (`findings.intro.repeats.*`). Undefined: nothing repeats, or the run ended.
 */
export function repeatsOf(
  projection: WorkflowActionProjection,
  turn: FindingsTurn | undefined,
):
  | {
      readonly key: 'decide' | 'later' | 'known';
      readonly count: number;
    }
  | undefined {
  const { open = [], signals = [] } = projection.findings ?? {};
  const count = open.filter(({ id }) =>
    signals.filter(repeats).some(({ findings }) => findings.includes(id)),
  ).length;
  const hold = decisionHoldOf(projection);
  if (count === 0 || hold === 'ended') {
    return undefined;
  }

  return {
    // The other holds are the introduction themselves and say when the owner can decide; the
    // sentence of the owner's own work already says what they can do.
    key:
      hold === 'agentWorking' ? 'later' : hold || turn?.key === 'youWorking' ? 'known' : 'decide',
    count,
  };
}

/**
 * The work was sent back as often as the workflow allows and nobody is at it: that is the whole
 * introduction, as the Overview says it. Someone's turn comes first otherwise.
 */
export const returnedTooOften = (
  projection: WorkflowActionProjection,
  turn: FindingsTurn | undefined,
): FindingSignal | undefined =>
  (turn === undefined || turn.key === 'ready' || turn.key === 'blocked') &&
  decisionHoldOf(projection) !== 'ended'
    ? projection.findings?.signals?.find(({ kind }) => kind === 'returned-repeatedly')
    : undefined;

/** Where the introduction leads: only while something is expected of the owner. */
export function introWayOf(
  projection: WorkflowActionProjection,
  turn: FindingsTurn | undefined,
): FindingsWay | undefined {
  if (turn) {
    return !OWNERS_TURNS.has(turn.key)
      ? undefined
      : turn.key === 'agentWaiting'
        ? wayOutOf(projection)
        : { kind: turn.key === 'blocked' ? 'why' : 'step' };
  }

  const hold = decisionHoldOf(projection);

  return hold === 'unknown' ||
    hold === 'commitFailed' ||
    hold === 'stashFailed' ||
    hold === 'discardFailed'
    ? wayOutOf(projection)
    : undefined;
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
      return named(position.answer?.state === 'saved' ? 'answered' : 'confirm', position.step);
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

/** A proposal is a result on its way, and a held suspension is one that waits for the owner. */
function agentTurnOf(
  { agentAttempt, heldSuspension }: WorkflowActionProjection,
  { step }: ActivePosition,
): FindingsTurn | undefined {
  if (heldSuspension) {
    return named('confirm', { title: heldSuspension.stepTitle });
  }

  if (!agentAttempt || agentAttempt.proposal) {
    return undefined;
  }

  if (openTaskChangeOf(agentAttempt)) {
    return named('agentWaiting', step);
  }

  switch (agentAttempt.turn.state) {
    case 'working':
      return named(agentAttempt.turn.waitingForOwner ? 'agentWaiting' : 'agentWorking', step);
    case 'ended':
      return named(
        waitsForAnswer(
          { view: agentAttempt, stage: agentStageOf(agentAttempt) },
          continueRefusal(agentAttempt),
        )
          ? 'agentWaiting'
          : 'agentStopped',
        step,
      );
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
  // A person saves, replaces and removes answers within one attempt: only their times tell.
  const answers = (findings?.open ?? []).flatMap((finding) =>
    finding.answers.map(({ at }) => `${finding.id}@${at}`),
  );

  return [
    attempt,
    Math.max(0, ...said),
    ...(findings ? Object.values(findings.closed) : []),
    ...answers,
  ].join('|');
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

/** An attempt that said something about a finding, and what it did (`findings.details.*`). */
export interface FindingMention {
  readonly did: 'raised' | 'answered' | 'checked' | 'closed';
  readonly by: { readonly step: string; readonly attempt: number };
}

/** Who spoke about an open finding: the raising attempt, then the latest of each side. */
export function mentionsOf(finding: Finding): readonly FindingMention[] {
  const answer = finding.answers.at(-1);
  const remark = finding.remarks.at(-1);

  return [
    { did: 'raised', by: finding },
    ...(answer ? [{ did: 'answered' as const, by: answer }] : []),
    ...(remark ? [{ did: 'checked' as const, by: remark }] : []),
  ];
}

/** The title of a step, as far as the history names it; its id is never shown instead. */
export const stepTitleIn = (
  history: WorkflowHistory | undefined,
  step: string,
): string | undefined =>
  history?.items.find(
    (item): item is Extract<WorkflowHistory['items'][number], { kind: 'attempt' }> =>
      item.kind === 'attempt' && item.step === step && Boolean(item.stepTitle),
  )?.stepTitle;

/**
 * The place of a finding in a row: the file with its anchor, and its line. Text that is no path
 * (it has spaces, or is an address) stays as it was written.
 */
export function shortPlaceOf(place: string): { readonly name: string; readonly line: string } {
  const line = /(?::\d+(?:-\d+)?)+$/u.exec(place)?.[0] ?? '';
  const whole = place.slice(0, place.length - line.length);
  const [, path = whole, anchor = ''] = /^([^#]*)(#.*)?$/su.exec(whole) ?? [];
  const file = path.split(/[\\/]/u).filter(Boolean).at(-1);

  return {
    name: /\s|:\/\//u.test(whole) || !file ? whole : `${file}${anchor}`,
    line,
  };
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
  /** What the finding said when the outcome was chosen ({@link findingVersionOf}). */
  readonly about?: string;
}

export const EMPTY_OUTCOME: FindingOutcomeDraft = { reason: '' };

/**
 * The record of a finding the owner marked Verified: the finish requires a text, the dialog asks for
 * none, so the history says exactly that. Stored data, read by agents and the CLI: not translated;
 * the closed finding's details say it in the reader's language.
 */
export const MARKED_VERIFIED = 'Marked as verified when finishing the step, without a note.';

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

/** What a finding says now: its text and what was said about it last. */
export const findingVersionOf = ({
  text,
  place,
  severity,
  sequence,
  answers,
  remarks,
}: Finding): string =>
  JSON.stringify([
    text,
    place,
    severity,
    sequence,
    answers.at(-1)?.sequence,
    answers.at(-1)?.at,
    remarks.at(-1)?.sequence,
  ]);

/** One finding a result waits for, with the owner's answer as far as it still counts. */
export interface OutcomeAnswer {
  readonly id: string;
  /** Left out while the projection names the finding without its data. */
  readonly finding?: Finding;
  readonly draft: FindingOutcomeDraft;
  /**
   * Why the answer cannot be sent (`undefined`: it can). `unread`: nobody can judge a finding they
   * cannot see. `changed`: the finding says something else than when its outcome was chosen.
   */
  readonly problem: 'unread' | 'changed' | ReturnType<typeof outcomeProblem>;
}

/**
 * The owner's answers to the findings a result waits for. An answer to a finding that cannot be read
 * stays in the draft and counts again once the same finding is back.
 */
export function findingAnswersOf(
  ids: readonly string[],
  findings: readonly Finding[],
  drafts: Readonly<Record<string, FindingOutcomeDraft>>,
  maxLength: number,
): readonly OutcomeAnswer[] {
  return ids.map((id): OutcomeAnswer => {
    const finding = findings.find((candidate) => candidate.id === id);
    if (!finding) {
      return { id, draft: EMPTY_OUTCOME, problem: 'unread' };
    }

    const draft = drafts[id] ?? EMPTY_OUTCOME;

    return draft.outcome && draft.about !== findingVersionOf(finding)
      ? { id, finding, draft: { reason: draft.reason }, problem: 'changed' }
      : { id, finding, draft, problem: outcomeProblem(draft, maxLength) };
  });
}

/** The entries a finish sends for the findings that hold its result back. */
export function outcomeEntries(
  answers: readonly OutcomeAnswer[],
): NonNullable<FinishWorkflowRequest['findings']> {
  return answers.flatMap(({ id, draft }): NonNullable<FinishWorkflowRequest['findings']> => {
    switch (draft.outcome) {
      case 'verified':
        return [{ id, verified: MARKED_VERIFIED }];
      case 'rejected':
        return [{ id, rejected: draft.reason.trim() }];
      case 'risk-accepted':
        return [{ id, 'risk-accepted': draft.reason.trim() }];
      default:
        return [];
    }
  });
}
