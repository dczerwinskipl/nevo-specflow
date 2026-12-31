import type { BigIntStats } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isGitRead, outsideOfRead } from '../../git/ask-once';
import { currentClientRead } from '../../git/client-read';
import { executeGit, type GitCommandResult } from '../../git/process';
import { assertSameRepository } from '../../git/repository-pin';
import { commonDirectoryOf, gitDirectoryOf } from './directory';

/** Most answers kept; the ones not used for longest go first. */
export const FIXED_ANSWERS_MAX = 5_000;
/** A longer answer is not kept. Each of these is a few ids or numbers. */
const ANSWER_MAX_CHARACTERS = 1024;

const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
/** A full commit id, or its first parent: the id says which one that is. */
const FIXED_REVISION = /^(?:[a-f0-9]{40}|[a-f0-9]{64})\^?$/u;

export const isCommitId = (value: string): boolean => COMMIT.test(value);

interface KeptAnswer {
  readonly result: GitCommandResult;
  /** Where the repository had the commit, when the answer says that it has it. */
  readonly place?: string;
}

const kept = new Map<string, KeptAnswer>();

export interface FixedQuestion {
  readonly args: readonly string[];
  /** Every revision in `args`. */
  readonly revisions: readonly string[];
  /** Whether Git answered. Never `true` for one that says a commit is missing. */
  readonly isAnswer: (result: GitCommandResult) => boolean;
  /** The answer says that the repository has this commit, and not only what holds of it. */
  readonly present?: string;
  /** The ones whose missing history Git passes over without a word ({@link hasHistory}). */
  readonly silent?: readonly string[];
}

/**
 * Asks Git something about commits that never changes: a commit id stands for everything behind it.
 * The answer is kept for the life of the process, so the merged change requests of a branch are not
 * compared again by every read. Only a read ({@link isGitRead}) takes and keeps one: an operation always
 * asks Git.
 *
 * While a fetch unpacks, a commit can be here before its history. Asked then, Git may say that two
 * commits have nothing in common, so an answer with a word on stderr is not kept: `merge-base` says
 * there which commit it could not read (Git before 2.45 with the exit code of an answer), and
 * `rev-parse` and a commit `rev-list` counts from fail.
 *
 * It is asked every time when a revision is not a full id, and in a repository that can answer
 * differently later: a shallow one, one with grafts or replaced objects, and one that keeps its refs in
 * a way this does not read. All of that is looked up in files, without Git.
 */
export async function askFixed(root: string, question: FixedQuestion): Promise<GitCommandResult> {
  const { args, revisions, isAnswer, present, silent = [] } = question;
  const repository =
    isGitRead() &&
    revisions.every((revision) => FIXED_REVISION.test(revision)) &&
    // It becomes a path ({@link placeOf}).
    (present === undefined || isCommitId(present))
      ? await fixedRepositoryOf(root)
      : undefined;
  if (repository === undefined) {
    return executeGit(root, args);
  }

  const key = [repository.identity, ...args].join('\0');
  // Git removes a commit nothing points to, such as one of a deleted branch, after a while.
  const place = present === undefined ? undefined : await placeOf(repository, present);
  const known = kept.get(key);
  if (known !== undefined && known.place === place) {
    // What starting Git checks.
    currentClientRead()?.throwIfLeft();
    assertSameRepository(root);
    kept.delete(key);
    kept.set(key, known);

    return known.result;
  }

  // Before the question: what arrives after it does not make the answer right.
  const isWhole = (await Promise.all(silent.map((id) => hasHistory(root, id)))).every(Boolean);
  // Another read may have proved it after this one got an answer, which must not be kept then.
  const result =
    isWhole && silent.length > 0
      ? await outsideOfRead(() => executeGit(root, args))
      : await executeGit(root, args);
  if (
    isWhole &&
    isAnswer(result) &&
    result.stderr === '' &&
    result.stdout.length <= ANSWER_MAX_CHARACTERS &&
    (present === undefined ||
      (place !== undefined && place === (await placeOf(repository, present)))) &&
    // It could have become shallow, or got a replaced object, while Git ran.
    (await fixedRepositoryOf(root))?.identity === repository.identity
  ) {
    kept.delete(key);
    kept.set(key, { result, ...(place !== undefined ? { place } : {}) });
    if (kept.size > FIXED_ANSWERS_MAX) {
      kept.delete(kept.keys().next().value!);
    }
  }

  return result;
}

