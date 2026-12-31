import {
  previewCommitsMove,
  readContainment,
  readProjectBranchHeads,
  readProjectRepository,
  type CommitsMovePreview,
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
  /** What a move of the unpushed commits of the integration branch would do. */
  commitsMove(): Promise<CommitsMovePreview>;
  /** All answers at once, in the order of the questions; `shared`: see `readContainment`. */
  contain(
    questions: readonly ContainmentQuestion[],
    shared: string | undefined,
  ): Promise<readonly Containment[]>;
}

export const engineProjectReads = (engine: SpecFlowEngine): ProjectRepositoryReads => ({
  repository: () => readProjectRepository(engine),
  heads: () => readProjectBranchHeads(engine),
  commitsMove: () => previewCommitsMove(engine),
  contain: (questions, shared) => readContainment(engine, questions, shared),
});
