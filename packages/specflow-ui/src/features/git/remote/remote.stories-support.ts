import { HttpClientError } from '@nevo/http-client';
import type {
  BranchCommitPage,
  BranchRemoteErrorBody,
  FastForward,
} from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';
import type { BranchRemoteApi } from '../read-model';
import type { RemoteState } from './remoteView';

/*
 * The Git remote (ADR 0044) with the Runtime replaced by an in-memory one: each scenario is a state
 * the Runtime reads, and fetch, push and pull move it as the Engine does.
 */

const sha = (seed: string) => seed.repeat(40).slice(0, 40);
export const REMOTE_BRANCH = 'feature/nevo-3-single-sign-on';
export const REMOTE_HEAD = sha('a1');

const commit = (index: number, subject: string): BranchCommitPage['commits'][number] => ({
  sha: sha(String(index)),
  shortSha: sha(String(index)).slice(0, 7),
  subject,
  author: { name: 'Dominik', email: 'owner@example.invalid' },
  authoredAt: '2026-12-16T10:00:00.000Z',
  parents: [sha('f')],
  merge: false,
});

const OUTGOING = [
  commit(1, 'feat(identity): enterprise SAML sign-in'),
  commit(2, 'feat(identity): keep the return URL after a session refresh'),
  commit(3, 'test(identity): cover the sign-in of a suspended member'),
  commit(4, 'docs(specification): record the review of TASK-04'),
  commit(5, 'docs(specification): create Single sign-on'),
];

type Branch = NonNullable<RemoteState['branch']>;

export const remoteBranchOf = (
  state: Branch['state'],
  overrides: Partial<Branch> = {},
): Branch => ({
  name: REMOTE_BRANCH,
  head: REMOTE_HEAD,
  state,
  ...(state === 'unpublished'
    ? {}
    : {
        ahead: state === 'to-push' || state === 'diverged' ? 5 : 0,
        // The commit of the pull requests, whatever waits here.
        remoteHead: REMOTE_HEAD,
      }),
  outgoing:
    state === 'in-sync' || state === 'to-pull'
      ? { code: 0, records: 0, commits: [] }
      : { code: 3, records: 2, commits: OUTGOING },
  incoming:
    state === 'to-pull' || state === 'diverged'
      ? { total: 2, commits: [commit(6, 'Apply suggestion from review'), commit(7, 'Fix typo')] }
      : { total: 0, commits: [] },
  ...overrides,
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const remoteOf = (
  branch: Branch['state'],
  overrides: Partial<RemoteState> = {},
): RemoteState => ({
  remote: { name: 'origin', host: 'github.com' },
  fetch: { at: minutesAgo(2) },
  integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 0 } },
  branch: remoteBranchOf(branch),
  blockers: [],
  can: { fetch: true, push: true, pull: true, pullIntegration: true },
  ...overrides,
});

export const AGENT_TURN: RemoteState['blockers'][number] = {
  kind: 'agent-turn',
  summary: 'An agent is working in this checkout.',
  reason: 'Its commits are not finished.',
  remedy: 'Wait for the agent to finish.',
};

const offline = {
  at: minutesAgo(190),
  failure: {
    kind: 'unreachable' as const,
    detail:
      "fatal: unable to access 'https://github.com/nevo/nevo-crm.git/': Could not resolve host: github.com",
  },
};

export const remoteScenarios = {
  'in-sync': () => remoteOf('in-sync'),
  'to-push': () => remoteOf('to-push'),
  /** One commit with code. */
  'one-to-push': () =>
    remoteOf('to-push', {
      branch: remoteBranchOf('to-push', {
        ahead: 1,
        outgoing: { code: 1, records: 0, commits: OUTGOING.slice(0, 1) },
      }),
    }),
  /** Commits with nothing but the files of SpecFlow. */
  'records-to-push': () =>
    remoteOf('to-push', {
      branch: remoteBranchOf('to-push', {
        ahead: 2,
        outgoing: { code: 0, records: 2, commits: OUTGOING.slice(3) },
      }),
    }),
  /** More than one read names. */
  'many-to-push': () =>
    remoteOf('to-push', {
      branch: remoteBranchOf('to-push', {
        ahead: 24,
        outgoing: {
          code: 21,
          records: 3,
          commits: Array.from({ length: 20 }, (_, index) =>
            commit(index + 10, `feat(booking): step ${index + 1} of the week view`),
          ),
        },
      }),
    }),
  'first-push': () => remoteOf('unpublished'),
  /** The host deleted the branch after its pull request was merged, and nothing is new. */
  'deleted-after-merge': () =>
    remoteOf('unpublished', {
      branch: remoteBranchOf('unpublished', { outgoing: { code: 0, records: 0, commits: [] } }),
    }),
  'to-pull': () => remoteOf('to-pull'),
  diverged: () => remoteOf('diverged'),
  /** The fetch of the Pull and merge dialog fails. */
  'diverged-offline': () => remoteOf('diverged', { fetch: offline }),
  'agent-working': () => remoteOf('to-push', { blockers: [AGENT_TURN] }),
  pushing: () => remoteOf('to-push', { activity: 'pushing' }),
  'local-main-behind': () =>
    remoteOf('in-sync', {
      integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 2 } },
    }),
  'local-main-ahead': () =>
    remoteOf('in-sync', {
      integration: { branch: 'main', ref: 'origin/main', local: { ahead: 1, behind: 2 } },
    }),
  offline: () => remoteOf('to-push', { fetch: offline }),
  'no-access': () =>
    remoteOf('to-push', {
      fetch: {
        failure: { kind: 'auth', detail: 'fatal: Authentication failed for https://github.com' },
      },
    }),
  viewer: () =>
    remoteOf('to-push', {
      can: { fetch: false, push: false, pull: false, pullIntegration: false },
    }),
} satisfies Record<string, () => RemoteState>;

