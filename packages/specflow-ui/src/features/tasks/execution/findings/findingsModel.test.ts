import { describe, expect, it } from 'vitest';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { agentAttemptProjection, type AttemptCase } from '../agent/agentAttempt.stories-support';
import {
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import {
  disputed,
  disputedThenNotFixed,
  elsewhereHolds,
  endedWithFindings,
  fifteenFindings,
  notFixed,
  reportedFixed,
  reviewWithFindings,
  runFindings,
  unanswered,
  withAnswers,
  you,
  yourWorkWithFindings,
} from './findings.stories-support';
import {
  MARKED_VERIFIED,
  answeredDisputeOf,
  decisionHoldOf,
  findingAnswersOf,
  findingVersionOf,
  findingStandingOf,
  findingsMarkOf,
  findingsTurnOf,
  outcomeEntries,
  repeatsOf,
  returnedTooOften,
  shortPlaceOf,
} from './findingsModel';

const isViewer = (id: string) => id === you.details.actorId;
const withFindings = (projection: WorkflowActionProjection) => ({
  ...projection,
  findings: runFindings(),
});
const agent = (attempt: AttemptCase) => withFindings(agentAttemptProjection(attempt));
const review = reviewWithFindings();
const position = review.position as Extract<typeof review.position, { kind: 'active' }>;

const ready = withFindings(taskWorkflowProjection('ready-agent'));
const confirmation = agent('confirmation');

describe('a dispute that a check answered', () => {
  const [fix, dispute] = disputedThenNotFixed.answers;

  it('is kept while the finding stands as not fixed', () => {
    expect(findingStandingOf(disputedThenNotFixed).kind).toBe('not-fixed');
    expect(answeredDisputeOf(disputedThenNotFixed)).toBe(dispute);
  });

  it.each([
    ['the dispute is the newest word', disputed],
    ['a fix was reported and not accepted', notFixed],
    [
      'a fix was reported after the dispute',
      {
        ...disputedThenNotFixed,
        answers: [
          { ...dispute!, sequence: 3 },
          { ...fix!, sequence: 5 },
        ],
      },
    ],
    ['nobody answered', unanswered],
  ])('is not told apart when %s', (_name, finding) => {
    expect(answeredDisputeOf(finding)).toBeUndefined();
  });
});

describe('what repeats, for the introduction', () => {
  const signals = [
    { kind: 'still-open-after-fixes' as const, step: 'review', findings: ['F2'], rounds: 2 },
  ];
  const repeating = (projection: WorkflowActionProjection, list = signals) =>
    repeatsOf(
      { ...projection, findings: runFindings(undefined, { signals: list }) },
      findingsTurnOf({ ...projection, findings: runFindings() }, isViewer),
    );

  it.each([
    ['an agent works', agent('working'), { key: 'later', count: 1 }],
    ['an agent waits for an answer', agent('waiting-for-owner'), { key: 'later', count: 1 }],
    ['an agent is being stopped', agent('stopping'), { key: 'known', count: 1 }],
    ['an agent stopped', agent('stopped'), { key: 'decide', count: 1 }],
    ['a result waits', confirmation, { key: 'decide', count: 1 }],
    ['the run ended', endedWithFindings(), undefined],
  ])('%s', (_name, projection, expected) => {
    expect(repeating(projection)).toEqual(expected);
  });

  it('counts each open finding once and says nothing without a signal', () => {
    const both = {
      kind: 'no-progress' as const,
      step: 'review',
      findings: ['F2', 'F5'],
      rounds: 1,
    };
    expect(repeating(agent('stopped'), [...signals, both as never])?.count).toBe(2);
    expect(repeating(agent('stopped'), [])).toBeUndefined();
  });
});

it.each([
  ['packages/a/refreshCoordinator.ts:148', 'refreshCoordinator.ts', ':148'],
  ['src/a.ts:12-20', 'a.ts', ':12-20'],
  ['src\\a.ts:12:3', 'a.ts', ':12:3'],
  ['docs/session.md#refresh', 'session.md#refresh', ''],
  ['docs/session.md#a/b', 'session.md#a/b', ''],
  ['screens.md', 'screens.md', ''],
  ['src/session/', 'session', ''],
  ['the sign-in and/or sign-out screen', 'the sign-in and/or sign-out screen', ''],
  ['https://example.com/a', 'https://example.com/a', ''],
])('shortens the place %s', (place, name, line) => {
  expect(shortPlaceOf(place)).toEqual({ name, line });
});

describe('whose turn it is, and why a decision has to wait', () => {
  it.each<[string, WorkflowActionProjection, string | undefined, string | undefined]>([
    ['an agent works', agent('working'), 'agentWorking', 'agentWorking'],
    ['an agent waits for an answer', agent('waiting-for-owner'), 'agentWaiting', 'agentWorking'],
    ['an agent asks to change its Task', agent('task-change'), 'agentWaiting', undefined],
    ['an agent is being stopped', agent('stopping'), undefined, 'agentStopping'],
    ['an agent’s outcome is unknown', agent('unknown'), undefined, 'unknown'],
    ['an agent stopped', agent('stopped'), 'agentStopped', undefined],
    ['an agent waits for an answer', agent('no-result'), 'agentWaiting', undefined],
    ['an agent’s session is gone', agent('session-missing'), undefined, undefined],
    ['an agent’s suspension waits', agent('suspension-held'), 'confirm', undefined],
    ['an agent’s result was refused', agent('refused'), undefined, undefined],
    [
      'an agent’s result is being applied',
      {
        ...agent('stopped'),
        agentAttempt: {
          ...agent('stopped').agentAttempt!,
          proposal: { transition: 'x', state: 'pending', submittedAt: '2026-11-13T12:10:00Z' },
        },
      },
      undefined,
      undefined,
    ],
    [
      'nothing is known of the agent’s attempt',
      withFindings({ ...agentAttemptProjection('working'), agentAttempt: undefined }),
      undefined,
      undefined,
    ],
    ['a result waits for confirmation', confirmation, 'confirm', undefined],
    [
      'its commit waits',
      { ...confirmation, ...elsewhereHolds.commitPending },
      undefined,
      'commitPending',
    ],
    ['the step has not started', ready, 'ready', undefined],
    ['its commit failed', { ...ready, ...elsewhereHolds.commitFailed }, undefined, 'commitFailed'],
    ['its stash failed', { ...ready, ...elsewhereHolds.stashFailed }, undefined, 'stashFailed'],
    [
      'its discard waits',
      { ...ready, ...elsewhereHolds.discardPending },
      undefined,
      'discardPending',
    ],
    ['another agent works', { ...ready, ...elsewhereHolds.otherAgent }, undefined, 'otherAgent'],
    [
      'the step cannot start',
      withFindings(taskWorkflowProjection('dependencies')),
      'blocked',
      undefined,
    ],
    ['tasks run', withFindings(specificationWorkflowProjection('waiting')), 'tasks', undefined],
    ['the workflow ended', endedWithFindings(), 'ended', 'ended'],
    ['the viewer reviews', review, 'youChecking', undefined],
    [
      'the viewer reviews beside another agent',
      { ...review, ...elsewhereHolds.otherAgent },
      undefined,
      'otherAgent',
    ],
    [
      'the viewer reviews beside an unknown agent',
      { ...review, ...elsewhereHolds.unknownAgent },
      undefined,
      'unknown',
    ],
    [
      'only minor ones are left',
      reviewWithFindings(runFindings([unanswered])),
      'youCheckingNone',
      undefined,
    ],
    ['none is open', reviewWithFindings(runFindings([])), 'closed', undefined],
    [
      'the viewer works on another step',
      { ...reviewWithFindings(runFindings([{ ...unanswered, step: 'other' }])) },
      'youWorking',
      undefined,
    ],
    [
      'someone else works',
      { ...review, position: { ...position, attempt: { ...position.attempt, actor: dominik } } },
      'personWorking',
      undefined,
    ],
    [
      'the step has no title',
      { ...review, position: { ...position, step: { ...position.step, title: '' } } },
      undefined,
      undefined,
    ],
  ])('%s', (_name, projection, turn, hold) => {
    expect(findingsTurnOf(projection, isViewer)?.key).toBe(turn);
    expect(decisionHoldOf(projection)).toBe(hold);
  });
});

it('marks a newer attempt, answer or closed finding, and nothing else', () => {
  const mark = findingsMarkOf(review);

  expect(findingsMarkOf({ ...review })).toBe(mark);
  expect(findingsMarkOf(agent('working'))).not.toBe(mark);
  expect(findingsMarkOf(reviewWithFindings(runFindings([notFixed, disputed])))).toBe(mark);
  expect(
    findingsMarkOf(
      reviewWithFindings(
        runFindings([
          { ...notFixed, remarks: [{ step: 'review', attempt: 3, sequence: 6, text: 'No.' }] },
        ]),
      ),
    ),
  ).not.toBe(mark);
  expect(
    findingsMarkOf(
      reviewWithFindings(
        runFindings(undefined, { closed: { verified: 2, rejected: 1, 'risk-accepted': 1 } }),
      ),
    ),
  ).not.toBe(mark);
});

it('marks an answer saved, replaced or removed in the open attempt, whose number stays', () => {
  const said = (...answers: { readonly at: string; readonly fixed: true }[]) =>
    findingsMarkOf(
      yourWorkWithFindings(
        answers.reduce((all, one) => withAnswers(all, { F1: one }), fifteenFindings),
      ),
    );
  const first = { at: '2026-12-22T09:00:00.000Z', fixed: true } as const;
  const marks = [said(), said(first), said({ ...first, at: '2026-12-22T09:05:00.000Z' })];

  expect(new Set(marks).size).toBe(3);
});

it('reads where a finding stands from what was said last', () => {
  expect(findingStandingOf(notFixed)).toMatchObject({ kind: 'not-fixed' });
  expect(findingStandingOf(disputed)).toMatchObject({ kind: 'disputed', answer: { attempt: 2 } });
  expect(findingStandingOf(reportedFixed)).toMatchObject({ kind: 'reported-fixed' });
  expect(findingStandingOf(unanswered)).toEqual({ kind: 'waiting' });
  // Answered again after the remark: the answer counts.
  const again = {
    ...{ step: 'implement', attempt: 3, sequence: 5, kind: 'addressed' as const },
    actor: you,
    at: '2026-12-22T09:00:00.000Z',
  };
  expect(
    findingStandingOf({
      ...notFixed,
      answers: [...notFixed.answers, { ...again, text: 'Now both.' }],
    }),
  ).toMatchObject({ kind: 'reported-fixed', answer: { text: 'Now both.' } });
  // The owner may mark it fixed without a note.
  expect(findingStandingOf({ ...unanswered, answers: [again] })).toEqual({
    kind: 'reported-fixed',
    answer: again,
  });
});

it('sends one entry per finding, trimmed, with a record for one marked fixed', () => {
  const findings = ['F1', 'F2', 'F3'].map((id) => ({ ...notFixed, id }));
  const about = findingVersionOf(notFixed);
  expect(
    outcomeEntries(
      findingAnswersOf(
        ['F1', 'F2', 'F3'],
        findings,
        {
          F1: { outcome: 'verified', reason: 'typed before it was marked fixed', about },
          F2: { outcome: 'rejected', reason: ' not a problem ', about },
          F3: { outcome: 'risk-accepted', reason: 'preview only', about },
          F9: { outcome: 'verified', reason: '', about },
        },
        100,
      ),
    ),
  ).toEqual([
    { id: 'F1', verified: MARKED_VERIFIED },
    { id: 'F2', rejected: 'not a problem' },
    { id: 'F3', 'risk-accepted': 'preview only' },
  ]);
});

it('says how often the work was sent back only while nobody is at it', () => {
  const signal = {
    kind: 'returned-repeatedly' as const,
    step: 'review',
    findings: ['F2'],
    rounds: 3,
  };
  const told = (projection: WorkflowActionProjection) => {
    const withSignal = {
      ...projection,
      findings: runFindings(undefined, { signals: [signal] }),
    };

    return returnedTooOften(withSignal, findingsTurnOf(withSignal, isViewer));
  };

  expect(told(taskWorkflowProjection('ready-agent'))).toEqual(signal);
  expect(told(agent('working'))).toBeUndefined();
  expect(told(endedWithFindings())).toBeUndefined();
});
