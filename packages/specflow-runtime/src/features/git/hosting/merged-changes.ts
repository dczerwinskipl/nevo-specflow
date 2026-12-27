import { setTimeout as delay } from 'node:timers/promises';

import type { MergedChange } from '@nevo/specflow-engine';

import type { HostedBranch } from './reads';
import type { ChangeRequestSource } from './source';

/** The merged change requests of a Specification's branch, for a Git read or operation (ADR 0048). */
export type MergedChanges = (specId: string) => Promise<readonly MergedChange[]>;

/** The Git state of a branch does not wait longer for the host. */
const WAIT_MS = 3_000;

/** Of what was read last, also when the newest read failed: a merge stays merged. */
export const mergedOf = (read: HostedBranch | undefined): readonly MergedChange[] =>
  (read?.changes ?? []).flatMap(({ state, reference, headCommit, mergeCommit, base }) =>
    state === 'merged' && mergeCommit !== undefined
      ? [{ reference, headCommit, mergeCommit, base }]
      : [],
  );

/**
 * Never rejects: without a host that answers in time there are none, and Git is all that is known.
 * What is wrong with the checkout is for the operation itself to say.
 */
export const createMergedChanges =
  (source: ChangeRequestSource, waitMs = WAIT_MS): MergedChanges =>
  async (specId) => {
    const read = async () => {
      const [host, { branch }] = await Promise.all([source.host(), source.branchOf(specId)]);

      return host.status === 'ready' && branch !== undefined
        ? mergedOf((await host.ofBranch(branch)).value)
        : [];
    };

    return Promise.race([read().catch(() => []), delay(waitMs, [], { ref: false })]);
  };
