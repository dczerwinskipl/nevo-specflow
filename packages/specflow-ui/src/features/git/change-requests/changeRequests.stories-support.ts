import type {
  ChangeRequest,
  ChangeRequestCheck,
  ChangeRequestCreationStage,
  ChangeRequestDetails,
  ChangeRequestHeadline,
  ChangeRequestOverview,
  CiSummary,
  CreateChangeRequestRequest,
  HostingFailure,
  HostingProvider,
  MergeBlocker,
  MergeChangeRequestRequest,
  MergeState,
  NewChangeRequest,
  SpecChangeRequests,
  SquashMessage,
} from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';
import type { ChangeRequestsApi } from '../read-model';

type AvailableList = Extract<SpecChangeRequests, { status: 'available' }>;
type AvailableDetails = Extract<ChangeRequestDetails, { status: 'available' }>;

export const github: HostingProvider = { id: 'github', name: 'GitHub', term: 'pull-request' };
export const gitlab: HostingProvider = { id: 'gitlab', name: 'GitLab', term: 'merge-request' };

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
/** Today at noon or earlier the same day, so that "today" holds at any hour. */
const earlierToday = () => {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);

  return new Date(Math.max(midnight.getTime(), Date.now() - 60 * 60_000)).toISOString();
};

const daysAgo = (days: number) => {
  const at = new Date();
  at.setDate(at.getDate() - days);

  return at.toISOString();
};

export const summary = (
  result: CiSummary['result'],
  passed: number,
  total: number,
  { required = true, seconds }: { required?: boolean; seconds?: number } = {},
): CiSummary => ({
  result,
  required,
  passed,
  total,
  ...(seconds === undefined ? {} : { seconds }),
});

/** What the Runtime says of an open one when only CI can be read. */
const CI_HEADLINE = {
  none: 'no-checks',
  'not-started': 'ci-not-started',
  running: 'ci-running',
  failed: 'ci-failed',
  passed: 'ci-passed',
  waiting: 'ci-waiting',
} as const satisfies Record<CiSummary['result'], ChangeRequestHeadline>;

/** As the branch of the remote has it (`remote.stories-support`). */
const HEAD = 'a1'.repeat(20);
const EARLIER_HEAD = 'c3'.repeat(20);

export const changeRequest = (
  number: number,
  title: string,
  overrides: Partial<ChangeRequest> = {},
): ChangeRequest => ({
  number,
  reference: `#${number}`,
  title,
  url: `https://github.com/nevo/nevo-crm/pull/${number}`,
  state: 'open',
  draft: false,
  base: 'main',
  headCommit: HEAD,
  openedAt: daysAgo(5),
  commits: 5,
  ...(overrides.ci && (overrides.state ?? 'open') === 'open'
    ? { headline: CI_HEADLINE[overrides.ci.result] }
    : {}),
  ...overrides,
});

const FORM = 'feat(booking): reservation form with an availability check';
/** The description of the pull request, as the commit gets it. */
const COMMIT_BODY = `## Summary

Reservation form with a check of the chosen hour before it is saved.

Closes #41

Co-authored-by: Anna Nowak <anna.nowak@example.com>`;
/** Text that is not Markdown here, a line without a space, and more than fits. */
export const LONG_COMMIT_BODY = [
  '## Summary',
  '',
  'The form asks for a day, an hour and the number of guests. Before it saves the reservation, it asks the calendar again whether the hour is still free, because somebody else can take it meanwhile.',
  '',
  '## Changes',
  '',
  ...[
    'Reservation form with the day, the hour and the number of guests',
    'Availability check before saving',
    'Message when the hour is taken, with the three nearest free ones',
    'Time zone of the guest beside the one of the reception desk',
    'Reminder a day before the visit',
  ].map((line) => `- ${line}`),
  '',
  'https://calendar.example.com/reservations/2026/12/29/check-availability?room=conference-room-on-the-second-floor&guests=12',
  '',
  '<b>Not bold</b> and **not bold** either.',
  '',
  '## Verification',
  '',
  '- [x] Unit tests of the availability check',
  '- [x] Two reservations of the same hour at the same time',
  '- [ ] Reminder in another time zone',
  '',
  'Closes #41',
  '',
  'Co-authored-by: Anna Nowak <anna.nowak@example.com>',
  'Co-authored-by: Jan Kowalski <jan.kowalski@example.com>',
].join('\n');

/** The newest commit after somebody pushed; the reads tell of it once a text of it was read. */
export const PUSHED = 'b2'.repeat(20);

/** What the Runtime found about the merge into `main`. */
export const mergeOf = (
  state: MergeState['state'],
  blockers: readonly MergeBlocker[] = [],
  overrides: Partial<MergeState> = {},
): MergeState => ({
  state,
  blockers: [...blockers],
  headCommit: HEAD,
  base: 'main',
  methods: [{ method: 'squash' }],
  defaultMethod: 'squash',
  commits: 5,
  via: 'merge',
  ...overrides,
});

