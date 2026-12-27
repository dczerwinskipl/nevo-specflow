import { summarizeChecks } from '../ci-summary';
import type {
  GitHostingProvider,
  HostedChangeRequest,
  HostedDetails,
  HostingRequest,
  HostingResult,
} from '../port';
import {
  DetailsAnswerSchema,
  ListAnswerSchema,
  type AnswerErrors,
  type ChecksPage,
  type PullRequest,
} from './answers';
import { askGitHub } from './client';
import { changeRequestOf, checksOf } from './mapping';
import { DETAILS_QUERY, listQuery, PAGE } from './queries';

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
/** A thousand checks; a commit with more is an error, not a guess. */
const PAGES_MAX = 10;

type ErrorPath = readonly (string | number)[];

const failure = (kind: 'not-found' | 'other') => ({ ok: false, failure: { kind } }) as const;

/** Pull requests and checks of GitHub.com, GHE.com and GitHub Enterprise Server, over GraphQL. */
export function gitHubProvider(now: () => number = Date.now): GitHostingProvider {
  async function read(
    request: HostingRequest,
    number: number,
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
        DETAILS_QUERY,
        { ...repository, number, after },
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
      if (pull === null || pull.isCrossRepository) {
        return { ok: true, value: undefined };
      }

      const change = changeRequestOf(pull, request.repository);
      const checks = pageOf(pull, errors, ['repository', 'pullRequest']);
      if (checks === 'unreadable') {
        return { ok: true, value: { change } };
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
          value: { change: { ...change, ci: summarizeChecks(all, now()) }, checks: all },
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
    async list(request, branches, limit) {
      const repository = repositoryVariables(request);
      if (repository === undefined) {
        return failure('not-found');
      }

      const found = new Map<string, readonly HostedChangeRequest[]>();
      for (let start = 0; start < branches.length; start += PAGE) {
        const asked = branches.slice(start, start + PAGE);
        const answer = await askGitHub(
          request,
          listQuery(asked.length, limit),
          {
            ...repository,
            ...Object.fromEntries(asked.map((branch, index) => [`b${String(index)}`, branch])),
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

        for (const [index, branch] of asked.entries()) {
          const alias = `b${String(index)}`;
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

            const change = changeRequestOf(pull, request.repository);
            const checks = pageOf(pull, errors, ['repository', alias, 'nodes', place]);
            if (checks === 'unreadable') {
              changes.push(change);
            } else if (checks.next === undefined) {
              const ci = summarizeChecks(checksOf(pull, checks.nodes), now());
              changes.push({ ...change, ci });
            } else {
              const whole = await read(request, pull.number);
              if (!whole.ok && whole.failure.kind !== 'other') {
                return whole;
              }

              changes.push((whole.ok ? whole.value?.change : undefined) ?? change);
            }
          }

          found.set(branch, changes);
        }
      }

      return { ok: true, value: found };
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
