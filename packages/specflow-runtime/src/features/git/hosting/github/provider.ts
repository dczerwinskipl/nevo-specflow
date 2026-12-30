import { summarizeChecks } from '../ci-summary';
import { headlineOf, mergeStateOf } from '../merge-rule';
import type {
  GitHostingProvider,
  HostedChangeRequest,
  HostedCheck,
  HostedDetails,
  HostingRequest,
  HostingResult,
} from '../port';
import {
  DetailsAnswerSchema,
  ListAnswerSchema,
  type About,
  type AnswerErrors,
  type ChecksPage,
  type PullRequest,
} from './answers';
import { askGitHub, withoutPullRequest } from './client';
import { closePullRequest } from './closing';
import { changeRequestOf, checksOf } from './mapping';
import { hasNoChecks, mergeFactsOf, requiresNoChecks } from './merge';
import { mergeNow, readMergeResult, requestMerge } from './merging';
import { readSquashMessage } from './squash';
import { createPullRequest, markPullRequestReady, readTemplate } from './writes';
import { detailsQuery, listQuery, PAGE } from './queries';

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
/** A thousand checks; a commit with more is an error, not a guess. */
const PAGES_MAX = 10;

type ErrorPath = readonly (string | number)[];

const failure = (kind: 'not-found' | 'other') => ({ ok: false, failure: { kind } }) as const;

/** Pull requests and checks of GitHub.com, GHE.com and GitHub Enterprise Server, over GraphQL. */
export function gitHubProvider(now: () => number = Date.now): GitHostingProvider {
  /** The pull request with what its checks and GitHub say together; `checks` absent: unreadable. */
  function assessed(
    request: HostingRequest,
    pull: PullRequest,
    about: About,
    errors: AnswerErrors,
    checks?: readonly HostedCheck[],
  ): HostedChangeRequest {
    const change = changeRequestOf(pull, request.repository);
    const known = checks
      ? {
          ...change,
          ci: summarizeChecks(checks, now(), hasNoChecks(pull, about, errors)),
          ...(checks.some(({ moreMayCome }) => moreMayCome) ? { moreChecksMayCome: true } : {}),
          ...(checks.length === 0 && requiresNoChecks(pull, errors) ? { needsNoChecks: true } : {}),
        }
      : change;
    const merge = mergeStateOf(known, mergeFactsOf(pull, about), checks);
    const headline = headlineOf({ ...known, ...(merge ? { merge } : {}) });

    return { ...known, ...(merge ? { merge } : {}), ...(headline ? { headline } : {}) };
  }

  async function read(
    request: HostingRequest,
    number: number,
    branch: string,
  ): Promise<HostingResult<HostedDetails | undefined>> {
    const repository = repositoryVariables(request);
    if (repository === undefined) {
      return failure('not-found');
    }

    const contexts: ChecksPage['nodes'] = [];
    let commit: string | undefined;
    let after: string | null = null;
    for (let page = 0; page < PAGES_MAX; page += 1) {
      const answer = await askGitHub(
        request,
        detailsQuery(isOnGitHubServers(request)),
        { ...repository, number, branch, after },
        DetailsAnswerSchema,
        now,
      );
      if (!answer.ok) {
        return answer;
      }

      const { data, errors } = answer.value;
      if (data.repository === null) {
        return failure('not-found');
      }

      const pull = data.repository.pullRequest;
      if (pull === null) {
        return withoutPullRequest(errors);
      }

      if (pull.isCrossRepository || pull.headRefName !== branch) {
        return { ok: true, value: undefined };
      }

      const checks = pageOf(pull, errors, ['repository', 'pullRequest']);
      if (checks === 'unreadable') {
        return { ok: true, value: { change: assessed(request, pull, data, errors) } };
      }

      if (commit !== undefined && commit !== checks.commit) {
        // Pushed while it was read: the pages of two commits do not belong together.
        contexts.length = 0;
        commit = undefined;
        after = null;
        continue;
      }

      commit = checks.commit;
      contexts.push(...checks.nodes);
      if (checks.next === undefined) {
        const all = checksOf(pull, contexts);

        return {
          ok: true,
          value: { change: assessed(request, pull, data, errors, all), checks: all },
        };
      }

      after = checks.next;
    }

    return failure('other');
  }

  return {
    identity: { id: 'github', name: 'GitHub', term: 'pull-request' },
    recognises: (host) => {
      if (host === 'github.com' || host === 'ssh.github.com') {
        return 'github.com';
      }

      return /^[a-z0-9-]+\.ghe\.com$/u.test(host) ? host : undefined;
    },
    // Enterprise Server too: its merge takes the commit, and it keeps `refs/pull/<number>/head`.
    capabilities: { changeRequests: true, boundMerge: true, mergedHeads: true },
    program: {
      command: 'gh',
      name: 'GitHub CLI',
      tokenArguments: (host) => ['auth', 'token', '--hostname', host],
      signInCommand: (host) => `gh auth login --hostname ${host}`,
      tokenVariables: [
        'GH_TOKEN',
        'GITHUB_TOKEN',
        'GH_ENTERPRISE_TOKEN',
        'GITHUB_ENTERPRISE_TOKEN',
      ],
    },
    read,
    squashMessage: (request, number, branch) => {
      const repository = repositoryVariables(request);

      return repository
        ? readSquashMessage(request, repository, number, branch, now)
        : Promise.resolve(failure('not-found'));
    },
    template: (request) => {
      const repository = repositoryVariables(request);

      return repository
        ? readTemplate(request, repository, now)
        : Promise.resolve(failure('not-found'));
    },
    create: (request, input) =>
      repositoryVariables(request)
        ? createPullRequest(request, input, now)
        : Promise.resolve(failure('not-found')),
    markReady: (request, number, branch) => {
      const repository = repositoryVariables(request);

      return repository
        ? markPullRequestReady(request, repository, number, branch, now)
        : Promise.resolve(failure('not-found'));
    },
    merge: (request, input) => {
      if (!repositoryVariables(request)) {
        return Promise.resolve(failure('not-found'));
      }

      return isOnGitHubServers(request)
        ? requestMerge(request, input, now)
        : mergeNow(request, input, now);
    },
    mergeResult: (request, number, id) => readMergeResult(request, number, id, now),
    close: (request, number, headCommit) => {
      const repository = repositoryVariables(request);

      return repository
        ? closePullRequest(request, repository, number, headCommit, now)
        : Promise.resolve(failure('not-found'));
    },
    async list(request, branches, limit) {
      const repository = repositoryVariables(request);
      if (repository === undefined) {
        return failure('not-found');
      }

      let fork = false;
      let moved = false;
      const heads = new Map<string, string>();
      const found = new Map<string, readonly HostedChangeRequest[]>();
      for (let start = 0; start < branches.length; start += PAGE) {
        const asked = branches.slice(start, start + PAGE);
        const answer = await askGitHub(
          request,
          listQuery(asked.length, limit, isOnGitHubServers(request)),
          {
            ...repository,
            ...Object.fromEntries(
              asked.flatMap((branch, index) => [
                [`b${String(index)}`, branch],
                [`h${String(index)}`, `refs/heads/${branch}`],
              ]),
            ),
          },
          ListAnswerSchema,
          now,
        );
        if (!answer.ok) {
          return answer;
        }

        const { data, errors } = answer.value;
        if (data.repository === null) {
          return failure('not-found');
        }

        fork = data.about?.isFork === true;
        const path = data.about?.nameWithOwner ?? request.repository.path;
        moved = path.toLowerCase() !== request.repository.path.toLowerCase();
        for (const [index, branch] of asked.entries()) {
          const alias = `b${String(index)}`;
          const head = data.heads?.[`h${String(index)}`]?.target?.oid;
          if (head !== undefined) {
            heads.set(branch, head);
          }

          const nodes = data.repository[alias]?.nodes ?? [];
          // Which one is the newest cannot be said; the other branches can.
          if (nodes.includes(null)) {
            continue;
          }

          const changes: HostedChangeRequest[] = [];
          for (const [place, pull] of nodes.entries()) {
            // A fork can have a branch of the same name.
            if (!pull || pull.isCrossRepository) {
              continue;
            }

            const checks = pageOf(pull, errors, ['repository', alias, 'nodes', place]);
            if (checks !== 'unreadable' && checks.next !== undefined) {
              const whole = await read(request, pull.number, branch);
              if (!whole.ok && whole.failure.kind !== 'other') {
                return whole;
              }

              if (whole.ok && whole.value) {
                changes.push(whole.value.change);
                continue;
              }
            }

            const all =
              checks === 'unreadable' || checks.next !== undefined
                ? undefined
                : checksOf(pull, checks.nodes);
            changes.push(assessed(request, pull, data, errors, all));
          }

          found.set(branch, changes);
        }
      }

      return { ok: true, value: { fork, moved, branches: found, heads } };
    },
  };
}