export type RemoteScenario = keyof typeof remoteScenarios;

export const HOOK_REFUSAL: BranchRemoteErrorBody = {
  error: 'The pre-push hook stopped the push.',
  code: 'PUSH_REFUSED',
  refusedBy: 'pre-push-hook',
  detail:
    '> nevo-crm@ lint\n> eslint .\n\nsrc/Identity/SignIn.ts\n  12:7  error  "tenant" is assigned a value but never used\n\n1 problem (1 error, 0 warnings)',
};

/** An answer without a refusal body: `forbidden`, a server that broke. */
export const remoteAnswer = (kind: 'forbidden' | 'server', status: number): ApiError =>
  new ApiError({
    kind,
    operation: 'git.push',
    outcome: 'not-applied',
    retryable: false,
    status,
    cause: new HttpClientError(kind, { kind: 'http', status, data: { error: kind } }),
  });

export const remoteRefusal = (body: BranchRemoteErrorBody, status = 409): ApiError =>
  new ApiError({
    kind: 'conflict',
    operation: 'git.push',
    outcome: 'not-applied',
    retryable: false,
    status,
    code: body.code,
    cause: new HttpClientError(body.error, { kind: 'http', status, data: body }),
  });

/** `calls`: every fetch, push and pull received; `pushFails` and `pull` decide their answers. */
export function fakeBranchRemoteApi(
  initial: RemoteState | undefined,
  options: {
    readonly calls?: { readonly name: string; readonly input?: unknown }[];
    /** The next push fails with it, and then the state is `after`. */
    readonly pushFails?: unknown;
    readonly after?: RemoteState;
    readonly pull?: FastForward;
    /** The next pull fails with it. */
    readonly pullFails?: unknown;
    /** What each fetch finds, in turn; then, and without it, what the state says. */
    readonly fetches?: readonly RemoteState['fetch'][];
  } = {},
): BranchRemoteApi {
  let state = initial;
  let { pushFails, pullFails } = options;
  const fetches = [...(options.fetches ?? [])];
  const record = (name: string, input?: unknown) => options.calls?.push({ name, input });
  const known = () => state ?? ({ remote: null } as const);
  const moveTo = (branch: Branch['state']) => {
    // The same branch and commit as before, and the remote has it now.
    const { name, head } = state?.branch ?? {};
    state = state && {
      ...state,
      branch: remoteBranchOf(branch, name && head ? { name, head, remoteHead: head } : {}),
    };

    return known();
  };

  return {
    state: () => Promise.resolve(known()),
    fetch: (input) => {
      record('fetch', input);
      if (state && fetches.length > 0) {
        state = { ...state, fetch: fetches.shift() };
      }

      return Promise.resolve(
        state ? { remote: state.remote, fetch: state.fetch } : { remote: null },
      );
    },
    push: (_specId, input) => {
      record('push', input);
      if (pushFails !== undefined) {
        const failure = pushFails;
        pushFails = undefined;
        state = options.after ?? state;

        return Promise.reject(failure as Error);
      }

      return Promise.resolve({ pushed: true, commit: input.head, state: moveTo('in-sync') });
    },
    pull: (_specId, input) => {
      record('pull', input);
      if (pullFails !== undefined) {
        const failure = pullFails;
        pullFails = undefined;
        state = options.after ?? state;

        return Promise.reject(failure as Error);
      }

      const result = options.pull ?? { moved: true, from: input.head, to: sha('b2') };

      return Promise.resolve({ result, state: result.moved ? moveTo('in-sync') : known() });
    },
    pullIntegration: (input) => {
      record('pullIntegration', input);
      state = state && {
        ...state,
        integration: { branch: 'main', ref: 'origin/main', local: { ahead: 0, behind: 0 } },
      };

      return Promise.resolve({
        branch: 'main',
        result: { moved: true, from: sha('c'), to: sha('d') },
        state: known(),
      });
    },
  };
}
