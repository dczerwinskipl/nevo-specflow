import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { abandonWorkspaceExecutionAdmission, admitWorkspaceExecution } from '../../src/execution';
import type { MergedChange } from '../../src/specs/branch-update';
import {
  publishChangeRequestBranch,
  readChangeRequestDraft,
  readCommitsBehind,
  readNewChangeRequest,
  type ChangeRequestPublication,
} from '../../src/specs/change-requests';
import {
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting,
  installDefinitionsForTesting,
} from '../../src/testing';
import { createFilesystemWorkflowStoreForTest } from '../../src/workflow/state/filesystem-store';
import {
  endedAttempt,
  manifest,
  runRecord,
} from '../../src/workflow/state/store-contract.test-support';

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

/** A project with a Specification in a worktree of its own, and `origin.git` that it does not know. */
async function setUp(name: string, title: string) {
  const work = join(directory, name, 'work');
  const origin = join(directory, name, 'origin.git');
  git(directory, 'init', '--bare', '-b', 'main', origin);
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
    title,
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree' },
  });
  const branch = git(root, 'branch', '--show-current');

  return { work, origin, engine, specId, workspaceId, root, branch };
}

it('offers a change request only for code that a push can send and no merge brought', async () => {
  const { work, origin, engine, specId, workspaceId, root, branch } = await setUp(
    'offered',
    'Proposed',
  );
  const read = (...merged: readonly MergedChange[]) => readNewChangeRequest(engine, specId, merged);

  // Of code: the project has no remote yet, then one without its integration branch.
  const code = await commit(root, 'app.txt', 'one\n');
  expect(await read()).toBeUndefined();
  git(work, 'remote', 'add', 'origin', origin);
  expect(await read()).toBeUndefined();
  git(work, 'push', 'origin', 'main');
  expect(await read()).toBe('available');
  // Of the Specification's records alone.
  git(root, 'reset', '--hard', 'HEAD~1');
  await commit(root, 'specs/active/first.md', 'record\n');
  expect(await read()).toBe('nothing-new');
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
  expect(await read(joined)).toBe('nothing-new');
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
  expect(await read(change)).toBe('nothing-new');
  await commit(root, 'specs/active/note.md', 'record\n');
  expect(await read(change)).toBe('nothing-new');
  await commit(root, 'app.txt', 'two\n');
  expect(await read(change)).toBe('update-first');
  // The merge was not fetched yet.
  expect(await readCommitsBehind(engine, specId)).toBe(0);
  // Into another branch: it says nothing about this one.
  expect(await read({ ...change, base: 'release/1' })).toBe('available');
  // Merged on the host and not fetched here.
  expect(await read({ ...change, mergeCommit: 'a'.repeat(40) })).toBe('update-first');

  git(work, 'push', 'origin', 'main');
  expect(await readCommitsBehind(engine, specId)).toBe(1);
  git(root, 'merge', '-X', 'ours', '--no-edit', 'main');
  expect(await read(change)).toBe('available');

  // The remote's branch has a commit of somebody else.
  git(work, 'switch', '-c', 'theirs', `origin/${branch}`);
  await commit(work, 'theirs.txt', 'theirs\n');
  git(work, 'push', 'origin', `theirs:${branch}`);
  expect(await read(change)).toBeUndefined();
}, 120_000);