/** `took` and `ran` in seconds: how long it took, and how long it has run. */
export const check = (
  name: string,
  state: ChangeRequestCheck['state'],
  { took, ran, ...overrides }: Partial<ChangeRequestCheck> & { took?: number; ran?: number } = {},
): ChangeRequestCheck => ({
  id: `${name}/${overrides.group ?? ''}`,
  name,
  required: true,
  state,
  url: `https://github.com/nevo/nevo-crm/actions/runs/1/job/${encodeURIComponent(name)}`,
  ...(took === undefined ? {} : { startedAt: ago(took + 60), endedAt: ago(60) }),
  ...(ran === undefined ? {} : { startedAt: ago(ran) }),
  ...overrides,
});

const MIN = 60;
const optional = { required: false } as const;
/** 15 required or optional checks that passed, five left out and one or two that wait. */
const FINISHED: readonly ChangeRequestCheck[] = [
  check('build', 'passed', { took: MIN }),
  check('codeql', 'passed', { took: 4 * MIN, ...optional }),
  check('dependency review', 'passed', { took: 5, ...optional }),
  check('packaged product smoke (PR / Ubuntu)', 'passed', { took: 2 * MIN }),
  check('pr-title', 'passed', { took: 3 }),
  check('test (@nevo/specflow-contracts)', 'passed', { took: 35, ...optional }),
  check('test (tool/storybook 1/3)', 'passed', { took: 6 * MIN, ...optional }),
  check('product smoke', 'skipped', optional),
  check('engine adapters Windows', 'skipped', optional),
];
/** The Runtime names the workflow of a check that GitHub Actions runs, once the check exists. */
const WORKFLOWS: Readonly<Record<string, string>> = {
  codeql: 'CodeQL',
  'dependency review': 'Dependency review',
  'pr-title': 'PR title',
};
const inWorkflows = (checks: readonly ChangeRequestCheck[]) =>
  checks.map((one) =>
    one.state === 'expected' || one.state === 'waiting'
      ? one
      : { group: WORKFLOWS[one.name] ?? 'CI', ...one },
  );
const UI_TESTS = check('UI Tests', 'waiting', optional);
const passedRequired = (...names: string[]) =>
  names.map((name) => check(name, 'passed', { took: 5 * MIN }));

const ASSERTION: ChangeRequestCheck['notes'] = [
  {
    message: "AssertionError: expected 'Open' to be 'Merged'",
    path: 'packages/specflow-ui/src/features/git/PullRequestList.test.tsx',
    line: 84,
    title:
      'packages/specflow-ui/src/features/git/PullRequestList.test.tsx > shows a merged pull request',
  },
];

const CALENDAR = changeRequest(80, 'feat(booking): calendar with a day and a week view', {
  state: 'merged',
  endedAt: daysAgo(1),
  ci: summary('passed', 2, 2, { required: false, seconds: 600 }),
});
const SHELL = changeRequest(79, 'feat(booking): application shell and sign-in', {
  state: 'merged',
  endedAt: '2026-01-22T10:00:00.000Z',
  ci: summary('passed', 2, 2, { required: false, seconds: 540 }),
});
const EARLIER = [CALENDAR, SHELL];

interface Scenario {
  readonly changeRequests: readonly ChangeRequest[];
  readonly checks?: readonly ChangeRequestCheck[];
  readonly skipHint?: AvailableDetails['skipHint'];
  readonly failure?: HostingFailure;
  readonly create?: AvailableList['create'];
  readonly provider?: HostingProvider;
  /** How the Runtime answers for the checks of one: not yet, or not at all. */
  readonly details?: 'pending' | 'failed';
  /** The user may not see them. */
  readonly denied?: boolean;
  /** Nothing was read before the failure. */
  readonly nothingRead?: boolean;
  readonly behind?: number;
  readonly can?: AvailableList['can'];
  /** What the list tells the first time: the checks were read after it. */
  readonly listBefore?: Scenario;
}

const open = (ci: CiSummary | undefined, overrides: Partial<ChangeRequest> = {}) =>
  changeRequest(82, FORM, { ...(ci ? { ci } : {}), ...overrides });

