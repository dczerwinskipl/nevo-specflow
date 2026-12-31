import {
  readContainment,
  readProjectBranchHeads,
  readProjectRepository,
  type Containment,
  type ContainmentQuestion,
  type ProjectBranchHeads,
  type ProjectRepository,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/** What Git knows here of the whole project. Reads without network. */
export interface ProjectRepositoryReads {
  repository(): Promise<ProjectRepository>;
  heads(): Promise<ProjectBranchHeads>;
  /** All answers at once, in the order of the questions; `shared`: see `readContainment`. */
  contain(
    questions: readonly ContainmentQuestion[],
    shared: string | undefined,
  ): Promise<readonly Containment[]>;
}

export const engineProjectReads = (engine: SpecFlowEngine): ProjectRepositoryReads => ({
  repository: () => readProjectRepository(engine),
  heads: () => readProjectBranchHeads(engine),
  contain: (questions, shared) => readContainment(engine, questions, shared),
});
