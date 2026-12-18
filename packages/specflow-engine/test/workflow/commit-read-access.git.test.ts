// Integration (real project, real Git): which commits of a Specification its changes reads open
// (#428, ADR 0039). Under `attempts` access only its agent attempt commits; under `branch` access
// also every commit reachable from the HEAD of its checkout (an owner's commit, a merge commit read
// against its first parent, a commit already in the integration branch). A commit only on another
// branch reads exactly as an unknown sha, and the hidden files of #442 stay hidden on the new reads.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { supportsAttrSource } from '../../src/git/attr-source';
import {
  openAgentAttempts,
  readCommitChanges,
  readCommitPatches,
  type CommitReadAccess,
  type HiddenCommitPaths,
} from '../../src/testing';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  cleanup,
  engine,
  newSpecification,
  put,
  root,
  toBreakdownReview,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { commitStaged, git } from '../support/git-project';

useAttemptProject('specflow-commit-read-access-');

const supported = await supportsAttrSource(process.cwd());
/** The Runtime's exclusions in small: `.env` is a sensitive file. */
const hidden: HiddenCommitPaths = () => Promise.resolve((path) => path === '.env');
const identity = ['-c', 'user.name=SpecFlow Test', '-c', 'user.email=specflow@example.invalid'];

it.skipIf(!supported)(
  'reads an attempt commit under any access and the branch history only under branch access',
  async () => {
    await autoCommitDocuments(false);
    const spec = await newSpecification('Readable commits');
    await toBreakdownReview(spec);
    const attempt = await agentAttempt(spec, {
      step: 'breakdown-review',
      archetype: 'reviewer',
      input: { result: 'pass', feedback: 'Ready.' },
      declared: ['src/app.ts'],
      work: () => put('src/app.ts', 'export const app = 2;\n'),
    });
    await attempt.finalize(attempt.agent);
    const [attemptSha, ...others] = attemptCommits(attempt.attemptId);
    expect(others).toEqual([]);

    // The owner's own commit on the branch, with a sensitive file in it.
    await put('src/owner.ts', 'export const owner = 1;\n');
    await put('.env', 'SECRET=1\n');
    git(root, 'add', 'src/owner.ts', '.env');
    commitStaged(root, 'Owner change');
    const ownerSha = git(root, 'rev-parse', 'HEAD');

    // A topic branch merged into the branch, then one more commit only on the topic.
    const topic = join(root, '..', `${root.split(/[\\/]/u).at(-1)!}-topic`);
    cleanup.push(topic);
    git(root, 'worktree', 'add', '-q', '-b', 'topic', topic, 'HEAD');
    await writeFile(join(topic, 'topic.txt'), 'topic\n');
    git(topic, 'add', 'topic.txt');
    commitStaged(topic, 'Topic work');
    git(root, ...identity, 'merge', '--no-ff', '-q', '-m', 'Merge topic', 'topic');
    const mergeSha = git(root, 'rev-parse', 'HEAD');
    await writeFile(join(topic, 'elsewhere.txt'), 'elsewhere\n');
    git(topic, 'add', 'elsewhere.txt');
    commitStaged(topic, 'Only on the topic');
    const elsewhereSha = git(topic, 'rev-parse', 'HEAD');
    // The project's first commit: already in the integration branch, and in the branch's history.
    const integratedSha = git(root, 'rev-list', '--max-parents=0', 'HEAD');
    const unknownSha = 'f'.repeat(40);

    const dependencies = await openAgentAttempts(engine);
    const changes = (sha: string, access: CommitReadAccess) =>
      readCommitChanges(engine, dependencies, spec.specId, sha, hidden, access);
    const patches = (
      sha: string,
      access: CommitReadAccess,
      paths: readonly string[],
      readKey = '0'.repeat(32),
    ) =>
      readCommitPatches(
        engine,
        dependencies,
        spec.specId,
        sha,
        { readKey, files: paths.map((path) => ({ path })) },
        hidden,
        access,
      );
    const refusalOf = (read: Promise<unknown>) =>
      read.then(
        () => undefined,
        (error: { code?: string; message?: string }) => ({
          code: error.code,
          message: error.message,
        }),
      );
    const unknown = await refusalOf(changes(unknownSha, 'branch'));
    expect(unknown).toEqual({
      code: 'COMMIT_NOT_FOUND',
      message: 'The commit is not readable through this Specification.',
    });

    // An attempt commit: readable under either access (today's rule).
    for (const access of ['attempts', 'branch'] as const) {
      expect((await changes(attemptSha!, access)).sha).toBe(attemptSha);
    }

    // `attempts` access: the branch's other commits read as an unknown sha, patches included.
    for (const sha of [ownerSha, mergeSha, integratedSha]) {
      expect(await refusalOf(changes(sha, 'attempts'))).toEqual(unknown);
      expect(await refusalOf(patches(sha, 'attempts', ['src/owner.ts']))).toEqual(unknown);
    }

    // `branch` access: every commit reachable from HEAD.
    const owned = await changes(ownerSha, 'branch');
    expect(owned.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'src/owner.ts', status: 'A' }),
        expect.objectContaining({ path: '.env', status: 'A', hidden: true }),
      ]),
    );
    const read = await patches(ownerSha, 'branch', ['src/owner.ts', '.env'], owned.readKey);
    expect(read.files.map((file) => [file.path, file.state])).toEqual([
      ['src/owner.ts', 'patch'],
      ['.env', 'missing'],
    ]);

    // A merge commit against its first parent: only what the topic brought in.
    const merge = await changes(mergeSha, 'branch');
    expect(merge.parent).toBe(ownerSha);
    expect(merge.files.map((file) => file.path)).toEqual(['topic.txt']);

    const integrated = await changes(integratedSha, 'branch');
    expect(integrated.sha).toBe(integratedSha);

    // A commit only on another branch: exactly as an unknown one, manifest and patches alike.
    expect(await refusalOf(changes(elsewhereSha, 'branch'))).toEqual(unknown);
    expect(await refusalOf(patches(elsewhereSha, 'branch', ['elsewhere.txt']))).toEqual(unknown);
    expect(await refusalOf(patches(unknownSha, 'branch', ['elsewhere.txt']))).toEqual(unknown);
  },
  600_000,
);

it.skipIf(!supported)(
  'refuses an annotated tag or a tree of the branch exactly as an unknown sha',
  async () => {
    const spec = await newSpecification('Not a commit');
    // `merge-base --is-ancestor` peels an annotated tag of a reachable commit and accepts it.
    git(root, ...identity, 'tag', '-a', '-m', 'Release', 'release', 'HEAD');
    const tagSha = git(root, 'rev-parse', 'release');
    const treeSha = git(root, 'rev-parse', 'HEAD^{tree}');
    expect(tagSha).not.toBe(git(root, 'rev-parse', 'HEAD'));

    const dependencies = await openAgentAttempts(engine);
    const refusalOf = (sha: string) =>
      readCommitChanges(engine, dependencies, spec.specId, sha, hidden, 'branch').then(
        () => undefined,
        (error: { code?: string; message?: string; details?: unknown }) => ({
          code: error.code,
          message: error.message,
          details: error.details,
        }),
      );
    const unknown = await refusalOf('f'.repeat(40));
    expect(unknown?.code).toBe('COMMIT_NOT_FOUND');
    expect(await refusalOf(tagSha)).toEqual(unknown);
    expect(await refusalOf(treeSha)).toEqual(unknown);
  },
  600_000,
);
