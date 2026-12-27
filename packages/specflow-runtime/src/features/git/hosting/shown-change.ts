import type { ChangeRequest } from '@nevo/specflow-contracts/specs';

import { headlineOf } from './merge-rule';
import type { HostedChangeRequest } from './port';
import type { HostingRead } from './reads';

/**
 * What the caller gets of a change request, without what only SpecFlow uses. After a failed read what
 * was known of the merge is left out: an old "ready" must not offer one.
 */
export function shownChange(
  {
    branch: _branch,
    headCommit: _head,
    baseCommit: _base,
    headRef: _headRef,
    mergeCommit: _mergeCommit,
    ...change
  }: HostedChangeRequest,
  { failure }: HostingRead<unknown>,
): ChangeRequest {
  if (failure === undefined) {
    return change;
  }

  const { merge: _merge, headline: _headline, ...rest } = change;
  const headline = headlineOf(rest);

  return { ...rest, ...(headline ? { headline } : {}) };
}
