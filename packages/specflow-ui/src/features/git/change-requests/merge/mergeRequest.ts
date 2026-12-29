import type {
  ChangeRequest,
  MergeChangeRequestRequest,
  MergeMethod,
  MergeState,
  SquashMessage,
} from '@nevo/specflow-contracts/specs';

/** Whether the host would merge it now, so that the user can confirm it. */
export const isOffered = ({ state, merge }: ChangeRequest): boolean =>
  state === 'open' && (merge?.state === 'ready' || merge?.state === 'allowed-without-ci');

/** What a squash commit says, as it was read and shown. */
export type SquashText = NonNullable<Extract<SquashMessage, { status: 'available' }>['message']>;

/** The merge as the dialog showed it: the Runtime refuses it when anything of it changed. */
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

  return (
    text && {
      ...decided,
      via,
      method,
      commitTitle: text.commitTitle,
      commitBody: text.commitBody,
    }
  );
}