const CI_PASSED = summary('passed', 7, 7, { seconds: 10 * MIN });
const READY = { merge: mergeOf('ready'), headline: 'ready' } as const;
const PASSED: Scenario = {
  changeRequests: [open(CI_PASSED, READY), ...EARLIER],
  checks: inWorkflows([
    ...FINISHED,
    ...passedRequired('lint', 'quality', 'test (@nevo/specflow-ui)', 'verify'),
    UI_TESTS,
  ]),
};
const RUNNING: Scenario = {
  changeRequests: [open(summary('running', 4, 7, { seconds: 5 * MIN })), ...EARLIER],
  checks: inWorkflows([
    ...FINISHED,
    ...passedRequired('verify'),
    check('test (@nevo/specflow-ui)', 'running', { ran: 2 * MIN }),
    check('quality', 'running', { ran: 5 * MIN }),
    check('test (tool/storybook 3/3)', 'running', { ran: MIN, ...optional }),
    check('verify tests', 'expected'),
    UI_TESTS,
  ]),
};
const FAILED: Scenario = {
  changeRequests: [open(summary('failed', 5, 7, { seconds: 10 * MIN })), ...EARLIER],
  checks: inWorkflows([
    ...FINISHED,
    ...passedRequired('quality', 'verify'),
    check('verify tests', 'failed', { took: 2 }),
    check('test (@nevo/specflow-ui)', 'failed', { took: 5 * MIN, notes: ASSERTION }),
    UI_TESTS,
  ]),
};

/** `count` checks of one kind, `of`: their name and workflow from their number. */
const manyChecks = (
  count: number,
  state: ChangeRequestCheck['state'],
  overrides: Parameters<typeof check>[2],
  of: (index: number) => readonly [string, string],
) =>
  Array.from({ length: count }, (_, index) => {
    const [name, group] = of(index);

    return check(name, state, { ...overrides, group });
  });
const PROJECTS = [
  'Nevo.Booking.Application.IntegrationTests',
  'Nevo.Booking.Infrastructure.PostgreSql.IntegrationTests',
  'Nevo.Identity.Administration.Web.IntegrationTests',
  'Nevo.Notifications.Outbox.IntegrationTests',
  'Nevo.Calendar.Domain.UnitTests',
];
const testOf = (index: number) =>
  [
    `test (${PROJECTS[index % PROJECTS.length]!}, ubuntu-latest, shard ${index + 1}/15)`,
    'CI',
  ] as const;
const smokeOf = (index: number) =>
  [`smoke (${index % 2 ? 'windows-2025' : 'macos-15'}, node ${24 + index})`, 'Nightly'] as const;
const MANY_CHECKS: readonly ChangeRequestCheck[] = [
  ...manyChecks(15, 'passed', { took: 7 * MIN }, testOf),
  ...manyChecks(4, 'failed', { took: 9 * MIN, notes: ASSERTION }, (index) => [
    `build (${PROJECTS[index]!}, Release)`,
    'Build',
  ]),
  ...manyChecks(5, 'running', { ran: 3 * MIN }, (index) => [`storybook ${index + 1}/5`, 'CI']),
  check('verify', 'expected'),
  ...manyChecks(2, 'failed', { took: 2 * MIN, ...optional }, smokeOf),
  ...manyChecks(4, 'running', { ran: 12 * MIN, ...optional }, (index) => smokeOf(index + 2)),
  UI_TESTS,
  ...manyChecks(2, 'skipped', optional, (index) => [`deploy preview ${index + 1}`, 'Preview']),
  ...manyChecks(26, 'passed', { took: 40, ...optional }, (index) => [
    `analyze (project ${index + 1})`,
    'CodeQL',
  ]),
];

/** CI passed, and this is what the host says about the merge. */
const mergeScenario = (
  headline: ChangeRequestHeadline,
  merge: MergeState,
  overrides: Partial<ChangeRequest> = {},
): Scenario => ({
  ...PASSED,
  changeRequests: [open(CI_PASSED, { merge, headline, ...overrides }), ...EARLIER],
});
/** The checks that count passed, others did not. */
const allowedWithoutCi = (ci: MergeState['ci']) =>
  mergeScenario('ci-passed', mergeOf('allowed-without-ci', [], { ci }));
const REVIEW: MergeBlocker = { kind: 'review', approvals: { given: 1, required: 2 } };
const CONVERSATIONS: MergeBlocker = { kind: 'conversations', unresolved: 2 };
const MERGED_NOW: Scenario = {
  ...PASSED,
  changeRequests: [
    changeRequest(82, FORM, { state: 'merged', endedAt: earlierToday(), ci: CI_PASSED }),
    ...EARLIER,
  ],
};
const cliSignIn = { command: 'gh auth login --hostname github.com' };

