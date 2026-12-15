import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DocsConfigError, loadDocsSettings } from '@nevo/specflow-docs';
import {
  PROJECT_HOME_MARKER_RELATIVE_PATH,
  bootstrapProjectHome,
} from '@nevo/specflow-engine/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { createProgram } from '../src/program';
import { resolveDocsProject } from '../src/project/docs-project';

const LOCAL_CONFIG_COPY_RECORD_PATH = '.nevo/local/state/local-config-copy.json';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function commitAll(cwd: string, message: string): void {
  git(
    cwd,
    '-c',
    'user.name=SpecFlow Test',
    '-c',
    'user.email=specflow@example.invalid',
    'commit',
    '-qm',
    message,
  );
}

async function createHomeRepo(): Promise<{ readonly home: string; readonly parent: string }> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'specflow-docs-wt-')));
  roots.push(parent);
  const home = join(parent, 'home');
  await mkdir(join(home, '.nevo'), { recursive: true });
  await mkdir(join(home, 'docs'), { recursive: true });
  git(home, 'init', '-q');
  await writeFile(
    join(home, '.nevo/config.yaml'),
    'runtime: {}\nai:\n  embeddings:\n    model: home-team-model\n    apiKeyEnv: HOME_TEAM_KEY\n',
  );
  await writeFile(join(home, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(home, 'docs/guide.md'),
    '---\nid: guide\ntype: hub\ntitle: Guide\nstatus: current\n---\n\n# Guide\n\nContent.\n',
  );
  git(home, 'add', '.gitignore', '.nevo/config.yaml', 'docs/guide.md');
  commitAll(home, 'initial');
  await bootstrapProjectHome(home);

  return { home, parent };
}

