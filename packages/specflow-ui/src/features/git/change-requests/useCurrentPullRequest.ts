import {
  currentChangeRequest,
  type ChangeRequest,
  type HostingProvider,
  type SpecChangeRequests,
} from '@nevo/specflow-contracts/specs';
import { useChangeRequests, useKnownChangeRequest } from '../read-model';

export interface CurrentPullRequest {
  readonly provider: HostingProvider;
  readonly changeRequest: ChangeRequest;
  readonly integration: string | undefined;
  /** Absent while only the list of Specifications named it. */
  readonly can?: Extract<SpecChangeRequests, { status: 'available' }>['can'];
}

/** What stands in the way is left out of an answer that is old: these places have no room to say when it was true. */
export const withoutOldResult = (changeRequest: ChangeRequest, old: boolean): ChangeRequest => {
  const { ci: _ci, merge: _merge, headline: _headline, ...rest } = changeRequest;

  return old ? rest : changeRequest;
};

/**
 * The pull request the Specification's branch is about; `undefined` without one or without a usable
 * host, `reading` until the first answer. What the list of Specifications read stands in for it.
 */
export function useCurrentPullRequest(
  specId: string,
  options: { readonly enabled: boolean; readonly follow?: boolean },
): CurrentPullRequest | 'reading' | undefined {
  const { data, isError, isLoading } = useChangeRequests(specId, options);
  const known = useKnownChangeRequest(specId);
  if (!data) {
    return isLoading ? (known === undefined ? 'reading' : (known ?? undefined)) : undefined;
  }

  if (data.status === 'unavailable') {
    return undefined;
  }

  const { provider, changeRequests, integration, failure, can } = data;
  const changeRequest = currentChangeRequest(changeRequests);

  return (
    changeRequest && {
      provider,
      changeRequest: withoutOldResult(changeRequest, isError || failure !== undefined),
      integration,
      can,
    }
  );
}