/** The pull requests of a Specification's branch, with the first one's checks, in every state. */
export const changeRequestScenarios = {
  running: RUNNING,
  failed: FAILED,
  passed: PASSED,
  /** The required checks passed, an optional one failed. */
  'optional-failed': {
    ...allowedWithoutCi('failed'),
    checks: [
      check('windows smoke', 'failed', { took: 9 * MIN, required: false }),
      ...(PASSED.checks ?? []),
    ],
  },
  'optional-cancelled': {
    ...allowedWithoutCi('failed'),
    checks: [check('windows smoke', 'cancelled', optional), ...(PASSED.checks ?? [])],
  },
  /** The required checks passed, an optional one still runs. */
  'optional-running': {
    ...allowedWithoutCi('unfinished'),
    checks: [
      check('windows smoke', 'running', { ran: MIN, ...optional }),
      ...(PASSED.checks ?? []),
    ],
  },
  /** Nothing is required, and one of the checks waits for another service. */
  'check-waiting': {
    changeRequests: [
      open(summary('passed', 2, 2, { required: false, seconds: 3 * MIN }), {
        merge: mergeOf('allowed-without-ci', [], { ci: 'unfinished' }),
      }),
    ],
    checks: [
      check('lint', 'passed', { took: 20, ...optional }),
      check('build', 'passed', { took: 3 * MIN, ...optional }),
      UI_TESTS,
    ],
  },
  /** The list came, the checks did not yet. */
  'loading-checks': { ...FAILED, details: 'pending' },
  /** The Runtime answered for the list and not for the checks. */
  'runtime-failed': { ...RUNNING, details: 'failed' },
  waiting: {
    changeRequests: [open(summary('waiting', 7, 8)), ...EARLIER],
    checks: [...(PASSED.checks ?? []), check('UI Review', 'waiting')],
  },
  'not-started': { changeRequests: [open(summary('not-started', 0, 0)), ...EARLIER], checks: [] },
  /** A repository that requires no check. */
  'none-required': {
    changeRequests: [
      open(summary('running', 1, 2, { required: false, seconds: 3 * MIN }), {
        merge: mergeOf('allowed-without-ci', [], { ci: 'unfinished' }),
      }),
    ],
    checks: [
      check('lint', 'passed', { took: 20, ...optional }),
      check('build', 'running', { ran: 3 * MIN, ...optional }),
    ],
  },
  /** The same job runs for the push and for the pull request. */
  'same-names': {
    changeRequests: [
      open(summary('failed', 1, 2, { required: false, seconds: 3 * MIN }), {
        merge: mergeOf('allowed-without-ci', [], { ci: 'failed' }),
      }),
    ],
    checks: [
      check('build', 'failed', { took: 3 * MIN, group: 'CI (push)', ...optional }),
      check('build', 'cancelled', { group: 'CI (pull_request)', ...optional }),
    ],
  },
  /** The token may read the pull request, not its checks. */
  'no-checks': { changeRequests: [open(undefined)] },
  draft: {
    ...PASSED,
    changeRequests: [
      open(CI_PASSED, { draft: true, merge: mergeOf('blocked', [{ kind: 'draft' }]) }),
      ...EARLIER,
    ],
  },
  review: mergeScenario('review', mergeOf('blocked', [REVIEW])),
  /** The host asks for a review of the code's owners: how many is not what is missing. */
  'review-of-owners': mergeScenario('review', mergeOf('blocked', [{ kind: 'review' }])),
  'changes-requested': mergeScenario(
    'changes-requested',
    mergeOf('blocked', [{ kind: 'changes-requested' }]),
  ),
  conversations: mergeScenario('conversations', mergeOf('blocked', [CONVERSATIONS])),
  conflict: mergeScenario('conflict', mergeOf('blocked', [{ kind: 'conflict' }])),
  /** Update branch merges `main`, which does not help here. */
  'conflict-other-base': mergeScenario(
    'conflict',
    mergeOf('blocked', [{ kind: 'conflict' }], { base: 'release/1.4' }),
    { base: 'release/1.4' },
  ),
  behind: mergeScenario('behind', mergeOf('blocked', [{ kind: 'behind', commits: 3 }])),
  blocked: mergeScenario('blocked', mergeOf('blocked', [{ kind: 'other' }])),
  several: mergeScenario(
    'conflict',
    mergeOf('blocked', [{ kind: 'conflict' }, REVIEW, CONVERSATIONS]),
  ),
  /** Every reason the host names, and a draft. */
  'all-reasons': mergeScenario(
    'ci-passed',
    mergeOf('blocked', [
      { kind: 'draft' },
      { kind: 'conflict' },
      { kind: 'changes-requested' },
      { kind: 'behind' },
      REVIEW,
      CONVERSATIONS,
    ]),
    { draft: true },
  ),
  checking: mergeScenario('ci-passed', mergeOf('checking')),
  queued: mergeScenario(
    'queued',
    mergeOf('queued', [], { via: 'queue', methods: [], position: 2 }),
  ),
  auto: {
    ...RUNNING,
    changeRequests: [
      open(summary('running', 4, 7, { seconds: 5 * MIN }), { merge: mergeOf('auto') }),
      ...EARLIER,
    ],
  },
  /** CI alone would not be enough, so the line does not say so. */
  'auto-review': mergeScenario('review', mergeOf('auto', [REVIEW])),
  'not-permitted': mergeScenario(
    'ci-passed',
    mergeOf('not-permitted', [], { account: 'demo-dev' }),
  ),
  stacked: mergeScenario('ci-passed', mergeOf('stacked')),
  /** All three methods are allowed. */
  methods: mergeScenario(
    'ready',
    mergeOf('ready', [], {
      methods: [{ method: 'squash' }, { method: 'merge' }, { method: 'rebase' }],
    }),
  ),
  'merge-commit': mergeScenario(
    'ready',
    mergeOf('ready', [], { methods: [{ method: 'merge' }], defaultMethod: 'merge' }),
  ),
  'ready-queue': mergeScenario('ready', mergeOf('ready', [], { via: 'queue', methods: [] })),
  'passed-pushed': mergeScenario('ready', mergeOf('ready', [], { headCommit: PUSHED, commits: 6 })),
  'ready-long-title': mergeScenario('ready', mergeOf('ready'), {
    title:
      'feat(booking): reservation form with an availability check, a reminder in the time zone of the guest and a summary for the reception desk',
  }),
  'ready-other-base': mergeScenario('ready', mergeOf('ready', [], { base: 'release/1.4' }), {
    base: 'release/1.4',
  }),
  /** Nothing is required, and a check failed. */
  'ci-failed-allowed': {
    ...FAILED,
    changeRequests: [
      open(summary('failed', 5, 7, { required: false, seconds: 10 * MIN }), {
        merge: mergeOf('allowed-without-ci', [], { ci: 'failed' }),
      }),
      ...EARLIER,
    ],
  },
  'ci-unreadable': {
    changeRequests: [open(undefined, { merge: mergeOf('allowed-without-ci') })],
  },
  /** The user has neither right in SpecFlow. */
  'no-merge-right': { ...PASSED, can: { push: false, merge: false } },
  'draft-no-push-right': {
    ...PASSED,
    changeRequests: [
      open(CI_PASSED, { draft: true, merge: mergeOf('blocked', [{ kind: 'draft' }]) }),
      ...EARLIER,
    ],
    can: { push: false, merge: false },
  },
  /** The repository has no checks, so nothing is missing. */
  'without-ci': { changeRequests: [open(summary('none', 0, 0, { required: false }), READY)] },
  /** Merged a moment ago; nothing new on the branch. */
  'merged-now': MERGED_NOW,
  /** The merge was fetched, and the branch does not have it. */
  /** It was merged between the read of the list and the one of its checks. */
  'merged-list-older': {
    ...MERGED_NOW,
    create: 'nothing-new',
    behind: 1,
    listBefore: PASSED,
  },
  'merged-behind': { ...MERGED_NOW, create: 'nothing-new', behind: 1 },
  /** New commits after the merge, and `main` with the merge is not in the branch. */
  'update-first': { ...MERGED_NOW, create: 'update-first', behind: 1 },
  /** The same, merged on the host's page a moment ago: no fetch has seen it. */
  'update-first-unfetched': { ...MERGED_NOW, create: 'update-first', behind: 0 },
  /** New work with the merge in the branch. */
  'next-available': { ...MERGED_NOW, create: 'available', behind: 0 },
  /** Somebody pushed to the branch: here after the merge, or before the first one. */
  'pull-first': { ...MERGED_NOW, create: 'pull-first', behind: 0 },
  'first-after-pull': { changeRequests: [], create: 'pull-first' },
  denied: { changeRequests: [], denied: true },
  /** The first one can be created. */
  'first-available': { changeRequests: [], create: 'available' },
  /** That one, created just now with the title of the form. */
  'created-now': {
    changeRequests: [open(summary('running', 1, 7), { title: 'feat: calendar and reservations' })],
    checks: [check('build', 'running', { ran: 20 })],
  },
  'gitlab-available': { changeRequests: [], create: 'available', provider: gitlab },
  'agent-working': { ...MERGED_NOW, create: 'agent-working' },
  'first-after-agent': { changeRequests: [], create: 'agent-working' },
  merged: {
    changeRequests: EARLIER,
    checks: [
      check('build', 'passed', { took: 10 * MIN, ...optional }),
      check('lint', 'passed', { took: 20, ...optional }),
    ],
  },
  closed: {
    ...PASSED,
    changeRequests: [
      ...PASSED.changeRequests.slice(0, 1),
      changeRequest(81, 'feat(booking): reservation form', {
        state: 'closed',
        endedAt: earlierToday(),
      }),
      ...EARLIER,
    ],
  },
  'other-base': {
    ...PASSED,
    changeRequests: [
      ...PASSED.changeRequests.slice(0, 1),
      changeRequest(81, 'fix(booking): time zone in the calendar', {
        state: 'merged',
        base: 'release/1.4',
        endedAt: earlierToday(),
      }),
      ...EARLIER,
    ],
  },
  hint: { ...PASSED, skipHint: { file: 'ci.yml', seconds: 10 * MIN, required: true } },
  'hint-optional': {
    ...PASSED,
    skipHint: { file: 'windows.yml', seconds: 14 * MIN, required: false },
  },
  unreachable: { ...RUNNING, failure: { kind: 'unreachable' } },
  'unreachable-ready': { ...PASSED, failure: { kind: 'unreachable' } },
  limit: {
    ...RUNNING,
    failure: { kind: 'rate-limited', retryAt: new Date(Date.now() + 40 * 60_000).toISOString() },
  },
  /** The host did not say when it answers again. */
  'limit-without-time': { ...RUNNING, failure: { kind: 'rate-limited' } },
  'no-access-later': { ...RUNNING, failure: { kind: 'forbidden' } },
  'signed-out': {
    changeRequests: [],
    failure: { kind: 'no-credentials', signIn: cliSignIn },
    nothingRead: true,
  },
  /** The login ended after pull requests were read. */
  'signed-out-later': { ...PASSED, failure: { kind: 'auth', signIn: cliSignIn } },
  'token-missing': {
    changeRequests: [],
    failure: { kind: 'no-credentials', signIn: { variable: 'COMPANY_GITHUB_TOKEN' } },
    nothingRead: true,
  },
  'no-access': { changeRequests: [], failure: { kind: 'forbidden' }, nothingRead: true },
  'never-reached': { changeRequests: [], failure: { kind: 'timeout' }, nothingRead: true },
  none: { changeRequests: [] },
  'gitlab-none': { changeRequests: [], provider: gitlab },
  gitlab: {
    ...RUNNING,
    provider: gitlab,
    changeRequests: RUNNING.changeRequests.map((one) => ({ ...one, reference: `!${one.number}` })),
  },
  /** Names nobody shortened. */
  'long-names': {
    changeRequests: [
      open(summary('failed', 5, 7, { seconds: 89 * MIN }), {
        title:
          'feat(booking): reservation form with an availability check, a waiting list and reminders for the guests of a shared calendar',
      }),
      ...EARLIER,
    ],
    checks: [
      check(
        'Build, test and publish (ubuntu-latest, node 26, postgres 18, shard 11/12)',
        'failed',
        {
          took: 62 * MIN,
          notes: [
            {
              message:
                "Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/calendar/2026-12?resource=meeting-room-on-the-second-floor\nCall log:\n  - navigating to the calendar, waiting until 'load'",
              path: 'tests/e2e/calendar/reservations-of-a-shared-resource.spec.ts',
              line: 1284,
              title: 'keeps the reservation when the connection is lost while it is being saved',
            },
            { message: 'Process completed after 3 retries' },
          ],
        },
      ),
      check('verify', 'cancelled'),
      ...FINISHED,
    ],
  },
  /** 60 checks: 25 are required, 6 failed and 9 run. */
  'many-checks': {
    changeRequests: [
      open(summary('failed', 15, 25, { seconds: 42 * MIN }), { commits: 148 }),
      ...EARLIER,
    ],
    checks: MANY_CHECKS,
  },
  /** GitHub does not have the last push yet: the pull request is of the commit before it. */
  'before-push': {
    ...PASSED,
    changeRequests: [open(CI_PASSED, { ...READY, headCommit: EARLIER_HEAD }), ...EARLIER],
  },
} satisfies Record<string, Scenario>;
export type ChangeRequestScenario = keyof typeof changeRequestScenarios;

