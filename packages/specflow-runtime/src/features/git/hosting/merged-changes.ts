import { setTimeout as delay } from 'node:timers/promises';

import { forgetGitAnswers, type MergedChange, type MergedFacts } from '@nevo/specflow-engine';

import type { HostedBranch } from './reads';
import type { BranchesOnHost } from './source';

/**
 * The merged change requests of a branch, for a Git read or operation (ADR 0048): a Specification's, or
 * with another `Ref` one by its name.
 * Neither rejects: without a host there are none, and Git is all that is known. A `strict` read says
 * instead that it does not know. What is wrong with the checkout is for the operation itself to say.
 */
export interface MergedChanges<Ref = string> {
  /**
   * Waits a moment for the host; one that is slow or fails leaves what it said last. `fresh`: asked
   * now, for an operation that decides by it. The commits they brought are fetched when they are not
   * here. `unknown`: it never answered about the branch.
   */
  readonly read: (ref: Ref, options?: MergedChangesOptions) => Promise<MergedFacts>;
  /**
   * What the host said last, at once, and read anew behind it: for what is only shown. Before the
   * first answer about the branch, and after something changed at the host, it waits as {@link read}
   * does. None when that is `unknown`.
   */
  readonly last: (ref: Ref) => Promise<readonly MergedChange[]>;
  /** The open one of the branch into its integration branch, read as {@link last} does. */
  readonly stillOpen: (
    ref: Ref,
  ) => Promise<{ readonly number: number; readonly url: string } | undefined>;
}

export interface MergedChangesOptions {
  readonly fresh?: boolean;
  /**
   * `unknown` also when the project has a remote whose host SpecFlow does not read, and when the read
   * fails: for an answer that would be wrong if something was merged there. Otherwise there are none.
   */
  readonly strict?: boolean;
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

export function createMergedChanges<Ref = string>(
  source: BranchesOnHost<Ref>,
  waitMs = WAIT_MS,
): MergedChanges<Ref> {
  async function read(ref: Ref, use: 'last' | MergedChangesOptions): Promise<MergedFacts> {
    const unread = use !== 'last' && use.strict === true ? 'unknown' : [];
    try {
      const [host, { branch }] = await Promise.all([source.host(), source.branchOf(ref)]);
      if (host.status !== 'ready' || branch === undefined) {
        // Without a remote nobody merges a change request.
        return host.status === 'no-remote' ? [] : unread;
      }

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
        await source.fetchHeads(ref, facts).catch(() => undefined);
      }

      return facts;
    } catch {
      return unread;
    }
  }

  return {
    read: (ref, options = {}) => read(ref, options),
    last: async (ref) => {
      const facts = await read(ref, 'last');

      return facts === 'unknown' ? [] : facts;
    },
    async stillOpen(ref) {
      await read(ref, 'last');
      try {
        const [host, { branch, integration }] = await Promise.all([
          source.host(),
          source.branchOf(ref),
        ]);
        if (host.status !== 'ready' || branch === undefined) {
          return undefined;
        }

        const open = host
          .lastOfBranch(branch)
          ?.value?.changes.find(({ state, base }) => state === 'open' && base === integration);

        return open && { number: open.number, url: open.url };
      } catch {
        return undefined;
      }
    },
  };
}
