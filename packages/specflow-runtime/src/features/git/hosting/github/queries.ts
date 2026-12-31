/** Most branches of one query and checks of one page: the most GitHub gives. */
export const PAGE = 100;

/** What the merge and the result of CI need to know of the repository and of the login. */
const ABOUT = `
  viewer { login }
  about: repository(owner: $owner, name: $name) {
    isFork nameWithOwner viewerPermission viewerDefaultMergeMethod
    squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed
    workflows: object(expression: "HEAD:.github/workflows") { __typename }
  }`;

/**
 * The rules of the base branch come from rulesets, and from classic protection two ways: only an
 * administrator may read `branchProtectionRule`. `earlier` and the newest commit of the base branch
 * say whether the repository has checks at all.
 */
const changeFragment = (stacks: boolean) => `fragment Change on PullRequest {
  number title state isDraft isCrossRepository
  headRefName headRefOid baseRefName baseRefOid
  createdAt closedAt
  mergeCommit { oid }
  mergeable mergeStateStatus reviewDecision
  isMergeQueueEnabled mergeQueueEntry { position } autoMergeRequest { enabledAt }${stacks ? ' stack { __typename }' : ''}
  latestOpinionatedReviews(first: ${String(PAGE)}, writersOnly: true) { nodes { state } }
  reviewThreads(first: ${String(PAGE)}) { nodes { isResolved } }
  earlier: commits(last: 10) { nodes { commit { statusCheckRollup { state } } } }
  baseRef {
    target { ... on Commit { statusCheckRollup { state } } }
    rules(first: 100) {
      nodes {
        type
        parameters {
          ... on RequiredStatusChecksParameters {
            strictRequiredStatusChecksPolicy requiredStatusChecks { context }
          }
          ... on PullRequestParameters {
            allowedMergeMethods requiredApprovingReviewCount requiredReviewThreadResolution
          }
        }
      }
    }
    branchProtectionRule {
      requiresStatusChecks requiredStatusCheckContexts requiresStrictStatusChecks
      requiredApprovingReviewCount requiresConversationResolution requiresLinearHistory
    }
    refUpdateRule {
      requiredStatusCheckContexts requiredApprovingReviewCount
      requiresConversationResolution requiresLinearHistory
    }
  }
}`;

export const TEMPLATE_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { pullRequestTemplates { filename body } }
}`;

/** What the text of a squash commit is made of, with a page of the commits: the newest, or before `$before`. */
export const SQUASH_QUERY = `query($owner: String!, $name: String!, $number: Int!, $branch: String!, $before: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      title body author { login } isCrossRepository headRefName headRefOid baseRefName
      commits(last: ${String(PAGE)}, before: $before) {
        totalCount
        pageInfo { hasPreviousPage startCursor }
        nodes { commit {
          oid
          parents(first: 10) { nodes { oid } }
          authors(first: ${String(PAGE)}) { nodes { name email user { login } } }
        } }
      }
    }
    merged: pullRequests(headRefName: $branch, states: MERGED, first: 20, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { headRefOid baseRefName isCrossRepository }
    }
  }
}`;

export const DRAFT_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { id state isDraft isCrossRepository headRefName }
  }
}`;

export const READY_MUTATION = `mutation($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } }
}`;

