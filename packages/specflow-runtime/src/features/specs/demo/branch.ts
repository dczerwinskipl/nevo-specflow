import { createHash } from 'node:crypto';

import { BranchUpdateError } from '@nevo/specflow-engine';

import type { BranchReads } from '../branch-update/reads';
import { demoBranch } from './branch-history';
import type { DemoSpecCheckout } from './checkout';

const HOUR = 60 * 60_000;

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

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
    const { base, head, commits: own } = demoBranch(branch, integration.branch);
    const at = now();
    const commits = own.map(({ sha, subject, age }, index) => ({
      sha,
      shortSha: sha.slice(0, 7),
      subject,
      author: { name: 'Ann', email: 'ann@example.com' },
      authoredAt: new Date(at - age * HOUR).toISOString(),
      parents: [own[index + 1]?.sha ?? base],
      merge: false,
    }));

    return {
      kind: registered.kind,
      branch,
      head,
      integration: { ...integration, commit: base },
      commits,
      paths: own.flatMap(({ changes }) => changes.map(({ file }) => file.path)).sort(),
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
          relation: {
            mergeBase: integration.commit,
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
      const { head, integration, commits, paths } = branchOf(specId);
      const base = integration.commit;

      return {
        head,
        tip: base,
        conflicts: { state: 'none' },
        commits: { total: commits.length, merged: [], rest: commits.length },
        integration:
          paths.length === 0
            ? { state: 'integrated' }
            : { state: 'changes', base, paths, total: paths.length },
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
