import type {
  ChangeRequest,
  MergeChangeRequestRequest,
  MergeMethod,
  MergeState,
} from '@nevo/specflow-contracts/specs';

/** Whether the host would merge it now, so that the user can confirm it. */
export const isOffered = ({ state, merge }: ChangeRequest): boolean =>
  state === 'open' && (merge?.state === 'ready' || merge?.state === 'allowed-without-ci');

/** The merge as the dialog showed it: the Runtime refuses it when anything of it changed. */
export function mergeRequestOf(
  { state, ci, headCommit, base, via, methods }: MergeState,
  method: MergeMethod | undefined,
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

  const { commitTitle, commitBody } = methods.find((one) => one.method === method) ?? {};

  // Without the whole text the commit would not be the one the user saw.
  return commitTitle !== undefined && commitBody !== undefined
    ? { ...decided, via, method, commitTitle, commitBody }
    : undefined;
}
