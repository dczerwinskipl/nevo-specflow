/** What must pass before a merge into the base branch: rulesets, and classic protection two ways. */
const CHANGE = `fragment Change on PullRequest {
  number title state isDraft isCrossRepository
  headRefName headRefOid baseRefName baseRefOid
  createdAt closedAt
  baseRef {
    rules(first: 100) {
      nodes { parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } }
    }
    branchProtectionRule { requiresStatusChecks requiredStatusCheckContexts }
    refUpdateRule { requiredStatusCheckContexts }
  }
}`;

const CHECK = `fragment Run on CheckRun {
  databaseId name status conclusion startedAt completedAt
  checkSuite { app { databaseId name } workflowRun { event file { path } workflow { name } } }
}
fragment Status on StatusContext { context state }`;

/** Most branches of one query and checks of one page: the most GitHub gives. */
export const PAGE = 100;

/** The change requests of `count` branches (`$b0`, `$b1`, …), with their checks for the result. */
export function listQuery(count: number, limit: number): string {
  const each = (text: (index: number) => string) =>
    Array.from({ length: count }, (_, index) => text(index)).join(' ');

  return `query(${each((i) => `$b${String(i)}: String!`)} $owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    ${each(
      (
        i,
      ) => `b${String(i)}: pullRequests(headRefName: $b${String(i)}, first: ${String(limit)}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { ...Change commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: ${String(PAGE)}) {
        pageInfo { hasNextPage endCursor }
        nodes { __typename ...Run ...Status }
      } } } } } }
    }`,
    )}
  }
}
${CHANGE}
${CHECK}`;
}

/**
 * One change request with a page of its checks. The messages of the checks come with them: a row
 * must know whether it has one, and a second request for each failed check would cost more.
 */
export const DETAILS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ...Change
      commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: ${String(PAGE)}, after: $after) {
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
${CHANGE}
${CHECK}`;
