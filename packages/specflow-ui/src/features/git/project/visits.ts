import { useEffect, useState } from 'react';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { backByHistory } from '../../../app/navigation/backParent';
import { useProjectRepositoryScreens, type ProjectScreen } from './ProjectRepositoryContext';

/**
 * Notes the visit of a screen, and gives the way back to where it was opened from: that visit returns
 * as it was left. A screen opened by its address has none, and goes to the Repository.
 */
export function useProjectVisit(screen: ProjectScreen): {
  readonly from: 'repository' | 'branches';
  readonly onBack: () => void;
} {
  const { visits } = useProjectRepositoryScreens();
  const router = useRouter();
  const index = useRouterState({ select: ({ location }) => location.state.__TSR_index });
  // Of the first render: what a phone opens over the screen adds entries of its own.
  const [{ from, opened }] = useState(() => {
    const before = visits.screens.get(index - 1);

    return {
      from: before === 'branches' ? before : ('repository' as const),
      opened: before === undefined || before === 'branch' ? undefined : index - 1,
    };
  });
  useEffect(() => {
    visits.screens.set(index, screen);
  }, [visits, index, screen]);

  return {
    from,
    onBack: () => {
      if (backByHistory({ parentIndex: opened, currentIndex: index })) {
        router.history.back();
      } else {
        void router.navigate({ to: from === 'branches' ? '/repository/branches' : '/repository' });
      }
    },
  };
}

/** The text of the search, kept for a Back to this visit. */
export function useKeptSearch() {
  const { searches } = useProjectRepositoryScreens().visits;
  const key = useRouterState({ select: ({ location }) => location.state.__TSR_key ?? '' });
  const [query, setQuery] = useState(() => searches.get(key) ?? '');

  return [
    query,
    (next: string) => {
      searches.set(key, next);
      setQuery(next);
    },
  ] as const;
}
