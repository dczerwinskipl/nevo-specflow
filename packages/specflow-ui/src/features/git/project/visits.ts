import { useState } from 'react';
import {
  useRouter,
  useRouterState,
  type HistoryState,
  type ParsedLocation,
} from '@tanstack/react-router';
import { backByHistory } from '../../../app/navigation/backParent';

export type ProjectScreen = 'repository' | 'branches' | 'branch';

/**
 * The state of a link from the Repository or from the list of its branches to another screen of the
 * Repository, for the way back. The entry keeps it, also over a reload and a visit of another area.
 */
export function useReturnState(): (state: ParsedLocation['state']) => HistoryState {
  const to = useRouterState({
    select: ({ location }) =>
      location.pathname.startsWith('/repository/branches') ? 'branches' : 'repository',
  });

  return ({ __TSR_index: index }) => ({ specflowRepositoryReturn: { to, index } });
}

/**
 * The way back to where a screen was opened from: that visit returns as it was left. A screen opened
 * by its address has none, and goes to the Repository.
 */
export function useProjectVisit(): {
  readonly from: 'repository' | 'branches';
  readonly onBack: () => void;
} {
  const router = useRouter();
  const index = useRouterState({ select: ({ location }) => location.state.__TSR_index });
  const opened = useRouterState({
    select: ({ location }) => location.state.specflowRepositoryReturn,
  });
  // Of the first render: what a phone opens over the screen adds entries of its own.
  const [{ to: from, index: parentIndex }] = useState(
    () => opened ?? { to: 'repository' as const, index: undefined },
  );

  return {
    from,
    onBack: () => {
      if (backByHistory({ parentIndex, currentIndex: index })) {
        router.history.back();
      } else {
        void router.navigate({ to: from === 'branches' ? '/repository/branches' : '/repository' });
      }
    },
  };
}