const UNAVAILABLE = { status: 'unavailable', reason: 'no-remote' } as const;

function answers({
  changeRequests,
  checks,
  skipHint,
  failure,
  create,
  provider,
  nothingRead,
  behind,
  can,
  details: answered,
}: Scenario) {
  const read = {
    status: 'available' as const,
    provider: provider ?? github,
    ...(nothingRead ? {} : { readAt: ago(failure || answered === 'failed' ? 26 * MIN : 0) }),
    ...(failure ? { failure } : {}),
  };
  const shown = changeRequests.map(({ merge, headline, ...one }) => ({
    ...one,
    ...(failure
      ? headline && one.ci
        ? { headline: CI_HEADLINE[one.ci.result] }
        : {}
      : { ...(merge ? { merge } : {}), ...(headline ? { headline } : {}) }),
  }));
  const list: SpecChangeRequests = {
    ...read,
    // After a failed read the Runtime knows neither.
    changeRequests: shown,
    ...(create ? { create } : {}),
    integration: 'main',
    ...(behind === undefined ? {} : { behind }),
    can: can ?? { push: true, merge: true },
  };
  const details = (number: number): ChangeRequestDetails => {
    const index = shown.findIndex((one) => one.number === number);
    const one = shown[index];

    return {
      ...read,
      ...(one ? { changeRequest: one } : {}),
      ...(index === 0
        ? { ...(checks ? { checks: [...checks] } : {}), ...(skipHint ? { skipHint } : {}) }
        : { checks: [...changeRequestScenarios.merged.checks] }),
    };
  };

  return { read, list, details };
}

