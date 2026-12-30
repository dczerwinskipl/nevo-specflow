import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { abandonWorkspaceExecutionAdmission, admitWorkspaceExecution } from '../../src/execution';
import { fetchMergedHeads } from '../../src/specs/branch-remote';
import {
  previewBranchUpdate,
  updateBranch,
  type MergedChange,
} from '../../src/specs/branch-update';
import {
  listChangeRequestBranches,
  publishChangeRequestBranch,
  readChangeRequestBranch,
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
  expect(await read(change)).toBe('pull-first');
  // Also with new work here: both sides have commits.
  await commit(root, 'app.txt', 'three\n');
  expect(await read(change)).toBe('pull-first');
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
  ) => publishChangeRequestBranch(engine, { specId, ...seen, merged, ...fields }, onPush);
  // What the remote had when the push started.
  const pushes: string[] = [];
  const onPush = () => void pushes.push(onRemote());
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

  expect([onRemote(), pushes]).toEqual(['', []]);

  expect(await publish({ push: 'new-branch' })).toEqual({ pushed: true });
  expect([onRemote(), pushes]).toEqual([head, ['']]);
  expect(await publish({ push: 'new-branch' })).toEqual({ pushed: false });
  expect(pushes).toHaveLength(1);
  expect(await readChangeRequestDraft(engine, specId, [])).not.toHaveProperty('push');

  // Somebody else's commit on the branch has to be pulled before the host may show it.
  git(work, 'switch', '--detach', head);
  await commit(work, 'theirs.txt', 'theirs\n');
  git(work, 'push', 'origin', `HEAD:${branch}`);
  expect(await readNewChangeRequest(engine, specId, [])).toBe('pull-first');
  await expect(publish({ push: 'commits' })).rejects.toMatchObject({
    code: 'CHANGE_REQUEST_UNAVAILABLE',
    reason: 'pull-first',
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

it('never offers merged work again when the host merged a commit that is not here', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('foreign', 'Merged there');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', 'origin', 'main');
  const host = join(directory, 'foreign', 'host');
  git(directory, 'clone', '-q', origin, host);
  git(host, 'config', 'user.name', 'Host');
  git(host, 'config', 'user.email', 'host@example.org');

  /** Adds a commit to the branch on the host, squashes it into main and deletes it, as GitHub can. */
  const mergeThere = async (number: number, add: () => Promise<unknown>): Promise<MergedChange> => {
    git(root, 'push', 'origin', branch);
    git(host, 'fetch', '-q', 'origin');
    git(host, 'switch', '-q', '--detach', `origin/${branch}`);
    await add();
    const headCommit = git(host, 'rev-parse', 'HEAD');
    const headRef = `refs/pull/${String(number)}/head`;
    git(host, 'push', '-q', 'origin', `HEAD:${headRef}`);
    git(host, 'switch', '-q', '--detach', 'origin/main');
    git(host, 'merge', '-q', '--squash', headCommit);
    git(host, 'commit', '-qm', `feat: merged there (#${String(number)})`);
    git(host, 'push', '-q', 'origin', 'HEAD:main', `:refs/heads/${branch}`);
    const mergeCommit = git(host, 'rev-parse', 'HEAD');

    return { reference: `#${String(number)}`, headCommit, headRef, mergeCommit, base: 'main' };
  };

  const refused = (merged: readonly MergedChange[]) =>
    expect(
      publishChangeRequestBranch(engine, {
        specId,
        branch,
        head: git(root, 'rev-parse', 'HEAD'),
        base: 'main',
        push: 'new-branch',
        merged,
      }),
    ).rejects.toMatchObject({ code: 'CHANGE_REQUEST_UNAVAILABLE', reason: 'update-first' });

  await commit(root, 'app.txt', 'one\n');
  const first = await mergeThere(1, () => commit(host, 'theirs.txt', 'theirs\n'));

  // Nothing was fetched since the merge; then main was, and the branch is gone there.
  expect(await readNewChangeRequest(engine, specId, [first])).toBe('update-first');
  git(work, 'fetch', '-q', '--prune', 'origin');
  expect(await readNewChangeRequest(engine, specId, [first])).toBe('update-first');
  await refused([first]);

  // Without its commits nobody can tell the records in the squash from somebody else's.
  const preview = () => previewBranchUpdate(engine, specId, 'integration', [first]);
  expect(await preview()).toMatchObject({
    blockers: [{ kind: 'spec-records-changed' }],
    mergedUnknown: true,
  });

  // A remote that cannot be reached changes no answer.
  git(work, 'remote', 'set-url', 'origin', join(directory, 'nowhere.git'));
  await fetchMergedHeads(engine, specId, [first]);
  expect(await readNewChangeRequest(engine, specId, [first])).toBe('update-first');
  git(work, 'remote', 'set-url', 'origin', origin);

  const update = async (merged: readonly MergedChange[]) => {
    const refs = git(work, 'for-each-ref');
    await fetchMergedHeads(engine, specId, merged, { retryAfterMs: 0 });
    expect(git(work, 'for-each-ref')).toBe(refs);
    const seen = await previewBranchUpdate(engine, specId, 'integration', merged);
    expect(seen).toMatchObject({ blockers: [], merged: { references: [merged[0]!.reference] } });
    expect(seen).not.toHaveProperty('mergedUnknown');
    expect(seen.merged).not.toHaveProperty('takenBack');

    return updateBranch(engine, {
      specId,
      operationId: randomUUID(),
      base: 'git',
      previewFingerprint: seen.fingerprint,
      merged,
    });
  };

  expect(await update([first])).toMatchObject({ operation: { stage: 'completed' } });
  expect(git(root, 'ls-files', '*.txt').split('\n')).toEqual(['app.txt', 'theirs.txt']);
  expect(await readNewChangeRequest(engine, specId, [first])).toBe('nothing-new');
  await commit(root, 'app.txt', 'two\n');
  expect(await readNewChangeRequest(engine, specId, [first])).toBe('available');

  // The same after the host itself brought main into the branch ("Update branch").
  git(host, 'switch', '-q', '--detach', 'origin/main');
  await commit(host, 'main.txt', 'main\n');
  git(host, 'push', '-q', 'origin', 'HEAD:main');
  const second = await mergeThere(2, () =>
    Promise.resolve(git(host, 'merge', '-q', '--no-edit', 'origin/main')),
  );
  git(work, 'fetch', '-q', '--prune', 'origin');
  await commit(root, 'next.txt', 'next\n');
  expect(await readNewChangeRequest(engine, specId, [second, first])).toBe('update-first');
  await refused([second, first]);
  expect(await update([second, first])).toMatchObject({ operation: { stage: 'completed' } });
  expect(await readNewChangeRequest(engine, specId, [second, first])).toBe('available');
  expect(git(root, 'diff', '--name-only', 'origin/main', 'HEAD', '--', '*.txt')).toBe('next.txt');
}, 180_000);

it('knows merged work again after a rebase rewrote its commits', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('rewritten', 'Rewritten');
  git(work, 'remote', 'add', 'origin', origin);
  const records = git(root, 'ls-files', 'specs/active/*/specification.yaml');
  const record = join(dirname(records), 'note.md');
  await commit(work, 'app.txt', 'main\n');
  git(work, 'push', 'origin', 'main');
  await commit(root, 'mine.txt', 'one\n');
  await commit(root, 'more.txt', 'more\n');
  await commit(root, record, 'record\n');
  git(root, 'push', '-q', 'origin', branch);
  const headCommit = git(root, 'rev-parse', 'HEAD');

  // The rebase ends after the host merged the commits it replaces.
  git(root, 'rebase', '-q', 'main');
  expect(git(root, 'merge-base', 'HEAD', headCommit)).toBe(git(work, 'rev-parse', 'main~1'));
  git(work, 'merge', '-q', '--squash', headCommit);
  git(work, 'commit', '-qm', 'Rewritten (#1)');
  git(work, 'push', '-q', 'origin', 'main');
  const mergeCommit = git(work, 'rev-parse', 'main');
  const merged: readonly MergedChange[] = [
    { reference: '#1', headCommit, mergeCommit, base: 'main' },
  ];
  const read = () => readNewChangeRequest(engine, specId, merged);
  const rebased = git(root, 'rev-parse', 'HEAD');

  const whileThere = await read();
  git(work, 'push', '-q', 'origin', `:refs/heads/${branch}`);
  expect([whileThere, await read()]).toEqual(['nothing-new', 'nothing-new']);
  await commit(root, 'mine.txt', 'two\n');
  expect(await read()).toBe('update-first');

  const seen = await previewBranchUpdate(engine, specId, 'integration', merged);
  expect(seen).toMatchObject({ blockers: [], merged: { references: ['#1'] } });
  expect(seen).not.toHaveProperty('mergedUnknown');
  const update = {
    specId,
    base: 'git',
    previewFingerprint: seen.fingerprint,
    merged,
    operationId: randomUUID(),
  } as const;
  expect(await updateBranch(engine, update)).toMatchObject({ operation: { stage: 'completed' } });
  expect(await read()).toBe('available');
  expect(git(root, 'diff', '--name-only', 'origin/main', 'HEAD', '--', '*.txt')).toBe('mine.txt');
  // Its texts are about what came after the merged one.
  expect(await readChangeRequestDraft(engine, specId, merged)).toMatchObject({ next: true });

  // Its commits were joined and changed as well, so none has exactly what was merged.
  git(root, 'reset', '-q', '--hard', rebased);
  git(root, 'reset', '-q', '--soft', 'main~1');
  await commit(root, 'more.txt', 'more, changed\n');
  await commit(root, record, 'record, changed\n');
  expect(await read()).toBe('update-first');
  const unsure = await previewBranchUpdate(engine, specId, 'integration', merged);
  expect(unsure).toMatchObject({ blockers: [], mergedUnknown: true });
  expect(unsure).not.toHaveProperty('merged');
  expect(
    await updateBranch(engine, {
      ...update,
      operationId: randomUUID(),
      previewFingerprint: unsure.fingerprint,
    }),
  ).toMatchObject({
    operation: { stage: 'conflicts', conflicts: [{ path: 'more.txt' }] },
  });
  expect(git(root, 'diff', '--name-only', 'HEAD', '--', 'specs')).toBe('');
}, 120_000);

