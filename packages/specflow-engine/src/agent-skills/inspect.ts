import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';

import { DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import { parse } from 'yaml';

import {
  DEFINITIONS_ROOT,
  definitionFiles,
  loadAgentDefinition,
  loadDocumentIndex,
  providerSkillName,
  requiredDocuments,
  type IndexedDocument,
} from './load';
import { PROVIDER_ROOTS, type ContentMode, type LoadedAgent } from './model';
import {
  deliveredInstructions,
  inspectManagedSkillContent,
  linkFrom,
  renderSkill,
  type DeliveredInstruction,
} from './render';

/** A document an agent must read before it works, as the documentation index names it. */
export interface RequiredDocument {
  readonly id: string;
  readonly title: string;
  /** Relative to the project folder. */
  readonly file: string;
}

/** One file of `.nevo/agents/definitions`: what it defines, or why no skill can be built from it. */
export type AgentDefinitionRead = {
  /** Relative to the project folder. */
  readonly file: string;
  /** The folder of its skill. An invalid file without a readable id gives the name of the file. */
  readonly skillName: string;
} & (
  | { readonly agent: LoadedAgent; readonly documents: readonly RequiredDocument[] }
  | { readonly problem: string }
);

/**
 * Every agent definition of a project, with the rules of `agents build`. A file with an error gives
 * its problem instead of failing the whole read, as the build does. No folder means no definitions.
 */
export function readAgentDefinitions(projectRoot: string): AgentDefinitionRead[] {
  const root = resolve(projectRoot);
  const folder = join(root, DEFINITIONS_ROOT);
  if (!existsSync(folder)) {
    return [];
  }

  let index: ReadonlyMap<string, IndexedDocument> | undefined;
  const read = definitionFiles(folder).map((name): AgentDefinitionRead => {
    const file = `${DEFINITIONS_ROOT}/${name}`;
    try {
      if (!lstatSync(join(folder, name)).isFile()) {
        throw new Error(`${file}: must be a regular file`);
      }

      const agent = loadAgentDefinition(root, file);
      if (agent.knowledge.required.length > 0) {
        index ??= loadDocumentIndex(root);
      }

      return {
        file,
        skillName: providerSkillName(agent.id),
        agent,
        documents: requiredDocuments(agent, index ?? new Map()).map(withTitleAndFile),
      };
    } catch (error) {
      return {
        file,
        skillName: declaredSkillName(join(folder, name)),
        problem: problemOf(root, error),
      };
    }
  });

  return read.map((definition) =>
    'agent' in definition && read.some((other) => isDuplicate(definition, other))
      ? {
          file: definition.file,
          skillName: definition.skillName,
          problem: `duplicate agent id '${definition.agent.id}'`,
        }
      : definition,
  );
}

function isDuplicate(definition: AgentDefinitionRead, other: AgentDefinitionRead): boolean {
  return other !== definition && 'agent' in other && other.skillName === definition.skillName;
}

function withTitleAndFile({ id, title, file }: IndexedDocument): RequiredDocument {
  if (!title || !file) {
    throw new Error(`the documentation index has no title or file of document '${id}'`);
  }

  return { id, title, file };
}

/** The id an invalid definition names, so that its skill still leads to it. */
function declaredSkillName(path: string): string {
  try {
    const document = parse(readFileSync(path, 'utf8')) as { readonly id?: unknown } | null;
    if (typeof document?.id === 'string') {
      return providerSkillName(document.id.trim());
    }
  } catch {
    // Not YAML, or an id no skill can be named after: the name of the file is what is left.
  }

  return `nevo-agents-${basename(path, extname(path))}`;
}

/** The first line of an error, with the project's paths relative to it. */
function problemOf(root: string, error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).split('\n', 1)[0]!;
  const [start, ...rest] = message.split(`${root}${sep}`);
  const relativePaths = rest.map((part) =>
    part.replace(/^[^\s:'"]+/u, (path) => path.replaceAll('\\', '/')),
  );

  return [start, ...relativePaths]
    .join('')
    .replace(/:$/u, '')
    .slice(0, DEFINITION_PROBLEM_MESSAGE_MAX_LENGTH);
}

/** The definition a skill is built from; `undefined` for a file that no definition builds. */
export function definitionOfSkill(
  definitions: readonly AgentDefinitionRead[],
  skillPath: string,
): AgentDefinitionRead | undefined {
  return definitions.find(({ skillName }) =>
    Object.values(PROVIDER_ROOTS).some((root) => skillPath === `${root}/${skillName}/SKILL.md`),
  );
}

/**
 * - `current`: exactly what `agents build` writes from the definition now;
 * - `outdated`: a build wrote it, and would write something else now;
 * - `edited`: changed since a build wrote it, so a build keeps it unless it is forced.
 */
export type GeneratedSkillState = 'current' | 'outdated' | 'edited';

export interface GeneratedSkill {
  /** Absent when there is no file to compare. */
  readonly state?: GeneratedSkillState;
  /** The instructions in the order of the skill. */
  readonly instructions: readonly DeliveredInstruction[];
}

/** Compares a skill with what its definition gives now. `content` is absent when it has no file. */
export function inspectGeneratedSkill(
  projectRoot: string,
  agent: LoadedAgent,
  skillPath: string,
  content?: string,
): GeneratedSkill {
  if (content === undefined) {
    return { instructions: deliveredInstructions(agent, 'embed') };
  }

  const root = resolve(projectRoot);
  const path = join(root, skillPath);
  const normalized = content.replace(/\r\n/gu, '\n');
  // The file does not say which `--content` it was built with.
  const mode = (['embed', 'reference'] as const).find(
    (candidate) => renderSkill(root, agent, path, candidate).content === normalized,
  );
  if (mode !== undefined) {
    return { state: 'current', instructions: deliveredInstructions(agent, mode) };
  }

  const linked = agent.instructions.some(
    ({ delivery, absoluteSource }) =>
      delivery === 'auto' && normalized.includes(linkFrom(path, absoluteSource, root)),
  );
  const builtWith: ContentMode = linked ? 'reference' : 'embed';

  return {
    state: inspectManagedSkillContent(content) === 'user-modified' ? 'edited' : 'outdated',
    instructions: deliveredInstructions(agent, builtWith),
  };
}
