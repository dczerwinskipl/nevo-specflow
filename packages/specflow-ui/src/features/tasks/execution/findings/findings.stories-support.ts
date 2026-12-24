import type {
  Finding,
  FindingChange,
  FindingList,
  FindingSignal,
  RunFindings,
  WorkflowActionProjection,
  WorkflowHistory,
} from '@nevo/specflow-contracts/workflow';
import {
  ATTEMPT_ID,
  agentActor,
  agentAttemptProjection,
} from '../agent/agentAttempt.stories-support';
import { agentOptions } from '../agent/agentStart.stories-support';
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
const answered = {
  ...implemented,
  actor: { class: 'agent' as const, details: { provider: 'claude', providerTitle: 'Claude Code' } },
  at: '2026-12-21T09:40:00.000Z',
};
const reviewed = { step: 'review', attempt: 2, sequence: 4 };

export const notFixed: Finding = {
  id: 'F2',
  place: 'src/session/refresh.ts:48',
  severity: 'blocking',
  text: 'The refresh path drops the original return URL when the cookie expires during a request.',
  ...raised,
  state: 'open',
  answers: [{ ...answered, kind: 'addressed', text: 'Kept in the state parameter.' }],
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
      ...answered,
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
  answers: [{ ...answered, kind: 'addressed', text: 'Added a test with two failing requests.' }],
};