it('pushes the branch as the user saw it, once, and proposes texts from what is new', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('created', 'Calendar');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', 'origin', 'main');
  const slug = git(root, 'ls-files', 'specs/active/*/specification.yaml').split('/')[2]!;
  const store = createFilesystemWorkflowStoreForTest(
    {
      stateRoot: join(directory, 'created', 'state'),
      specificationDirectory: () => Promise.resolve(join(root, 'specs/active', slug)),
    },
    () => Promise.resolve(),
  );
  /** Registers the Tasks; one with a time finished then. */
  const tasks = async (all: Readonly<Record<string, string | undefined>>) => {
    const before = await store.read(specId);
    const known = before.manifests.map(({ value }) => value.id);
    const added = Object.entries(all);
    await store.apply(specId, {
      index: {
        expected: before.index?.revision ?? null,
        next: { tasks: [...known, ...added.map(([id]) => id)].map((id) => ({ id })) },
      },
      manifests: added.map(([id]) => ({
        taskId: id,
        expected: null,
        next: manifest(id, `Title of ${id}`),
      })),
      documents: added.map(([taskId]) => ({ taskId, path: 'task.md', text: '# Task\n' })),
      runs: added.flatMap(([taskId, endedAt]) => {
        const { run, ...record } = runRecord(taskId, specId);

        return endedAt === undefined
          ? []
          : [
              {
                taskId,
                expected: null,
                next: {
                  ...record,
                  run: {
                    ...run,
                    position: { state: 'terminal' as const, outcome: 'completed' as const },
                    attempts: [{ ...endedAttempt(1), step: 'work', endedAt }],
                  },
                },
              },
            ];
      }),
    });
    git(root, 'add', '-A');
    git(root, 'commit', '-m', 'docs(specification): tasks');
  };

  await commit(root, 'app.txt', 'one\n');
  await tasks({
    b: '2020-01-02T10:00:00.000Z',
    a: '2020-01-03T10:00:00.000Z',
    open: undefined,
  });
  const head = git(root, 'rev-parse', 'HEAD');
  const seen = { branch, head, base: 'main' };
  const draft = await readChangeRequestDraft(engine, specId, []);
  expect(draft).toEqual({
    ...seen,
    push: { kind: 'new-branch', commits: expect.any(Number) as number },
    specification: 'Calendar',
    tasks: ['Title of b', 'Title of a'],
    next: false,
    typedTitles: false,
  });

  const publish = (
    fields: Partial<ChangeRequestPublication> = {},
    merged: readonly MergedChange[] = [],
  ) => publishChangeRequestBranch(engine, { specId, ...seen, merged, ...fields });
  const onRemote = () =>
    git(origin, 'for-each-ref', '--format=%(objectname)', 'refs/heads/' + branch);
  await expect(publish({ head: 'a'.repeat(40), push: 'new-branch' })).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_STALE',
  });
  await expect(publish({ base: 'release/1', push: 'new-branch' })).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_STALE',
  });
  for (const push of [undefined, 'commits'] as const) {
    await expect(publish(push ? { push } : {})).rejects.toMatchObject({
      code: 'PUSH_CONFIRMATION_REQUIRED',
    });
  }

  expect(onRemote()).toBe('');

  expect(await publish({ push: 'new-branch' })).toEqual({ pushed: true });
  expect(onRemote()).toBe(head);
  expect(await publish({ push: 'new-branch' })).toEqual({ pushed: false });
  expect(await readChangeRequestDraft(engine, specId, [])).not.toHaveProperty('push');

  // Somebody else's commit on the branch has to be pulled before the host may show it.
  git(work, 'switch', '--detach', head);
  await commit(work, 'theirs.txt', 'theirs\n');
  git(work, 'push', 'origin', `HEAD:${branch}`);
  expect(await readNewChangeRequest(engine, specId, [])).toBeUndefined();
  await expect(publish({ push: 'commits' })).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_UNAVAILABLE',
  });
  git(work, 'push', '--force', 'origin', `${head}:refs/heads/${branch}`);
  git(work, 'switch', 'main');

  // Merged with a squash: nothing new, then only the Task finished since.
  git(work, 'merge', '--squash', branch);
  git(work, 'commit', '-m', 'feat(app)!: calendar (#1)');
  for (const type of ['fix', 'docs', 'test']) {
    git(work, 'commit', '--allow-empty', '-m', `${type}: something`);
  }

  git(work, 'push', 'origin', 'main');
  const merged = [
    {
      reference: '#1',
      headCommit: head,
      mergeCommit: git(work, 'rev-parse', 'main~3'),
      base: 'main',
    },
  ];
  await expect(publish({}, merged)).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_UNAVAILABLE',
    reason: 'nothing-new',
  });
  git(root, 'merge', '--no-edit', '-X', 'ours', 'main');
  await commit(root, 'app.txt', 'two\n');
  await tasks({ later: new Date(Date.now() + 60_000).toISOString() });
  expect(await readChangeRequestDraft(engine, specId, merged)).toMatchObject({
    push: { kind: 'commits' },
    tasks: ['Title of later'],
    next: true,
    typedTitles: true,
  });
}, 180_000);
