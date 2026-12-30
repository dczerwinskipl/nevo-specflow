// Integration (real project, real Git): the ranges of a Specification's branch against its
// integration branch (#428 B4, ADR 0039). The branch's changes and the incoming changes are two
// separate diffs from the merge base, a merge base reached through merges included; a range stays
// pinned to the commits the client sent after both branches moved on, and one inside the branch reads
// too (what came after a merged pull request); the hidden files of #442 stay hidden; and a range with a
// commit of another branch reads exactly as an unknown commit.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { supportsAttrSource } from '../../src/git/attr-source';
import {
  openAgentAttempts,
  readCommitChanges,
  readProposedRanges,
  readRangeChanges,
  readRangePatches,
  type CommitReadAccess,
  type HiddenCommitPaths,
} from '../../src/testing';
import {
  cleanup,
  engine,
  newSpecification,
  put,
  root,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-range-read-access-');

const supported = await supportsAttrSource(process.cwd());
/** The Runtime's exclusions in small: `.env` is a sensitive file. */
const hidden: HiddenCommitPaths = () => Promise.resolve((path) => path === '.env');
const identity = ['-c', 'user.name=SpecFlow Test', '-c', 'user.email=specflow@example.invalid'];

it.skipIf(!supported)(
  'reads the branch and incoming changes from a pinned merge base, and refuses a foreign range',
  async () => {
    const spec = await newSpecification('Compared branch');
    // The integration branch `trunk` starts at the project's first commit, before the fixture.
    git(root, 'branch', 'trunk', git(root, 'rev-list', '--max-parents=0', 'HEAD'));
    await writeFile(
      join(root, '.nevo', 'config.yaml'),
      'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: trunk\n',
    );
    git(root, 'add', '.nevo/config.yaml');
    commitStaged(root, 'Integrate into trunk');

    const trunk = join(root, '..', `${root.split(/[\\/]/u).at(-1)!}-trunk`);
    cleanup.push(trunk);
    git(root, 'worktree', 'add', '-q', trunk, 'trunk');
    const onTrunk = async (path: string, content: string, message: string) => {
      await writeFile(join(trunk, path), content);
      git(trunk, 'add', path);
      commitStaged(trunk, message);

      return git(trunk, 'rev-parse', 'HEAD');
    };

    // trunk moves; the branch merges it (the merge base is then that trunk commit), works on, and
    // trunk moves again.
    const merged = await onTrunk('main.txt', 'main\n', 'Trunk work');
    git(root, ...identity, 'merge', '--no-ff', '-q', '-m', 'Merge trunk', 'trunk');
    await put('src/branch.ts', 'export const branch = 1;\n');
    await put('.env', 'SECRET=1\n');
    git(root, 'add', 'src/branch.ts', '.env');
    commitStaged(root, 'Branch work');
    const branchHead = git(root, 'rev-parse', 'HEAD');
    const incomingHead = await onTrunk('incoming.txt', 'incoming 1\n', 'Incoming work');

    // What the preview names: the merge base of the branch and trunk, reached through the merge.
    const base = git(root, 'merge-base', 'HEAD', 'trunk');
    expect(base).toBe(merged);

    const changes = (from: string, to: string, access: CommitReadAccess = 'branch') =>
      readRangeChanges(engine, spec.specId, from, to, hidden, access);
    const patches = (from: string, to: string, paths: readonly string[], readKey: string) =>
      readRangePatches(
        engine,
        spec.specId,
        from,
        to,
        { readKey, files: paths.map((path) => ({ path })) },
        hidden,
        'branch',
      );
    const textOf = (answer: { files: readonly { state: string; patch?: string }[] }) =>
      answer.files.map((file) => (file.state === 'patch' ? file.patch : file.state));

    // The branch's changes: its own work since the merge base, never trunk's.
    const branch = await changes(base, branchHead);
    expect(branch).toMatchObject({ base, head: branchHead });
    const branchPaths = branch.files.map((file) => file.path);
    expect(branchPaths).toEqual(expect.arrayContaining(['src/branch.ts', '.nevo/config.yaml']));
    expect(branchPaths).not.toContain('main.txt');
    expect(branchPaths).not.toContain('incoming.txt');
    expect(branch.files.find((file) => file.path === '.env')).toMatchObject({
      status: 'A',
      hidden: true,
    });

    // The incoming changes: trunk's work since the same merge base, a separate diff.
    const incoming = await changes(base, incomingHead);
    expect(incoming.files.map((file) => [file.path, file.status])).toEqual([['incoming.txt', 'A']]);

    // Both branches move on: the pinned ranges read exactly as before.
    await put('src/branch.ts', 'export const branch = 2;\n');
    git(root, 'add', 'src/branch.ts');
    commitStaged(root, 'More branch work');
    await onTrunk('incoming.txt', 'incoming 2\n', 'More incoming work');

    expect((await changes(base, branchHead)).files).toEqual(branch.files);
    expect((await changes(base, incomingHead)).files).toEqual(incoming.files);
    const pinned = await patches(base, branchHead, ['src/branch.ts', '.env'], branch.readKey);
    expect(pinned).toMatchObject({ base, head: branchHead });
    const [branchPatch, envPatch] = textOf(pinned);
    expect(branchPatch).toContain('+export const branch = 1;');
    expect(branchPatch).not.toContain('branch = 2');
    // A hidden file's patch reads as an unknown file's.
    expect(envPatch).toBe('missing');
    const [incomingPatch] = textOf(
      await patches(base, incomingHead, ['incoming.txt'], incoming.readKey),
    );
    expect(incomingPatch).toContain('+incoming 1');
    expect(incomingPatch).not.toContain('incoming 2');

    // Inside the branch: `base` is no commit of trunk, as the last one of a squashed pull request.
    const later = await changes(branchHead, git(root, 'rev-parse', 'HEAD'));
    expect(later.files.map((file) => file.path)).toEqual(['src/branch.ts']);

    // One incoming commit.
    const dependencies = await openAgentAttempts(engine);
    const single = (sha: string) =>
      readCommitChanges(engine, dependencies, spec.specId, sha, hidden, 'branch');
    expect((await single(incomingHead)).files.map((file) => file.path)).toEqual(['incoming.txt']);

    // Any other range reads exactly as an unknown commit, manifest and patches alike.
    const refusalOf = (read: Promise<unknown>) =>
      read.then(
        () => undefined,
        (error: { code?: string; message?: string }) => ({
          code: error.code,
          message: error.message,
        }),
      );
    const unknown = await refusalOf(changes(base, 'f'.repeat(40)));
    expect(unknown).toEqual({
      code: 'COMMIT_NOT_FOUND',
      message: 'The commit is not readable through this Specification.',
    });

    const topic = join(root, '..', `${root.split(/[\\/]/u).at(-1)!}-topic`);
    cleanup.push(topic);
    git(root, 'worktree', 'add', '-q', '-b', 'topic', topic, base);
    await writeFile(join(topic, 'elsewhere.txt'), 'elsewhere\n');
    git(topic, 'add', 'elsewhere.txt');
    commitStaged(topic, 'Only on the topic');
    const elsewhere = git(topic, 'rev-parse', 'HEAD');

    // A head on neither branch; a base after its head; a valid range under `attempts` access.
    expect(await refusalOf(changes(base, elsewhere))).toEqual(unknown);
    expect(await refusalOf(single(elsewhere))).toEqual(unknown);
    expect(await refusalOf(changes(branchHead, base))).toEqual(unknown);
    expect(await refusalOf(changes(base, branchHead, 'attempts'))).toEqual(unknown);
    expect(await refusalOf(patches(base, elsewhere, ['elsewhere.txt'], branch.readKey))).toEqual(
      unknown,
    );

    expect(
      await readProposedRanges(engine, spec.specId, [
        { base: git(root, 'rev-parse', 'trunk'), head: branchHead },
        { base, head: elsewhere },
        { base: 'f'.repeat(40), head: branchHead },
        { base: incomingHead, head: merged },
      ]),
    ).toEqual([{ base, head: branchHead }, undefined, undefined, undefined]);
  },
  600_000,
);
