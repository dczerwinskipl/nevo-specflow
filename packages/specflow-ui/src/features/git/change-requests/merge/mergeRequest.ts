import type {
  ChangeRequest,
  MergeChangeRequestRequest,
  MergeMethod,
  MergeState,
} from '@nevo/specflow-contracts/specs';
import type { SquashText } from '../../read-model';

/** Whether the host would merge it now, so that the user can confirm it. */
export const isOffered = ({ state, merge }: Pick<ChangeRequest, 'state' | 'merge'>): boolean =>
  state === 'open' && (merge?.state === 'ready' || merge?.state === 'allowed-without-ci');

/**
 * The merge as the dialog showed it: the Runtime refuses it when anything of it changed. A squash has
 * none without a `text` of the very commits it merges: a newer one can have another author.
 */
export function mergeRequestOf(
  { state, ci, headCommit, base, via }: MergeState,
  method: MergeMethod | undefined,
  text: SquashText | undefined,
): MergeChangeRequestRequest | undefined {
  const decided = {
    headCommit,
    base,
    ...(state === 'allowed-without-ci' ? { withoutCi: ci ?? ('unknown' as const) } : {}),
  };
  if (via === 'queue') {
    return { ...decided, via };
  }

  if (method !== 'squash') {
    return method && { ...decided, via, method };
  }

  return text?.headCommit === headCommit
    ? { ...decided, via, method, commitTitle: text.commitTitle, commitBody: text.commitBody }
    : undefined;
}
