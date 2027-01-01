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
import { askGitHub, withoutPullRequest, withoutRepository } from './client';
import { closePullRequest } from './closing';
import { changeRequestOf, checksOf } from './mapping';
import { hasNoChecks, mergeFactsOf, requiresNoChecks } from './merge';
import { mergeNow, readMergeResult, requestMerge } from './merging';
import { pageOf } from './page';
import { readMergedOf, readProject } from './project';
import { readSquashMessage } from './squash';
import { createPullRequest, markPullRequestReady, readTemplate } from './writes';
import { detailsQuery, listQuery, PAGE } from './queries';

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
/** A thousand checks; a commit with more is an error, not a guess. */
const PAGES_MAX = 10;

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
        return withoutRepository(errors);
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
    project: (request, input) => {
      const repository = repositoryVariables(request);

      return repository
        ? readProject(request, repository, input, now)
        : Promise.resolve(failure('not-found'));
    },
    merged: (request, branches, limit) => {
      const repository = repositoryVariables(request);

      return repository
        ? readMergedOf(request, repository, branches, limit, now)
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
          return withoutRepository(errors);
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

/** Only these have stacks of pull requests and merge in the background. */
const isOnGitHubServers = ({ repository: { host } }: HostingRequest) =>
  host === 'github.com' || host.endsWith('.ghe.com');

/** GitHub has no groups: any other path is not one of its repositories. */
function repositoryVariables({ repository: { path } }: HostingRequest) {
  const [owner, name] = path.split('/');

  return REPOSITORY.test(path) ? { owner: owner!, name: name! } : undefined;
}
