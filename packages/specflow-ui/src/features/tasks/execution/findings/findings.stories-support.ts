import type {
  Finding,
  FindingList,
  RunFindings,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import { ATTEMPT_ID, agentActor } from '../agent/agentAttempt.stories-support';
import { SPEC, TASK, taskWorkflowProjection } from '../projections.stories-support';

/*
 * The findings of one Task's run: two rounds of Review raised six, three of them are closed. Shared
 * by the stories and the tests of the Review findings screen, Now's row and the Finish dialog.
 */

export const you = {
  class: 'human' as const,
  details: { actorId: 'runtime:trusted-local', trust: 'local' as const },
};

const raised = { step: 'review', attempt: 1, sequence: 2 };
const implemented = { step: 'implement', attempt: 2, sequence: 3 };
const reviewed = { step: 'review', attempt: 2, sequence: 4 };

export const notFixed: Finding = {
  id: 'F2',
  place: 'src/session/refresh.ts:48',
  severity: 'blocking',
  text: 'The refresh path drops the original return URL when the cookie expires during a request.',
  ...raised,
  state: 'open',
  answers: [{ ...implemented, kind: 'addressed', text: 'Kept in the state parameter.' }],
  remarks: [{ ...reviewed, text: 'The first request keeps it, a retried one still loses it.' }],
};

export const disputed: Finding = {
  id: 'F5',
  place: 'src/session/cookie.ts:12',
  severity: 'blocking',
  text: 'The session cookie is sent without SameSite.',
  ...raised,
  state: 'open',
  answers: [
    {
      ...implemented,
      kind: 'disputed',
      text: 'Decision D3 allows it while the login page is on another domain.',
    },
  ],
  remarks: [],
};

export const unanswered: Finding = {
  id: 'F6',
  place: 'screens.md',
  severity: 'minor',
  text: 'The expired-session screen has no text for a second failure.',
  ...reviewed,
  state: 'open',
  answers: [],
  remarks: [],
};

export const reportedFixed: Finding = {
  ...unanswered,
  id: 'F7',
  place: 'src/session/refresh.test.ts:90',
  text: 'No test covers a refresh that fails twice.',
  answers: [{ ...implemented, kind: 'addressed', text: 'Added a test with two failing requests.' }],
};

/** Markdown as agents write it: a code place, a list, an unbroken path. */
export const longFinding: Finding = {
  ...notFixed,
  id: 'F8',
  place:
    'packages/session-runtime/src/features/session/refresh/createSessionRefreshCoordinator.ts:148',
  text: [
    'The refresh coordinator (`packages/session-runtime/src/features/session/refresh/createSessionRefreshCoordinator.ts`) starts a second refresh while the first one is still running.',
    '',
    'Two requests that expire together lose one of the cookies:',
    '',
    '1. both read the same expired token;',
    '2. the second answer overwrites the first one;',
    '3. the next request is refused with `SESSION_REFRESH_TOKEN_ALREADY_CONSUMED`.',
  ].join('\n'),
  remarks: [
    {
      ...reviewed,
      text: [
        'The lock covers one process only.',
        '',
        '- two Runtimes on one store still refresh twice;',
        '- the test starts them one after the other.',
      ].join('\n'),
    },
  ],
};

const closed: readonly Finding[] = [
  {
    ...notFixed,
    id: 'F1',
    text: 'The token exchange does not check the state parameter.',
    remarks: [],
    state: 'verified',
    closed: {
      reason: 'Checked with a changed state.',
      at: '2026-11-13T12:40:00Z',
      by: { kind: 'attempt', ...reviewed },
    },
  },
  {
    ...disputed,
    id: 'F3',
    text: 'The client secret is written to the log.',
    state: 'rejected',
    closed: {
      reason: 'The logged value is the public client id.',
      at: '2026-11-13T12:40:00Z',
      by: { kind: 'attempt', ...reviewed },
    },
  },
  {
    ...unanswered,
    id: 'F4',
    text: 'The session store keeps expired entries until a restart.',
    state: 'risk-accepted',
    closed: {
      reason: 'Internal preview only. The store is replaced before release.',
      at: '2026-11-13T13:05:00Z',
      by: { kind: 'owner', after: 4 },
    },
  },
];

export const openFindings: readonly Finding[] = [notFixed, disputed, unanswered];

export function runFindings(
  open: readonly Finding[] = openFindings,
  rest: Partial<RunFindings> = {},
): RunFindings {
  return {
    open: [...open],
    closed: { verified: 1, rejected: 1, 'risk-accepted': 1 },
    ...rest,
  };
}

export function findingList(open: readonly Finding[] = openFindings): FindingList {
  return {
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    findings: [...closed, ...open],
    pending: [],
  };
}

/** The attempts behind them: the agent implements, the owner reviews. */
export function findingsHistory(answeredBy: typeof you | typeof agentActor = agentActor) {
  const attempt = (
    sequence: number,
    step: string,
    stepTitle: string,
    number: number,
    actor: typeof you | typeof agentActor,
  ) => ({
    kind: 'attempt' as const,
    sequence,
    step,
    stepTitle,
    attempt: number,
    startedAt: '2026-11-13T11:52:00Z',
    endedAt: '2026-11-13T12:40:00Z',
    actor,
  });

  return {
    subject: { kind: 'task', specId: SPEC, taskId: TASK },
    items: [
      attempt(4, 'review', 'Review', 2, you),
      attempt(3, 'implement', 'Implementation', 2, answeredBy),
      attempt(2, 'review', 'Review', 1, you),
    ],
  } as WorkflowHistory;
}

/** The viewer reviews: Approved waits for the findings Review raised, Changes requested does not. */
export function reviewWithFindings(
  findings: RunFindings = runFindings(),
): WorkflowActionProjection {
  const review = taskWorkflowProjection('review');
  const finish = review.actions.finish!;
  const waitsFor = findings.open
    .filter((finding) => finding.severity === 'blocking')
    .map((finding) => finding.id);
  const position = review.position as Extract<typeof review.position, { kind: 'active' }>;

  return {
    ...review,
    findings,
    position: { ...position, attempt: { ...position.attempt, actor: you } },
    actions: {
      ...review.actions,
      finish: {
        ...finish,
        transitions: finish.transitions.map((transition) =>
          transition.id === 'approved' && waitsFor.length > 0
            ? { ...transition, unavailable: 'findings-open' as const, openFindings: waitsFor }
            : transition,
        ),
      },
    },
  };
}

export const raisedPending = [
  {
    id: 'F1',
    change: 'raised' as const,
    place: 'requirements.md#logout',
    severity: 'blocking' as const,
    text: 'Nothing says what happens to the other sessions after a logout.',
  },
  {
    id: 'F2',
    change: 'raised' as const,
    place: 'screens.md',
    severity: 'minor' as const,
    text: 'The logout confirmation has no text for a keyboard user.',
  },
];

/** The first findings of a run, all in a result that waits for confirmation. */
export const onlyPendingFindings: RunFindings = {
  open: [],
  closed: { verified: 0, rejected: 0, 'risk-accepted': 0 },
  pending: raisedPending,
};

const commitHold = {
  attemptId: ATTEMPT_ID,
  subject: { specId: SPEC, taskId: TASK },
  step: 'implement',
  attempt: 2,
  stepTitle: 'Implementation',
};

/** What makes the Engine refuse a decision although this subject's own agent is not working. */
export const elsewhereHolds = {
  otherAgent: { checkoutHold: { kind: 'agent-working', redacted: true } },
  unknownAgent: { checkoutHold: { kind: 'agent-outcome-unknown', redacted: true } },
  commitPending: { attemptCommit: { reason: 'attempt-commit-pending', ...commitHold } },
  commitFailed: {
    attemptCommit: { reason: 'attempt-commit-failed', code: 'GIT_COMMIT_FAILED', ...commitHold },
  },
} as const satisfies Record<string, Partial<WorkflowActionProjection>>;

/** The run after its workflow definition changed: the Engine says nothing about its findings. */
export function unreadableRun(): WorkflowActionProjection {
  const { subject } = taskWorkflowProjection('review');

  return {
    subject,
    position: {
      kind: 'blocked',
      blockers: [
        { kind: 'definition-changed', pinned: { id: 'task-ui', version: 1, revision: 'rev-1' } },
      ],
    },
    actions: {},
  };
}

/** The same run once its workflow ended. */
export function endedWithFindings(
  findings: RunFindings = runFindings([unanswered]),
): WorkflowActionProjection {
  const { actions: _actions, ...review } = taskWorkflowProjection('review');

  return {
    ...review,
    findings,
    position: { kind: 'terminal', outcome: 'completed' },
    actions: {},
  };
}
