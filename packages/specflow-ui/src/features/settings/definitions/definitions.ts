import type {
  AgentRoleSettings,
  DefinitionSettings,
  SpecificationTypeSettings,
  WorkflowSettings,
} from '@nevo/specflow-contracts/settings';
import type { SettingsPageId } from '../pages/settingsPages';
import type { ProblemLevel } from '../parts/ProblemMark';

/** The definitions that could be read; files with errors are only in `problems`. */
export type Definitions = Extract<DefinitionSettings, { status: 'available' }>;
export type DefinitionProblem = Definitions['problems'][number];

/** The pages that show definitions: the kind of their files and the list they take. */
export const definitionPages = {
  workflows: { kind: 'workflow', list: 'workflows' },
  'specification-types': { kind: 'specification-archetype', list: 'specificationTypes' },
  'task-types': { kind: 'task-type', list: 'taskTypes' },
  'document-types': { kind: 'document-type', list: 'documentTypes' },
  'agent-roles': { kind: 'agent-archetype', list: 'agentRoles' },
} as const satisfies Partial<
  Record<SettingsPageId, { kind: string; list: Exclude<keyof Definitions, 'status'> }>
>;
export type DefinitionPageId = keyof typeof definitionPages;

export const isDefinitionPage = (page: SettingsPageId): page is DefinitionPageId =>
  Object.hasOwn(definitionPages, page);

/** Where the files of a page's definitions belong, relative to the project folder. */
export const definitionFolder = (page: DefinitionPageId): string =>
  `.nevo/definitions/${definitionPages[page].kind}`;

/**
 * The problems of a page's files. One without a kind (a folder that cannot be read) concerns every
 * page of definitions.
 */
export function problemsOf(
  definitions: Definitions,
  page: DefinitionPageId,
): readonly DefinitionProblem[] {
  return definitions.problems.filter(
    (problem) => problem.kind === undefined || problem.kind === definitionPages[page].kind,
  );
}

/** The problems of the file an entry of a page is kept in; it is used in spite of them. */
export const problemsOfFile = (definitions: Definitions, file: string) =>
  definitions.problems.filter(({ source }) => file === `.nevo/definitions/${source}`);

/** The problems of a page's files that no entry of the page stands for. */
export function problemsWithoutEntry(definitions: Definitions, page: DefinitionPageId) {
  const files = new Set<string>(
    definitions[definitionPages[page].list].map((definition) => definition.file),
  );

  return problemsOf(definitions, page).filter(
    ({ source }) => !files.has(`.nevo/definitions/${source}`),
  );
}

/** Why a definition another one names cannot be used, and where to correct it. */
export interface UnusableDefinition {
  /** `invalid`: its file has an error; `missing`: there is no such file. */
  readonly reason: 'invalid' | 'missing';
  /** The faulty file, or the folder the missing one belongs in. */
  readonly path: string;
}

/** A file with an error gives no definition, so it is not there for those that name it either. */
export function unusableDefinition(
  definitions: Definitions,
  page: 'agent-roles' | 'task-types' | 'workflows',
  id: string,
): UnusableDefinition | undefined {
  const { kind, list } = definitionPages[page];
  if (byId<{ readonly id: string }>(definitions[list], id)) {
    return undefined;
  }

  const source = `${kind}/${id}.yaml`;

  return definitions.problems.some(
    (problem) => problem.severity === 'error' && problem.source === source,
  )
    ? { reason: 'invalid', path: `.nevo/definitions/${source}` }
    : { reason: 'missing', path: definitionFolder(page) };
}

/**
 * What the details of an entry have to correct. An error: it names a definition or a skill file that
 * cannot be used, so a step, a Task or the whole Specification does not start. A warning: a note about
 * its own file or about the definition of its skill, which is used in spite of it. The error wins.
 */
