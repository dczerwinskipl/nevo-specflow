import type { ChangeRequestCheck, FailureNote } from '@nevo/specflow-contracts/specs';

import { summarizeChecks } from '../hosting/ci-summary';
import { demoBranch } from '../../specs';
import { headlineOf, mergeStateOf } from '../hosting/merge-rule';
import type { HostedChangeRequest, HostedCheck, HostedDetails } from '../hosting/port';

const MINUTE = 60_000;
/** A reserved name (RFC 2606): a link of the demo leads to nobody's page. */
export const DEMO_REPOSITORY = 'https://github.example.com/acme/acme-app';

/** Minutes after the first check; without `took` it still runs. */
interface Run {
  readonly from: number;
  readonly took?: number;
}

export interface DemoCheck {
  readonly name: string;
  readonly group?: string;
  readonly state: ChangeRequestCheck['state'];
  readonly run?: Run;
  readonly optional?: boolean;
  readonly notes?: readonly FailureNote[];
}

export interface DemoPullRequest {
  readonly number: number;
  readonly title: string;
  readonly branch: string;
  readonly base: string;
  readonly state: HostedChangeRequest['state'];
  /** Ages, in minutes before the read, so the demo never grows old. */
  readonly opened: number;
  readonly ended?: number;
  readonly ciStarted: number;
  readonly checks: readonly DemoCheck[];
  readonly draft?: boolean;
  /** The host cannot merge it as it is. */
  readonly conflict?: boolean;
  /** The login at the host. */
  readonly author?: string;
}

/** The commits a pull request brings. An empty `base`: they are not in this repository. */
export interface DemoProposal {
  readonly base: string;
  readonly head: string;
  readonly count: number;
  readonly mergeCommit?: string;
}

export type DemoHostedDetails = Required<HostedDetails> & { readonly author: string };

export const passed = (name: string, from: number, took: number): DemoCheck => ({
  name,
  state: 'passed',
  run: { from, took },
});

export const allPassed: readonly DemoCheck[] = [
  passed('Lint', 0, 1),
  passed('Typecheck', 0, 2),
  passed('Unit tests', 0, 6),
  passed('Build', 2, 3),
  { name: 'Deploy preview', group: 'Preview', state: 'skipped', optional: true },
];

const PULL_REQUESTS: readonly DemoPullRequest[] = [
  {
    number: 82,
    title: 'feat: admit queued Tasks again after a restart',
    branch: 'feature/platform',
    base: 'develop',
    state: 'open',
    opened: 5 * 60,
    ciStarted: 34,
    checks: [
      passed('Lint', 0, 1),
      passed('Typecheck', 0, 2),
      {
        name: 'Unit tests',
        state: 'failed',
        run: { from: 0, took: 6 },
        notes: [
          {
            title: 'admission.test.ts > keeps the order of the queue after a restart',
            message:
              "AssertionError: expected [ 'task-2', 'task-1' ] to deeply equal [ 'task-1', 'task-2' ]",
            path: 'src/admission/admission.test.ts',
            line: 48,
          },
        ],
      },
      passed('Build', 2, 3),
      {
        name: 'Deploy preview',
        group: 'Preview',
        state: 'waiting',
        optional: true,
      },
    ],
  },
  {
    number: 71,
    title: 'feat: roles for the access policy',
    branch: 'feature/platform',
    base: 'develop',
    state: 'merged',
    opened: 6 * 24 * 60,
    ended: 4 * 24 * 60,
    ciStarted: 4 * 24 * 60 + 30,
    checks: allPassed,
  },
  {
    number: 84,
    title: 'feat: hand over the evidence of a review',
    branch: 'feature/payments',
    base: 'develop',
    state: 'open',
    opened: 42,
    ciStarted: 4,
    checks: [
      passed('Lint', 0, 1),
      passed('Typecheck', 0, 2),
      { name: 'Unit tests', state: 'running', run: { from: 0 } },
      { name: 'Build', state: 'running', run: { from: 2 } },
      { name: 'Deploy preview', group: 'Preview', state: 'queued', optional: true },
    ],
  },
  {
    number: 81,
    title: 'feat: one package for every platform',
    branch: 'spec/architecture',
    base: 'develop',
    state: 'open',
    opened: 26 * 60,
    ciStarted: 95,
    checks: allPassed,
  },
  {
    number: 78,
    title: 'fix: replay a provider call without its token',
    branch: 'spec/architecture',
    base: 'release/1.4',
    state: 'merged',
    opened: 3 * 24 * 60,
    ended: 2 * 24 * 60,
    ciStarted: 2 * 24 * 60 + 20,
    checks: allPassed,
  },
];

