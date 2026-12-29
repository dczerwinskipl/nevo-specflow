import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { commandPathsInsideWorkspace, isWorkspaceRoot } from './command-paths';

/** A file system where `links` maps a real-path prefix to its target and `missing` does not exist. */
function files(links: Record<string, string> = {}, missing: string[] = []) {
  return {
    realpath(path: string) {
      if (missing.some((entry) => path.toLowerCase().startsWith(entry.toLowerCase()))) {
        return Promise.reject(new Error('ENOENT'));
      }

      for (const [from, to] of Object.entries(links)) {
        if (path.toLowerCase().startsWith(from.toLowerCase())) {
          return Promise.resolve(to + path.slice(from.length));
        }
      }

      return Promise.resolve(path);
    },
  };
}

interface Paths {
  cd?: string;
  outputs?: string[];
  inputs?: string[];
}
const of = (paths: Paths) => ({ outputs: [], inputs: [], ...paths });

describe('commandPathsInsideWorkspace', () => {
  const posixRoot = '/work/repo';
  const windowsRoot = 'C:\\work\\repo';
  const posix = (paths: Paths, fs = files()) =>
    commandPathsInsideWorkspace(of(paths), posixRoot, 'linux', fs);
  const windows = (paths: Paths) =>
    commandPathsInsideWorkspace(of(paths), windowsRoot, 'win32', files());

  it.each<Paths>([
    {},
    { cd: '/work/repo' },
    { cd: '/work/repo/specs', inputs: ['a.md'] },
    { cd: '/work/repo', outputs: ['.nevo/local/scratch/out.json'] },
    { outputs: ['/work/repo/.nevo/local/scratch/sub/out.json'] },
    { inputs: ['/work/repo/specs/a.md'] },
  ])('approves %j', async (paths) => {
    expect(await posix(paths)).toBe(true);
  });

  it.each<Paths>([
    // The cd folder outside the worktree, or relative (the judge refuses those; the host does too).
    { cd: '/work' },
    { cd: '/work/repo-other' },
    { cd: 'specs' },
    // Output only into the scratch folder: never .git, its hooks, other .nevo files or elsewhere.
    { cd: '/work/repo', outputs: ['.git'] },
    { cd: '/work/repo', outputs: ['.git/hooks/pre-commit'] },
    { cd: '/work/repo', outputs: ['.nevo/config.yaml'] },
    { cd: '/work/repo', outputs: ['.nevo/local/scratch'] },
    { cd: '/work/repo', outputs: ['out.json'] },
    { outputs: ['/home/me/.bashrc'] },
    // File options and input redirections inside the worktree only.
    { inputs: ['/home/me/.ssh/id_rsa'] },
    { cd: '/work/repo/specs', inputs: ['../../other/x.md'] },
    // The shell's folder is unknown without a leading absolute cd: relative paths are refused.
    { outputs: ['.nevo/local/scratch/out.json'] },
    { inputs: ['.nevo/local/scratch/d.md'] },
  ])('refuses %j', async (paths) => {
    expect(await posix(paths)).toBe(false);
  });

  it('refuses a link inside the worktree that points out of it, also for a file not yet written', async () => {
    const linked = files(
      { '/work/repo/.nevo/local/scratch': '/elsewhere', '/work/repo/out': '/elsewhere' },
      ['/elsewhere/new.json'],
    );
    expect(await posix({ cd: '/work/repo/out' }, linked)).toBe(false);
    expect(await posix({ outputs: ['/work/repo/.nevo/local/scratch/new.json'] }, linked)).toBe(
      false,
    );
    expect(await posix({ inputs: ['/work/repo/out/new.json'] }, linked)).toBe(false);
  });

  it('reads Windows, Git Bash and mixed drive forms, case-insensitively, and refuses other roots', async () => {
    expect(await windows({ cd: '/c/work/repo/specs' })).toBe(true);
    expect(await windows({ cd: 'c:/WORK/Repo', outputs: ['.nevo/local/scratch/out.json'] })).toBe(
      true,
    );
    expect(await windows({ inputs: ['C:\\work\\repo\\.nevo\\local\\scratch\\t.yaml'] })).toBe(true);
    expect(await windows({ cd: '/d/work/repo' })).toBe(false);
    expect(await windows({ inputs: ['C:/Users/me/.ssh/id_rsa'] })).toBe(false);
    expect(await windows({ inputs: ['/c/Users/me/.ssh/id_rsa'] })).toBe(false);
    expect(await windows({ inputs: ['C:\\Users\\me\\.ssh\\id_rsa'] })).toBe(false);
    expect(await windows({ outputs: ['/tmp/out.json'] })).toBe(false);
    expect(await windows({ outputs: ['C:\\work\\repo\\.git\\hooks\\x'] })).toBe(false);
  });

  it('refuses `..` after a link and a cd through a link (the kernel follows the link first)', async () => {
    const linked = files({
      '/work/repo/.nevo/local/scratch/l': '/work/repo/x1',
      '/work/repo/.nevo/local/scratch/m': '/home/me/.config/sub',
    });
    // cd into a linked folder, then `..` from where the link really points: .git/config.
    expect(
      await posix({ cd: '/work/repo/.nevo/local/scratch/l', outputs: ['../.git/config'] }, linked),
    ).toBe(false);
    expect(await posix({ outputs: ['/work/repo/.nevo/local/scratch/m/../x'] }, linked)).toBe(false);
    // Any `..`, even one that would stay inside, and a cd through a link without one.
    expect(await posix({ cd: '/work/repo', inputs: ['specs/../a.md'] })).toBe(false);
    expect(await posix({ cd: '/work/repo/.nevo/local/scratch/l' }, linked)).toBe(false);
  });

  it('refuses the same on Windows, and device names or streams in scratch outputs', async () => {
    const linked = files({ 'C:\\work\\repo\\.nevo\\local\\scratch\\l': 'C:\\work\\repo\\x1' });
    const judge = (paths: Paths) =>
      commandPathsInsideWorkspace(of(paths), windowsRoot, 'win32', linked);
    expect(
      await judge({ cd: 'C:/work/repo/.nevo/local/scratch/l', outputs: ['..\\.git\\config'] }),
    ).toBe(false);
    expect(await judge({ outputs: ['C:\\work\\repo\\.nevo\\local\\scratch\\l\\..\\x'] })).toBe(
      false,
    );
    expect(await judge({ cd: '/c/work/repo/.nevo/local/scratch/l' })).toBe(false);
    for (const output of ['NUL', 'con.txt', 'COM1', 'a.md:secret', 'sub/lpt9']) {
      expect(
        await windows({ cd: '/c/work/repo', outputs: [`.nevo/local/scratch/${output}`] }),
      ).toBe(false);
    }

    expect(await windows({ cd: '/c/work/repo', outputs: ['.nevo/local/scratch/console.md'] })).toBe(
      true,
    );
  });

  it('approves a cd into a worktree written in another form of its folder, never through a link inside it', async () => {
    // A Windows 8.3 short name (`RUNNER~1` on CI runners) or a linked parent folder: the real path
    // of the worktree differs from how the host names it.
    // The first matching prefix wins: the link inside the worktree before the worktree's alias.
    const aliased = files({
      'C:\\Users\\RUNNER~1\\repo\\.nevo\\local\\scratch\\l': 'C:\\Users\\runneradmin\\repo\\x1',
      'C:\\Users\\RUNNER~1': 'C:\\Users\\runneradmin',
    });
    const judge = (paths: Paths) =>
      commandPathsInsideWorkspace(of(paths), 'C:\\Users\\RUNNER~1\\repo', 'win32', aliased);
    expect(
      await judge({ cd: 'C:/Users/RUNNER~1/repo', outputs: ['.nevo/local/scratch/out.json'] }),
    ).toBe(true);
    expect(await judge({ cd: 'C:/Users/RUNNER~1/repo/specs' })).toBe(true);
    expect(await judge({ cd: 'C:/Users/RUNNER~1/repo/.nevo/local/scratch/l' })).toBe(false);
    // The real form of a worktree the host names otherwise is not the worktree as written.
    expect(await judge({ cd: 'C:/Users/runneradmin/repo' })).toBe(false);
  });

  it('fails closed when the worktree itself cannot be resolved', async () => {
    expect(await posix({ cd: '/work/repo' }, files({}, ['/work']))).toBe(false);
  });

  it('does not apply Git Bash /c/... drive translation in PowerShell mode on Windows', async () => {
    const powershell = (paths: Paths) =>
      commandPathsInsideWorkspace(of(paths), windowsRoot, 'win32', files(), 'powershell');
    // Git Bash maps `/c/work/repo` to `C:\work\repo`, but PowerShell treats `/c/...` as current-drive root.
    expect(await windows({ cd: '/c/work/repo' })).toBe(true);
    expect(await powershell({ cd: '/c/work/repo' })).toBe(false);
    expect(await powershell({ outputs: ['/c/work/repo/.nevo/local/scratch/out.json'] })).toBe(
      false,
    );
    expect(
      await powershell({
        cd: 'C:\\work\\repo',
        inputs: ['.nevo/local/scratch/doc.md'],
        outputs: ['.nevo/local/scratch/out.json'],
      }),
    ).toBe(true);
    expect(
      await powershell({
        cd: 'C:\\work\\repo',
        inputs: ['..\\outside.md'],
      }),
    ).toBe(false);
  });
});