export const STATE_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { state headRefOid } }
}`;

/** How far the pull request's branch is behind its base branch now. */
const behind = (variable: string) => `baseRef { compare(headRef: ${variable}) { behindBy } }`;

const CHECK = `fragment Run on CheckRun {
  databaseId name status conclusion startedAt completedAt
  checkSuite { status app { databaseId name } workflowRun { event file { path } workflow { name } } }
}
fragment Status on StatusContext { context state }`;

/**
 * The change requests of `count` branches (`$b0`, `$b1`, …), with their checks for the result. `stacks`:
 * the host knows stacks of pull requests; GitHub Enterprise Server 3.19 does not.
 */
export function listQuery(count: number, limit: number, stacks: boolean): string {
  const each = (text: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => text(index)).join(' ');

  return `query(${each((i) => `$b${String(i)}: String!, $h${String(i)}: String!`)} $owner: String!, $name: String!) {${ABOUT}
  heads: repository(owner: $owner, name: $name) {
    ${each((i) => `h${String(i)}: ref(qualifiedName: $h${String(i)}) { target { oid } }`)}
  }
  repository(owner: $owner, name: $name) {
    ${each(
      (
        i,
      ) => `b${String(i)}: pullRequests(headRefName: $b${String(i)}, first: ${String(limit)}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { ...Change ${behind(`$b${String(i)}`)} commits(last: 1) { totalCount nodes { commit { statusCheckRollup { contexts(first: ${String(PAGE)}) {
        pageInfo { hasNextPage endCursor }
        nodes { __typename ...Run ...Status }
      } } } } } }
    }`,
    )}
  }
}
${changeFragment(stacks)}
${CHECK}`;
}

/**
 * One change request with a page of its checks. The messages of the checks come with them: a row
 * must know whether it has one, and a second request for each failed check would cost more.
 */
export const detailsQuery = (
  stacks: boolean,
) => `query($owner: String!, $name: String!, $number: Int!, $branch: String!, $after: String) {${ABOUT}
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ...Change
      ${behind('$branch')}
      commits(last: 1) { totalCount nodes { commit { oid statusCheckRollup { contexts(first: ${String(PAGE)}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on CheckRun {
            ...Run
            detailsUrl
            isRequired(pullRequestNumber: $number)
            annotations(first: 20) { nodes { annotationLevel path title message location { start { line } } } }
          }
          ... on StatusContext { ...Status targetUrl isRequired(pullRequestNumber: $number) }
        }
      } } } } }
    }
  }
}
${changeFragment(stacks)}
${CHECK}`;

/**
 * Open pull requests of one page. GitHub needs about 5 ms for each check: 50 with 40 checks each would
 * take the ten seconds after which it, and SpecFlow, give up.
 */
export const OPEN_PAGE = 25;

const contexts = (after = '') => `contexts(first: ${String(PAGE)}${after}) {
  pageInfo { hasNextPage endCursor }
  nodes { __typename ...Run ...Status }
}`;

/**
 * A page of all open pull requests, each with what a line about it says. Of the rules of its base
 * branch only the required checks: the result of CI is wrong without them. The `first` page also says
 * what the repository is, and with `integration` the branch `$integration` and its checks.
 */
export const projectQuery = ({
  first,
  integration,
}: {
  readonly first: boolean;
  readonly integration: boolean;
}) => `query($owner: String!, $name: String!, $count: Int!, $after: String${first && integration ? ', $integration: String!' : ''}) {
  repository(owner: $owner, name: $name) {${
    first
      ? `
    isFork
    workflows: object(expression: "HEAD:.github/workflows") { __typename }`
      : ''
  }${
    first && integration
      ? `
    integration: ref(qualifiedName: $integration) { target { ... on Commit {
      oid
      statusCheckRollup { ${contexts()} }
      history(first: 10) { nodes { statusCheckRollup { state } } }
    } } }`
      : ''
  }
    pullRequests(states: OPEN, first: $count, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title state isDraft isCrossRepository author { login }
        headRefName headRefOid baseRefName baseRefOid createdAt
        mergeable mergeStateStatus
        baseRef {
          rules(first: 100) {
            nodes { parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } }
          }
          branchProtectionRule { requiresStatusChecks requiredStatusCheckContexts }
          refUpdateRule { requiredStatusCheckContexts }
        }
        commits(last: 1) { nodes { commit { oid statusCheckRollup { ${contexts()} } } } }
      }
    }
  }
}
${CHECK}`;

/** The next page of the checks of the branch `$integration`. */
export const BRANCH_CHECKS_QUERY = `query($owner: String!, $name: String!, $integration: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    integration: ref(qualifiedName: $integration) { target { ... on Commit {
      oid
      statusCheckRollup { ${contexts(', after: $after')} }
    } } }
  }
}
${CHECK}`;

/** The newest merged pull requests of `count` branches (`$b0`, `$b1`, …), without their checks. */
export function mergedQuery(count: number, limit: number): string {
  const each = (text: (index: string) => string) =>
    Array.from({ length: count }, (_, index) => text(String(index))).join(' ');

  return `query(${each((i) => `$b${i}: String!`)} $owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${each((i) => `b${i}: pullRequests(headRefName: $b${i}, states: MERGED, first: ${String(limit)}, orderBy: { field: CREATED_AT, direction: DESC }) { pageInfo { hasNextPage } nodes { ...Merged } }`)}
  }
}
fragment Merged on PullRequest {
  number title isCrossRepository headRefName headRefOid baseRefName mergeCommit { oid }
}`;
}
