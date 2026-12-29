import { setTimeout as delay } from 'node:timers/promises';

import { forgetGitAnswers, type MergedChange, type MergedFacts } from '@nevo/specflow-engine';

import type { HostedBranch } from './reads';
import type { ChangeRequestSource } from './source';

/**
 * The merged change requests of a Specification's branch, for a Git read or operation (ADR 0048).
 * Neither rejects: without a host there are none, and Git is all that is known.
 * What is wrong with the checkout is for the operation itself to say.
 */
export interface MergedChanges {
  /**
   * Waits a moment for the host; one that is slow or fails leaves what it said last. `fresh`: asked
   * now, for an operation that decides by it. The commits they brought are fetched when they are not
   * here. `unknown`: it never answered about the branch.
   */
  readonly read: (specId: string, options?: { readonly fresh?: boolean }) => Promise<MergedFacts>;
  /**
   * What the host said last, at once, and read anew behind it: for what is only shown. Before the
   * first answer about the branch, and after something changed at the host, it waits as {@link read}
   * does. None when that is `unknown`.
   */
  readonly last: (specId: string) => Promise<readonly MergedChange[]>;
}

/** Git does not wait longer for the host. */
const WAIT_MS = 3_000;

/** Of what was read last, also when the newest read failed: a merge stays merged. */
export const mergedOf = (read: HostedBranch | undefined): readonly MergedChange[] =>
  (read?.changes ?? []).flatMap(({ state, reference, headCommit, headRef, mergeCommit, base }) =>
    state === 'merged' && mergeCommit !== undefined
      ? [
          {
            reference,
            headCommit,
            ...(headRef !== undefined ? { headRef } : {}),
            mergeCommit,
            base,
          },
        ]
      : [],
  );

const factsOf = (read: HostedBranch | undefined): MergedFacts =>
  read === undefined ? 'unknown' : mergedOf(read);

export function createMergedChanges(source: ChangeRequestSource, waitMs = WAIT_MS): MergedChanges {
  async function branchAtHost(specId: string) {
    const [host, { branch }] = await Promise.all([source.host(), source.branchOf(specId)]);

    return host.status === 'ready' && branch !== undefined ? { host, branch } : undefined;
  }

  async function read(
    specId: string,
    use: 'last' | { readonly fresh?: boolean },
  ): Promise<MergedFacts> {
    try {
      const found = await branchAtHost(specId);
      if (found === undefined) {
        return [];
      }

      const { host, branch } = found;
      const known = host.lastOfBranch(branch);
      const reading = host
        .ofBranch(branch, use === 'last' ? {} : use)
        .catch(() => host.lastOfBranch(branch));
      if (use === 'last' && known !== undefined && known.expired !== true) {
        return factsOf(known.value);
      }

      const slow = async () => {
        await delay(waitMs, undefined, { ref: false });
        // As after an answer: the branch can have been switched meanwhile.
        forgetGitAnswers();

        return known;
      };

      const facts = factsOf((await Promise.race([reading, slow()]))?.value);
      if (use !== 'last' && facts !== 'unknown') {
        // Without them the operation itself says that the merged work is not known.
        await source.fetchHeads(specId, facts).catch(() => undefined);
      }

      return facts;
    } catch {
      return [];
    }
  }

  return {
    read: (specId, options = {}) => read(specId, options),
    last: async (specId) => {
      const facts = await read(specId, 'last');

      return facts === 'unknown' ? [] : facts;
    },
  };
}
