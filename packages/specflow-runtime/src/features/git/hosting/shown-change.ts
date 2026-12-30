import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import type { CommitRange } from '@nevo/specflow-engine';

import { headlineOf } from './merge-rule';
import type { HostedChangeRequest } from './port';
import type { HostingRead } from './reads';

/**
 * What the caller gets of a change request, without what only SpecFlow uses. After a failed read what
 * was known of the merge is left out: an old "ready" must not offer one. `range`: what it brings, when
 * it can be read here.
 */
export function shownChange(
  {
    branch: _branch,
    baseCommit: _base,
    headRef: _headRef,
    mergeCommit: _mergeCommit,
    moreChecksMayCome: _moreChecksMayCome,
    needsNoChecks: _needsNoChecks,
    ...shown
  }: HostedChangeRequest,
  { failure }: HostingRead<unknown>,
  range?: CommitRange,
): ChangeRequest {
  const change = { ...shown, ...(range ? { range } : {}) };
  if (failure === undefined) {
    return change;
  }

  const { merge: _merge, headline: _headline, ...rest } = change;
  const headline = headlineOf(rest);

  return { ...rest, ...(headline ? { headline } : {}) };
}
