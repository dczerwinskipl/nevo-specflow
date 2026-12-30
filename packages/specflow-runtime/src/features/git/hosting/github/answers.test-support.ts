/** Answers of GitHub's GraphQL API, recorded on 2026-12-26 and cut to what a test is about. */

const ACTIONS = { databaseId: 15368, name: 'GitHub Actions' };

/** The suite of a run that `event` started. */
export const suite = (event = 'pull_request', file = 'ci.yml', status = 'COMPLETED') => ({
  status,
  app: ACTIONS,
  workflowRun: {
    event,
    file: { path: `.github/workflows/${file}` },
    workflow: { name: 'CI' },
  },
});

export const run = (name: string, fields: object = {}) => ({
  __typename: 'CheckRun',
  databaseId: 1,
  name,
  status: 'COMPLETED',
  conclusion: 'SUCCESS',
  startedAt: '2026-12-26T18:00:00Z',
  completedAt: '2026-12-26T18:05:00Z',
  detailsUrl: 'https://github.com/team/app/actions/runs/1/job/1',
  isRequired: false,
  checkSuite: suite(),
  annotations: { nodes: [] },
  ...fields,
});

export const failedRun = (name: string, ...annotations: readonly object[]) =>
  run(name, { conclusion: 'FAILURE', annotations: { nodes: annotations } });

export const annotation = (path: string, message: string, fields: object = {}) => ({
  annotationLevel: 'FAILURE',
  path,
  title: '',
  message,
  location: { start: { line: 30 } },
  ...fields,
});

/** A status of another service, here one that waits for a person and never ends. */
export const status = (context: string, fields: object = {}) => ({
  __typename: 'StatusContext',
  context,
  state: 'PENDING',
  targetUrl: 'https://www.chromatic.com/build?appId=1',
  isRequired: false,
  ...fields,
});

/** The three places that can say which checks are required. */
export const base = {
  none: { rules: { nodes: [] }, branchProtectionRule: null, refUpdateRule: null },
  ruleset: (...contexts: readonly string[]) => ({
    ...base.none,
    rules: {
      nodes: [
        { parameters: {} },
        { parameters: null },
        {
          parameters: { requiredStatusChecks: contexts.map((context) => ({ context })) },
        },
      ],
    },
  }),
  classic: (requiresStatusChecks: boolean, ...requiredStatusCheckContexts: readonly string[]) => ({
    ...base.none,
    branchProtectionRule: { requiresStatusChecks, requiredStatusCheckContexts },
  }),
  /** What someone without the rights of an administrator can read of classic protection. */
  updateRule: (...requiredStatusCheckContexts: readonly string[]) => ({
    ...base.none,
    refUpdateRule: { requiredStatusCheckContexts },
  }),
};

export const HEAD = 'a'.repeat(40);

export const pull = (checks: readonly object[] | null, fields: object = {}, page: object = {}) => ({
  number: 540,
  title: 'feat: add a page',
  state: 'OPEN',
  isDraft: false,
  isCrossRepository: false,
  headRefName: 'feature/a',
  headRefOid: HEAD,
  baseRefName: 'main',
  baseRefOid: 'b'.repeat(40),
  createdAt: '2026-12-26T17:00:00Z',
  closedAt: null,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  baseRef: base.none,
  commits: {
    totalCount: 5,
    nodes: [
      {
        commit: {
          oid: HEAD,
          statusCheckRollup: checks && {
            contexts: {
              pageInfo: { hasNextPage: false, endCursor: 'end', ...page },
              nodes: checks,
            },
          },
        },
      },
    ],
  },
  ...fields,
});

/** A repository with workflows that allows only a squash merge, and a login that may write. */
export const about = {
  viewer: { login: 'demo-dev' },
  about: {
    isFork: false,
    viewerPermission: 'WRITE',
    viewerDefaultMergeMethod: 'MERGE',
    squashMergeAllowed: true,
    mergeCommitAllowed: false,
    rebaseMergeAllowed: false,
    workflows: { __typename: 'Tree' },
  },
};

export const details = (
  pullRequest: object | null,
  errors?: readonly object[],
  repository: object = {},
) => ({
  data: { ...about, about: { ...about.about, ...repository }, repository: { pullRequest } },
  ...(errors ? { errors } : {}),
});

export const list = (...branches: readonly (readonly object[])[]) => ({
  data: {
    ...about,
    repository: Object.fromEntries(
      branches.map((nodes, index) => [`b${String(index)}`, { nodes }]),
    ),
  },
});
