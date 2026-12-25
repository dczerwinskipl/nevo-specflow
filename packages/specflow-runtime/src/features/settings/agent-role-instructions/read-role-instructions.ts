import { DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import type {
  AgentInstructionUser,
  AgentRoleInstructions,
  AgentRoleSkill,
  AgentSkillDefinition,
  AgentSkillPart,
} from '@nevo/specflow-contracts/settings';
import {
  definitionOfSkill,
  hasGeneratedMarker,
  inspectGeneratedSkill,
  inspectManagedSkillContent,
  isPortableSkill,
  readAgentDefinitions,
  skillSections,
  type AgentDefinitionRead,
  type DeliveredInstruction,
  type LoadedAgent,
  type ProjectDefinitions,
} from '@nevo/specflow-engine';
import { relative, sep } from 'node:path';

import { readMarkdownFile } from '../files/read-markdown-file';
import { hideUrlCredentials } from '../preview/redact';
import { skillFile } from './skill-file';

type AgentRole = ProjectDefinitions['agentArchetypes'][number]['entity'];

interface Project {
  readonly root: string;
  readonly roles: readonly AgentRole[];
  readonly definitions: readonly AgentDefinitionRead[];
}

/** What an agent in a role is told to follow; `undefined` when there is no such role. */
export async function readRoleInstructions(
  projectRoot: string,
  { agentArchetypes }: Pick<ProjectDefinitions, 'agentArchetypes'>,
  roleId: string,
): Promise<AgentRoleInstructions | undefined> {
  const roles = agentArchetypes.map(({ entity }) => entity);
  const role = roles.find(({ id }) => id === roleId);
  if (role === undefined) {
    return undefined;
  }

  return {
    roleId,
    ...(role.instructions === undefined ? {} : { instructions: role.instructions }),
    ...(role.profile === undefined
      ? {}
      : {
          skill: await roleSkill(
            { root: projectRoot, roles, definitions: readAgentDefinitions(projectRoot) },
            role,
            role.profile,
          ),
        }),
  };
}

async function roleSkill(project: Project, role: AgentRole, path: string): Promise<AgentRoleSkill> {
  const read = await readMarkdownFile(project.root, path);
  const file = skillFile(read, path);
  const content = file.status === 'available' && read.ok ? read.file.text : undefined;
  const definition = definitionOfSkill(project.definitions, path);

  if (definition !== undefined && 'agent' in definition) {
    const { agent, documents } = definition;
    const { state, instructions } = inspectGeneratedSkill(project.root, agent, path, content);

    return {
      kind: 'generated',
      path,
      file,
      ...(state === undefined ? {} : { state }),
      definition: {
        status: 'available',
        file: definition.file,
        parts: await Promise.all(
          instructions.map((instruction) => skillPart(project, role, agent, instruction)),
        ),
        documents: [...documents],
      },
    };
  }

  if (definition !== undefined || (content !== undefined && hasGeneratedMarker(content))) {
    return {
      kind: 'generated',
      path,
      file,
      ...(content !== undefined && inspectManagedSkillContent(content) === 'user-modified'
        ? { state: 'edited' }
        : {}),
      definition: definition ? invalid(definition) : undefinedSkill(path, content),
    };
  }

  return content === undefined
    ? { kind: 'unknown', path, file }
    : {
        kind: 'manual',
        path,
        file: { status: 'available' },
        sections: skillSections(content),
      };
}

/** Hidden before it is shortened: a cut URL no longer shows where its credentials end. */
function invalid({
  file,
  problem,
}: Extract<AgentDefinitionRead, { readonly problem: string }>): AgentSkillDefinition {
  const message = hideUrlCredentials(problem).slice(0, DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH);

  return { status: 'invalid', file, message };
}

/** A skill SpecFlow wrote that no definition describes. */
function undefinedSkill(path: string, content = ''): AgentSkillDefinition {
  return isPortableSkill(path)
    ? { status: 'built-in', sections: skillSections(content) }
    : { status: 'missing' };
}

async function skillPart(
  project: Project,
  role: AgentRole,
  agent: LoadedAgent,
  { instruction, delivery }: DeliveredInstruction,
): Promise<AgentSkillPart> {
  const { id, title, description, applies, required, absoluteSource } = instruction;
  const file = relative(project.root, absoluteSource).split(sep).join('/');
  // The builder follows links and knows no excluded files; what is shown obeys the file viewer.
  const read = await readMarkdownFile(project.root, file);

  return {
    id,
    title,
    ...(description === undefined ? {} : { description }),
    ...(applies === 'always' ? {} : { appliesWhen: applies.when }),
    required,
    file,
    ...(read.ok ? { text: read.file.text.replaceAll('\r\n', '\n').trim() } : {}),
    delivery: delivery === 'inline' ? 'text' : 'link',
    usedBy: usersOf(project, role, agent, absoluteSource),
  };
}

/** Roles first, then the profiles no role works by. */
function usersOf(
  { roles, definitions }: Project,
  role: AgentRole,
  own: LoadedAgent,
  source: string,
): AgentInstructionUser[] {
  const users = definitions
    .flatMap((definition) => ('agent' in definition ? [definition] : []))
    .filter(({ agent }) =>
      agent.instructions.some(({ absoluteSource }) => absoluteSource === source),
    )
    .map(({ agent }) => ({
      agent,
      roles: roles.filter(
        ({ profile }) => profile !== undefined && definitionAgent(definitions, profile) === agent,
      ),
    }));
  const others = new Set(users.flatMap((user) => user.roles).filter(({ id }) => id !== role.id));

  return [
    ...roles
      .filter((other) => others.has(other))
      .map(({ id, title }) => ({ kind: 'role' as const, id, title })),
    ...users
      .filter((user) => user.roles.length === 0 && user.agent !== own)
      .map(({ agent }) => ({ kind: 'profile' as const, id: agent.id, title: agent.name })),
  ];
}

function definitionAgent(
  definitions: readonly AgentDefinitionRead[],
  profile: string,
): LoadedAgent | undefined {
  const definition = definitionOfSkill(definitions, profile);

  return definition !== undefined && 'agent' in definition ? definition.agent : undefined;
}
