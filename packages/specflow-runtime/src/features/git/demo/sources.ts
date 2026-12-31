import { currentChangeRequest } from '@nevo/specflow-contracts/specs';
import { BranchUpdateError, DocumentError } from '@nevo/specflow-engine';

import { demoBranch } from '../../specs';
import type { ChangeRequestHost, ChangeRequestSource } from '../hosting/source';
import type { RemoteReads } from '../remote/reads';
import type { CheckoutGitSource } from '../source';
import type { ProjectRepositoryReads } from '../project/reads';
import { createDemoChanges } from './changes';
import { createDemoProjectReads, demoHostedProject, demoMerged, type DemoProject } from './project';
import { demoPullRequests } from './pull-requests';

/** The checkout of a demo Specification, as the demo's registry of checkouts has it. */
export interface DemoCheckout {
  /** Absent on a detached HEAD. */
  readonly branch?: string;
  readonly integration?: string;
}

export interface DemoGitDeps {
  /** `undefined`: no Specification with this id, or its checkout is unavailable. */
  readonly checkoutOf: (specId: string) => Promise<DemoCheckout | undefined>;
  /** The active Specifications. */
  readonly specIds: () => Promise<readonly string[]>;
  /** Its integration branch and all its checkouts. */
  readonly project: () => Promise<DemoProject>;
  readonly now?: () => number;
}

