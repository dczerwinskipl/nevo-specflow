import type {
  CloseChangeRequestRequest,
  CloseChangeRequestResult,
} from '@nevo/specflow-contracts/specs';

import { mergedOf } from '../merged-changes';
import type { HostedChangeRequest } from '../port';
import type { NamedBranch, NamedBranchWrites } from '../source';
import { readyHost } from './actions';
import { whileMerging } from './merge';

/**
 * Closes an open change request without a merge when the integration branch has all of its work. Whatever
 * a page showed decides nothing: the host and the remote are read now, the work is compared under the
 * control lock, and the change request is read once more right before it is closed. The lock is not held
 * while the host is asked. No branch is deleted. `undefined`: the branch has none with this number.
 */
export async function closeIntegratedChange(
  current: NamedBranchWrites,
  ref: NamedBranch,
  number: number,
  { headCommit }: CloseChangeRequestRequest,
): Promise<CloseChangeRequestResult | undefined> {
  const host = await readyHost(current);
  const { branch = ref.branch } = await current.branchOf(ref);

  /** The open one the user saw, or the answer when there is nothing to close. */
  async function look(): Promise<
    | { readonly change: HostedChangeRequest }
    | { readonly answer: CloseChangeRequestResult | undefined }
  > {
    const { failure, value } = await host.details(number, branch, { fresh: true });
    if (failure !== undefined) {
      return { answer: { result: 'not-closed', reason: 'host-failure', failure } };
    }

    if (value === undefined) {
      return { answer: undefined };
    }

    const { change } = value;
    if (change.state !== 'open') {
      return { answer: { result: change.state } };
    }

    return change.headCommit === headCommit
      ? { change }
      : { answer: { result: 'not-closed', reason: 'new-commits' } };
  }

  async function close(): Promise<CloseChangeRequestResult | undefined> {
    const seen = await look();
    if ('answer' in seen) {
      return seen.answer;
    }

    if ((await current.fetch()) !== undefined) {
      return { result: 'not-closed', reason: 'not-fetched' };
    }

    const { failure, value } = await host.ofBranch(branch, { fresh: true });
    if (failure !== undefined) {
      return { result: 'not-closed', reason: 'host-failure', failure };
    }

    const merged = mergedOf(value);
    await current.fetchHeads(ref, merged);

    const work = await current.whileNoSpecificationHere(ref, () =>
      current.proposedWork(ref, seen.change, merged),
    );
    if (work.state !== 'integrated') {
      const { reason } = work;

      return { result: 'not-closed', reason: reason === 'unknown' ? 'not-confirmed' : reason };
    }

    const now = await look();
    if ('answer' in now) {
      return now.answer;
    }

    if (now.change.base !== seen.change.base) {
      return { result: 'not-closed', reason: 'other-base' };
    }

    const sent = await host.close(number, headCommit);
    if (!sent.ok) {
      return { result: 'not-closed', reason: 'host-failure', failure: sent.failure };
    }

    switch (sent.value?.outcome) {
      case undefined:
        return undefined;
      case 'refused':
        return { result: 'not-closed', reason: 'refused' };
      case 'unknown':
        return { result: 'unknown' };
      case 'done':
        return sent.value.value === 'other-commit'
          ? { result: 'not-closed', reason: 'new-commits' }
          : { result: sent.value.value };
    }
  }

  try {
    // A merge that runs would still happen after the host said that it is closed.
    return await whileMerging(host.repository, number, close);
  } finally {
    host.expire();
  }
}
