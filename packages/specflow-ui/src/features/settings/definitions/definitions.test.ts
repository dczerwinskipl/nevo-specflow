import { describe, expect, it } from 'vitest';
import {
  brokenDefinitions,
  repositoryDefinitions as definitions,
} from '../settingsDefinitions.stories-support';
import {
  byId,
  documentUseIn,
  needsAttention,
  problemsOf,
  problemsOfFile,
  problemsWithoutEntry,
  roleAgents,
  rolesInOrderOfWork,
  startingDocuments,
  stepsOfRole,
  unusableDefinition,
  workflowUsers,
} from './definitions';

const ids = (items: readonly { readonly id: string }[]) => items.map(({ id }) => id);

describe('definitions of Settings', () => {
  it('names the types that use a workflow and the steps a role does', () => {
    const users = workflowUsers(definitions, byId(definitions.workflows, 'task-ui')!);
    expect(ids(users.taskTypes)).toEqual(['ui-implementation']);
    expect(users.specificationTypes).toEqual([]);

    const steps = stepsOfRole(definitions, byId(definitions.agentRoles, 'reviewer')!);
    expect(steps.map(({ workflow, step }) => `${workflow.id}/${step.id}`)).toEqual([
      'specification-standard/breakdown-review',
      'task-standard/review',
      'task-ui/review',
    ]);
  });

  it('puts the preferred agent of a role first and keeps the order of the others', () => {
    const reviewer = byId(definitions.agentRoles, 'reviewer')!;
    expect(roleAgents(reviewer).map(({ provider }) => provider)).toEqual([
      'claude',
      'codex',
      'antigravity',
    ]);
  });

  it('lists starting documents by how they are offered, a repeated type by its strongest use', () => {
    const feature = byId(definitions.specificationTypes, 'feature')!;
    const [overview, ...others] = feature.documents;
    const type = {
      ...feature,
      documents: [
        { ...overview!, id: 'extra', selection: 'optional' as const },
        ...others,
        overview!,
      ],
    };

    expect(startingDocuments(type)[0]).toBe(overview);
    expect(documentUseIn(type, 'overview')).toBe('always');
    expect(documentUseIn(type, 'architecture')).toBeUndefined();
  });

  it('shows a page the problems of its own files and those of no kind', () => {
    const everywhere = {
      source: '',
      code: 'directory-unsafe' as const,
      severity: 'error' as const,
      message: 'A link.',
    };
    const problems = [...brokenDefinitions.problems, everywhere];

    expect(
      problemsOf({ ...brokenDefinitions, problems }, 'task-types').map(({ source }) => source),
    ).toEqual(['task-type/ui-implementation.yaml', '']);
  });

  it('tells the problems of an entry from those of files that are no entry', () => {
    const { file } = byId(brokenDefinitions.workflows, 'task-standard')!;

    expect(problemsOfFile(brokenDefinitions, file).map(({ code }) => code)).toEqual([
      'verdict-unclear',
    ]);
    expect(
      problemsWithoutEntry(brokenDefinitions, 'workflows').map(({ source }) => source),
    ).toEqual(['workflow/specification-small.yaml']);
  });

  it('tells a named definition whose file has an error from one that is not there', () => {
    expect(unusableDefinition(brokenDefinitions, 'agent-roles', 'implementer')).toBeUndefined();
    expect(unusableDefinition(brokenDefinitions, 'agent-roles', 'reviewer')).toEqual({
      reason: 'invalid',
      path: '.nevo/definitions/agent-archetype/reviewer.yaml',
    });
    const withoutProblems = { ...brokenDefinitions, problems: [] };
    expect(unusableDefinition(withoutProblems, 'workflows', 'specification-small')).toEqual({
      reason: 'missing',
      path: '.nevo/definitions/workflow',
    });
  });

  it('marks what has a note, and what names a definition that cannot be used', () => {
    const marked = (of: typeof definitions) =>
      ids(
        [...of.workflows, ...of.specificationTypes, ...of.taskTypes].filter((entry) =>
          needsAttention(of, entry),
        ),
      );

    expect(marked(definitions)).toEqual([]);
    const expected = ['specification-standard', 'task-standard', 'task-ui', 'minimal'];
    expect(marked(brokenDefinitions)).toEqual(expected);
    expect(marked({ ...brokenDefinitions, problems: [] })).toEqual(expected);
  });

  it('puts the agent roles in the order of the work, the unused ones last by name', () => {
    const [first] = definitions.agentRoles;
    const unused = ['writer', 'auditor'].map((id) => ({ ...first!, id, title: id }));

    expect(
      ids(
        rolesInOrderOfWork({
          ...definitions,
          agentRoles: [...unused, ...definitions.agentRoles],
        }),
      ),
    ).toEqual([
      'spec-writer',
      'solution-designer',
      'task-planner',
      'reviewer',
      'implementer',
      'implementer-ui',
      'auditor',
      'writer',
    ]);
  });
});