/** A pull request in each state the list of Specifications can show. */
const listedStates = {
  failed: open(summary('failed', 5, 7)),
  draft: changeRequest(84, 'feat(outbox): retries', { draft: true, ci: summary('passed', 7, 7) }),
  running: changeRequest(83, 'feat(iam): settings', { ci: summary('running', 4, 7) }),
  passed: changeRequest(81, 'feat(tracing): spans', {
    ci: summary('passed', 7, 7),
    headline: 'ready',
  }),
  review: changeRequest(85, 'feat(audit): export', {
    ci: summary('passed', 7, 7),
    headline: 'review',
  }),
  'no-result': changeRequest(76, 'feat(mail): templates'),
  merged: changeRequest(78, 'feat(inbox): consumers', { state: 'merged', endedAt: daysAgo(1) }),
  'other-base': changeRequest(77, 'fix(calendar): time zone', {
    state: 'merged',
    base: 'release/1.4-reservations-of-shared-calendars',
    endedAt: daysAgo(1),
  }),
  closed: changeRequest(75, 'feat(mail): digests', { state: 'closed', endedAt: daysAgo(1) }),
};

type ListedChangeRequest = Extract<
  ChangeRequestOverview,
  { status: 'available' }
>['specifications'][number];

/** The pull request of each Specification of a list, by the Specification's id. */
export const listedChangeRequests = (
  states: Readonly<Record<string, keyof typeof listedStates>>,
): readonly ListedChangeRequest[] =>
  Object.entries(states).map(([specId, state]) => ({
    specId,
    changeRequest: listedStates[state],
    integration: 'main',
  }));

