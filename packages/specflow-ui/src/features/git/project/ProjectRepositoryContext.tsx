import { createContext, useContext, type ReactNode } from 'react';
import { useProjectRepository, type ProjectRepositoryState } from './useProjectRepository';

const ProjectRepositoryContext = createContext<ProjectRepositoryState | null>(null);

/** Mounted over all screens of the Repository: going from one to another reads nothing. */
export function ProjectRepositoryProvider({ children }: { readonly children: ReactNode }) {
  return (
    <ProjectRepositoryContext value={useProjectRepository()}>{children}</ProjectRepositoryContext>
  );
}

export function useProjectRepositoryState(): ProjectRepositoryState {
  const state = useContext(ProjectRepositoryContext);
  if (!state) {
    throw new Error('A screen of the Repository stands outside its layout route.');
  }

  return state;
}
