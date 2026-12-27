import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import {
  inspectManagedSkillContent,
  loadAllAgents,
  PORTABLE_SKILL_NAME,
  PROVIDER_ROOTS,
  providerSkillName,
  renderSkill,
  type ContentMode,
  type Provider,
  type RenderedFile,
} from '@nevo/specflow-engine';

import { renderPortableSkillFile } from './portable-skill';

export const DEFAULT_PROVIDERS: readonly Provider[] = ['claude', 'codex', 'antigravity'];

export function parseProviders(value: string | undefined): Provider[] {
  if (!value) {
    return [...DEFAULT_PROVIDERS];
  }

  const providers = [
    ...new Set(
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
  const known = new Set(DEFAULT_PROVIDERS);
  for (const provider of providers) {
    if (!known.has(provider as Provider)) {
      throw new Error(`unknown provider '${provider}'`);
    }
  }

  if (providers.length === 0) {
    throw new Error('at least one provider is required');
  }

  return providers as Provider[];
}

export function uniqueProviderRoots(providers: readonly Provider[]): string[] {
  return [...new Set(providers.map((provider) => PROVIDER_ROOTS[provider]))].sort();
}

export function expectedFiles(
  repoRoot: string,
  providers: readonly Provider[],
  mode: ContentMode,
  options: { readonly allowMissingDefinitions?: boolean } = {},
): RenderedFile[] {
  const agents = loadAllAgents(repoRoot, {
    ...(options.allowMissingDefinitions ? { allowMissing: true } : {}),
  });
  const files: RenderedFile[] = [];
  for (const root of uniqueProviderRoots(providers)) {
    for (const agent of agents) {
      const path = join(repoRoot, root, providerSkillName(agent.id), 'SKILL.md');
      files.push(renderSkill(repoRoot, agent, path, mode));
    }
  }

  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export function expectedPortableSkillFiles(
  repoRoot: string,
  providers: readonly Provider[],
): RenderedFile[] {
  return uniqueProviderRoots(providers)
    .map((root) => renderPortableSkillFile(join(repoRoot, root, PORTABLE_SKILL_NAME, 'SKILL.md')))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function managedSkillFiles(repoRoot: string, providerRoot: string): string[] {
  const root = resolve(repoRoot, providerRoot);
  if (!existsSync(root)) {
    return [];
  }

  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('nevo-agents-'))
    .map((entry) => join(root, entry.name, 'SKILL.md'))
    .filter((skill) => existsSync(skill));
}

export interface BuildAgentsOptions {
  readonly force?: boolean;
  readonly dryRun?: boolean;
  readonly includePortableSkill?: boolean;
}

export interface BuildAgentsResult {
  readonly written: readonly string[];
  /** The sha256 of each written file: what the commit of the files must hold. */
  readonly writtenContents: ReadonlyMap<string, string>;
  readonly unchanged: readonly string[];
  readonly skippedEdited: readonly string[];
  readonly removed: readonly string[];
}

/** The sha256 of a file written with this text. */
export function sha256Of(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function toRepoRelative(repoRoot: string, filePath: string): string {
  return relative(repoRoot, filePath).replaceAll('\\', '/');
}

export function writeManagedSkillFiles(
  repoRoot: string,
  files: readonly RenderedFile[],
  options: { readonly force?: boolean; readonly dryRun?: boolean } = {},
): Omit<BuildAgentsResult, 'removed'> {
  const written = new Map<string, string>();
  const unchanged: string[] = [];
  const skippedEdited: string[] = [];
  const force = options.force === true;
  const dryRun = options.dryRun === true;

  for (const file of files) {
    const rel = toRepoRelative(repoRoot, file.path);
    if (!existsSync(file.path)) {
      if (!dryRun) {
        mkdirSync(dirname(file.path), { recursive: true });
        writeFileSync(file.path, file.content, 'utf8');
      }

      written.set(rel, sha256Of(file.content));
      continue;
    }

    const existing = readFileSync(file.path, 'utf8');
    if (existing.replace(/\r\n/g, '\n') === file.content) {
      unchanged.push(rel);
      continue;
    }

    const state = inspectManagedSkillContent(existing);
    if (state === 'user-modified' && !force) {
      skippedEdited.push(rel);
      continue;
    }

    if (!dryRun) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content, 'utf8');
    }

    written.set(rel, sha256Of(file.content));
  }

  return { written: [...written.keys()], writtenContents: written, unchanged, skippedEdited };
}

export function buildAgents(
  repoRoot: string,
  providers: readonly Provider[],
  mode: ContentMode,
  options: BuildAgentsOptions = {},
): BuildAgentsResult {
  const hasDefinitions = existsSync(join(repoRoot, '.nevo', 'agents', 'definitions'));
  const files: RenderedFile[] = [
    ...(hasDefinitions ? expectedFiles(repoRoot, providers, mode) : []),
    ...(options.includePortableSkill ? expectedPortableSkillFiles(repoRoot, providers) : []),
  ];
  if (!hasDefinitions && !options.includePortableSkill) {
    // Preserve clear error when `agents build` is called with no definitions at all.
    loadAllAgents(repoRoot);
  }

  const expectedPaths = new Set(files.map((file) => resolve(file.path)));
  const force = options.force === true;
  const dryRun = options.dryRun === true;
  const removed: string[] = [];
  const skippedRemoval: string[] = [];

  if (hasDefinitions) {
    for (const providerRoot of uniqueProviderRoots(providers)) {
      for (const skill of managedSkillFiles(repoRoot, providerRoot)) {
        if (expectedPaths.has(resolve(skill))) {
          continue;
        }

        const state = inspectManagedSkillContent(readFileSync(skill, 'utf8'));
        const rel = toRepoRelative(repoRoot, skill);
        if (state === 'user-modified' && !force) {
          skippedRemoval.push(rel);
          continue;
        }

        if (!dryRun) {
          rmSync(skill, { force: true });
          const dir = dirname(skill);
          if (readdirSync(dir).length === 0) {
            rmdirSync(dir);
          }
        }

        removed.push(rel);
      }
    }
  }

  const writeResult = writeManagedSkillFiles(repoRoot, files, { force, dryRun });

  return {
    written: writeResult.written,
    writtenContents: writeResult.writtenContents,
    unchanged: writeResult.unchanged,
    skippedEdited: [...writeResult.skippedEdited, ...skippedRemoval],
    removed,
  };
}

export function checkAgents(
  repoRoot: string,
  providers: readonly Provider[],
  mode: ContentMode,
): string[] {
  const problems: string[] = [];
  const expected = expectedFiles(repoRoot, providers, mode);
  const expectedPaths = new Set(expected.map((file) => resolve(file.path)));

  for (const file of expected) {
    if (!existsSync(file.path)) {
      problems.push(`missing: ${file.path}`);
      continue;
    }

    const raw = readFileSync(file.path, 'utf8');
    const actual = raw.replace(/\r\n/g, '\n');
    if (actual !== file.content) {
      const state = inspectManagedSkillContent(raw);
      problems.push(
        state === 'user-modified' ? `modified (user-edited): ${file.path}` : `stale: ${file.path}`,
      );
    }
  }

  for (const providerRoot of uniqueProviderRoots(providers)) {
    for (const skill of managedSkillFiles(repoRoot, providerRoot)) {
      if (!expectedPaths.has(resolve(skill))) {
        const state = inspectManagedSkillContent(readFileSync(skill, 'utf8'));
        problems.push(
          state === 'user-modified'
            ? `stale (user-edited): ${skill}`
            : `stale generated skill: ${skill}`,
        );
      }
    }
  }

  return problems;
}