const unused = () => Promise.reject(new Error('The project has no host.'));

/**
 * The Runtime's reads of the host, from a scenario; without one the project has no host. `writes`:
 * what it answers to a write, and which scenario the reads tell after it.
 */
export function fakeChangeRequestsApi(
  scenario?: ChangeRequestScenario,
  listed: readonly ListedChangeRequest[] = [],
  writes: ChangeRequestWrites = {},
): ChangeRequestsApi {
  if (scenario === undefined) {
    return {
      list: () => Promise.resolve(UNAVAILABLE),
      details: () => Promise.resolve(UNAVAILABLE),
      current: () => Promise.resolve(UNAVAILABLE),
      form: () => Promise.resolve(UNAVAILABLE),
      squashMessage: () => Promise.resolve(UNAVAILABLE),
      create: unused,
      creationStage: unused,
      markReady: unused,
      merge: unused,
      close: unused,
    };
  }

  let told: Scenario = changeRequestScenarios[scenario];
  let created = false;
  /** The reads change with the answer, not with the request. */
  const written = async <T>(answer: Promise<T> | undefined): Promise<T> => {
    try {
      return await (answer ?? unused());
    } finally {
      if (writes.then) {
        told = changeRequestScenarios[writes.then];
      }
    }
  };

  return {
    list: () => {
      if (told.denied) {
        return Promise.reject(
          new ApiError({
            kind: 'forbidden',
            operation: 'git.change-requests.list',
            outcome: 'not-applied',
            retryable: false,
          }),
        );
      }

      const { listBefore, ...later } = told;
      told = later;

      return Promise.resolve(answers(listBefore ?? later).list);
    },
    details: async (_specId, number) => {
      if (told === changeRequestScenarios['passed-pushed']) {
        await writes.readPushed?.();
      }

      return told.details === 'pending'
        ? new Promise(() => undefined)
        : told.details === 'failed'
          ? Promise.reject(new Error('The Runtime does not answer.'))
          : answers(told).details(number);
    },
    squashMessage: async (_specId, number) => {
      const answer = await (writes.squashMessage?.() ??
        squashMessage(told.changeRequests.find((one) => one.number === number)));
      if (answer.status === 'available' && answer.message?.headCommit === PUSHED) {
        told = changeRequestScenarios[writes.pushed ?? 'passed-pushed'];
      }

      return answer;
    },
    current: () => Promise.resolve({ ...answers(told).read, specifications: [...listed] }),
    form: () =>
      (created && writes.formAfter ? writes.formAfter : writes.form)?.() ??
      Promise.resolve(formOf(told)),
    create: async (_specId, input) => {
      try {
        return await written(writes.create?.(input));
      } finally {
        created = true;
      }
    },
    creationStage: (_specId, operationId) =>
      Promise.resolve({ operationId, stage: writes.stage?.() ?? 'unknown' }),
    markReady: () => written(writes.ready?.()),
    merge: (_specId, _number, input) => written(writes.merge?.(input)),
    // Only of a branch by its name.
    close: unused,
  };
}