it('knows a merged commit that was replaced here after a merge commit brought it', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('amended', 'Amended');
  git(work, 'remote', 'add', 'origin', origin);
  await commit(root, 'first.txt', 'first\n');
  await commit(root, 'app.txt', 'one\n');
  const headCommit = git(root, 'rev-parse', 'HEAD');
  git(work, 'merge', '-q', '--no-ff', '--no-edit', branch);
  git(work, 'push', '-q', 'origin', 'main');
  const change = {
    ...{ reference: '#1', headCommit, base: 'main' },
    mergeCommit: git(work, 'rev-parse', 'main'),
  };
  const read = () => readNewChangeRequest(engine, specId, [change]);

  // Git knows only the first commit as merged, and the host would show the second one again.
  git(root, 'commit', '-q', '--amend', '-m', 'another message');
  await commit(root, 'new.txt', 'new\n');
  expect(await read()).toBe('update-first');
  git(root, 'merge', '-q', '--no-edit', 'main');
  expect(await read()).toBe('available');
  expect(git(root, 'diff', '--name-only', 'origin/main...HEAD')).toBe('new.txt');
}, 120_000);

it('reads the branch a rebase works on, and proposes nothing from it meanwhile', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('rebase', 'Rebased');
  git(work, 'remote', 'add', 'origin', origin);
  await commit(work, 'app.txt', 'main\n');
  git(work, 'push', 'origin', 'main');
  await commit(root, 'app.txt', 'mine\n');
  const read = async () => ({
    own: (await readChangeRequestBranch(engine, specId)).branch,
    listed: (await listChangeRequestBranches(engine, () => true)).get(specId)?.branch,
    behind: await readCommitsBehind(engine, specId),
    toUpdate: (await previewBranchUpdate(engine, specId)).relation?.behind,
    create: await readNewChangeRequest(engine, specId, []),
  });
  const stopped = (...args: string[]) => {
    expect(() => git(root, ...args)).toThrow();
  };

  const attached = {
    ...{ own: branch, listed: branch },
    ...{ behind: 1, toUpdate: 1 },
    create: 'available',
  };
  expect(await read()).toEqual(attached);
  stopped('rebase', 'main');
  // HEAD is on the commits the branch is moved to, and the branch still where it was.
  expect(await read()).toEqual({ ...attached, create: undefined });
  git(root, 'rebase', '--abort');

  // These leave HEAD on the branch.
  stopped('cherry-pick', 'main');
  expect(await read()).toEqual(attached);
  git(root, 'cherry-pick', '--abort');
  stopped('merge', 'main');
  expect(await read()).toEqual(attached);
  git(root, 'merge', '--abort');
  await commit(root, 'app.txt', 'mine again\n');
  stopped('revert', 'HEAD~1');
  expect(await read()).toEqual(attached);
  git(root, 'revert', '--abort');

  git(root, 'switch', '-q', '--detach');
  expect(await read()).toEqual({
    own: undefined,
    listed: undefined,
    behind: undefined,
    toUpdate: 1,
    create: undefined,
  });
}, 120_000);

