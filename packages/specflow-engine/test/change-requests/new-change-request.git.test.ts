import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { abandonWorkspaceExecutionAdmission, admitWorkspaceExecution } from '../../src/execution';
import type { MergedChange } from '../../src/specs/branch-update';
import { readNewChangeRequest } from '../../src/specs/change-requests';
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
  directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-new-change-request-')));
});

afterAll(() => rm(directory, { recursive: true, force: true }));

it('offers a change request only for code that a push can send and no merge brought', async () => {
  const work = join(directory, 'work');
  git(directory, 'init', '--bare', '-b', 'main', join(directory, 'origin.git'));
  git(directory, 'init', '-b', 'main', work);
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@example.org');
  git(work, 'config', 'core.hooksPath', join(directory, 'no-hooks'));
  await commit(work, '.gitignore', '.nevo/local/\n');
  await commit(
    work,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  const engine = await bootstrapProjectHome(work);
  await installDefinitionsForTesting(engine);
  const {
    specId,
    workspaceId,
    workspaceRoot: root,
  } = await createSpecificationFromRequestForTesting(engine, {
    title: 'Proposed',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree' },
  });
  const branch = git(root, 'branch', '--show-current');
  const read = (...merged: readonly MergedChange[]) => readNewChangeRequest(engine, specId, merged);

  // Of code: the project has no remote yet, then one without its integration branch.
  const code = await commit(root, 'app.txt', 'one\n');
  expect(await read()).toBeUndefined();
  git(work, 'remote', 'add', 'origin', join(directory, 'origin.git'));
  expect(await read()).toBeUndefined();
  git(work, 'push', 'origin', 'main');
  expect(await read()).toBe('available');
  // Of the Specification's records alone.
  git(root, 'reset', '--hard', 'HEAD~1');
  await commit(root, 'specs/active/first.md', 'record\n');
  expect(await read()).toBeUndefined();
  git(root, 'cherry-pick', code);

  // A push waits for the agent; what is pushed already does not.
  const target = { specId, workspaceId };
  const turn = { operationId: randomUUID(), ownerId: 'session-1', binding: 'b'.repeat(64) };
  await admitWorkspaceExecution(engine, turn, target);
  expect(await read()).toBe('agent-working');
  git(root, 'push', 'origin', branch);
  expect(await read()).toBe('available');
  await abandonWorkspaceExecutionAdmission(engine, turn, target);

  // After a merge commit the host sees only what is new, so the next one needs no update first.
  const head = git(root, 'rev-parse', 'HEAD');
  git(work, 'switch', '--detach');
  git(work, 'merge', '--no-ff', '--no-edit', branch);
  git(work, 'push', 'origin', 'HEAD:main');
  const joined = {
    reference: '#1',
    headCommit: head,
    mergeCommit: git(work, 'rev-parse', 'HEAD'),
    base: 'main',
  };
  expect(await read(joined)).toBeUndefined();
  await commit(root, 'app.txt', 'next\n');
  expect(await read(joined)).toBe('available');
  git(root, 'reset', '--hard', head);
  git(work, 'switch', 'main');
  git(work, 'push', '--force', 'origin', 'main');

  git(work, 'merge', '--squash', branch);
  git(work, 'commit', '-m', 'Proposed (#1)');
  const change: MergedChange = {
    reference: '#1',
    headCommit: git(root, 'rev-parse', 'HEAD'),
    mergeCommit: git(work, 'rev-parse', 'main'),
    base: 'main',
  };
  expect(await read(change)).toBeUndefined();
  await commit(root, 'specs/active/note.md', 'record\n');
  expect(await read(change)).toBeUndefined();
  await commit(root, 'app.txt', 'two\n');
  expect(await read(change)).toBe('update-first');
  // Into another branch: it says nothing about this one.
  expect(await read({ ...change, base: 'release/1' })).toBe('available');
  // Merged on the host and not fetched here.
  expect(await read({ ...change, mergeCommit: 'a'.repeat(40) })).toBe('update-first');

  git(work, 'push', 'origin', 'main');
  git(root, 'merge', '-X', 'ours', '--no-edit', 'main');
  expect(await read(change)).toBe('available');

  // The remote's branch has a commit of somebody else.
  git(work, 'switch', '-c', 'theirs', `origin/${branch}`);
  await commit(work, 'theirs.txt', 'theirs\n');
  git(work, 'push', 'origin', `theirs:${branch}`);
  expect(await read(change)).toBeUndefined();
}, 120_000);
