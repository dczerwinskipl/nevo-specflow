import type {
  AnswerFindingRequest,
  Finding,
  FindingAnswer,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { workflowRefusalOf } from '../refusal';
import { findingStandingOf } from './findingsModel';

/**
 * What the person who works on a step answers to findings of another step before they finish it: read
 * from the projection, nothing here is stored. An answer closes no finding and passes no gate.
 */

/** The attempt the viewer works on: their answers are saved in it until it ends. */
export interface OwnAttempt {
  readonly step: string;
  readonly attempt: number;
  readonly title: string;
}

/** Undefined: nobody works on a step, or an agent or another person does. */
export function ownAttemptOf(
  { position, actions }: Pick<WorkflowActionProjection, 'position' | 'actions'>,
  isViewer: (actorId: string) => boolean,
): OwnAttempt | undefined {
  if (
    position.kind !== 'active' ||
    !actions.finish ||
    position.attempt.actor.class !== 'human' ||
    !isViewer(position.attempt.actor.details.actorId)
  ) {
    return undefined;
  }

  return {
    step: position.step.id,
    attempt: position.attempt.number,
    title: position.step.title || position.step.id,
  };
}

/** The step a person can start next, to answer findings in it. */
export function stepToAnswerIn({
  position,
  actions,
}: Pick<WorkflowActionProjection, 'position' | 'actions'>):
  Pick<OwnAttempt, 'step' | 'title'> | undefined {
  if (position.kind !== 'ready' || !actions.start || actions.start.unavailable) {
    return undefined;
  }

  const { id, title, executors } = position.next.step;

  return executors && !executors.includes('human') ? undefined : { step: id, title: title || id };
}

/** The step that raised a finding judges it; every other one answers it. */
export const answeredIn = (finding: Finding, own: Pick<OwnAttempt, 'step'> | undefined): boolean =>
  own !== undefined && finding.state === 'open' && finding.step !== own.step;

/** Nobody answered it, or the review looked again after the last answer and kept it open. */
export function needsAnswer(finding: Finding): boolean {
  const { kind } = findingStandingOf(finding);

  return kind === 'waiting' || kind === 'not-fixed';
}

export interface AnswerSummary {
  /** The findings that need an answer in this step, blocking ones first. */
  readonly waiting: readonly Finding[];
  /** How many of `waiting` are blocking. */
  readonly waitingBlocking: number;
  readonly fixed: number;
  readonly disputed: number;
}

/** What is still to be answered in the step; undefined when no finding is answered in it. */
export function answerSummaryOf(
  findings: readonly Finding[],
  own: Pick<OwnAttempt, 'step'> | undefined,
): AnswerSummary | undefined {
  const answerable = findings.filter((finding) => answeredIn(finding, own));
  if (answerable.length === 0) {
    return undefined;
  }

  const waiting = answerable.filter(needsAnswer);
  const blocking = waiting.filter(({ severity }) => severity === 'blocking');
  const standing = (kind: string) =>
    answerable.filter((finding) => findingStandingOf(finding).kind === kind).length;

  return {
    waiting: [...blocking, ...waiting.filter(({ severity }) => severity !== 'blocking')],
    waitingBlocking: blocking.length,
    fixed: standing('reported-fixed'),
    disputed: standing('disputed'),
  };
}

/** The latest answer of the attempt: what a save of the viewer replaces, so they must have seen it. */
export const answerOfAttempt = (
  finding: Finding,
  own: Pick<OwnAttempt, 'step' | 'attempt'>,
): FindingAnswer | undefined =>
  finding.answers.findLast(({ step, attempt }) => step === own.step && attempt === own.attempt);

/**
 * Whether what is stored says what was sent: a save whose response was lost may be that answer.
 * Nothing stored is what removing an answer leaves.
 */
export const saysTheSame = (
  stored: FindingAnswer | undefined,
  sent: AnswerFindingRequest['answer'],
): boolean => stored?.kind === sent?.kind && stored?.text === sent?.text;

/** The answer in force, when it is the viewer's: what "Change answer" changes. */
export function ownAnswerOf(
  finding: Finding,
  isViewer: (actorId: string) => boolean,
): FindingAnswer | undefined {
  const last = finding.answers.at(-1);

  return last && !needsAnswer(finding) && saidBy(last, isViewer) ? last : undefined;
}

const saidBy = ({ actor }: FindingAnswer, isViewer: (actorId: string) => boolean): boolean =>
  actor.class === 'human' && isViewer(actor.details.actorId);

/**
 * The answers before the last word, newest first: those of the same round (an agent may dispute what
 * a person reported fixed), and for a finding the review kept open those it looked at.
 */
export function earlierAnswersOf(finding: Finding): readonly FindingAnswer[] {
  const kept = findingStandingOf(finding).kind === 'not-fixed';
  const since = finding.remarks.at(kept ? -2 : -1)?.sequence ?? 0;
  const round = finding.answers.filter(({ sequence }) => sequence > since);

  return (kept ? round : round.slice(0, -1)).toReversed();
}

/** The answers a closed finding was judged on, newest first: those after the last word of a review. */
export function answersJudged({ answers, remarks }: Finding): readonly FindingAnswer[] {
  const since = remarks.at(-1)?.sequence ?? 0;

  return answers.filter(({ sequence }) => sequence > since).toReversed();
}

/**
 * Why an answer was not saved (`workflowExecution.findings.answer.problem.*`). `elsewhere`: another
 * answer was saved since; `ended`: the step ended; `closed`: the finding is closed; `unknown`: the
 * response was lost, and saving the same again is safe.
 */
export type AnswerProblem = 'elsewhere' | 'ended' | 'closed' | 'unknown' | 'failed';

export function answerProblemOf(error: unknown): AnswerProblem {
  const { code, outcomeUnknown } = workflowRefusalOf(error);
  if (outcomeUnknown) {
    return 'unknown';
  }

  switch (code) {
    case 'WORKFLOW_STATE_CONFLICT':
      return 'elsewhere';
    case 'WORKFLOW_ATTEMPT_MISMATCH':
    case 'WORKFLOW_POSITION_INVALID':
      return 'ended';
    case 'WORKFLOW_FINDING_STATE_INVALID':
      return 'closed';
    default:
      return 'failed';
  }
}