export interface ChangeRequestWrites {
  /** The text of a squash commit; absent: the title of the pull request and a short text. */
  readonly squashMessage?: () => ReturnType<ChangeRequestsApi['squashMessage']>;
  /** What the reads tell once the text is of the pushed commit; absent: it can still be merged. */
  readonly pushed?: ChangeRequestScenario;
  /** Holds the read of the pull request after the push. */
  readonly readPushed?: () => Promise<void>;
  readonly form?: () => ReturnType<ChangeRequestsApi['form']>;
  /** The form once the request to create one was answered: the push may have been done. */
  readonly formAfter?: () => ReturnType<ChangeRequestsApi['form']>;
  /** What the Runtime says the creation does; absent: it does not know. */
  readonly stage?: () => ChangeRequestCreationStage;
  readonly create?: (input: CreateChangeRequestRequest) => ReturnType<ChangeRequestsApi['create']>;
  readonly ready?: () => ReturnType<ChangeRequestsApi['markReady']>;
  readonly merge?: (input: MergeChangeRequestRequest) => ReturnType<ChangeRequestsApi['merge']>;
  readonly then?: ChangeRequestScenario;
}

type SquashAnswer = Extract<SquashMessage, { status: 'available' }>;

/** What the Runtime writes into the squash commit of a pull request. */
export const squashMessage = (
  pullRequest: Pick<ChangeRequest, 'title' | 'reference' | 'merge'> = {
    title: FORM,
    reference: '#82',
  },
  text: Partial<NonNullable<SquashAnswer['message']>> = {},
): SquashAnswer => ({
  status: 'available',
  provider: github,
  message: {
    headCommit: pullRequest.merge?.headCommit ?? HEAD,
    commitTitle: `${pullRequest.title} (${pullRequest.reference})`,
    commitBody: COMMIT_BODY,
    ...text,
  },
});

type FormAnswer = Extract<NewChangeRequest, { status: 'available' }>;

/** What a new pull request starts with; `push` as the branch needs it. */
export const newPullRequest = (
  push?: NonNullable<FormAnswer['form']>['push'],
  overrides: Partial<FormAnswer> = {},
): FormAnswer => ({
  status: 'available',
  provider: github,
  create: 'available',
  form: {
    branch: 'feature/nevo-3-single-sign-on',
    head: 'a1'.repeat(20),
    base: 'main',
    ...(push ? { push } : {}),
    title: 'feat: calendar and reservations',
    description: DESCRIPTION,
  },
  ...overrides,
});

const DESCRIPTION = `## Summary

Calendar and reservations

## Changes

- Reservation form
- Availability check before saving
- Message when the hour is taken

## Verification

`;

const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240" viewBox="0 0 640 240"><rect width="640" height="240" fill="#e8ebef"/><g fill="#c3cad3"><rect x="24" y="24" width="592" height="28"/><rect x="24" y="64" width="110" height="152"/><rect x="144" y="64" width="110" height="60"/><rect x="264" y="64" width="110" height="120"/><rect x="384" y="64" width="110" height="40"/><rect x="504" y="64" width="112" height="152"/></g></svg>',
)}`;

/** What a description can bring: a table, code, a long address, a picture. */
export const LONG_DESCRIPTION = `${DESCRIPTION}- [x] Unit tests of the hours
- [ ] Checked on a phone

## Hours of the rooms

| Room | Open from | Open to | Longest reservation | Who may reserve |
| --- | --- | --- | --- | --- |
| Reception desk | 07:00 | 21:00 | 4 h | everyone |
| Conference room on the second floor | 08:00 | 18:00 | 8 h | employees |

\`\`\`ts
export const nextFreeHour = (day: Day, room: Room): Hour | undefined => day.hours.find((hour) => !isTaken(hour, room));
\`\`\`

Design: https://design.example.com/files/9f8e7d6c5b4a/booking-calendar?node-id=1204-8873&view=week&theme=light&locale=pl-PL

![Week view of the calendar](${PICTURE})

> The hours of a day with a time change come from the server.

1. Open the calendar
2. Choose a day
   - with the arrows
   - or in the small calendar
3. Choose an hour
`;

/** The form of a scenario: only where one can be created. */
function formOf(scenario: Scenario): NewChangeRequest {
  const { create, failure, provider = github } = scenario;
  if (create === 'available' && !failure) {
    return newPullRequest(undefined, { provider });
  }

  return {
    status: 'available',
    provider,
    ...(create ? { create } : {}),
    ...(failure ? { failure } : {}),
  };
}
