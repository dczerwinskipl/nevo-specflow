import { createContext, useContext, type ReactNode } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useProjectRepository, type ProjectRepositoryState } from './useProjectRepository';

const ProjectRepositoryContext = createContext<ProjectRepositoryState | null>(null);

/** Mounted over all screens of the Repository: going from one to another reads nothing. */
export function ProjectRepositoryProvider({ children }: { readonly children: ReactNode }) {
  const isAtBranch = useRouterState({
    select: ({ location }) => /^\/repository\/branches\/./.test(location.pathname),
  });
  const state = useProjectRepository({ isAtBranch });

  return <ProjectRepositoryContext value={state}>{children}</ProjectRepositoryContext>;
}

export function useProjectRepositoryState(): ProjectRepositoryState {
  const state = useContext(ProjectRepositoryContext);
  if (!state) {
    throw new Error('A screen of the Repository stands outside its layout route.');
  }

  return state;
}
