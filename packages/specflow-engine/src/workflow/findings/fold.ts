import type { FindingSeverity, FindingState } from '@nevo/specflow-contracts/documents';

import { findingNumber, type FindingDecision } from '../state/finding-decision';
import type { AttemptRecord, WorkflowActor, WorkflowRun, WorkflowSubject } from '../state/model';
import { samePerson } from '../state/same-person';
import type { ExecutionSnapshot } from '../state/store';
import {
  findingMarksOf,
  recordedFindingsOf,
  type FindingChange,
  type FindingMark,
  type FindingMarkAnswer,
} from './model';

/** The attempt that said something about a finding. */
export interface FindingAttempt {
  readonly step: string;
  readonly attempt: number;
  readonly sequence: number;
}

/**
 * What an attempt of another step answered, who and when; it never closes the finding. Only a person's
 * saved answer (`FindingMark`) may be `addressed` without a text.
 */
export type FindingAnswer = FindingAttempt &
  FindingMarkAnswer & { readonly actor: WorkflowActor; readonly at: string };

/** Why the raising step kept the finding open in a later attempt; the first text stays as it was. */
export interface FindingRemark extends FindingAttempt {
  readonly text: string;
}

export interface FindingClosing {
  readonly reason: string;
  readonly at: string;
  /** Who closed it: an attempt's result, or the owner outside a finish. */
  readonly by:
    | ({ readonly kind: 'attempt' } & FindingAttempt)
    | ({ readonly kind: 'owner' } & Pick<FindingDecision, 'after' | 'during'>);
}

export interface Finding extends FindingAttempt {
  /** `step`, `attempt` and `sequence` name the attempt that raised it. */
  readonly id: string;
  readonly place: string;
  readonly severity: FindingSeverity;
  readonly text: string;
  readonly state: FindingState;
  /** Every answer, oldest first; the last one is the current one. */
  readonly answers: readonly FindingAnswer[];
  readonly remarks: readonly FindingRemark[];
  readonly closed?: FindingClosing;
}

/**
 * Whether the attempt's result is in effect: it finished with a transition that was taken. A result
 * waiting for the owner, a rejected one, and an attempt that was returned, taken over, interrupted
 * or abandoned say nothing about findings. The answers a person saved in the attempt
 * (`findingMarksOf`) do not depend on it.
 */
export function isResultInEffect(record: AttemptRecord): boolean {
  return (
    record.outcome?.kind === 'transition' &&
    (record.confirmation === undefined || record.confirmation.state === 'confirmed')
  );
}

/** The owner's finding decisions of the subject's run, from the snapshot. */
export function findingDecisionsOf(
  snapshot: Pick<ExecutionSnapshot, 'findingDecisions'>,
  subject: WorkflowSubject,
): readonly FindingDecision[] {
  const taskId = subject.kind === 'task' ? subject.taskId : undefined;

  return (snapshot.findingDecisions ?? []).filter((decision) => decision.taskId === taskId);
}

/**
 * Every finding of a run in the order it was raised, from the results in effect, the answers
 * people saved in their attempts and the owner's decisions. Pure. The owner's decision closes the
 * finding for good: what a result says about it that took effect later changes nothing, neither its
 * state nor its answers and remarks. A step may finish without knowing the decision was made, and a
 * result may be confirmed after it.
 */
export function foldFindings(
  run: Pick<WorkflowRun, 'attempts'>,
  decisions: readonly FindingDecision[],
): Finding[] {
  const findings = new Map<string, Finding>();
  const decided = new Map(decisions.map((decision) => [decision.finding, decision] as const));
  for (const record of run.attempts) {
    const changes = isResultInEffect(record) ? recordedFindingsOf(record) : [];
    // Saved only while the finding was open, so before any decision about it.
    for (const mark of findingMarksOf(record)) {
      const finding = findings.get(mark.finding);
      if (finding?.state === 'open' && !answeredAgain(record, changes, mark)) {
        findings.set(finding.id, withAnswer(finding, record, mark, mark));
      }
    }

    for (const change of changes) {
      if (record.sequence > (decided.get(change.id)?.after ?? Number.POSITIVE_INFINITY)) {
        continue;
      }

      const next = applied(findings.get(change.id), record, change);
      if (next) {
        findings.set(change.id, next);
      }
    }
  }

  for (const decision of decisions) {
    const finding = findings.get(decision.finding);
    if (finding) {
      findings.set(finding.id, {
        ...finding,
        state: decision.state,
        closed: {
          reason: decision.reason,
          at: decision.at,
          by: {
            kind: 'owner',
            after: decision.after,
            ...(decision.during ? { during: true } : {}),
          },
        },
      });
    }
  }

  return [...findings.values()];
}

