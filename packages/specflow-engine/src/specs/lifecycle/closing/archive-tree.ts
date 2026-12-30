/**
 * The archive of a Specification as a commit on the integration branch that no checkout takes part in.
 * What the commit holds is decided by its base alone ({@link archivedOn}), so the same function makes
 * it, makes it again after the branch moved, and proves that somebody else's commit holds nothing more.
 */
import { GitCapabilityError } from '../../../git/errors';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES, type GitReadOptions } from '../../../git/process';
import { storeExactly } from '../../../version-control/commits/exact-commit';
import { commitIdentity } from '../../../version-control/commits/git-adapter';
import { simulateMerge } from '../../../version-control/git/simulated-merge';
import { indexInfo, withTemporaryIndex } from '../../../version-control/git/temporary-index';
import { gitRead, mergeBase, readFixed, treeOf } from '../../branch-update/git';
import { isExecutionStatePathOf } from '../../execution-paths';
import { assertVersionedArchiveSource } from '../admission/archive-source';
import { archiveMessage, NO_LINE_ENDING_WARNINGS, planArchiveMove } from '../archive-effects';
import { CloseOperationError, type CloseArchiveInventory } from '../model';
import { listUncleanPaths } from '../preflight';

/** Storing a large Specification, or reading a large base into an index, takes longer than a read. */
const OBJECTS_TIMEOUT_MS = 60_000;

/** The Specification and the Git tree its archive folder gets. */
export interface SpecificationArchive {
  readonly slug: string;
  readonly archiveTree: string;
}

export interface RecordedArchive extends SpecificationArchive {
  /** The files of the checkout it was made from, as they are on disk. */
  readonly activeFiles: readonly CloseArchiveInventory[];
}

const activeFolder = (slug: string): string => 'specs/active/' + slug;
const archiveFolder = (slug: string): string => 'specs/archive/' + slug;

