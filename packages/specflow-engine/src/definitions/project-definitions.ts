import { join } from 'node:path';

import type {
  ArchetypeDefinition,
  DefinitionProblem,
  DocumentTypeDefinition,
} from '@nevo/specflow-contracts/documents';

import type { ProjectHomeLike } from '../specs/definitions/catalogue-source';
import { DOCUMENT_TYPE_KIND } from '../specs/definitions/kinds/document-type';
import { SPECIFICATION_ARCHETYPE_KIND } from '../specs/definitions/kinds/specification-archetype';
import { loadDefinitions, type LoadResult } from '../specs/definitions/loader';
import { capProblems } from '../specs/definitions/project-catalogue';
import {
  DEFINITIONS_RELATIVE_PATH,
  createFilesystemDefinitionSource,
} from '../specs/definitions/source';
import {
  AGENT_ARCHETYPE_KIND,
  TASK_TYPE_KIND,
  WORKFLOW_KIND,
  type AgentArchetype,
  type TaskType,
  type WorkflowDefinition,
} from '../workflow/definitions/model';
import { createDefaultDefinitionRegistry } from './shipped-registry';

/** One valid definition with the file it comes from. */
export interface DefinitionFile<T> {
  readonly entity: T;
  /** Relative to the project folder, for example `.nevo/definitions/workflow/task-standard.yaml`. */
  readonly file: string;
  /** The parsed file, valid against the schema of its kind. */
  readonly document: unknown;
}

/** Every valid definition of a project by kind, in id order, and the problems of the other files. */
export interface ProjectDefinitions {
  readonly workflows: readonly DefinitionFile<WorkflowDefinition>[];
  readonly specificationArchetypes: readonly DefinitionFile<ArchetypeDefinition>[];
  readonly taskTypes: readonly DefinitionFile<TaskType>[];
  readonly documentTypes: readonly DefinitionFile<DocumentTypeDefinition>[];
  readonly agentArchetypes: readonly DefinitionFile<AgentArchetype>[];
  readonly problems: readonly DefinitionProblem[];
  readonly problemsTruncated: boolean;
}

function filesOf<T>(result: LoadResult, kind: string): DefinitionFile<T>[] {
  return [...(result.definitions.get(kind)?.values() ?? [])].map((loaded) => ({
    entity: loaded.entity as T,
    file: `${DEFINITIONS_RELATIVE_PATH}/${loaded.source}`,
    document: loaded.document,
  }));
}

/** The definitions of a loaded tree (no I/O). */
export function projectDefinitionsOf(result: LoadResult): ProjectDefinitions {
  return {
    workflows: filesOf(result, WORKFLOW_KIND),
    specificationArchetypes: filesOf(result, SPECIFICATION_ARCHETYPE_KIND),
    taskTypes: filesOf(result, TASK_TYPE_KIND),
    documentTypes: filesOf(result, DOCUMENT_TYPE_KIND),
    agentArchetypes: filesOf(result, AGENT_ARCHETYPE_KIND),
    ...capProblems(result.problems),
  };
}

/**
 * The Project Home's definitions as the files are now; `undefined` when the definitions folder itself
 * cannot be read (a project without the folder has no definitions and no problem).
 */
export async function readProjectDefinitions(
  engine: ProjectHomeLike,
): Promise<ProjectDefinitions | undefined> {
  const result = await loadDefinitions(
    createFilesystemDefinitionSource(
      join(engine.context.project.homeRoot, ...DEFINITIONS_RELATIVE_PATH.split('/')),
    ),
    createDefaultDefinitionRegistry(),
  );

  // Only a problem of the folder itself has no source.
  return result.problems.some((problem) => problem.source === '')
    ? undefined
    : projectDefinitionsOf(result);
}
