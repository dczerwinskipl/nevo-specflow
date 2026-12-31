import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';
import { useProjectRepository, type ProjectRepositoryState } from './useProjectRepository';

interface ProjectRepositoryScreens {
  readonly state: ProjectRepositoryState;
  /** The history index of the last visit of the Repository page, for the way back to it. */
  readonly repositoryVisit: { current: number | undefined };
}

const ProjectRepositoryContext = createContext<ProjectRepositoryScreens | null>(null);

/** Mounted over all screens of the Repository: going from one to another reads nothing. */
export function ProjectRepositoryProvider({ children }: { readonly children: ReactNode }) {
  const state = useProjectRepository();
  const repositoryVisit = useRef<number>(undefined);
  const value = useMemo(() => ({ state, repositoryVisit }), [state]);

  return <ProjectRepositoryContext value={value}>{children}</ProjectRepositoryContext>;
}

export function useProjectRepositoryScreens(): ProjectRepositoryScreens {
  const screens = useContext(ProjectRepositoryContext);
  if (!screens) {
    throw new Error('A screen of the Repository stands outside its layout route.');
  }

  return screens;
}
