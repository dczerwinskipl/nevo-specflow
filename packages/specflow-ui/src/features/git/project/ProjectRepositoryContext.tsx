import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useProjectRepository, type ProjectRepositoryState } from './useProjectRepository';

export type ProjectScreen = 'repository' | 'branches' | 'branch';

/** What the screens of the Repository leave for the way back to them, while one of them is open. */
export interface ProjectVisits {
  /** Which screen each entry of the history shows, by its index. */
  readonly screens: Map<number, ProjectScreen>;
  /** What was searched for among all branches, by the key of the entry: another visit begins anew. */
  readonly searches: Map<string, string>;
}

interface ProjectRepositoryScreens {
  readonly state: ProjectRepositoryState;
  readonly visits: ProjectVisits;
}

const ProjectRepositoryContext = createContext<ProjectRepositoryScreens | null>(null);

/** Mounted over all screens of the Repository: going from one to another reads nothing. */
export function ProjectRepositoryProvider({ children }: { readonly children: ReactNode }) {
  const state = useProjectRepository();
  const [visits] = useState<ProjectVisits>(() => ({ screens: new Map(), searches: new Map() }));
  const value = useMemo(() => ({ state, visits }), [state, visits]);

  return <ProjectRepositoryContext value={value}>{children}</ProjectRepositoryContext>;
}

export function useProjectRepositoryScreens(): ProjectRepositoryScreens {
  const screens = useContext(ProjectRepositoryContext);
  if (!screens) {
    throw new Error('A screen of the Repository stands outside its layout route.');
  }

  return screens;
}
