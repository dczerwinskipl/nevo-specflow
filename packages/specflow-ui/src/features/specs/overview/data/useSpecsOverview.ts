import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { asApiError } from '../../../../api';
import { unreadableCauseOf } from '../../../../shared/unreadable/unreadable';

import { isClosingStopped } from '../../../git';
import { closingRefresh, isClosingUnderWay, isRemovedLater } from '../../read-model';
import type { SpecsCollection, SpecsOverview, SpecsOverviewState } from '../model';
import { specsOverviewOperation, type SpecsOverviewApi } from './api';
import { specsOverviewQueryOptions } from './queries';

/**
 * The list is read again while it shows a closing that goes on by itself. One that waits for a person can
 * do so for days, and is read on a return to the page, as is one whose worktree SpecFlow removes later.
 */
function refreshOf(data: SpecsOverview | undefined) {
  const closings = (data?.items ?? []).flatMap(({ closing }) => closing ?? []);
  const underWay = closings.filter(isClosingUnderWay);
  const goesOn = underWay.some((closing) => !isClosingStopped(closing, Date.now()));

  return {
    interval: closingRefresh(goesOn).interval,
    onReturn: closingRefresh(underWay.length > 0 || closings.some(isRemovedLater)).onReturn,
  };
}

export function useSpecsOverview(api: SpecsOverviewApi, collection: SpecsCollection) {
  const query = useQuery({
    ...specsOverviewQueryOptions(api, collection),
    refetchInterval: ({ state }) => refreshOf(state.data).interval,
    refetchOnWindowFocus: ({ state }) => refreshOf(state.data).onReturn,
  });
  // Reads by time and on a return to the page are silent.
  const [asked, setAsked] = useState(false);
  const failure = asApiError(query.error, { operation: specsOverviewOperation, method: 'GET' });
  // The whole Specs area is denied or unknown to this session: nothing cached may stay on screen.
  const denied =
    failure?.kind === 'forbidden' || failure?.kind === 'unauthenticated' || failure?.status === 404;

  const state: SpecsOverviewState = {
    collection,
    projection:
      query.data?.collection === collection && !(query.isError && denied) ? query.data : undefined,
    loading: query.isLoading && !query.data,
    paused: query.isPending && query.fetchStatus === 'paused',
    refreshing: asked && query.isRefetching,
    error: query.isError,
    ...(query.isError ? { errorCause: unreadableCauseOf(query.error) } : {}),
    accessDenied: failure?.kind === 'forbidden',
  };

  return {
    state,
    refresh: () => {
      setAsked(true);
      void query.refetch().finally(() => setAsked(false));
    },
  };
}
