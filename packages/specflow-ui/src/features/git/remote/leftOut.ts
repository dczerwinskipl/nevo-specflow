import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import type { BranchCommit } from '../branch-update/api';
import type { RemoteState } from './remoteView';

/** The commits that are here and not in a pull request of the branch, as of the last fetch. */
export interface LeftOut {
  /** Both kinds together. */
  readonly total: number;
  readonly code: number;
  /** Commits with nothing but the files of SpecFlow. */
  readonly records: number;
  /** The first of them, where the remote's state lists these; else empty. */
  readonly commits: readonly BranchCommit[];
}

/**
 * What a pull request leaves out, for every place that says it. An open one has what the branch of the
 * same name on the remote has, so a commit that only another branch of the remote has is left out as
 * well. The branch of one that ended can be gone: it leaves out what the remote has nowhere.
 */
export function leftOutOf(
  branch: Pick<NonNullable<RemoteState['branch']>, 'missing' | 'outgoing'> | undefined,
  { state }: Pick<ChangeRequest, 'state'>,
): LeftOut {
  const { commits = [], ...outgoing } = branch?.outgoing ?? { code: 0, records: 0 };
  const { code, records } = (state === 'open' ? branch?.missing : undefined) ?? outgoing;
  const total = code + records;

  return {
    total,
    code,
    records,
    // Every outgoing commit is left out, so as many are the same ones.
    commits: total === outgoing.code + outgoing.records ? commits : [],
  };
}
