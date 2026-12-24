import { expect, it } from 'vitest';
import { refusal } from '../../authoring/authoring.test-support';
import { agentActor, agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import { taskWorkflowProjection } from '../projections.stories-support';
import {
  answerOfAttempt,
  answerProblemOf,
  answerSummaryOf,
  ownAnswerOf,
  ownAttemptOf,
  stepToAnswerIn,
  wordsAbout,
} from './answersModel';
import {
  disputed,
  fifteenFindings,
  notFixed,
  reviewWithFindings,
  unanswered,
  withAnswers,
  you,
  yourWorkWithFindings,
} from './findings.stories-support';

const isViewer = (id: string) => id === you.details.actorId;
const at = (minute: number) => `2026-12-22T09:${String(minute).padStart(2, '0')}:00.000Z`;
const own = { step: 'implement', attempt: 2, title: 'Implementation' };

it('answers findings only in the viewer’s own started attempt', () => {
  expect(ownAttemptOf(yourWorkWithFindings(), isViewer)).toMatchObject({
    step: 'implement',
    attempt: 2,
  });
  expect(ownAttemptOf(yourWorkWithFindings(), () => false)).toBeUndefined();
  expect(ownAttemptOf(agentAttemptProjection('working'), isViewer)).toBeUndefined();
  expect(ownAttemptOf(taskWorkflowProjection('ready-agent'), isViewer)).toBeUndefined();
  // The step that raised them judges them, so there is nothing to answer in it.
  const review = reviewWithFindings();
  expect(answerSummaryOf(review.findings!.open, ownAttemptOf(review, isViewer))).toBeUndefined();
});

it('names the step to start first only when a person may start it', () => {
  const ready = taskWorkflowProjection('ready-agent');
  expect(stepToAnswerIn(ready)).toMatchObject({ step: 'implement' });
  if (ready.position.kind !== 'ready') {
    throw new Error('the fixture is ready');
  }

  const { next } = ready.position;
  const agentsOnly = { ...next, step: { ...next.step, executors: ['agent' as const] } };
  expect(
    stepToAnswerIn({ ...ready, position: { ...ready.position, next: agentsOnly } }),
  ).toBeUndefined();
});

it('counts what needs an answer, blocking ones first, and what was answered', () => {
  const findings = withAnswers([...fifteenFindings].reverse(), {
    F1: { at: at(1), fixed: true },
    F2: { at: at(2), disputed: 'Allowed by D3.' },
    F7: { at: at(3), fixed: 'Added.' },
  });
  const summary = answerSummaryOf(findings, own)!;

  expect(summary).toMatchObject({ waitingBlocking: 3, fixed: 2, disputed: 1 });
  expect(summary.waiting).toHaveLength(12);
  expect(summary.waiting.slice(0, 4).map(({ severity }) => severity)).toEqual([
    'blocking',
    'blocking',
    'blocking',
    'minor',
  ]);
});

it('asks again for a finding the review kept open after its answer, not for one still answered', () => {
  const summary = answerSummaryOf([notFixed, disputed, unanswered], { step: 'implement' })!;

  expect(summary.waiting.map(({ id }) => id)).toEqual([notFixed.id, unanswered.id]);
  expect(summary).toMatchObject({ waitingBlocking: 1, disputed: 1 });
});

it('changes the viewer’s own answer while it is in force, and saves over what they saw', () => {
  const [mine] = withAnswers([unanswered], { [unanswered.id]: { at: at(1), fixed: true } });
  expect(ownAnswerOf(mine!, isViewer)).toMatchObject({ at: at(1) });
  expect(answerOfAttempt(mine!, own)?.at).toBe(at(1));
  expect(answerOfAttempt(mine!, { ...own, attempt: 4 })).toBeUndefined();

  // An agent disputed it later: its word is the last one, the person's stays under it.
  const [both] = withAnswers(
    [mine!],
    { [unanswered.id]: { at: at(9), disputed: 'It still fails.' } },
    agentActor,
    { step: 'implement', attempt: 3, sequence: 4 },
  );
  expect(ownAnswerOf(both!, isViewer)).toBeUndefined();
  expect(wordsAbout(both!)).toMatchObject([{ at: at(9) }, { at: at(1), actor: you }]);
  // Later rounds hide nothing: the review's word stands between the answers.
  const [again] = withAnswers(
    [notFixed],
    { [notFixed.id]: { at: at(20), fixed: 'Now both.' } },
    you,
    { ...own, sequence: 5 },
  );
  expect(wordsAbout(again!).map(({ text }) => text)).toEqual([
    'Now both.',
    notFixed.remarks[0]!.text,
    notFixed.answers[0]!.text,
  ]);
});

it.each([
  ['WORKFLOW_STATE_CONFLICT', 'elsewhere'],
  ['WORKFLOW_ATTEMPT_MISMATCH', 'ended'],
  ['WORKFLOW_POSITION_INVALID', 'ended'],
  ['WORKFLOW_FINDING_STATE_INVALID', 'closed'],
  ['WORKFLOW_SPECIFICATION_BUSY', 'failed'],
])('tells refusals apart: %s', (code, problem) => {
  expect(answerProblemOf(refusal(code))).toBe(problem);
});
