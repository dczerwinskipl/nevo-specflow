import { createHash } from 'node:crypto';

import { BranchUpdateError } from '@nevo/specflow-engine';

import type { BranchReads } from '../branch-update/reads';
import type { DemoSpecCheckout } from './checkout';

const HOUR = 60 * 60_000;

/** Subjects and ages in hours, newest first. */
const COMMITS: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  'feature/platform': [
    ['feat: admit queued Tasks again after a restart', 1],
    ['test: cover the order of the queue', 4],
    ['refactor: read the queue in one place', 26],
  ],
  'feature/payments': [
    ['feat: hand over the evidence of a review', 1],
    ['docs: describe what a review leaves behind', 20],
  ],
  'feature/localization': [['docs: add Localization and account preferences', 3]],
  'spec/architecture': [
    ['feat: one package for every platform', 2],
    ['build: bundle the Runtime with its UI', 27],
    ['docs: choose how the package is installed', 50],
  ],
};

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
/** Looks like the id of a commit; there is none. */
const commitId = (text: string) => digest(text).slice(0, 40);

/**
 * The branches of the demo as Git would show them: their own commits, and up to date with the
 * integration branch, so there is nothing to update.
 */
export function createDemoBranchReads(
  checkoutOf: (specId: string) => DemoSpecCheckout | undefined,
  now: () => number = Date.now,
): BranchReads {
  function branchOf(specId: string) {
    const checkout = checkoutOf(specId);
    const integration = checkout?.registered.integrationBranch;
    if (checkout?.branch === undefined || integration === undefined) {
      throw new BranchUpdateError(
        'BRANCH_UPDATE_UNAVAILABLE',
        'This Specification has no available checkout.',
      );
    }

    const { branch, registered } = checkout;
    const base = commitId(integration.branch);
    const at = now();
    const own = branch === integration.branch ? [] : (COMMITS[branch] ?? []);
    const commits = own.map(([subject, age], index) => {
      const sha = commitId(`${branch} ${subject}`);
      const parent = own[index + 1];

      return {
        sha,
        shortSha: sha.slice(0, 7),
        subject,
        author: { name: 'Demo', email: 'demo@example.com' },
        authoredAt: new Date(at - age * HOUR).toISOString(),
        parents: [parent ? commitId(`${branch} ${parent[0]}`) : base],
        merge: false,
      };
    });

    return {
      kind: registered.kind,
      branch,
      head: commits[0]?.sha ?? base,
      integration: { ...integration, commit: base },
      commits,
    };
  }

  return {
    async status(specId) {
      await Promise.resolve();
      const { kind, branch, head, integration, commits } = branchOf(specId);

      return {
        kind: 'preview',
        preview: {
          specId,
          workspaceId: 'demo',
          checkout: kind,
          branch,
          head,
          integration,
          // Without a merge base there are no changes to open: the demo has no files behind them.
          relation: {
            ahead: commits.length,
            behind: 0,
            upToDate: true,
            bothSides: { count: 0, paths: [] },
          },
          blockers: [],
          consequences: [],
          fingerprint: digest(head),
        },
      };
    },
    async comparison(specId) {
      await Promise.resolve();
      const { head, integration, commits } = branchOf(specId);
      const base = integration.commit;
      // A file for each commit: the demo has none behind them.
      const paths = commits.map(({ shortSha }) => `src/${shortSha}.ts`).sort();
      const total = commits.length;

      return {
        head,
        tip: base,
        conflicts: { state: 'none' },
        commits: { total, merged: [], rest: total },
        integration:
          total === 0 ? { state: 'integrated' } : { state: 'changes', base, paths, total },
      };
    },
    // No conflict is predicted, so there is none to show.
    conflictPatches: (_specId, _merged, { head, tip, paths }) =>
      Promise.resolve({
        head,
        tip,
        files: paths.map((path) => ({ path, state: 'missing' as const })),
      }),
    // The demo updates no branch.
    progress: ({ operationId }) => Promise.resolve({ operationId, running: false }),
    async commits({ specId, range }) {
      await Promise.resolve();
      const { head, integration, commits } = branchOf(specId);
      const listed = range === 'branch' ? commits : [];

      return {
        range,
        integration: { branch: integration.branch, commit: integration.commit },
        head,
        total: listed.length,
        commits: listed,
      };
    },
  };
}