/** Whether the finish of the attempt answers the finding again for the same person: it replaces the mark. */
function answeredAgain(
  record: AttemptRecord,
  changes: readonly FindingChange[],
  mark: FindingMark,
): boolean {
  return (
    changes.some(
      ({ id, change }) => id === mark.finding && (change === 'addressed' || change === 'disputed'),
    ) && samePerson(record.finishedBy, mark.actor)
  );
}

function withAnswer(
  finding: Finding,
  { step, attempt, sequence }: FindingAttempt,
  answer: FindingMarkAnswer,
  { actor, at }: Pick<FindingAnswer, 'actor' | 'at'>,
): Finding {
  const said: FindingMarkAnswer =
    answer.kind === 'disputed'
      ? { kind: answer.kind, text: answer.text }
      : { kind: answer.kind, ...(answer.text !== undefined ? { text: answer.text } : {}) };

  return {
    ...finding,
    answers: [...finding.answers, { ...said, step, attempt, sequence, actor, at }],
  };
}

function applied(
  finding: Finding | undefined,
  record: AttemptRecord,
  change: FindingChange,
): Finding | undefined {
  const by = { step: record.step, attempt: record.attempt, sequence: record.sequence };
  if (change.change === 'raised') {
    const { id, place, severity, text } = change;

    return { id, place, severity, text, ...by, state: 'open', answers: [], remarks: [] };
  }

  if (finding?.state !== 'open') {
    return finding;
  }

  switch (change.change) {
    case 'addressed':
    case 'disputed':
      return withAnswer(
        finding,
        by,
        { kind: change.change, text: change.text },
        // A finished attempt of a work step names who finished it, and when.
        { actor: (record.finishedBy ?? record.actor)!, at: record.endedAt! },
      );
    case 'still-open':
      return { ...finding, remarks: [...finding.remarks, { text: change.text, ...by }] };
    default:
      return {
        ...finding,
        state: change.change,
        closed: {
          reason: change.text,
          at: record.confirmation?.state === 'confirmed' ? record.confirmation.at : record.endedAt!,
          by: { kind: 'attempt', ...by },
        },
      };
  }
}

/** The findings that are open, blocking ones first, each group in the order it was raised. */
export function openFindings(findings: readonly Finding[]): Finding[] {
  const open = findings.filter((finding) => finding.state === 'open');

  return [
    ...open.filter((finding) => finding.severity === 'blocking'),
    ...open.filter((finding) => finding.severity !== 'blocking'),
  ];
}

export type ClosedFindingCounts = Readonly<Record<Exclude<FindingState, 'open'>, number>>;

export function closedFindingCounts(findings: readonly Finding[]): ClosedFindingCounts {
  const count = (state: FindingState) =>
    findings.filter((finding) => finding.state === state).length;

  return {
    verified: count('verified'),
    rejected: count('rejected'),
    'risk-accepted': count('risk-accepted'),
  };
}

/**
 * The number of the next new finding. Ids of a result that is not in effect count too, so an id is
 * never given twice in one history.
 */
export function nextFindingNumber(
  run: Pick<WorkflowRun, 'attempts'>,
  decisions: readonly FindingDecision[],
): number {
  const ids = [
    ...run.attempts.flatMap((record) => recordedFindingsOf(record).map((change) => change.id)),
    ...decisions.map((decision) => decision.finding),
  ];

  return ids.reduce((highest, id) => Math.max(highest, findingNumber(id)), 0) + 1;
}

/**
 * What a result waiting for the owner's confirmation says about findings: it takes effect with the
 * confirmation and is dropped with a rejection. Nothing in an ended run: an abandoned one keeps the
 * result that waited, and nobody can confirm it any more.
 */
export function pendingFindingChanges(
  run: Pick<WorkflowRun, 'attempts' | 'position'>,
): readonly FindingChange[] {
  if (run.position.state === 'terminal') {
    return [];
  }

  const waiting = run.attempts.find((record) => record.confirmation?.state === 'pending');

  return waiting ? recordedFindingsOf(waiting) : [];
}