/** The Git reads the demo can answer from memory: no repository, no network, no sign-in. */
export function createDemoGit({ checkoutOf, specIds, project, now = Date.now }: DemoGitDeps): {
  readonly checkout: CheckoutGitSource;
  readonly changeRequests: ChangeRequestSource;
  readonly remote: RemoteReads;
  readonly project: ProjectRepositoryReads;
} {
  const unavailable = () =>
    Promise.reject(new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The demo has no Git repository.'));

  /** As in a project: the integration branch belongs to no Specification. */
  const ownBranch = ({ branch, integration }: DemoCheckout) => ({
    ...(branch !== undefined && branch !== integration ? { branch } : {}),
    ...(integration !== undefined ? { integration } : {}),
  });

  const noCheckout = () =>
    new BranchUpdateError(
      'BRANCH_UPDATE_UNAVAILABLE',
      'This Specification has no available checkout.',
    );

  /** Without an integration branch there is none to compare with, so it has no commits of its own. */
  async function branchOf(specId: string) {
    const { branch, integration } = (await checkoutOf(specId)) ?? {};

    return branch === undefined ? unavailable() : demoBranch(branch, integration ?? branch);
  }

  /** As if SpecFlow had fetched a while before the Runtime started. */
  let fetchedAt = now() - 12 * 60_000;
  const remote = () => ({
    remote: { name: 'origin', host: 'github.com' },
    fetch: { at: new Date(fetchedAt).toISOString() },
  });

  const host: ChangeRequestHost = {
    status: 'ready',
    provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
    capabilities: { changeRequests: true, boundMerge: true, mergedHeads: true },
    repository: { host: 'github.com', path: 'demo/demo' },
    ofBranch: (branch) =>
      answered((all) => ({
        fork: false,
        changes: all.map(({ change }) => change).filter((one) => one.branch === branch),
      })),
    lastOfBranch: () => undefined,
    details: (number, branch) =>
      answered((all) =>
        all.find(({ change }) => change.number === number && change.branch === branch),
      ),
    squashMessage: (number, branch) =>
      answered((all) => {
        const found = all.find(
          ({ change }) => change.number === number && change.branch === branch,
        );

        return (
          found && {
            headCommit: found.change.headCommit,
            commitTitle: `${found.change.title} (${found.change.reference})`,
            commitBody:
              '## Summary\n\nWhat the plan asks for, with its tests.\n\nCloses #12\n\nCo-authored-by: Ann <ann@example.com>',
          }
        );
      }),
    current: (branches) =>
      answered(
        (all) =>
          new Map(
            branches.flatMap((branch) => {
              const current = currentChangeRequest(
                all.map(({ change }) => change).filter((one) => one.branch === branch),
              );

              return current ? [[branch, current] as const] : [];
            }),
          ),
      ),
    project: (integration) =>
      answered((all, at) =>
        demoHostedProject(
          integration,
          all
            .filter(({ change }) => change.state === 'open')
            .map(({ change: { number, reference, title, url, draft, base, ...change } }) => ({
              ...{ number, reference, title, url, draft, base },
              branch: change.branch,
              fork: false,
              headCommit: change.headCommit,
              author: 'ann',
              openedAt: change.openedAt,
              ...(change.ci ? { ci: change.ci } : {}),
              // As in `demoPullRequests`: the demo's host requires its checks and nothing else.
              merge: change.ci?.result === 'passed' ? ('allowed' as const) : ('refused' as const),
            })),
          at,
        ),
      ),
    async merged(branches) {
      const { integration = 'main' } = await project();
      const others = demoMerged(integration);

      return answered(
        (all) =>
          new Map(
            branches.map((branch) => [
              branch,
              others.get(branch) ??
                all.flatMap(({ change }) =>
                  change.state === 'merged' && change.branch === branch ? [change] : [],
                ),
            ]),
          ),
      );
    },
    template: () => Promise.resolve({}),
    // Without an Engine the routes that write answer 503 before they come here.
    create: unavailable,
    markReady: unavailable,
    merge: unavailable,
    mergeResult: unavailable,
    close: unavailable,
    expire: () => undefined,
  };

  function answered<T>(pick: (all: ReturnType<typeof demoPullRequests>, at: number) => T) {
    const at = now();
    const value = pick(demoPullRequests(at), at);

    return Promise.resolve({
      readAt: new Date(at).toISOString(),
      ...(value !== undefined ? { value } : {}),
    });
  }

  return {
    checkout: {
      async state(specId) {
        const { branch, integration } = (await checkoutOf(specId)) ?? {};
        if (branch === undefined) {
          return unavailable();
        }

        const { head, uncommitted } = await branchOf(specId);
        const wait = uncommitted.length > 0 ? ('uncommitted-files' as const) : undefined;

        return {
          git: 'on',
          branch,
          head,
          ...(integration !== undefined ? { base: integration } : {}),
          revision: 'demo',
          files: uncommitted.map(({ file: { path, status } }) => ({
            path,
            status,
            kind: 'outside',
          })),
          attempts: [],
          waits: wait ? { runWithAgent: wait, close: wait } : {},
        };
      },
      specifications: (specId) => Promise.resolve([specId]),
      commit: unavailable,
      ...createDemoChanges(branchOf, now),
    },
    changeRequests: {
      host: () => Promise.resolve(host),
      async branchOf(specId) {
        const checkout = await checkoutOf(specId);
        if (checkout === undefined) {
          throw noCheckout();
        }

        return ownBranch(checkout);
      },
      closedBranchOf: () => Promise.resolve(undefined),
      isBeingClosed: () => Promise.resolve(false),
      behind: () => Promise.resolve(undefined),
      // An open one is of the branch as it is; the demo has no commits of a merged one.
      ranges: (_specId, changes) =>
        Promise.resolve(
          changes.map(({ baseCommit: base, headCommit: head }) =>
            base === '' ? undefined : { base, head },
          ),
        ),
      // A new one starts with a push, and the demo has no repository to push from.
      creatable: () => Promise.resolve(undefined),
      draft: () => Promise.resolve(undefined),
      push: unavailable,
      publish: unavailable,
      fetch: unavailable,
      fetchHeads: () => Promise.resolve(),
      async branches(visible) {
        const own = await Promise.all(
          (await specIds()).filter(visible).map(async (specId) => {
            const checkout = await checkoutOf(specId);

            return [specId, checkout ? ownBranch(checkout) : {}] as const;
          }),
        );

        return new Map(
          own.flatMap(([specId, { branch, ...rest }]) =>
            branch === undefined ? [] : [[specId, { branch, ...rest }] as const],
          ),
        );
      },
    },
    remote: {
      async state(specId) {
        const checkout = await checkoutOf(specId);
        if (checkout === undefined) {
          throw noCheckout();
        }

        const { branch: name, integration } = checkout;
        const head = name === undefined ? undefined : (await branchOf(specId)).head;

        return {
          ...remote(),
          ...(integration !== undefined
            ? {
                integration: {
                  branch: integration,
                  ref: `origin/${integration}`,
                  local: { ahead: 0, behind: 0 },
                },
              }
            : {}),
          // Everything is pushed: the demo has no repository to push from.
          ...(name !== undefined && head !== undefined
            ? {
                branch: {
                  name,
                  head,
                  state: 'in-sync',
                  remoteHead: head,
                  ahead: 0,
                  outgoing: { code: 0, records: 0 },
                  missing: { code: 0, records: 0 },
                  incoming: { total: 0 },
                },
              }
            : {}),
          blockers: [],
        };
      },
      fetch: () => {
        fetchedAt = now();

        return Promise.resolve(remote());
      },
    },
    project: createDemoProjectReads({ project, remote, now }),
  };
}
