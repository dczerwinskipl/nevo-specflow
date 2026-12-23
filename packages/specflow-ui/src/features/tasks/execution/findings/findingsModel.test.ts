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
  endedWithFindings,
  notFixed,
  reportedFixed,
  reviewWithFindings,
  runFindings,
  unanswered,
  you,
} from './findings.stories-support';
import {
  MARKED_FIXED,
  decisionHoldOf,
  findingStandingOf,
  findingsTurnOf,
  outcomeEntries,
} from './findingsModel';

const isViewer = (id: string) => id === you.details.actorId;
const withFindings = (projection: WorkflowActionProjection) => ({
  ...projection,
  findings: runFindings(),
});
const agent = (attempt: AttemptCase) => withFindings(agentAttemptProjection(attempt));
const review = reviewWithFindings();
const position = review.position as Extract<typeof review.position, { kind: 'active' }>;

describe('whose turn it is with the findings', () => {
  it.each<[string, WorkflowActionProjection, string]>([
    ['an agent works', agent('working'), 'agentWorking'],
    ['an agent waits for an answer', agent('waiting-for-owner'), 'agentWaiting'],
    ['an agent is being stopped', agent('stopping'), 'agentStopping'],
    ['an agent’s outcome is unknown', agent('unknown'), 'agentUnknown'],
    ['an agent stopped', agent('stopped'), 'agentStopped'],
    ['an agent’s session is gone', agent('session-missing'), 'agentStopped'],
    ['an agent’s suspension waits', agent('suspension-held'), 'agentHeld'],
    ['a result waits for confirmation', agent('confirmation'), 'confirm'],
    ['the step has not started', withFindings(taskWorkflowProjection('ready-agent')), 'ready'],
    ['the step cannot start', withFindings(taskWorkflowProjection('dependencies')), 'blocked'],
    ['tasks run', withFindings(specificationWorkflowProjection('waiting')), 'tasks'],
    ['the workflow ended', endedWithFindings(), 'ended'],
    ['the viewer reviews', review, 'youChecking'],
    ['only minor ones are left', reviewWithFindings(runFindings([unanswered])), 'youCheckingNone'],
    ['none is open', reviewWithFindings(runFindings([])), 'closed'],
    [
      'the viewer works on another step',
      { ...review, position: { ...position, step: { ...position.step, id: 'implement' } } },
      'youWorking',
    ],
    [
      'someone else works',
      { ...review, position: { ...position, attempt: { ...position.attempt, actor: dominik } } },
      'personWorking',
    ],
    [
      'an agent works on the step that raised them',
      {
        ...agent('working'),
        findings: runFindings([{ ...notFixed, step: 'implement' }]),
      },
      'agentChecking',
    ],
  ])('%s', (_name, projection, key) => {
    expect(findingsTurnOf(projection, isViewer)?.key).toBe(key);
  });
});

describe('why a decision has to wait', () => {
  it.each<[string, WorkflowActionProjection, string | undefined]>([
    ['the agent works', agent('working'), 'agentWorking'],
    ['its outcome is unknown', agent('unknown'), 'unknown'],
    ['the agent stopped', agent('stopped'), undefined],
    ['the viewer reviews', review, undefined],
    ['the workflow ended', endedWithFindings(), 'ended'],
    [
      'another agent holds the checkout',
      { ...review, checkoutHold: { kind: 'agent-working' } } as WorkflowActionProjection,
      'otherAgent',
    ],
    [
      'the attempt is not committed',
      {
        ...review,
        attemptCommit: { reason: 'attempt-commit-pending' },
      } as WorkflowActionProjection,
      'commit',
    ],
  ])('%s', (_name, projection, hold) => {
    expect(decisionHoldOf(projection)).toBe(hold);
  });
});

it('reads where a finding stands from what was said last', () => {
  expect(findingStandingOf(notFixed)).toMatchObject({ kind: 'not-fixed' });
  expect(findingStandingOf(disputed)).toMatchObject({ kind: 'disputed', by: { attempt: 2 } });
  expect(findingStandingOf(reportedFixed)).toMatchObject({ kind: 'reported-fixed' });
  expect(findingStandingOf(unanswered)).toEqual({ kind: 'waiting' });
  // Answered again after the remark: the answer counts.
  expect(
    findingStandingOf({
      ...notFixed,
      answers: [
        ...notFixed.answers,
        { step: 'implement', attempt: 3, sequence: 5, kind: 'addressed', text: 'Now both.' },
      ],
    }),
  ).toEqual({ kind: 'reported-fixed', text: 'Now both.' });
});

it('sends one entry per finding, trimmed, with a record for one marked fixed', () => {
  expect(
    outcomeEntries(['F1', 'F2', 'F3'], {
      F1: { outcome: 'verified', reason: 'typed before it was marked fixed' },
      F2: { outcome: 'rejected', reason: ' not a problem ' },
      F3: { outcome: 'risk-accepted', reason: 'preview only' },
      F9: { outcome: 'verified', reason: '' },
    }),
  ).toEqual([
    { id: 'F1', verified: MARKED_FIXED },
    { id: 'F2', rejected: 'not a problem' },
    { id: 'F3', 'risk-accepted': 'preview only' },
  ]);
});