/** Whether `path` leads to the part of the answer at `place`, into it or to something around it. */
const concerns = (path: ErrorPath, place: ErrorPath): boolean =>
  place.every((part, index) => index >= path.length || path[index] === part);

/**
 * Whether an error at `path` left out checks or the rules that require them. An error at
 * `branchProtectionRule` does not count: only administrators may read it, and `refUpdateRule` says the
 * same to the others.
 */
function hidesChecks(path: ErrorPath): boolean {
  return (
    path.at(-1) === 'baseRef' ||
    ['commits', 'rules', 'refUpdateRule'].some((part) => path.includes(part))
  );
}

/** Only these have stacks of pull requests and merge in the background. */
const isOnGitHubServers = ({ repository: { host } }: HostingRequest) =>
  host === 'github.com' || host.endsWith('.ghe.com');

/** GitHub has no groups: any other path is not one of its repositories. */
function repositoryVariables({ repository: { path } }: HostingRequest) {
  const [owner, name] = path.split('/');

  return REPOSITORY.test(path) ? { owner: owner!, name: name! } : undefined;
}

/**
 * The checks an answer has for the newest commit of the pull request at `place`. `unreadable` when GitHub left out any of them, or
 * which of them are required: a result without that could be a false "passed".
 */
function pageOf(
  pull: PullRequest,
  errors: AnswerErrors,
  place: ErrorPath,
):
  | 'unreadable'
  | {
      readonly commit: string | undefined;
      readonly nodes: ChecksPage['nodes'];
      readonly next?: string;
    } {
  const newest = pull.commits.nodes?.[0];
  const commit = newest?.commit;
  const contexts = commit?.statusCheckRollup?.contexts;
  if (
    newest === null ||
    errors.some(({ path }) => concerns(path ?? [], place) && hidesChecks(path ?? [])) ||
    contexts?.nodes.includes(null)
  ) {
    return 'unreadable';
  }

  const { hasNextPage = false, endCursor } = contexts?.pageInfo ?? {};
  if (hasNextPage && !endCursor) {
    return 'unreadable';
  }

  return {
    commit: commit?.oid,
    nodes: contexts?.nodes ?? [],
    ...(hasNextPage && endCursor ? { next: endCursor } : {}),
  };
}
