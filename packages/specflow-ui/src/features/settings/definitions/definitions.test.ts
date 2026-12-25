import { describe, expect, it } from 'vitest';
import type { AgentRoleSkillProblem } from '@nevo/specflow-contracts/settings';
import {
  brokenDefinitions,
  repositoryDefinitions as definitions,
} from '../settingsDefinitions.stories-support';
import {
  byId,
  documentUseIn,
  preferredAgent,
  problemLevel,
  problemsOf,
  problemsOfFile,
  problemsWithoutEntry,
  rolesInOrderOfWork,
  startingDocuments,
  unusableDefinition,
  workflowsOfRole,
  workflowUsers,
} from './definitions';

const ids = (items: readonly { readonly id: string }[]) => items.map(({ id }) => id);

describe('definitions of Settings', () => {
  it('names the types that use a workflow, and the workflows of a role with its steps', () => {
    const users = workflowUsers(definitions, byId(definitions.workflows, 'task-ui')!);
    expect(users.page).toBe('task-types');
    expect(ids(users.types)).toEqual(['ui-implementation']);

    const used = workflowsOfRole(definitions, byId(definitions.agentRoles, 'spec-writer')!);
    expect(used.map(({ workflow, steps }) => [workflow.id, ids(steps)])).toEqual([
      ['specification-standard', ['requirements', 'specification']],
    ]);
  });

  it('finds the preferred agent of a role wherever its file lists it, and none that is not named', () => {
    const { preferredProvider, ...role } = byId(definitions.agentRoles, 'reviewer')!;

    expect(preferredProvider).toBe('claude');
    expect(preferredAgent({ ...role, preferredProvider })).toBe(role.providers[1]);
    expect(preferredAgent(role)).toBeUndefined();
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

  it('calls a skill no agent can work by an error, and one that cannot be rebuilt a warning', () => {
    const role = byId(definitions.agentRoles, 'reviewer')!;
    const level = (skillProblem?: AgentRoleSkillProblem) =>
      problemLevel(definitions, { ...role, ...(skillProblem ? { skillProblem } : {}) });

    expect([level(), level('missing'), level('unusable'), level('invalid-definition')]).toEqual([
      undefined,
      'error',
      'error',
      'warning',
    ]);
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
    expect(unusableDefinition(brokenDefinitions, 'task-types', 'ui-implementation')?.reason).toBe(
      'invalid',
    );
    expect(unusableDefinition(withoutProblems, 'task-types', 'ui-implementation')).toEqual({
      reason: 'missing',
      path: '.nevo/definitions/task-type',
    });
  });

  it('tells an error, a named definition that cannot be used, from a note about the own file', () => {
    const levels = (of: typeof definitions) =>
      Object.fromEntries(
        [...of.workflows, ...of.specificationTypes, ...of.taskTypes].flatMap((entry) => {
          const level = problemLevel(of, entry);

          return level ? [[entry.id, level]] : [];
        }),
      );
    // The reviewer role, the workflow of `minimal` and a task type of `architecture`; a file that
    // has both a note and such a step (`task-standard`) is an error.
    const expected = {
      'specification-standard': 'error',
      'task-standard': 'error',
      'task-ui': 'error',
      architecture: 'error',
      minimal: 'error',
    };

    expect(levels(definitions)).toEqual({});
    expect(levels(brokenDefinitions)).toEqual(expected);
    expect(levels({ ...brokenDefinitions, problems: [] })).toEqual(expected);
    expect(levels({ ...definitions, problems: brokenDefinitions.problems })).toEqual({
      'task-standard': 'warning',
      'ui-implementation': 'warning',
    });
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
