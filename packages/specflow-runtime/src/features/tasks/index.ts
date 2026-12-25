export { createTasksFeature, type TasksFeatureDependencies } from './feature';
export type {
  TaskIdentity,
  TaskDefinitionFacts,
  ExecutionFacts,
  HistoryFacts,
  ResourceFacts,
  DefinitionSource,
  ExecutionSource,
  HistorySource,
  ReferenceVisibility,
} from './reads/facts';
export { createDemoTaskEngine, type DemoTaskEngineOptions } from './demo/task-engine';
export { seedDemoWorkflow, type DemoTaskSession } from './demo/seed';
export {
  createEngineTaskSources,
  createProjectTaskEngine,
  type TaskEngine,
  type TaskSpecification,
} from './engine/sources';
export type { TaskCommands } from './commands/task-commands';

export {
  createEngineRowAttempts,
  createEngineOverviewExecution,
  createEngineWorkspaceTasks,
  type OverviewExecutionSource,
  type WorkspaceTasksContribution,
} from './workspace/engine-contribution';
export { isReadable, taskBoardOf } from './presentation/board';
export { workflowOf } from './engine/projection';