/**
 * Whether everything before a commit is here. `rev-list` leaves out what a commit after `^` has, and
 * when a part of that history is missing it leaves out less, with exit 0 and nothing on stderr. Counted
 * from, the same commit fails then.
 */
async function hasHistory(root: string, id: string): Promise<boolean> {
  const isAnswer = ({ exitCode }: GitCommandResult) => exitCode === 0;

  return askFixed(root, { args: ['rev-list', '--count', id], revisions: [id], isAnswer }).then(
    (result) => isAnswer(result) && result.stderr === '',
    // Such as a history too long to walk: the question itself is asked all the same.
    () => false,
  );
}

/** A repository whose answers about fixed commits do not change. */
interface FixedRepository {
  /** The shared Git directory and which one it is: another one at the same path has another identity. */
  readonly identity: string;
  readonly directory: string;
}

/**
 * The repository of `root` for a result kept by full commit ids. `undefined`: nothing may be kept, as
 * {@link askFixed} says.
 */
export const fixedRepositoryIdentity = async (root: string): Promise<string | undefined> =>
  (await fixedRepositoryOf(root))?.identity;

async function fixedRepositoryOf(root: string): Promise<FixedRepository | undefined> {
  try {
    const gitDirectory = await gitDirectoryOf(root);
    if (gitDirectory === undefined) {
      return undefined;
    }

    const directory = await commonDirectoryOf(gitDirectory);
    const [stat, ...changing] = await Promise.all([
      lstat(directory, { bigint: true }),
      isShallowAt(directory),
      statOf(join(directory, 'info', 'grafts')),
      statOf(join(directory, 'reftable')),
      hasReplacedObjects(directory),
    ]);
    // A file system without stable numbers cannot tell a replaced repository.
    if (stat.ino === 0n || changing.some(Boolean)) {
      return undefined;
    }

    return {
      identity: [directory, stat.dev, stat.ino, stat.birthtimeNs].map(String).join('\0'),
      directory,
    };
  } catch {
    return undefined;
  }
}

const isShallowAt = async (commonDirectory: string): Promise<boolean> =>
  (await statOf(join(commonDirectory, 'shallow'))) !== undefined;

/** Whether the history here ends before its beginning, as after `git clone --depth`. */
export async function isShallow(root: string): Promise<boolean> {
  const gitDirectory = await gitDirectoryOf(root);

  return gitDirectory !== undefined && isShallowAt(await commonDirectoryOf(gitDirectory));
}

const statOf = (path: string): Promise<BigIntStats | undefined> =>
  lstat(path, { bigint: true }).catch((error: unknown) => {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  });

const isMissing = (error: unknown): boolean =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** By its path, which version of `packed-refs` was read last and whether it has a replaced object. */
const packedRefs = new Map<string, { readonly version: string; readonly hasReplaced: boolean }>();

async function hasReplacedObjects(directory: string): Promise<boolean> {
  const loose = await readdir(join(directory, 'refs', 'replace')).catch((error: unknown) => {
    if (isMissing(error)) {
      return [];
    }

    throw error;
  });
  if (loose.length > 0) {
    return true;
  }

  const path = join(directory, 'packed-refs');
  const stat = await statOf(path);
  if (stat === undefined) {
    return false;
  }

  // Git never writes into it: it puts a new file in its place.
  const version = [stat.ino, stat.size, stat.mtimeNs].map(String).join(' ');
  const known = packedRefs.get(path);
  if (known?.version === version) {
    return known.hasReplaced;
  }

  const hasReplaced = (await readFile(path, 'utf8')).includes(' refs/replace/');
  packedRefs.set(path, { version, hasReplaced });

  return hasReplaced;
}

/**
 * Where the repository has an object: in a file of its own, or else in one of its packs as they are
 * now (their directory changes when one is added or removed). The object is still there while this is
 * the same. `undefined`: that cannot be told, as it borrows objects of another repository.
 */
async function placeOf({ directory }: FixedRepository, id: string): Promise<string | undefined> {
  const objects = join(directory, 'objects');
  if ((await statOf(join(objects, id.slice(0, 2), id.slice(2)))) !== undefined) {
    return 'file';
  }

  const [borrowed, packs] = await Promise.all([
    statOf(join(objects, 'info', 'alternates')),
    statOf(join(objects, 'pack')),
  ]);

  return borrowed === undefined && packs !== undefined
    ? `${String(packs.ino)} ${String(packs.mtimeNs)}`
    : undefined;
}
