import { summarizeChecks } from '../ci-summary';
import type {
  HostedCheck,
  HostedMergedChange,
  HostedMerges,
  HostedProject,
  HostingRequest,
  HostingResult,
} from '../port';
import {
  BranchChecksAnswerSchema,
  MergedAnswerSchema,
  ProjectAnswerSchema,
  type AnswerErrors,
  type ChecksPage,
  type OpenPullRequest,
  type ProjectAnswer,
} from './answers';
import { askGitHub, withoutRepository } from './client';
import { checksOf, mergedChangeOf, openChangeOf, reportedChecks } from './mapping';
import { checksPageOf, concerns, pageOf, type CommitChecks } from './page';
import { BRANCH_CHECKS_QUERY, mergedQuery, OPEN_PAGE, PAGE, projectQuery } from './queries';

/** Pages of checks of the integration branch; a commit with more has no result. */
const CHECK_PAGES_MAX = 10;
/** Of the integration branch: any check of the repository can be a part of its result. */
const NONE_REQUIRED: ReadonlySet<string> = new Set();
const INTEGRATION = ['repository', 'integration'];

type Repository = Readonly<Record<'owner' | 'name', string>>;
type FirstPage = NonNullable<ProjectAnswer['repository']>;

interface OpenPull {
  readonly pull: OpenPullRequest;
  /** Absent: they could not be read whole. */
  readonly checks?: readonly HostedCheck[];
}

/** All open pull requests, page by page, and with the first page the integration branch. */
export async function readProject(
  request: HostingRequest,
  repository: Repository,
  { integration, limit }: { readonly integration: string | undefined; readonly limit: number },
  now: () => number,
): Promise<HostingResult<HostedProject>> {
  const ref = integration === undefined ? undefined : `refs/heads/${integration}`;
  const pulls: OpenPull[] = [];
  let first: { readonly found: FirstPage; readonly errors: AnswerErrors } | undefined;
  let after: string | undefined;
  let left = limit;
  let more = false;
  do {
    const answer = await askGitHub(
      request,
      projectQuery({ first: first === undefined, integration: ref !== undefined }),
      {
        ...repository,
        ...(first === undefined && ref !== undefined ? { integration: ref } : {}),
        count: Math.min(OPEN_PAGE, left),
        after: after ?? null,
      },
      ProjectAnswerSchema,
      now,
    );
    if (!answer.ok) {
      return answer;
    }

    const { data, errors } = answer.value;
    if (data.repository === null) {
      return withoutRepository(errors);
    }

    first ??= { found: data.repository, errors };
    const { nodes, pageInfo } = data.repository.pullRequests;
    for (const [place, pull] of nodes.entries()) {
      if (pull === null) {
        more = true;
        continue;
      }

      const page = pageOf(pull, errors, ['repository', 'pullRequests', 'nodes', place]);
      // One with more checks than a page has its result where it is read on its own.
      const whole = page !== 'unreadable' && page.next === undefined;
      pulls.push({ pull, ...(whole ? { checks: checksOf(pull, page.nodes) } : {}) });
    }

    left -= nodes.length;
    after =
      pageInfo.hasNextPage && nodes.length > 0 ? (pageInfo.endCursor ?? undefined) : undefined;
    more ||= pageInfo.hasNextPage && (after === undefined || left <= 0);
  } while (after !== undefined && left > 0);

  const { found, errors } = first;
  const branch =
    ref === undefined
      ? ({ ok: true, value: undefined } as const)
      : await integrationChecks(request, repository, ref, found, errors, now);
  if (!branch.ok) {
    return branch;
  }

  const none = neverReported(found, errors) && pulls.every(({ checks }) => checks?.length === 0);
  const headCommit = found.integration?.target?.oid;

  return {
    ok: true,
    value: {
      changes: pulls.map(({ pull, checks }) =>
        openChangeOf(pull, request.repository, checks, now(), none),
      ),
      more,
      fork: found.isFork === true,
      ...(headCommit !== undefined
        ? {
            integration: {
              headCommit,
              ...(branch.value ? { ci: summarizeChecks(branch.value, now(), none) } : {}),
            },
          }
        : {}),
    },
  };
}

