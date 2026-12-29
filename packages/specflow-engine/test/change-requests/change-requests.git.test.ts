import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  changesOnlyRecords,
  listChangeRequestBranches,
  readChangeRequestBranch,
  readProjectHosting,
} from '../../src/specs/change-requests';
import {
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting,
  installDefinitionsForTesting,
} from '../../src/testing';

let directory: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function commit(root: string, path: string, content: string): Promise<string> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '--', path);
  git(root, 'commit', '-m', `change ${path}`);

  return git(root, 'rev-parse', 'HEAD');
}

beforeAll(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-change-requests-')));
});

afterAll(() => rm(directory, { recursive: true, force: true }));

it('reads the repository on the host, the branches of Specifications and what they change', async () => {
  const work = join(directory, 'work');
  git(directory, 'init', '-b', 'main', work);
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@example.org');
  git(work, 'config', 'core.hooksPath', join(directory, 'no-hooks'));
  git(work, 'remote', 'add', 'origin', 'https://user:secret@Git.Example.com/group/sub/app.git');
  await commit(work, '.gitignore', '.nevo/local/\n');
  await commit(
    work,
    '.nevo/config.yaml',
    [
      'runtime: {}',
      'git:',
      '  enabled: true',
      '  integrationTargetBranch: main',
      '  worktrees: { baseRef: main }',
      '  commits: { protectedBranches: [release/*] }',
      '  hosting: { provider: github }',
      '',
    ].join('\n'),
  );
  const engine = await bootstrapProjectHome(work);
  await installDefinitionsForTesting(engine);
  const create = (title: string) =>
    createSpecificationFromRequestForTesting(engine, {
      title,
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'new-worktree' },
    });
  const included = await create('Included');
  const hidden = await create('Hidden');

  expect(await readProjectHosting(engine)).toEqual({
    enabled: true,
    settings: { provider: 'github' },
    repository: { host: 'git.example.com', path: 'group/sub/app' },
  });

  const onRemote = git(work, 'rev-parse', 'main');
  git(work, 'update-ref', 'refs/remotes/origin/main', onRemote);
  expect(await readProjectHosting(engine)).toMatchObject({ integrationCommit: onRemote });

  const { specId, workspaceRoot: root } = included;
  const branch = git(root, 'branch', '--show-current');
  expect(await readChangeRequestBranch(engine, specId)).toEqual({
    root,
    branch,
    integration: 'main',
  });
  expect([...(await listChangeRequestBranches(engine, (id) => id !== hidden.specId))]).toEqual([
    [specId, { branch, integration: 'main' }],
  ]);

  const base = git(work, 'rev-parse', 'main');
  const records = await commit(root, 'specs/active/note.md', 'record\n');
  expect(await changesOnlyRecords(root, base, records)).toBe(true);
  expect(await changesOnlyRecords(root, base, base)).toBe(false);
  expect(await changesOnlyRecords(root, base, 'f'.repeat(40))).toBe(false);
  const code = await commit(root, 'src/specs/app.txt', 'code\n');
  expect(await changesOnlyRecords(root, base, code)).toBe(false);

  // A protected branch belongs to no Specification.
  git(root, 'switch', '-c', 'release/1');
  expect(await readChangeRequestBranch(engine, specId)).not.toHaveProperty('branch');
  expect((await listChangeRequestBranches(engine, () => true)).has(specId)).toBe(false);
}, 120_000);
