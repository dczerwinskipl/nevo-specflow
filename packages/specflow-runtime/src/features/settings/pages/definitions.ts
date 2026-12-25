import {
  DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH,
  type DefinitionProblem,
} from '@nevo/specflow-contracts/documents';
import type {
  AgentRoleSettings,
  AgentRoleSkillProblem,
  DefinitionSettings,
  DocumentTypeSettings,
  SpecificationTypeSettings,
  TaskTypeSettings,
  WorkflowSettings,
} from '@nevo/specflow-contracts/settings';
import {
  sessionPolicyOf,
  type DefinitionFile,
  type ProjectDefinitions,
} from '@nevo/specflow-engine';

import { isRecord } from '../../../config/parsing/value-parsers';
import { hideShortenedUrlCredentials } from '../preview/redact';
import { toYaml } from '../preview/yaml-preview';

type EntityOf<Kind extends keyof ProjectDefinitions> =
  ProjectDefinitions[Kind] extends readonly DefinitionFile<infer T>[] ? DefinitionFile<T> : never;

/** `undefined`: the definitions folder cannot be read. */
export function definitionSettings(
  definitions: ProjectDefinitions | undefined,
  skillProblems: ReadonlyMap<string, AgentRoleSkillProblem> = new Map(),
): DefinitionSettings {
  if (definitions === undefined) {
    return { status: 'unavailable' };
  }

  const roleTitles = new Map(
    definitions.agentArchetypes.map(({ entity }) => [entity.id, entity.title]),
  );

  return {
    status: 'available',
    workflows: definitions.workflows.map((file) => workflow(file, roleTitles)),
    specificationTypes: definitions.specificationArchetypes.map(specificationType),
    taskTypes: definitions.taskTypes.map(taskType),
    documentTypes: definitions.documentTypes.map(documentType),
    agentRoles: definitions.agentArchetypes.map((file) =>
      agentRole(file, skillProblems.get(file.entity.id)),
    ),
    problems: definitions.problems.map(problem),
    problemsTruncated: definitions.problemsTruncated,
  };
}

/** Hiding a credential can lengthen a message, so it is shortened to the contract's size after that. */
function problem(found: DefinitionProblem): DefinitionProblem {
  const message = hideShortenedUrlCredentials(found.message);

  return { ...found, message: message.slice(0, DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH) };
}

/** The files are committed project data with a closed schema: every key of a valid file is known. */
function fileOf({ file, document }: DefinitionFile<unknown>) {
  return { file, yaml: toYaml(document) };
}

function workflow(
  file: EntityOf<'workflows'>,
  roleTitles: ReadonlyMap<string, string>,
): WorkflowSettings {
  const { entity } = file;

  return {
    id: entity.id,
    title: entity.title,
    ...(entity.description ? { description: entity.description } : {}),
    subject: entity.annotations.subject,
    steps: entity.steps.map((step) => {
      const common = {
        id: step.id,
        title: step.title,
        ...(step.purpose ? { purpose: step.purpose } : {}),
      };
      if (step.kind === 'wait') {
        return { ...common, kind: 'wait-for-tasks' as const, executors: [] };
      }

      const roleId = step.annotations.archetype;
      const roleTitle = roleId === undefined ? undefined : roleTitles.get(roleId);

      return {
        ...common,
        kind: 'work' as const,
        executors: [...step.executors],
        ...(roleId === undefined
          ? {}
          : { role: { id: roleId, ...(roleTitle === undefined ? {} : { title: roleTitle }) } }),
      };
    }),
    ...fileOf(file),
  };
}

function specificationType(file: EntityOf<'specificationArchetypes'>): SpecificationTypeSettings {
  const { entity } = file;
  const taskTypes = entity.execution?.taskTypes;

  return {
    id: entity.id,
    title: entity.title,
    description: entity.description,
    useWhen: entity.useWhen,
    ...(entity.instructions === undefined ? {} : { instructions: entity.instructions }),
    documents: entity.templates.map((template) => ({
      id: template.id,
      documentType: template.documentType,
      ...(template.title === undefined ? {} : { title: template.title }),
      filename: template.filename,
      selection:
        template.include === 'always'
          ? ('always' as const)
          : template.preselected === true
            ? ('preselected' as const)
            : ('optional' as const),
      ...(template.instructions === undefined ? {} : { instructions: template.instructions }),
    })),
    ...(entity.execution === undefined ? {} : { workflow: entity.execution.workflow }),
    ...(taskTypes === undefined || taskTypes[0] === '*' ? {} : { taskTypes: [...taskTypes] }),
    ...fileOf(file),
  };
}

function taskType(file: EntityOf<'taskTypes'>): TaskTypeSettings {
  const { id, title, description, useWhen, instructions, workflow: workflowId } = file.entity;

  return {
    id,
    title,
    description,
    useWhen,
    ...(instructions === undefined ? {} : { instructions }),
    workflow: workflowId,
    ...fileOf(file),
  };
}

function documentType(file: EntityOf<'documentTypes'>): DocumentTypeSettings {
  const { id, title, description, useWhen, instructions, defaultFilename, icon } = file.entity;

  return {
    id,
    title,
    description,
    useWhen,
    instructions,
    ...(defaultFilename === undefined ? {} : { defaultFilename }),
    ...(icon === undefined ? {} : { icon }),
    ...fileOf(file),
  };
}

function agentRole(
  file: EntityOf<'agentArchetypes'>,
  skillProblem: AgentRoleSkillProblem | undefined,
): AgentRoleSettings {
  const { entity, document } = file;

  return {
    id: entity.id,
    title: entity.title,
    description: entity.description,
    ...(entity.profile === undefined ? {} : { profile: entity.profile }),
    ...(skillProblem === undefined ? {} : { skillProblem }),
    ...(entity.instructions === undefined ? {} : { instructions: entity.instructions }),
    ...(entity.preferredProvider === undefined
      ? {}
      : { preferredProvider: entity.preferredProvider }),
    providers: entity.providers.map(({ provider, model, effort, permissions }) => ({
      provider,
      ...(model === undefined ? {} : { model }),
      ...(effort === undefined ? {} : { effort }),
      ...(permissions === undefined ? {} : { allowedTools: [...permissions.allow] }),
    })),
    sessionPolicy: {
      value: sessionPolicyOf(entity),
      // A declared `any` leaves no trace in the entity.
      declared: isRecord(document) && document.sessionPolicy !== undefined,
    },
    ...fileOf(file),
  };
}
