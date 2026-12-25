import { PORTABLE_SKILL_NAME, type ContentMode } from '@nevo/specflow-engine';
import { Command, InvalidArgumentError } from 'commander';

import { ReportedFailure } from '../exit-code';
import { bootstrapAgents, installPortableSkill, tryOpenEngineForAgents } from './bootstrap';
import { buildAgents, checkAgents, parseProviders } from './generate';
import { renderPortableSkillSource } from './portable-skill';

export interface AgentsCommandContext {
  readonly cwd: string;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

function parseContentMode(value: string): ContentMode {
  if (value === 'embed' || value === 'reference') {
    return value;
  }

  throw new InvalidArgumentError(`--content must be 'embed' or 'reference'`);
}

export function createAgentsCommand(context: AgentsCommandContext): Command {
  const agents = new Command('agents').description(
    'Validate, compile, and bootstrap agent instructions, profiles, and provider skills',
  );

  const emit = (json: boolean | undefined, value: unknown, lines: readonly string[]): void => {
    if (json) {
      context.stdout(JSON.stringify(value));
    } else {
      for (const line of lines) {
        context.stdout(line);
      }
    }
  };

  agents
    .command('build')
    .description('Build generated provider skills from canonical agent definitions')
    .option('--providers <providers>', 'comma-separated: claude,codex,antigravity')
    .option(
      '--content <mode>',
      'delivery for instructions declared as auto: embed or reference',
      'embed',
    )
    .option('--force', 'Overwrite generated skill files even if edited by hand')
    .option('--dry-run', 'Show what would be written without changing files')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .action(
      async (options: {
        providers?: string;
        content: string;
        force?: boolean;
        dryRun?: boolean;
        projectRoot?: string;
        json?: boolean;
      }) => {
        const providers = parseProviders(options.providers);
        const content = parseContentMode(options.content);
        const { root } = await tryOpenEngineForAgents(context.cwd, options.projectRoot);
        const result = buildAgents(root, providers, content, {
          ...(options.force ? { force: true } : {}),
          ...(options.dryRun ? { dryRun: true } : {}),
        });

        emit(
          options.json,
          { root, providers, content, dryRun: options.dryRun === true, ...result },
          [
            `OK — built ${providers.join(', ')} agent projections (${content})`,
            ...(result.written.length > 0 ? [`Written: ${result.written.length}`] : []),
            ...(result.removed.length > 0 ? [`Removed: ${result.removed.length}`] : []),
            ...result.skippedEdited.map(
              (path) => `  kept (edited): ${path} (use --force to overwrite)`,
            ),
          ],
        );
      },
    );

  agents
    .command('check')
    .description('Fail when generated provider skills are missing, stale, or hand-edited')
    .option('--providers <providers>', 'comma-separated: claude,codex,antigravity')
    .option(
      '--content <mode>',
      'delivery for instructions declared as auto: embed or reference',
      'embed',
    )
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .action(
      async (options: {
        providers?: string;
        content: string;
        projectRoot?: string;
        json?: boolean;
      }) => {
        const providers = parseProviders(options.providers);
        const content = parseContentMode(options.content);
        const { root } = await tryOpenEngineForAgents(context.cwd, options.projectRoot);
        const problems = checkAgents(root, providers, content);

        if (problems.length > 0) {
          if (options.json) {
            context.stdout(JSON.stringify({ ok: false, root, providers, content, problems }));
          } else {
            for (const problem of problems) {
              context.stderr(problem);
            }
          }

          throw new ReportedFailure('Generated agent projections are missing or stale.', 1);
        }

        emit(options.json, { ok: true, root, providers, content, problems: [] }, [
          `OK — generated agent projections are current (${content})`,
        ]);
      },
    );

  agents
    .command('bootstrap')
    .description(
      'Bootstrap AGENTS.md, .nevo/agent-instructions.md, starter profiles, and the portable skill',
    )
    .option('--providers <providers>', 'comma-separated: claude,codex,antigravity')
    .option(
      '--content <mode>',
      'delivery for instructions declared as auto: embed or reference',
      'embed',
    )
    .option('--force', 'Overwrite existing .nevo/agent-instructions.md and edited skills')
    .option('--dry-run', 'Show what would be written without changing files')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .action(
      async (options: {
        providers?: string;
        content: string;
        force?: boolean;
        dryRun?: boolean;
        projectRoot?: string;
        json?: boolean;
      }) => {
        const providers = parseProviders(options.providers);
        const content = parseContentMode(options.content);
        const result = await bootstrapAgents({
          cwd: context.cwd,
          ...(options.projectRoot !== undefined ? { projectRoot: options.projectRoot } : {}),
          providers,
          content,
          ...(options.force ? { force: true } : {}),
          ...(options.dryRun ? { dryRun: true } : {}),
        });

        emit(options.json, { dryRun: options.dryRun === true, ...result }, [
          `Project root: ${result.root}`,
          ...(options.dryRun
            ? ['Dry run: nothing was written.', ...result.written.map((path) => `  write ${path}`)]
            : [
                result.written.length === 0
                  ? 'Agent bootstrap is already up to date.'
                  : `Bootstrapped ${result.written.length} files.`,
                ...result.written.map((path) => `  ${path}`),
              ]),
          ...result.skippedEdited.map(
            (path) => `  kept (edited): ${path} (use --force to overwrite)`,
          ),
          ...(result.commit
            ? [`Committed ${result.commit.paths.length} files as ${result.commit.sha.slice(0, 7)}.`]
            : []),
        ]);
      },
    );

  const skill = new Command('skill').description(
    'Inspect or install the portable nevo-specflow skill for external agents',
  );

  skill
    .command('show')
    .description('Print the portable nevo-specflow skill source')
    .option('--json', 'Print the result as JSON')
    .action((options: { json?: boolean }) => {
      const content = renderPortableSkillSource();
      if (options.json) {
        context.stdout(JSON.stringify({ name: PORTABLE_SKILL_NAME, content }));
      } else {
        context.stdout(content.trimEnd());
      }
    });

  skill
    .command('install')
    .description('Install or update the portable nevo-specflow skill for supported providers')
    .option('--providers <providers>', 'comma-separated: claude,codex,antigravity')
    .option('--force', 'Overwrite hand-edited nevo-specflow skill files')
    .option('--dry-run', 'Show what would be written without changing files')
    .option('--project-root <path>', 'Require this verified Project Home root')
    .option('--json', 'Print the result as JSON')
    .action(
      async (options: {
        providers?: string;
        force?: boolean;
        dryRun?: boolean;
        projectRoot?: string;
        json?: boolean;
      }) => {
        const providers = parseProviders(options.providers);
        const result = await installPortableSkill({
          cwd: context.cwd,
          ...(options.projectRoot !== undefined ? { projectRoot: options.projectRoot } : {}),
          providers,
          ...(options.force ? { force: true } : {}),
          ...(options.dryRun ? { dryRun: true } : {}),
        });

        emit(options.json, { dryRun: options.dryRun === true, providers, ...result }, [
          `Project root: ${result.root}`,
          ...(options.dryRun
            ? ['Dry run: nothing was written.', ...result.written.map((path) => `  write ${path}`)]
            : [
                result.written.length === 0
                  ? 'Portable skill is already up to date.'
                  : `Installed ${result.written.length} skill files.`,
                ...result.written.map((path) => `  ${path}`),
              ]),
          ...result.skippedEdited.map(
            (path) => `  kept (edited): ${path} (use --force to overwrite)`,
          ),
          ...(result.commit
            ? [`Committed ${result.commit.paths.length} files as ${result.commit.sha.slice(0, 7)}.`]
            : []),
        ]);
      },
    );

  agents.addCommand(skill);

  return agents;
}