export function problemLevel(
  definitions: Definitions,
  entry: {
    readonly file: string;
    readonly steps?: WorkflowSettings['steps'];
    readonly workflow?: string;
    readonly taskTypes?: readonly string[];
    readonly skillProblem?: AgentRoleSettings['skillProblem'];
  },
): ProblemLevel | undefined {
  const { file, steps = [], workflow, taskTypes = [], skillProblem } = entry;
  const noted = problemsOfFile(definitions, file).length > 0 || skillProblem !== undefined;
  const broken =
    isSkillUnusable(skillProblem) ||
    steps.some(({ role }) => role && unusableDefinition(definitions, 'agent-roles', role.id)) ||
    (workflow !== undefined &&
      unusableDefinition(definitions, 'workflows', workflow) !== undefined) ||
    taskTypes.some((id) => unusableDefinition(definitions, 'task-types', id));

  return broken ? 'error' : noted ? 'warning' : undefined;
}

/** No agent can work by the skill file, so none starts a step in the role. */
export const isSkillUnusable = (problem: AgentRoleSettings['skillProblem']): boolean =>
  problem === 'missing' || problem === 'unusable';

export const byId = <T extends { readonly id: string }>(
  items: readonly T[],
  id: string | undefined,
): T | undefined => items.find((item) => item.id === id);

/** The title of a definition; the id of one that is missing. */
export const titleOf = (
  items: readonly { readonly id: string; readonly title: string }[],
  id: string,
): string => byId(items, id)?.title ?? id;

/** A starting document of a specification type is offered in one of these ways, strongest first. */
export const documentUses = ['always', 'preselected', 'optional'] as const;
export type DocumentUse = (typeof documentUses)[number];

type StartingDocument = SpecificationTypeSettings['documents'][number];

/** The starting documents by how they are offered, each group in the order of the file. */
export function startingDocuments(type: SpecificationTypeSettings): readonly StartingDocument[] {
  return documentUses.flatMap((use) => type.documents.filter(({ selection }) => selection === use));
}

/** How a specification type offers a document type: the strongest way when it does so twice. */
export function documentUseIn(
  type: SpecificationTypeSettings,
  documentType: string,
): DocumentUse | undefined {
  return startingDocuments(type).find((document) => document.documentType === documentType)
    ?.selection;
}

/** The types whose work a workflow describes. */
export function workflowUsers(definitions: Definitions, workflow: WorkflowSettings) {
  const forTasks = workflow.subject === 'task';
  const types: readonly { id: string; title: string; workflow?: string }[] = forTasks
    ? definitions.taskTypes
    : definitions.specificationTypes;

  return {
    page: forTasks ? ('task-types' as const) : ('specification-types' as const),
    types: types.filter((type) => type.workflow === workflow.id),
  };
}

/** The workflows that name an agent role, each with the steps the role does. */
export function workflowsOfRole(definitions: Definitions, role: AgentRoleSettings) {
  return definitions.workflows.flatMap((workflow) => {
    const steps = workflow.steps.filter((step) => step.role?.id === role.id);

    return steps.length > 0 ? [{ workflow, steps }] : [];
  });
}

/** The workflows as the reader meets them: those of Specifications, then those of Tasks. */
export const workflowSubjects = ['specification', 'task'] as const;

/** The agent roles in the order of the work: by their first step, then the unused ones by name. */
export function rolesInOrderOfWork(definitions: Definitions): readonly AgentRoleSettings[] {
  const used = [
    ...new Set(
      workflowSubjects
        .flatMap((subject) => definitions.workflows.filter((of) => of.subject === subject))
        .flatMap((workflow) => workflow.steps.flatMap((step) => step.role?.id ?? [])),
    ),
  ];
  const { agentRoles } = definitions;

  return [
    ...used.flatMap((id) => byId(agentRoles, id) ?? []),
    ...agentRoles
      .filter(({ id }) => !used.includes(id))
      .toSorted((a, b) => a.title.localeCompare(b.title)),
  ];
}

/** The agent a role prefers, if it names one. */
export const preferredAgent = (
  role: AgentRoleSettings,
): AgentRoleSettings['providers'][number] | undefined =>
  role.providers.find(({ provider }) => provider === role.preferredProvider);