/** The pull requests of the Specifications' branches as the Git host would give them at `now`. */
export const demoPullRequests = (now: number): readonly DemoHostedDetails[] =>
  PULL_REQUESTS.map((pull) => {
    const { base, head, commits } = demoBranch(pull.branch, pull.base);

    // An open one is of the branch as it is; a merged one is of commits the branch no longer has.
    return hostedDetails(
      pull,
      pull.state === 'open'
        ? { base, head, count: commits.length }
        : { base: '', head: pull.number.toString(16).padStart(40, '0'), count: commits.length },
      now,
    );
  });

/** A pull request with its checks as the Git host would give them at `now`. */
export function hostedDetails(
  pull: DemoPullRequest,
  { base: baseCommit, head: headCommit, count, mergeCommit }: DemoProposal,
  now: number,
): DemoHostedDetails {
  const start = now - pull.ciStarted * MINUTE;
  const checks = pull.checks.map((check, index) => hostedCheck(pull.number, check, index, start));
  const { conflict = false, draft = false } = pull;
  const change = {
    number: pull.number,
    reference: `#${pull.number}`,
    title: pull.title,
    url: `${DEMO_REPOSITORY}/pull/${pull.number}`,
    state: pull.state,
    draft,
    base: pull.base,
    commits: count,
    openedAt: new Date(now - pull.opened * MINUTE).toISOString(),
    ...(pull.ended !== undefined
      ? { endedAt: new Date(now - pull.ended * MINUTE).toISOString() }
      : {}),
    ci: summarizeChecks(checks, now),
    branch: pull.branch,
    headCommit,
    baseCommit,
    ...(mergeCommit !== undefined ? { mergeCommit } : {}),
  };
  // The demo's host requires its checks and nothing else.
  const merge = mergeStateOf(
    change,
    {
      headCommit,
      methods: [{ method: 'squash' }],
      defaultMethod: 'squash',
      commits: count,
      via: 'merge',
      verdict: change.ci.result === 'passed' && !conflict && !draft ? 'allowed' : 'refused',
      stacked: false,
      auto: false,
      conflict,
      changesRequested: false,
      unresolved: 0,
    },
    checks,
  );
  const headline = headlineOf({ ...change, ...(merge ? { merge } : {}) });

  return {
    change: { ...change, ...(merge ? { merge } : {}), ...(headline ? { headline } : {}) },
    checks,
    author: pull.author ?? 'ann',
  };
}

function hostedCheck(
  pull: number,
  { name, group = 'CI', state, run, optional = false, notes }: DemoCheck,
  index: number,
  start: number,
): HostedCheck {
  const startedAt = run && start + run.from * MINUTE;

  return {
    id: `${pull}-${index}`,
    name,
    group,
    required: !optional,
    state,
    url: `${DEMO_REPOSITORY}/actions/runs/${pull}${index}`,
    ...(startedAt !== undefined ? { startedAt: new Date(startedAt).toISOString() } : {}),
    ...(startedAt !== undefined && run?.took !== undefined
      ? { endedAt: new Date(startedAt + run.took * MINUTE).toISOString() }
      : {}),
    ...(notes ? { notes: [...notes] } : {}),
  };
}
