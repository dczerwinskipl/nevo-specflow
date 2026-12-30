import { currentChangeRequest } from '@nevo/specflow-contracts/specs';
import { BranchUpdateError, DocumentError } from '@nevo/specflow-engine';

import type { ChangeRequestHost, ChangeRequestSource } from '../hosting/source';
import type { CheckoutGitSource } from '../source';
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
  readonly now?: () => number;
}

/** The Git reads the demo can answer from memory: no repository, no network, no sign-in. */
export function createDemoGit({ checkoutOf, specIds, now = Date.now }: DemoGitDeps): {
  readonly checkout: CheckoutGitSource;
  readonly changeRequests: ChangeRequestSource;
} {
  const unavailable = () =>
    Promise.reject(new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The demo has no Git repository.'));

  /** As in a project: the integration branch belongs to no Specification. */
  const ownBranch = ({ branch, integration }: DemoCheckout) => ({
    ...(branch !== undefined && branch !== integration ? { branch } : {}),
    ...(integration !== undefined ? { integration } : {}),
  });

  const host: ChangeRequestHost = {
    status: 'ready',
    provider: { id: 'github', name: 'GitHub', term: 'pull-request' },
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
    template: () => Promise.resolve({}),
    // Without an Engine the routes that write answer 503 before they come here.
    create: unavailable,
    markReady: unavailable,
    merge: unavailable,
    mergeResult: unavailable,
    expire: () => undefined,
  };

  function answered<T>(pick: (all: ReturnType<typeof demoPullRequests>) => T) {
    const at = now();
    const value = pick(demoPullRequests(at));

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

        return {
          git: 'on',
          branch,
          ...(integration !== undefined ? { base: integration } : {}),
          revision: 'demo',
          files: [],
          attempts: [],
          waits: {},
        };
      },
      specifications: (specId) => Promise.resolve([specId]),
      commit: unavailable,
      commitChanges: unavailable,
      commitPatches: unavailable,
      rangeChanges: unavailable,
      rangePatches: unavailable,
      worktreeChanges: unavailable,
      worktreePatches: unavailable,
    },
    changeRequests: {
      host: () => Promise.resolve(host),
      async branchOf(specId) {
        const checkout = await checkoutOf(specId);
        if (checkout === undefined) {
          throw new BranchUpdateError(
            'BRANCH_UPDATE_UNAVAILABLE',
            'This Specification has no available checkout.',
          );
        }

        return ownBranch(checkout);
      },
      behind: () => Promise.resolve(undefined),
      ranges: () => Promise.resolve([]),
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
  };
}