/** Fixed, checked, then disputed, and the review kept it open: its newest word is longer than a row shows. */
export const disputedThenNotFixed: Finding = {
  ...notFixed,
  id: 'F10',
  place: 'src/session/logout.ts:27',
  text: 'A logout in one tab leaves the other tabs signed in.',
  answers: [
    { ...answered, kind: 'addressed', text: 'The logout clears the cookie.' },
    {
      ...answered,
      attempt: 3,
      sequence: 5,
      at: '2026-12-21T11:20:00.000Z',
      kind: 'disputed',
      text: 'The other tabs are signed out at their next request.',
    },
  ],
  remarks: [
    { ...reviewed, text: 'The cookie is cleared, the open tabs still show the account.' },
    {
      ...reviewed,
      attempt: 3,
      sequence: 6,
      text: [
        'A tab that sends no request keeps showing the account and its data: `logout.ts` has to tell the other tabs through the `session` channel, as `refresh.ts` does after a new cookie, and each tab then opens the sign-in page.',
        '',
        'Requirement R7 names this case.',
      ].join('\n'),
    },
  ],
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

/** Texts whose first paragraph runs into a code block, a table or an image, with a link in the cut part. */
export const findingsWithBlocks: readonly Finding[] = [
  {
    ...notFixed,
    id: 'F11',
    text: '```text\nFAIL src/session/logout.test.ts\n  expected 401, received 200\n```\nA request after the logout is still accepted.',
    remarks: [
      {
        ...reviewed,
        text: `It still fails:\n\`\`\`text\n${Array.from({ length: 12 }, (_, line) => `line ${line + 1} of the test output`).join('\n')}\n\`\`\``,
      },
    ],
  },
  {
    ...disputed,
    id: 'F12',
    text: '![The sign-in page with two error messages](https://example.com/sign-in.png)',
    answers: [
      {
        ...disputed.answers[0]!,
        text: 'Both messages are intended: the first one names the field, the second one the reason, as the design of the sign-in page asks for in [the decision about errors](https://example.com/d7).',
      },
    ],
  },
  {
    ...notFixed,
    id: 'F13',
    text: 'The session store has no limit.',
    remarks: [{ ...reviewed, text: '![](https://example.com/store.png)' }],
  },
];

export const closedFindings: readonly Finding[] = [
  {
    ...notFixed,
    id: 'F1',
    text: 'The token exchange does not check the state parameter.',
    remarks: [],
    state: 'verified',
    closed: {
      reason: 'Checked with a changed state.',
      at: '2026-12-21T12:40:00Z',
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
      at: '2026-12-21T12:40:00Z',
      by: { kind: 'attempt', ...reviewed },
    },
  },
  {
    ...unanswered,
    ...raised,
    id: 'F4',
    text: 'The session store keeps expired entries until a restart.',
    answers: [
      { ...answered, kind: 'addressed', text: 'Expired entries are removed at sign-in.' },
      {
        step: 'implement',
        attempt: 3,
        sequence: 5,
        actor: you,
        at: '2026-12-21T12:15:00.000Z',
        kind: 'disputed',
        text: 'The preview restarts every night.',
      },
    ],
    remarks: [{ ...reviewed, text: 'Entries of people who never return stay.' }],
    state: 'risk-accepted',
    closed: {
      reason: 'Internal preview only. The store is replaced before release.',
      at: '2026-12-21T13:05:00Z',
      by: { kind: 'owner', after: 5 },
    },
  },
];

export const openFindings: readonly Finding[] = [notFixed, disputed, unanswered];

/** Findings as agents write them: a sentence with code places, its reasoning, and a long answer. */
const PROBLEMS: readonly (readonly [place: string, text: string])[] = [
  [
    'packages/session-runtime/src/refresh/refreshCoordinator.ts:148',
    'Two requests that expire together both call `refreshSession()`, and the second answer overwrites the cookie of the first one, so the next request is refused with `SESSION_REFRESH_TOKEN_ALREADY_CONSUMED`.',
  ],
  [
    'src/session/cookie.ts:12',
    'The session cookie is set without `SameSite`, so a form on another site can send it to `/api/session/logout` and end the session of a signed-in user.',
  ],
  [
    'src/session/returnUrl.ts:31',
    '`parseReturnUrl()` accepts `//evil.example` as a local path, because it only checks that the value starts with a slash.',
  ],
  ['src/session/cookie.ts:77', 'The cookie outlives its session: `Max-Age` is never set.'],
  [
    'docs/session.md#refresh',
    'The document still says that a refresh runs at most once per minute, while the code has no such limit since the coordinator was added.',
  ],
];

const LONG_ANSWER = [
  'The coordinator now keeps one running refresh for each session: a request that finds one waits for its result instead of starting another.',
  '',
  '- `refreshCoordinator.ts` keeps the promise until it settles;',
  '- `refreshCoordinator.test.ts` starts two requests with the same expired token.',
].join('\n');

/** A run with many open findings: the first `blocking` of them hold back approval. */
export function manyFindings(total: number, blocking: number): readonly Finding[] {
  return Array.from({ length: total }, (_, index): Finding => {
    const [place, problem] = PROBLEMS[index % PROBLEMS.length]!;
    const said = index % 4;

    return {
      ...notFixed,
      // The one without an answer was raised by the second review.
      ...(said === 3 ? reviewed : {}),
      id: `F${index + 5}`,
      place,
      severity: index < blocking ? 'blocking' : 'minor',
      text: `${problem}\n\nFound while reading \`${place}\` for the second time; the first round did not cover it.`,
      answers:
        said === 3
          ? []
          : [
              {
                ...answered,
                kind: said === 1 ? 'disputed' : 'addressed',
                text:
                  said === 1
                    ? 'Decision D3 allows it while the login page is on another domain.'
                    : LONG_ANSWER,
              },
            ],
      remarks:
        said === 0 ? [{ ...reviewed, text: 'Two Runtimes on one store still refresh twice.' }] : [],
    };
  });
}

/** What repeats among them: one finding still open, and one place with blocking findings. */
export const repeatingSignals: readonly FindingSignal[] = [
  { kind: 'still-open-after-fixes', step: 'review', findings: ['F9'], rounds: 3 },
  {
    kind: 'same-place',
    step: 'review',
    findings: ['F6', 'F8'],
    rounds: 2,
    place: 'src/session/cookie.ts',
  },
];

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
    findings: [...closedFindings, ...open],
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

/** The agent's suspension waits for the owner, with what its Confirm also changes in the findings. */
export const heldWithFindings = (
  changes: readonly FindingChange[],
  findings?: RunFindings,
): WorkflowActionProjection => {
  const held = agentAttemptProjection('suspension-held');

  return {
    ...held,
    ...(findings ? { findings } : {}),
    heldSuspension: { ...held.heldSuspension!, findings: [...changes] },
  };
};

/** It answers F2 and raises F9. */
export const suspensionChanges: readonly FindingChange[] = [
  { id: 'F2', change: 'addressed', text: 'Both requests now wait for the same refresh.' },
  { ...raisedPending[0]!, id: 'F9' },
];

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
  stashFailed: {
    attemptCommit: {
      reason: 'attempt-commit-failed',
      code: 'GIT_COMMIT_FAILED',
      action: 'work-set-aside',
      ...commitHold,
    },
  },
  discardPending: {
    attemptCommit: { reason: 'attempt-commit-pending', action: 'work-discard', ...commitHold },
  },
} as const satisfies Record<string, Partial<WorkflowActionProjection>>;

