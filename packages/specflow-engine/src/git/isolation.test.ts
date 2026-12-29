// Real Git, one small repository each: which programs of the configuration Git starts for the Engine.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { executeGitMutation } from './mutation';
import { executeGit } from './process';

const REPLACED = { code: 'PROJECT_HOME_MISMATCH' };

let directory = '';
let root = '';
let marker = '';
let program = '';

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-C', root, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
const status = (cwd = root) => executeGit(cwd, ['status', '--porcelain=v1']);

/** A program that leaves a mark and passes its input on. */
async function script(path: string): Promise<void> {
  await writeFile(path, `#!/bin/sh\necho ran >> "${marker}"\ncat\n`);
  await chmod(path, 0o755);
}

beforeEach(async () => {
  directory = (await mkdtemp(join(tmpdir(), 'git-isolation-'))).replaceAll('\\', '/');
  root = `${directory}/project`;
  marker = `${directory}/ran.txt`;
  program = `${directory}/program.sh`;
  await mkdir(root);
  await script(program);
  git('init', '-q', '-b', 'main');
  await writeFile(join(root, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-qm', 'init');
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

describe('programs the Git configuration names', () => {
  it('are not started by a file system monitor setting', async () => {
    git('config', 'core.fsmonitor', program);

    expect(await status()).toMatchObject({ exitCode: 0, stdout: '' });
    expect(existsSync(marker)).toBe(false);

    // Git itself does start it, so the assertion above means something.
    git('status');
    expect(existsSync(marker)).toBe(true);
  });

  it('are not started for a signature in the log', async () => {
    const commit = git('cat-file', 'commit', 'HEAD');
    const signed = commit.replace(
      '\n\n',
      '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n',
    );
    await writeFile(join(directory, 'commit'), signed);
    const id = git('hash-object', '-t', 'commit', '-w', join(directory, 'commit')).trim();
    git('config', 'log.showSignature', 'true');
    git('config', 'gpg.program', program);

    expect((await executeGit(root, ['log', '-1', '--format=%H', id])).stdout.trim()).toBe(id);
    expect(existsSync(marker)).toBe(false);

    git('log', '-1', '--format=%H', id);
    expect(existsSync(marker)).toBe(true);
  });

  it('are not started as hooks, unless the command asks for the hooks', async () => {
    await mkdir(join(root, '.git', 'hooks'), { recursive: true });
    await script(join(root, '.git', 'hooks', 'post-index-change'));
    await script(join(root, '.git', 'hooks', 'post-checkout'));
    await writeFile(join(root, 'b.txt'), 'two\n');

    expect(await executeGitMutation(root, ['add', 'b.txt'])).toMatchObject({ exitCode: 0 });
    expect(await executeGitMutation(root, ['checkout', '-q', '-b', 'other'])).toMatchObject({
      exitCode: 0,
    });
    expect(existsSync(marker)).toBe(false);

    const added = await executeGitMutation(root, ['worktree', 'add', '-q', '../tree'], {
      hooks: 'run',
    });
    expect(added.exitCode).toBe(0);
    expect(existsSync(marker)).toBe(true);
  });

  it('are not started in a submodule either', async () => {
    const module = join(root, 'module');
    execFileSync('git', ['clone', '-q', root, module], { stdio: 'ignore' });
    git('add', 'module');
    git('commit', '-qm', 'module');
    execFileSync('git', ['-C', module, 'config', 'core.fsmonitor', program]);

    expect((await status()).exitCode).toBe(0);
    expect(existsSync(marker)).toBe(false);

    git('status');
    expect(existsSync(marker)).toBe(true);
  });

  it('are started for a content filter, which the files need', async () => {
    git('config', 'filter.big.clean', program);
    await writeFile(join(root, '.gitattributes'), '*.big filter=big\n');
    await writeFile(join(root, 'c.big'), 'three\n');

    expect(await executeGitMutation(root, ['add', '.'])).toMatchObject({ exitCode: 0 });
    expect(existsSync(marker)).toBe(true);
  });
});

it('takes no folder of a checkout for a repository because of the files in it', async () => {
  const folder = join(root, 'folder');
  execFileSync('git', ['init', '-q', '--bare', folder]);

  expect((await executeGit(folder, ['rev-parse', '--git-dir'])).exitCode).toBe(128);
  expect(await status()).toMatchObject({ exitCode: 0 });
});

describe('a .git that was replaced while this process runs', () => {
  it('gets no Git, also when it is a copy of the first one, and gets it again when that is back', async () => {
    await status();
    await rename(join(root, '.git'), join(directory, 'first'));
    await cp(join(directory, 'first'), join(root, '.git'), { recursive: true });

    await expect(status()).rejects.toMatchObject(REPLACED);
    await mkdir(join(root, 'folder'));
    await expect(status(join(root, 'folder'))).rejects.toMatchObject(REPLACED);

    await rm(join(root, '.git'), { recursive: true });
    await rename(join(directory, 'first'), join(root, '.git'));
    expect(await status()).toMatchObject({ exitCode: 0 });
  });

  it.each([
    ['the checkout', () => root],
    ['a linked worktree', () => join(directory, 'tree')],
  ])(
    'gets no Git in %s without a .git, also where another repository lies above',
    async (_, at) => {
      git('worktree', 'add', '-q', join(directory, 'tree'));
      const checkout = at();
      await mkdir(join(checkout, 'folder'));
      await status(checkout);
      execFileSync('git', ['init', '-q', directory]);
      await rename(join(checkout, '.git'), join(directory, 'first'));

      await expect(status(checkout)).rejects.toMatchObject(REPLACED);
      await expect(status(join(checkout, 'folder'))).rejects.toMatchObject(REPLACED);

      await rename(join(directory, 'first'), join(checkout, '.git'));
      expect(await status(checkout)).toMatchObject({ exitCode: 0 });
    },
  );

  it('gets no Git in a linked worktree either, which shares that folder', async () => {
    const tree = join(directory, 'tree');
    git('worktree', 'add', '-q', tree);
    await status();
    await status(tree);
    await rename(join(root, '.git'), join(directory, 'first'));
    await cp(join(directory, 'first'), join(root, '.git'), { recursive: true });

    await expect(status(tree)).rejects.toMatchObject(REPLACED);

    await rm(join(root, '.git'), { recursive: true });
    await rename(join(directory, 'first'), join(root, '.git'));
    expect(await status(tree)).toMatchObject({ exitCode: 0 });
  });

  it('gets no Git in a linked worktree whose .git file became a folder', async () => {
    const tree = join(directory, 'tree');
    git('worktree', 'add', '-q', tree);
    await status(tree);
    const link = await readFile(join(tree, '.git'), 'utf8');
    await rm(join(tree, '.git'));
    await cp(join(root, '.git'), join(tree, '.git'), { recursive: true });

    await expect(status(tree)).rejects.toMatchObject(REPLACED);

    await rm(join(tree, '.git'), { recursive: true });
    await writeFile(join(tree, '.git'), link);
    expect(await status(tree)).toMatchObject({ exitCode: 0 });
  });

  it('keeps Git in a worktree that was removed and made again at the same path', async () => {
    const tree = join(directory, 'tree');
    git('worktree', 'add', '-q', '-b', 'first', tree);
    await status(tree);
    git('worktree', 'remove', tree);
    // As before: the folder is gone, so nothing starts, and that is no replaced repository.
    await expect(status(tree)).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' });
    expect(await status()).toMatchObject({ exitCode: 0 });
    git('worktree', 'add', '-q', '-b', 'second', tree);

    expect(await status(tree)).toMatchObject({ exitCode: 0 });
  });
});
