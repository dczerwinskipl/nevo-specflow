import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CommanderError } from 'commander';
import { build } from 'esbuild';
import { afterEach, describe, expect, it } from 'vitest';

import { ReportedFailure, commanderExitCode } from '../src/exit-code';
import { createProgram } from '../src/program';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
});

async function runCli(cwd: string, args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const program = createProgram({
    cwd,
    osUser: 'tester',
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });

  try {
    await program.parseAsync(['node', 'nevo-specflow', ...args]);

    return { out, err, exit: 0 };
  } catch (error) {
    if (error instanceof CommanderError) {
      return { out, err, exit: commanderExitCode(error) };
    }

    if (error instanceof ReportedFailure) {
      return { out, err, exit: error.exitCode };
    }

    throw error;
  }
}

describe('structured input CLI diagnostics (#469)', () => {
  it('prints an actionable stderr diagnostic and exits 2 for malformed YAML in workflow finish --tasks-file without side effects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'specflow-structured-cli-'));
    roots.push(root);
    await writeFile(join(root, 'bad-tasks.yaml'), '- id: task-1\n  summary: unquoted: colon\n');

    const result = await runCli(root, [
      'workflow',
      'finish',
      'spec-1',
      '--step',
      'breakdown',
      '--attempt',
      '1',
      '--tasks-file',
      'bad-tasks.yaml',
    ]);

    expect(result.exit).toBe(2);
    expect(result.out).toEqual([]);
    expect(result.err).toHaveLength(1);
    expect(result.err[0]).toContain('--tasks-file');
    expect(result.err[0]).toContain('bad-tasks.yaml');
    expect(result.err[0]).toContain('Invalid YAML or JSON');
    expect(result.err[0]).not.toContain('    at ');
    expect(await readdir(root)).toEqual(['bad-tasks.yaml']);
  });

  it('prints an actionable stderr diagnostic and exits 2 for missing files in workflow finish --tasks-file and --task-decisions-file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'specflow-structured-cli-'));
    roots.push(root);

    const missingTasks = await runCli(root, [
      'workflow',
      'finish',
      'spec-1',
      '--step',
      'breakdown',
      '--attempt',
      '1',
      '--tasks-file',
      'missing-tasks.yaml',
    ]);
    expect(missingTasks.exit).toBe(2);
    expect(missingTasks.err).toHaveLength(1);
    expect(missingTasks.err[0]).toContain('--tasks-file');
    expect(missingTasks.err[0]).toContain('missing-tasks.yaml');
    expect(missingTasks.err[0]).toContain('Cannot read');

    const missingDecisions = await runCli(root, [
      'workflow',
      'finish',
      'spec-1',
      '--step',
      'confirmation',
      '--attempt',
      '1',
      '--task-decisions-file',
      'missing-decisions.yaml',
    ]);
    expect(missingDecisions.exit).toBe(2);
    expect(missingDecisions.err).toHaveLength(1);
    expect(missingDecisions.err[0]).toContain('--task-decisions-file');
    expect(missingDecisions.err[0]).toContain('missing-decisions.yaml');
    expect(missingDecisions.err[0]).toContain('Cannot read');
    expect(await readdir(root)).toEqual([]);
  });

  it('prints an actionable stderr diagnostic and exits 2 for malformed or non-list --context-file in tasks create', async () => {
    const root = await mkdtemp(join(tmpdir(), 'specflow-structured-cli-'));
    roots.push(root);
    await writeFile(join(root, 'bad-context.yaml'), 'kind: path\npath: a: b\n');
    await writeFile(join(root, 'object-context.yaml'), 'kind: path\npath: README.md\n');

    const badYaml = await runCli(root, [
      'tasks',
      'create',
      'spec-1',
      '--id',
      't1',
      '--title',
      'Task 1',
      '--type',
      'implementation',
      '--context-file',
      'bad-context.yaml',
    ]);
    expect(badYaml.exit).toBe(2);
    expect(badYaml.err).toHaveLength(1);
    expect(badYaml.err[0]).toContain('--context-file');
    expect(badYaml.err[0]).toContain('bad-context.yaml');
    expect(badYaml.err[0]).toContain('Invalid YAML or JSON');

    const nonList = await runCli(root, [
      'tasks',
      'create',
      'spec-1',
      '--id',
      't1',
      '--title',
      'Task 1',
      '--type',
      'implementation',
      '--context-file',
      'object-context.yaml',
    ]);
    expect(nonList.exit).toBe(2);
    expect(nonList.err).toHaveLength(1);
    expect(nonList.err[0]).toContain('--context-file');
    expect(nonList.err[0]).toContain('object-context.yaml');
    expect(nonList.err[0]).toContain('expected a list');
    expect(await readdir(root)).toEqual(['bad-context.yaml', 'object-context.yaml']);
  });

  it('exits 2 with stderr diagnostic and no side effects when invoked through the real bin.ts executable boundary', async () => {
    const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const bundleDir = await mkdtemp(join(tmpdir(), 'specflow-bin-bundle-'));
    const workDir = await mkdtemp(join(tmpdir(), 'specflow-bin-work-'));
    roots.push(bundleDir, workDir);

    const outfile = join(bundleDir, 'bin.mjs');
    await build({
      entryPoints: [join(pkgRoot, 'src', 'bin.ts')],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node24',
      packages: 'bundle',
      banner: {
        js: "import { createRequire as __nevoCreateRequire } from 'node:module'; const require = __nevoCreateRequire(import.meta.url);",
      },
      outfile,
      logLevel: 'silent',
    });

    await writeFile(join(workDir, 'bad-tasks.yaml'), '- id: task-1\n  summary: unquoted: colon\n');
    const child = spawnSync(
      process.execPath,
      [
        outfile,
        'workflow',
        'finish',
        'spec-1',
        '--step',
        'breakdown',
        '--attempt',
        '1',
        '--tasks-file',
        'bad-tasks.yaml',
      ],
      { cwd: workDir, encoding: 'utf8' },
    );

    expect(child.stderr).toContain('--tasks-file');
    expect(child.stderr.match(/--tasks-file/gu)).toHaveLength(1);
    expect(child.stderr).toContain('bad-tasks.yaml');
    expect(child.stderr).toContain('Invalid YAML or JSON');
    expect(child.stderr).not.toContain('    at ');
    expect(child.status).toBe(2);
    expect(child.stdout).toBe('');
    expect(await readdir(workDir)).toEqual(['bad-tasks.yaml']);

    // Options that exclude each other, refused by Commander and by the action of a command.
    for (const [args, message] of [
      [
        ['specs', 'close', 'spec-1', '--yes', '--keep-worktree', '--copy-files'],
        "error: option '--keep-worktree' cannot be used with option '--copy-files'\n",
      ],
      [
        ['definitions', 'install', 'document-type/note', '--add-missing'],
        'error: Name definitions or use --add-missing, not both.\n',
      ],
    ] as const) {
      const refused = spawnSync(process.execPath, [outfile, ...args], {
        cwd: workDir,
        encoding: 'utf8',
      });
      expect(refused).toMatchObject({ status: 2, stdout: '', stderr: message });
    }
  });
});