/** A review whose F5 the Engine names as holding Approved back, without its data. */
export function reviewWithoutF5(): WorkflowActionProjection {
  return { ...reviewWithFindings(), findings: runFindings([notFixed, unanswered]) };
}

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

const FIFTEEN: readonly (readonly [place: string, text: string])[] = [
  [
    'src/session/refreshCoordinator.ts:148',
    'Two requests that expire together both refresh the session, and the second answer overwrites the cookie of the first one.',
  ],
  [
    'src/session/cookie.ts:12',
    'The session cookie is set without `SameSite`, so a form on another site can end the session of a signed-in user.',
  ],
  [
    'src/session/returnUrl.ts:31',
    '`parseReturnUrl()` accepts `//evil.example` as a local path, because it only checks the first slash.',
  ],
  ['src/session/cookie.ts:77', 'The cookie outlives its session: `Max-Age` is never set.'],
  [
    'src/session/logout.ts:22',
    'Logout removes the cookie but leaves the session in the store, so a copied cookie still works.',
  ],
  ['docs/session.md#refresh', 'The document still names a limit of one refresh per minute.'],
  ['src/session/refresh.test.ts:90', 'No test covers a refresh that fails twice.'],
  ['screens.md#expired', 'The expired-session screen has no text for a second failure.'],
  ['src/session/store.ts:54', 'Expired entries stay in the store until a restart.'],
  ['src/session/errors.ts:8', 'Two error codes describe the same refused refresh.'],
  ['src/login/LoginForm.tsx:61', 'The password field loses its value after a failed sign-in.'],
  ['src/login/LoginForm.tsx:84', 'The error message is not announced to a screen reader.'],
  ['src/session/clock.ts:5', 'The test clock is exported from the production entry point.'],
  ['docs/session.md#logout', 'The logout section does not mention other open sessions.'],
  ['src/session/index.ts:3', 'The internal `SessionRow` type is exported.'],
];

/** One review raised fifteen findings, the first five block; nobody answered yet. */
export const fifteenFindings: readonly Finding[] = FIFTEEN.map(([place, text], index) => ({
  id: `F${index + 1}`,
  place,
  text,
  severity: index < 5 ? 'blocking' : 'minor',
  step: 'review',
  attempt: 1,
  sequence: 2,
  state: 'open',
  answers: [],
  remarks: [],
}));

/** The answers saved in one attempt of Implementation, by a person unless `by` names an agent. */
export function withAnswers(
  findings: readonly Finding[],
  answers: Readonly<
    Record<
      string,
      { readonly at: string; readonly fixed?: string | true; readonly disputed?: string }
    >
  >,
  by: typeof you | typeof agentActor = you,
  attempt = { step: 'implement', attempt: 2, sequence: 3 },
): readonly Finding[] {
  return findings.map((finding) => {
    const said = answers[finding.id];
    if (!said) {
      return finding;
    }

    const answer = { ...attempt, actor: by, at: said.at };

    return {
      ...finding,
      answers: [
        ...finding.answers,
        said.disputed !== undefined
          ? { ...answer, kind: 'disputed' as const, text: said.disputed }
          : {
              ...answer,
              kind: 'addressed' as const,
              ...(typeof said.fixed === 'string' ? { text: said.fixed } : {}),
            },
      ],
    };
  });
}

/** The viewer took the implementation step after the review: they answer its findings there. */
export function yourWorkWithFindings(
  findings: readonly Finding[] = fifteenFindings,
): WorkflowActionProjection {
  return {
    ...taskWorkflowProjection('hand-agent', { agent: agentOptions.fresh }),
    findings: {
      open: [...findings],
      closed: { verified: 0, rejected: 0, 'risk-accepted': 0 },
    },
  };
}