describe('isWorkspaceRoot', () => {
  let root = '';
  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'nevo-root-')));
    await mkdir(join(root, 'work', 'docs'), { recursive: true });
    await symlink(join(root, 'work'), join(root, 'link'), 'junction');
    await symlink(join(root, 'work', 'docs'), join(root, 'work', 'inner'), 'junction');
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('takes the root alone, by its real path', async () => {
    const work = join(root, 'work');
    for (const folder of [work, join(root, 'link'), join(work, 'docs', '..')]) {
      expect(await isWorkspaceRoot(folder, work, 'posix'), folder).toBe(true);
    }

    for (const folder of [
      join(work, 'docs'),
      join(work, 'inner'),
      join(work, 'missing'),
      dirname(work),
      '.',
      'work',
      '',
    ]) {
      expect(await isWorkspaceRoot(folder, work, 'posix'), folder).toBe(false);
    }
  });

  it.runIf(process.platform === 'win32')('reads a drive path of Git Bash there alone', async () => {
    const work = join(root, 'work');
    const bash = `/${work[0]!.toLowerCase()}${work.slice(2).replaceAll('\\', '/')}`;
    expect(await isWorkspaceRoot(bash, work, 'posix')).toBe(true);
    expect(await isWorkspaceRoot(`${bash}/docs`, work, 'posix')).toBe(false);
    expect(await isWorkspaceRoot(bash, work, 'powershell')).toBe(false);
  });
});