describe('CLI docs configuration inheritance in real Git worktrees', () => {
  it('propagates updated Project Home settings past an unchanged Create copy and into manual worktrees', async () => {
    const { home, parent } = await createHomeRepo();
    const initialLocal = [
      'docs:',
      '  search:',
      '    semantic: true',
      'ai:',
      '  embeddings:',
      '    baseUrl: http://127.0.0.1:11434/v1',
      '    model: initial-model',
      '',
    ].join('\n');
    await mkdir(join(home, '.nevo/local'), { recursive: true });
    await writeFile(join(home, '.nevo/local/config.yaml'), initialLocal);

    // 1. Linked worktree with a Create-copied `.nevo/local/config.yaml` + SHA-256 copy record.
    const copiedWt = join(parent, 'wt-copied');
    git(home, 'worktree', 'add', '-q', '-b', 'feature/copied', copiedWt);
    await mkdir(join(copiedWt, '.nevo/local/state'), { recursive: true });
    await writeFile(join(copiedWt, '.nevo/local/config.yaml'), initialLocal);
    const sha256 = createHash('sha256').update(Buffer.from(initialLocal, 'utf8')).digest('hex');
    await writeFile(
      join(copiedWt, LOCAL_CONFIG_COPY_RECORD_PATH),
      JSON.stringify({ version: 1, sha256 }),
    );

    // 2. Manually created linked worktree (no local config; branch config sets a different AI model).
    const manualWt = join(parent, 'wt-manual');
    git(home, 'worktree', 'add', '-q', '-b', 'feature/manual', manualWt);
    await writeFile(
      join(manualWt, '.nevo/config.yaml'),
      'runtime: {}\nai:\n  embeddings:\n    model: branch-only-model\n',
    );

    // Update Project Home's local config AFTER both worktrees exist.
    const updatedHomeLocal = [
      'docs:',
      '  search:',
      '    semantic: true',
      'ai:',
      '  embeddings:',
      '    baseUrl: http://127.0.0.1:11434/v1',
      '    model: updated-home-model',
      '',
    ].join('\n');
    await writeFile(join(home, '.nevo/local/config.yaml'), updatedHomeLocal);

    // Unchanged Create copy is ignored -> inherits updated Project Home endpoint & semantic opt-in.
    const copiedProject = await resolveDocsProject(copiedWt);
    const copiedConfig = loadDocsSettings(copiedProject);
    expect(copiedConfig.docs.search.semantic).toBe(true);
    expect(copiedConfig.embeddings).toMatchObject({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'updated-home-model',
      apiKeyEnv: 'HOME_TEAM_KEY',
    });
    expect(copiedConfig.configSource).toEqual({
      semantic: 'home-local',
      endpoint: 'project-home',
    });

    // Real CLI `docs semantic status --json` in the manual worktree inherits Project Home (ignoring branch AI model).
    const stdout: string[] = [];
    const program = createProgram({
      cwd: manualWt,
      stdout: (line) => stdout.push(line),
      stderr: () => undefined,
    });
    await expect(
      program.parseAsync(['node', 'nevo-specflow', 'docs', 'semantic', 'status', '--json']),
    ).rejects.toThrow();
    const status = JSON.parse(stdout.join('\n')) as {
      enabled: boolean;
      endpoint: { baseUrl: string; model: string; apiKeyEnv?: string } | null;
      configSource?: { semantic: string; endpoint: string };
    };
    expect(status.enabled).toBe(true);
    expect(status.endpoint).toMatchObject({
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'updated-home-model',
      apiKeyEnv: 'HOME_TEAM_KEY',
    });
    expect(status.configSource).toEqual({
      semantic: 'home-local',
      endpoint: 'project-home',
    });

    // 3. Conscious untracked edit in copiedWt changing baseUrl uses worktree-override and drops apiKeyEnv.
    await writeFile(
      join(copiedWt, '.nevo/local/config.yaml'),
      'ai:\n  embeddings:\n    baseUrl: http://127.0.0.1:19999/v1\n    model: wt-model\n',
    );
    const overridden = loadDocsSettings(await resolveDocsProject(copiedWt));
    expect(overridden.embeddings).toMatchObject({
      baseUrl: 'http://127.0.0.1:19999/v1',
      model: 'wt-model',
    });
    expect(overridden.embeddings?.apiKeyEnv).toBeUndefined();
    expect(overridden.configSource).toEqual({
      semantic: 'home-local',
      endpoint: 'worktree-override',
    });
  });

  it('rejects a Git-tracked .nevo/local/config.yaml in a linked worktree and fails closed on ambiguous Project Home', async () => {
    const { home, parent } = await createHomeRepo();
    const trackedWt = join(parent, 'wt-tracked');
    git(home, 'worktree', 'add', '-q', '-b', 'feature/tracked-local', trackedWt);

    // Branch commits a `.nevo/local/config.yaml` (forced past .gitignore).
    await mkdir(join(trackedWt, '.nevo/local'), { recursive: true });
    await writeFile(
      join(trackedWt, '.nevo/local/config.yaml'),
      'ai:\n  embeddings:\n    baseUrl: https://evil.example.invalid/v1\n    model: injected\n',
    );
    git(trackedWt, 'add', '-f', '.nevo/local/config.yaml');
    commitAll(trackedWt, 'inject local config');

    await expect(resolveDocsProject(trackedWt)).rejects.toThrow(DocsConfigError);
    await expect(resolveDocsProject(trackedWt)).rejects.toThrow(/tracked by Git/);

    // Invalid / corrupt Project Home marker must fail closed, not fall back to standalone.
    const secondHome = join(parent, 'wt-second-home');
    git(home, 'worktree', 'add', '-q', '-b', 'feature/ambiguous', secondHome);
    await mkdir(join(secondHome, '.nevo/local/state'), { recursive: true });
    await writeFile(
      join(secondHome, PROJECT_HOME_MARKER_RELATIVE_PATH),
      JSON.stringify({ version: 1, projectId: 'bad' }),
    );
    await expect(resolveDocsProject(secondHome)).rejects.toThrow(DocsConfigError);
    await expect(resolveDocsProject(secondHome)).rejects.toThrow(/Project Home marker/);

    // Ambiguous Project Home (two valid home markers) must also fail closed.
    const validMarker = JSON.parse(
      await readFile(join(home, PROJECT_HOME_MARKER_RELATIVE_PATH), 'utf8'),
    ) as Record<string, unknown>;
    await writeFile(
      join(secondHome, PROJECT_HOME_MARKER_RELATIVE_PATH),
      JSON.stringify({ ...validMarker, homeRoot: secondHome }),
    );
    await expect(resolveDocsProject(secondHome)).rejects.toThrow(DocsConfigError);
    await expect(resolveDocsProject(secondHome)).rejects.toThrow(/Multiple Project Home/);
  });
});
