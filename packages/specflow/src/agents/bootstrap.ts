import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import {
  admitProjectWrite,
  assertDefinitionsCommittable,
  commitInstalledDefinitions,
  locateSeedDirectory,
  openSpecFlowEngine,
  ProjectHomeError,
  type ContentMode,
  type InstalledCommit,
  type Provider,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { parse, stringify } from 'yaml';

import { hasUncommittedChanges, isGitTracked, resolveProjectLayout } from '../project/layout';
import {
  buildAgents,
  expectedFiles,
  expectedPortableSkillFiles,
  sha256Of,
  uniqueProviderRoots,
  writeManagedSkillFiles,
} from './generate';

const NEVO_BEGIN = '<!-- nevo:begin -->';
const NEVO_END = '<!-- nevo:end -->';

const STARTER_ARCHETYPES = ['implementer', 'reviewer', 'spec-writer', 'task-planner'] as const;

export const NEVO_AGENTS_MD_BLOCK = [
  NEVO_BEGIN,
  '',
  'This repository uses Nevo SpecFlow agent profiles and structured project documentation.',
  '',
  'Before working, read [`.nevo/agent-instructions.md`](.nevo/agent-instructions.md).',
  'Generated provider skills are projections of canonical definitions under `.nevo/agents/`; do not edit generated skills directly.',
  NEVO_END,
].join('\n');

export const STARTER_AGENT_INSTRUCTIONS = `# Nevo SpecFlow agent bootstrap

Nevo agent profiles are defined under \`.nevo/agents/definitions/\`. Provider-specific skills under \`.claude/skills/\` and \`.agents/skills/\` are generated projections and are not sources of truth.

After editing files under \`.nevo/agents/\`, rebuild and verify projections with:

\`\`\`bash
nevo-specflow agents build
nevo-specflow agents check
\`\`\`

When working outside a managed SpecFlow Runtime session, follow the \`nevo-specflow\` skill (\`.agents/skills/nevo-specflow/SKILL.md\` / \`.claude/skills/nevo-specflow/SKILL.md\`):

- Inspect the project, Specifications, Tasks, and workflow actions before making changes.
- Modify Specifications, documents, Tasks, and agent notes through the \`nevo-specflow\` CLI.
- Only start, finish, or confirm workflow steps when the user explicitly requests that transition.

If this repository uses SpecFlow documentation, query it with \`nevo-specflow docs find\`, \`nevo-specflow docs search\`, and \`nevo-specflow docs get\`.
`;

export function mergeAgentsMd(existing: string | undefined): {
  readonly content: string;
  readonly changed: boolean;
} {
  if (existing === undefined) {
    return {
      content: `# Repository agent instructions\n\n${NEVO_AGENTS_MD_BLOCK}\n`,
      changed: true,
    };
  }

  const normalized = existing.replace(/\r\n/g, '\n');
  const beginIndex = normalized.indexOf(NEVO_BEGIN);
  const endIndex = normalized.indexOf(NEVO_END);
  if (beginIndex !== -1 && endIndex !== -1 && endIndex > beginIndex) {
    const updated =
      normalized.slice(0, beginIndex) +
      NEVO_AGENTS_MD_BLOCK +
      normalized.slice(endIndex + NEVO_END.length);
    const finalContent = updated.endsWith('\n') ? updated : `${updated}\n`;

    return { content: finalContent, changed: finalContent !== normalized };
  }

  const trimmed = normalized.trimEnd();
  const appended =
    trimmed === '' ? `${NEVO_AGENTS_MD_BLOCK}\n` : `${trimmed}\n\n${NEVO_AGENTS_MD_BLOCK}\n`;

  return { content: appended, changed: true };
}

interface ShippedArchetypeSeed {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly instructions: string;
}

async function readStarterArchetypes(): Promise<ShippedArchetypeSeed[]> {
  const seedDir = await locateSeedDirectory();
  const result: ShippedArchetypeSeed[] = [];
  for (const id of STARTER_ARCHETYPES) {
    const file = join(seedDir, 'agent-archetype', `${id}.yaml`);
    if (!existsSync(file)) {
      continue;
    }

    const parsed = parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const title = typeof parsed.title === 'string' ? parsed.title.trim() : id;
    const description = typeof parsed.description === 'string' ? parsed.description.trim() : '';
    const instructions = typeof parsed.instructions === 'string' ? parsed.instructions.trim() : '';
    if (description && instructions) {
      result.push({ id, title, description, instructions });
    }
  }

  return result;
}

interface PlannedTextFile {
  readonly path: string;
  readonly relativePath: string;
  readonly content: string;
}

async function planStarterProfileFiles(
  repoRoot: string,
  force = false,
): Promise<PlannedTextFile[]> {
  const definitionsDir = join(repoRoot, '.nevo', 'agents', 'definitions');
  if (existsSync(definitionsDir)) {
    return [];
  }

  const seeds = await readStarterArchetypes();
  const planned: PlannedTextFile[] = [];
  for (const seed of seeds) {
    const instructionRel = `.nevo/agents/instructions/${seed.id}.md`;
    const definitionRel = `.nevo/agents/definitions/${seed.id}.yaml`;
    const instructionAbs = join(repoRoot, instructionRel);
    const definitionAbs = join(repoRoot, definitionRel);
    const definitionYaml = stringify(
      {
        version: 1,
        id: `nevo-agents:${seed.id}`,
        name: seed.title,
        description: seed.description,
        selection: { modes: ['explicit', 'automatic'] },
        knowledge: { required: [] },
        instructions: [
          {
            id: 'role',
            title: `${seed.title} role`,
            source: `../instructions/${seed.id}.md`,
            required: true,
            applies: 'always',
            delivery: 'inline',
          },
        ],
      },
      { lineWidth: 0 },
    );

    if (!existsSync(instructionAbs) || force) {
      planned.push({
        path: instructionAbs,
        relativePath: instructionRel,
        content: `${seed.instructions}\n`,
      });
    }

    if (!existsSync(definitionAbs) || force) {
      planned.push({
        path: definitionAbs,
        relativePath: definitionRel,
        content: definitionYaml,
      });
    }
  }

  return planned;
}

export async function tryOpenEngineForAgents(
  cwd: string,
  projectRoot?: string,
): Promise<{ readonly root: string; readonly engine?: SpecFlowEngine }> {
  try {
    const engine = await openSpecFlowEngine({
      cwd,
      ...(projectRoot !== undefined ? { projectRoot } : {}),
    });

    return { root: engine.context.project.homeRoot, engine };
  } catch (error) {
    if (
      projectRoot === undefined &&
      error instanceof ProjectHomeError &&
      error.code === 'PROJECT_HOME_NOT_FOUND'
    ) {
      const layout = await resolveProjectLayout(cwd);

      return { root: layout.root };
    }

    throw error;
  }
}

export interface InstallSkillOptions {
  readonly cwd: string;
  readonly projectRoot?: string;
  readonly providers: readonly Provider[];
  readonly force?: boolean;
  readonly dryRun?: boolean;
}

export interface InstallSkillResult {
  readonly root: string;
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
  readonly skippedEdited: readonly string[];
  readonly commit?: InstalledCommit;
}

export async function installPortableSkill(
  options: InstallSkillOptions,
): Promise<InstallSkillResult> {
  const { root, engine } = await tryOpenEngineForAgents(options.cwd, options.projectRoot);
  const files = expectedPortableSkillFiles(root, options.providers);
  const relativePaths = files.map((file) => relative(root, file.path).replaceAll('\\', '/'));

  if (options.dryRun) {
    const { written, unchanged, skippedEdited } = writeManagedSkillFiles(root, files, {
      ...(options.force ? { force: true } : {}),
      dryRun: true,
    });

    return { root, written, unchanged, skippedEdited };
  }

  if (engine) {
    await assertDefinitionsCommittable(engine, relativePaths);
  }

  const writeFiles = () =>
    writeManagedSkillFiles(root, files, {
      ...(options.force ? { force: true } : {}),
    });
  const { writtenContents, ...result } = engine
    ? await admitProjectWrite(engine, writeFiles)
    : writeFiles();

  const commit =
    engine && result.written.length > 0
      ? await commitInstalledDefinitions(engine, writtenContents)
      : undefined;

  return {
    root,
    ...result,
    ...(commit ? { commit } : {}),
  };
}

export interface BootstrapAgentsOptions {
  readonly cwd: string;
  readonly projectRoot?: string;
  readonly providers: readonly Provider[];
  readonly content: ContentMode;
  readonly force?: boolean;
  readonly dryRun?: boolean;
  readonly commit?: boolean;
}

export interface BootstrapAgentsResult {
  readonly root: string;
  readonly written: readonly string[];
  readonly skippedEdited: readonly string[];
  readonly commit?: InstalledCommit;
}

export async function bootstrapAgents(
  options: BootstrapAgentsOptions,
): Promise<BootstrapAgentsResult> {
  const { root, engine } = await tryOpenEngineForAgents(options.cwd, options.projectRoot);
  const plannedFiles: PlannedTextFile[] = [];

  const agentsMdPath = join(root, 'AGENTS.md');
  const existingAgentsMd = existsSync(agentsMdPath)
    ? readFileSync(agentsMdPath, 'utf8')
    : undefined;
  const mergedAgentsMd = mergeAgentsMd(existingAgentsMd);
  if (mergedAgentsMd.changed) {
    plannedFiles.push({
      path: agentsMdPath,
      relativePath: 'AGENTS.md',
      content: mergedAgentsMd.content,
    });
  }

  const instructionsPath = join(root, '.nevo', 'agent-instructions.md');
  if (!existsSync(instructionsPath) || options.force) {
    plannedFiles.push({
      path: instructionsPath,
      relativePath: '.nevo/agent-instructions.md',
      content: STARTER_AGENT_INSTRUCTIONS,
    });
  }

  const starterFiles = await planStarterProfileFiles(root, options.force === true);
  plannedFiles.push(...starterFiles);

  const portableFiles = expectedPortableSkillFiles(root, options.providers);
  const hasDefinitions = existsSync(join(root, '.nevo', 'agents', 'definitions'));
  const dryRunBuild = hasDefinitions
    ? buildAgents(root, options.providers, options.content, {
        ...(options.force ? { force: true } : {}),
        dryRun: true,
        includePortableSkill: true,
      })
    : undefined;
  const existingAgentSkillPaths = hasDefinitions
    ? expectedFiles(root, options.providers, options.content).map((file) =>
        relative(root, file.path).replaceAll('\\', '/'),
      )
    : starterFiles
        .filter((file) => file.relativePath.endsWith('.yaml'))
        .flatMap((file) => {
          const id = file.relativePath
            .split('/')
            .pop()!
            .replace(/\.yaml$/u, '');

          return uniqueProviderRoots(options.providers).map(
            (providerRoot) => `${providerRoot}/nevo-agents-${id}/SKILL.md`,
          );
        });
  const candidateCommitPaths = [
    ...new Set([
      ...plannedFiles.map((file) => file.relativePath),
      ...existingAgentSkillPaths,
      ...(dryRunBuild ? dryRunBuild.removed : []),
      ...portableFiles.map((file) => relative(root, file.path).replaceAll('\\', '/')),
    ]),
  ];

  if (options.dryRun) {
    const skillPreview = writeManagedSkillFiles(root, portableFiles, {
      ...(options.force ? { force: true } : {}),
      dryRun: true,
    });

    return {
      root,
      written: [
        ...plannedFiles.map((file) => file.relativePath),
        ...(dryRunBuild
          ? dryRunBuild.written
          : [...existingAgentSkillPaths, ...skillPreview.written]),
      ],
      skippedEdited: dryRunBuild ? dryRunBuild.skippedEdited : skillPreview.skippedEdited,
    };
  }

  if (engine && options.commit !== false) {
    for (const file of plannedFiles) {
      if (existsSync(file.path) && (await hasUncommittedChanges(root, file.relativePath))) {
        throw new Error(
          `Cannot modify ${file.relativePath}: it has uncommitted changes. Commit or stash them first, then run "nevo-specflow agents bootstrap" again.`,
        );
      }
    }

    await assertDefinitionsCommittable(engine, candidateCommitPaths);
  }

  const applyBootstrap = () => {
    const contents = new Map<string, string>();
    for (const file of plannedFiles) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content, 'utf8');
      contents.set(file.relativePath, sha256Of(file.content));
    }

    const buildResult = buildAgents(root, options.providers, options.content, {
      ...(options.force ? { force: true } : {}),
      includePortableSkill: true,
    });
    for (const [path, sha256] of buildResult.writtenContents) {
      contents.set(path, sha256);
    }

    return { contents, buildResult };
  };

  const { contents, buildResult } =
    engine && options.commit !== false
      ? await admitProjectWrite(engine, applyBootstrap)
      : applyBootstrap();

  const written = [...contents.keys()];
  const committable = new Map<string, string | null>(contents);
  if (engine && options.commit !== false) {
    for (const removedPath of buildResult.removed) {
      if (await isGitTracked(root, removedPath)) {
        committable.set(removedPath, null);
      }
    }
  }

  const commit =
    engine && options.commit !== false && committable.size > 0
      ? await commitInstalledDefinitions(engine, committable)
      : undefined;

  return {
    root,
    written,
    skippedEdited: buildResult.skippedEdited,
    ...(commit ? { commit } : {}),
  };
}
