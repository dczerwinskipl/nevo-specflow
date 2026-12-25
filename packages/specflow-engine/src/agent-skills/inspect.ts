import { lstatSync, readFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';

import { parse } from 'yaml';

import { errnoCode, isAbsent } from '../specs/document-rules/errno';
import {
  DEFINITIONS_ROOT,
  definitionFiles,
  documentIndexFile,
  loadAgentDefinition,
  loadDocumentIndex,
  providerSkillName,
  requiredDocuments,
  type IndexedDocument,
} from './load';
import { PORTABLE_SKILL_NAME, PROVIDER_ROOTS, type ContentMode, type LoadedAgent } from './model';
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

/** One file of `.nevo/agents/definitions`: what it defines, or why it is not used. */
export type AgentDefinitionRead = {
  /** Relative to the project folder; the folder itself when it cannot be read. */
  readonly file: string;
  /**
   * The folder of its skill. An invalid file without a readable id gives the name of the file.
   * Absent for the folder: any skill could come from it.
   */
  readonly skillName?: string;
} & (
  | { readonly agent: LoadedAgent; readonly documents: readonly RequiredDocument[] }
  /** One line that can quote the file, so it is neither shortened nor free of credentials. */
  | { readonly problem: string }
);

/**
 * Every agent definition of a project, with the rules of `agents build`. A file with an error gives
 * its problem instead of failing the whole read, as the build does. No folder means no definitions.
 * Unlike the build it follows no link to a definition or to the documentation index.
 */
export function readAgentDefinitions(projectRoot: string): AgentDefinitionRead[] {
  const root = resolve(projectRoot);
  const folder = join(root, DEFINITIONS_ROOT);
  let names: string[];
  try {
    if (!isPlain(root, DEFINITIONS_ROOT, 'folder')) {
      return [];
    }

    names = definitionFiles(folder);
  } catch (error) {
    return [{ file: DEFINITIONS_ROOT, problem: problemOf(root, error) }];
  }

  let index: ReadonlyMap<string, IndexedDocument> | undefined;
  const read = names.map((name): AgentDefinitionRead => {
    const file = `${DEFINITIONS_ROOT}/${name}`;
    try {
      isPlain(root, file, 'file');
      const agent = loadAgentDefinition(root, file);
      if (agent.knowledge.required.length > 0) {
        index ??= plainDocumentIndex(root);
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
          skillName: providerSkillName(definition.agent.id),
          problem: `duplicate agent id '${definition.agent.id}'`,
        }
      : definition,
  );
}

/**
 * Whether the entry is there, and `false` when nothing is. A link, a file in the place of a folder or
 * the reverse anywhere below the project folder is refused.
 */
function isPlain(root: string, path: string, type: 'file' | 'folder'): boolean {
  const segments = path.split('/');
  for (const index of segments.keys()) {
    const current = segments.slice(0, index + 1).join('/');
    const expected = index === segments.length - 1 ? type : 'folder';
    let stat;
    try {
      stat = lstatSync(join(root, current));
    } catch (error) {
      if (isAbsent(error)) {
        return false;
      }

      throw new Error(`${current} cannot be read (${errnoCode(error) ?? 'unknown'})`, {
        cause: error,
      });
    }

    if (stat.isSymbolicLink()) {
      throw new Error(`${current} is a link, and links are not followed`);
    }

    if (expected === 'folder' ? !stat.isDirectory() : !stat.isFile()) {
      throw new Error(`${current} is not a ${expected}`);
    }
  }

  return true;
}

function plainDocumentIndex(root: string): ReadonlyMap<string, IndexedDocument> {
  const file = documentIndexFile(root);
  if (file.startsWith('../') || isAbsolute(file)) {
    throw new Error('docs.root leaves the project folder');
  }

  isPlain(root, file, 'file');

  return loadDocumentIndex(root);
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
    if (!lstatSync(path).isFile()) {
      return skillNameOfFile(path);
    }

    const document = parse(readFileSync(path, 'utf8')) as { readonly id?: unknown } | null;
    if (typeof document?.id === 'string') {
      return providerSkillName(document.id.trim());
    }
  } catch {
    // Not YAML, or an id no skill can be named after: the name of the file is what is left.
  }

  return skillNameOfFile(path);
}

function skillNameOfFile(path: string): string {
  return `nevo-agents-${basename(path, extname(path))}`;
}

/** The first line of an error, with the project's paths relative to it. */
function problemOf(root: string, error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).split('\n', 1)[0]!;
  const [start, ...rest] = message.split(`${root}${sep}`);
  const relativePaths = rest.map((part) =>
    part.replace(/^[^\s:'"]+/u, (path) => path.replaceAll('\\', '/')),
  );

  return [start, ...relativePaths].join('').replace(/:$/u, '');
}

/**
 * The definition a skill is built from; `undefined` for a file that no definition builds. A valid one
 * wins over a file with an error that names the same skill.
 */
export function definitionOfSkill(
  definitions: readonly AgentDefinitionRead[],
  skillPath: string,
): AgentDefinitionRead | undefined {
  const name = skillNameAt(skillPath);
  if (!name?.startsWith('nevo-agents-')) {
    return undefined;
  }

  const named = definitions.filter(
    ({ skillName }) => skillName === undefined || skillName === name,
  );

  return named.find((definition) => 'agent' in definition) ?? named[0];
}

/** Whether the path is that of the skill SpecFlow ships and installs itself, without a definition. */
export function isPortableSkill(skillPath: string): boolean {
  return skillNameAt(skillPath) === PORTABLE_SKILL_NAME;
}

function skillNameAt(skillPath: string): string | undefined {
  const root = Object.values(PROVIDER_ROOTS).find((folder) => skillPath.startsWith(`${folder}/`));

  return root && /^([^/]+)\/SKILL\.md$/u.exec(skillPath.slice(root.length + 1))?.[1];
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