/** Every check of the newest commit of the integration branch; `undefined`: not known whole. */
async function integrationChecks(
  request: HostingRequest,
  repository: Repository,
  integration: string,
  { integration: branch }: FirstPage,
  errors: AnswerErrors,
  now: () => number,
): Promise<HostingResult<readonly HostedCheck[] | undefined>> {
  const pageIn = (found: FirstPage['integration'], left: AnswerErrors): CommitChecks =>
    !found?.target || left.some(({ path }) => concerns(path ?? [], INTEGRATION))
      ? 'unreadable'
      : checksPageOf(found.target);

  const unknown = { ok: true, value: undefined } as const;
  const contexts: ChecksPage['nodes'] = [];
  let page = pageIn(branch, errors);
  for (let read = 1; read <= CHECK_PAGES_MAX; read += 1) {
    // Pushed while it was read: the pages of two commits do not belong together.
    if (page === 'unreadable' || page.commit !== branch?.target?.oid) {
      return unknown;
    }

    contexts.push(...page.nodes);
    if (page.next === undefined) {
      return { ok: true, value: reportedChecks(contexts, NONE_REQUIRED, false) };
    }

    const answer = await askGitHub(
      request,
      BRANCH_CHECKS_QUERY,
      { ...repository, integration, after: page.next },
      BranchChecksAnswerSchema,
      now,
    );
    if (!answer.ok) {
      return answer.failure.kind === 'other' ? unknown : answer;
    }

    page = pageIn(answer.value.data.repository?.integration, answer.value.errors);
  }

  return unknown;
}

/**
 * Whether the repository surely has no workflow and its integration branch had no check lately. A part
 * GitHub left out is not a "no".
 */
function neverReported({ workflows, integration }: FirstPage, errors: AnswerErrors): boolean {
  const history = integration?.target?.history?.nodes;

  return (
    !workflows &&
    history != null &&
    history.every((commit) => commit !== null && commit.statusCheckRollup == null) &&
    !errors.some(
      ({ path }) =>
        concerns(path ?? [], ['repository', 'workflows']) || concerns(path ?? [], INTEGRATION),
    )
  );
}

/** The merged pull requests of each branch, a hundred branches in one request. */
export async function readMergedOf(
  request: HostingRequest,
  repository: Repository,
  branches: readonly string[],
  limit: number,
  now: () => number,
): Promise<HostingResult<HostedMerges>> {
  const merged = new Map<string, readonly HostedMergedChange[]>();
  for (let start = 0; start < branches.length; start += PAGE) {
    const asked = branches.slice(start, start + PAGE);
    const answer = await askGitHub(
      request,
      mergedQuery(asked.length, limit),
      {
        ...repository,
        ...Object.fromEntries(asked.map((branch, index) => [`b${String(index)}`, branch])),
      },
      MergedAnswerSchema,
      now,
    );
    if (!answer.ok) {
      return answer;
    }

    const { data, errors } = answer.value;
    if (data.repository === null) {
      return withoutRepository(errors);
    }

    for (const [index, branch] of asked.entries()) {
      const nodes = data.repository[`b${String(index)}`]?.nodes;
      if (!nodes || nodes.includes(null)) {
        continue;
      }

      // A fork can have a branch of the same name.
      const own = nodes.flatMap((pull) =>
        pull && !pull.isCrossRepository && pull.headRefName === branch
          ? [mergedChangeOf(pull, request.repository)]
          : [],
      );
      // Behind so many of forks there can be an older one of the branch itself.
      if (own.length > 0 || nodes.length < limit) {
        merged.set(branch, own);
      }
    }
  }

  return { ok: true, value: merged };
}