it('asks to pull code that only the branch of the remote has', async () => {
  const { work, origin, engine, specId, root, branch } = await setUp('remote-only', 'There only');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', 'origin', 'main');
  git(root, 'push', 'origin', branch);
  const read = (...merged: readonly MergedChange[]) => readNewChangeRequest(engine, specId, merged);
  /** Somebody else's commit on the branch of the remote. */
  const there = async (path: string) => {
    git(work, 'switch', '-q', '--detach', `origin/${branch}`);
    const headCommit = await commit(work, path, 'theirs\n');
    git(work, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);

    return headCommit;
  };

  expect(await read()).toBe('nothing-new');
  await there('specs/active/note.md');
  expect(await read()).toBe('nothing-new');
  const headCommit = await there('theirs.txt');
  expect(await read()).toBe('pull-first');
  // Also when both sides have commits.
  await commit(root, 'specs/active/mine.md', 'record\n');
  expect(await read()).toBe('pull-first');

  // Squashed on the host, which left the branch there: nothing of it is new.
  git(work, 'switch', '-q', 'main');
  git(work, 'merge', '-q', '--squash', headCommit);
  git(work, 'commit', '-qm', 'There only (#1)');
  git(work, 'push', '-q', 'origin', 'main');
  const mergeCommit = git(work, 'rev-parse', 'main');
  const change = { reference: '#1', headCommit, mergeCommit, base: 'main' };
  expect(await read(change)).toBe('nothing-new');
  // What another branch got is still new to this one.
  expect(await read({ ...change, base: 'release/1' })).toBe('pull-first');
  await there('later.txt');
  expect(await read(change)).toBe('pull-first');
}, 120_000);
