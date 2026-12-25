import type { AgentRoleSkillProblem, AgentSkillFile } from '@nevo/specflow-contracts/settings';
import {
  definitionOfSkill,
  readAgentDefinitions,
  type AgentDefinitionRead,
  type ProjectDefinitions,
} from '@nevo/specflow-engine';

import { readMarkdownFile } from '../files/read-markdown-file';
import { skillFile } from './skill-file';

/** The roles whose skill has a problem, by the id of the role. */
export async function readSkillProblems(
  projectRoot: string,
  { agentArchetypes }: Pick<ProjectDefinitions, 'agentArchetypes'>,
): Promise<ReadonlyMap<string, AgentRoleSkillProblem>> {
  const skills = agentArchetypes.flatMap(({ entity: { id, profile } }) =>
    profile === undefined ? [] : [{ roleId: id, path: profile }],
  );
  if (skills.length === 0) {
    return new Map();
  }

  const definitions = readAgentDefinitions(projectRoot);
  const problems = await Promise.all(
    skills.map(async ({ roleId, path }) => {
      const file = skillFile(await readMarkdownFile(projectRoot, path), path);
      const found = fileProblem(file) ?? definitionProblem(definitions, path);

      return found === undefined ? [] : [[roleId, found] as const];
    }),
  );

  return new Map(problems.flat());
}

function fileProblem(file: AgentSkillFile): AgentRoleSkillProblem | undefined {
  if (file.status === 'missing') {
    return 'missing';
  }

  if (file.status === 'available') {
    return undefined;
  }

  switch (file.reason) {
    // Only Settings does not show such a file; the agent reads it.
    case 'excluded':
    case 'not-markdown':
    case 'too-large':
      return undefined;
    default:
      return 'unusable';
  }
}

function definitionProblem(
  definitions: readonly AgentDefinitionRead[],
  path: string,
): AgentRoleSkillProblem | undefined {
  const definition = definitionOfSkill(definitions, path);

  return definition !== undefined && 'problem' in definition ? 'invalid-definition' : undefined;
}