const makeObjects = (
  root: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<string> =>
  gitRead(root, args, { timeoutMs: OBJECTS_TIMEOUT_MS, ...options, makesObjects: true }).then(
    (output) => output.trim(),
  );

/**
 * Stores the Specification of the checkout at `root` as its archive folder will be: the files as a
 * commit there would store them, uncommitted execution state included, and the archived manifest.
 * Refuses what a Close cannot archive, a document with uncommitted changes included. Only objects are
 * written.
 */
export async function recordArchive(
  root: string,
  plan: { readonly specId: string; readonly slug: string; readonly head: string },
): Promise<RecordedArchive> {
  const { slug, head } = plan;
  const { move, archivedManifest } = await planArchiveMove(root, plan);
  const paths = move.files.map((file) => file.relativePath);
  const unclean = await listUncleanPaths(root);
  const edited = unclean
    .map(({ path }) => path)
    .filter(
      (path) =>
        path.startsWith(move.sourcePath + '/') && !isExecutionStatePathOf(move.sourcePath, path),
    );
  if (edited.length > 0) {
    throw new CloseOperationError(
      'CLOSE_PREFLIGHT',
      'There are uncommitted changes. Commit or discard them.',
      { explained: true, paths: edited },
    );
  }

  // An ignored file would be published with the others.
  await assertVersionedArchiveSource(root, move.sourcePath, paths, unclean);

  const stored = await storeExactly(
    {
      root,
      parent: head,
      contents: new Map(move.files.map((file) => [file.relativePath, file.sha256])),
      conversion: NO_LINE_ENDING_WARNINGS,
    },
    {
      read: executeGit,
      write: (args, input) =>
        executeGit(root, args, { ...input, makesObjects: true, timeoutMs: OBJECTS_TIMEOUT_MS }),
    },
  );
  const manifest = move.sourcePath + '/specification.yaml';
  const manifestId = await makeObjects(
    root,
    [...NO_LINE_ENDING_WARNINGS, 'hash-object', '-w', '--stdin', '--path=' + manifest],
    { stdin: archivedManifest },
  );
  const entries = new Map(
    [...stored].map(([path, entry]) => [
      path.slice(move.sourcePath.length + 1),
      path === manifest ? { ...entry, id: manifestId } : entry,
    ]),
  );
  const archiveTree = await withTemporaryIndex(async (env) => {
    await makeObjects(root, ['update-index', '-z', '--index-info'], {
      env,
      stdin: indexInfo(entries, head.length),
    });

    return makeObjects(root, ['write-tree'], { env });
  });

  return { slug, archiveTree, activeFiles: move.files };
}

/** The tree of the commit `base` with the Specification archived, and nothing else changed. */
export async function archivedOn(
  root: string,
  { slug, archiveTree }: SpecificationArchive,
  base: string,
): Promise<string> {
  const replaced = await gitRead(
    root,
    ['ls-tree', '-r', '-z', '--name-only', base, '--', activeFolder(slug), archiveFolder(slug)],
    { maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES },
  );
  const gone = new Map(
    replaced
      .split('\0')
      .filter(Boolean)
      .map((path) => [path, undefined]),
  );

  return withTemporaryIndex(async (env) => {
    await makeObjects(root, ['read-tree', base], { env });
    await makeObjects(root, ['update-index', '-z', '--index-info'], {
      env,
      stdin: indexInfo(gone, base.length),
    });
    await makeObjects(root, ['read-tree', `--prefix=${archiveFolder(slug)}/`, archiveTree], {
      env,
    });

    return makeObjects(root, ['write-tree'], { env });
  });
}

export interface ArchiveCommit {
  readonly operationId: string;
  /** When the closing started. Part of the commit, so a repeated call makes the same one. */
  readonly startedAt: string;
  /** The commit of the integration branch it stands on. */
  readonly base: string;
  /** The archive commit made on an older base: kept as the first parent, so a push goes forward. */
  readonly previous?: string;
}

/**
 * Makes the commit that archives the Specification on `base` and returns its id. No ref, index or
 * checkout changes, and nothing keeps the commit yet: Git removes it one day unless a ref gets it.
 */
export async function commitArchive(
  root: string,
  archive: SpecificationArchive,
  { operationId, startedAt, base, previous }: ArchiveCommit,
): Promise<string> {
  const parents = [...(previous === undefined ? [] : [previous]), base];
  const date = `@${String(Math.floor(Date.parse(startedAt) / 1000))} +0000`;

  return makeObjects(
    root,
    [
      'commit-tree',
      await archivedOn(root, archive, base),
      ...parents.flatMap((parent) => ['-p', parent]),
      '-F',
      '-',
    ],
    {
      stdin: archiveMessage(archive.slug, operationId),
      env: { ...commitIdentity(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    },
  );
}

export interface JudgedHeads {
  readonly main: string;
  readonly head: string;
  /** A commit that was found right before, so what it contains is not looked at again. */
  readonly judged?: string | undefined;
}

/**
 * The heads found right last, for each archive. Commits do not change, so the same two stay right,
 * and a closing that only waits does not try its merge again at every look.
 */
const right = new Map<string, string>();

/**
 * Whether `head` holds the archive and nothing else, and merging it into `main` gives exactly that,
 * whoever made `head`: an "Update branch" of the host passes, a commit with another change does not,
 * also after another one took the change back, because a merge brings every commit into `main`.
 * A head that was right stops being so when `main` gets another version of the Specification: Git would
 * carry the difference into the archive, and the archive needs a commit on the new `main`.
 */
export async function holdsOnlyArchive(
  root: string,
  archive: SpecificationArchive,
  { main, head, judged }: JudgedHeads,
): Promise<boolean> {
  const heads = `${main} ${head}`;
  if (right.get(archive.archiveTree) === heads) {
    return true;
  }

  const known = judged === undefined ? [main] : [main, judged];
  const commits = await readFixed(
    root,
    ['rev-list', head, ...known.map((commit) => `^${commit}`)],
    [head, ...known],
    known,
  );
  for (const commit of commits.split('\n').filter(Boolean)) {
    const base = await mergeBase(root, main, commit);
    if (
      base === undefined ||
      (await treeOf(root, commit)) !== (await archivedOn(root, archive, base))
    ) {
      return false;
    }
  }

  // The head can also drop work it merged and `main` has: that shows only in the merge.
  const merge = await simulateMerge(
    root,
    { ours: main, theirs: head },
    { timeoutMs: OBJECTS_TIMEOUT_MS },
  );
  if ('failed' in merge) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Git could not try the merge.');
  }

  const isRight = merge.isClean && merge.tree === (await archivedOn(root, archive, main));
  if (isRight) {
    right.set(archive.archiveTree, heads);
  }

  return isRight;
}

/**
 * What the integration branch has of the Specification at a commit:
 * - `to-archive`: its active folder is absent, or a version the Specification's branch once had;
 * - `archived`: exactly the archive, and no active folder;
 * - `active-changed`: archiving would drop a change of the active folder made by somebody else;
 * - `other-archive`: the archive folder is there with other content.
 */
export type ArchiveOnMain = 'to-archive' | 'archived' | 'active-changed' | 'other-archive';

/**
 * Asks it for `main`; `head`: the Specification's branch. Anything but `to-archive` stops an archive
 * commit, also right before the merge of one: Git would carry a change of an active file on to the
 * archived one without a conflict.
 */
export async function readArchiveOnMain(
  root: string,
  { slug, archiveTree }: SpecificationArchive,
  { main, head }: { readonly main: string; readonly head: string },
): Promise<ArchiveOnMain> {
  const [there] = await foldersAt(root, slug, [main]);
  if (there!.archive !== undefined && there!.archive !== archiveTree) {
    return 'other-archive';
  }

  if (there!.active === undefined) {
    return there!.archive === undefined ? 'to-archive' : 'archived';
  }

  const commits = await commitsChanging(root, {
    range: [head],
    folders: [activeFolder(slug)],
    history: '--full-history',
  });
  const versions = await foldersAt(root, slug, commits);

  return versions.some(({ active }) => active === there!.active) ? 'to-archive' : 'active-changed';
}

/**
 * The commit with which `main` got the archive, or `undefined`. It is proved by what `main` held then,
 * so it does not matter whether the host merged, squashed or rebased, or whether the archive was edited
 * later. Only the line of `main` itself counts (first parents): the archive commit is also in the history
 * of a merge that dropped what it brought. `since`: the integration branch when the closing started; an
 * older commit is one of an earlier closing.
 */
export async function findArchiveOnMain(
  root: string,
  { slug, archiveTree }: SpecificationArchive,
  { main, since }: { readonly main: string; readonly since: string },
): Promise<string | undefined> {
  const commits = await commitsChanging(root, {
    range: [main, `^${since}`],
    folders: [activeFolder(slug), archiveFolder(slug)],
    history: '--first-parent',
  });

  return (await foldersAt(root, slug, commits)).findLast(
    ({ active, archive }) => active === undefined && archive === archiveTree,
  )?.commit;
}

/**
 * The commits of a range that gave one of `folders` a content none of the followed parents has, newest
 * first: among them is one for each content the folders ever had there.
 */
async function commitsChanging(
  root: string,
  {
    range,
    folders,
    history,
  }: {
    readonly range: readonly string[];
    readonly folders: readonly string[];
    /** Every parent of a merge, or only the first. */
    readonly history: '--full-history' | '--first-parent';
  },
): Promise<readonly string[]> {
  const listed = await readFixed(
    root,
    ['rev-list', '--topo-order', history, ...range, '--', ...folders],
    range.map((revision) => revision.replace('^', '')),
    range.map((revision) => revision.replace('^', '')),
  );

  return listed.split('\n').filter(Boolean);
}

interface FoldersAt {
  readonly commit: string;
  /** The trees of the two folders of the Specification; absent: the commit has no such folder. */
  readonly active: string | undefined;
  readonly archive: string | undefined;
}

async function foldersAt(
  root: string,
  slug: string,
  commits: readonly string[],
): Promise<readonly FoldersAt[]> {
  if (commits.length === 0) {
    return [];
  }

  const asked = commits.flatMap((commit) => [
    `${commit}:${activeFolder(slug)}`,
    `${commit}:${archiveFolder(slug)}`,
  ]);
  const answers = (
    await gitRead(root, ['cat-file', '--batch-check=%(objectname)'], {
      stdin: asked.join('\n') + '\n',
      maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
    })
  ).split('\n');
  const idOf = (line: number): string | undefined =>
    answers[line] === `${asked[line]!} missing` ? undefined : answers[line];

  return commits.map((commit, at) => ({
    commit,
    active: idOf(2 * at),
    archive: idOf(2 * at + 1),
  }));
}
