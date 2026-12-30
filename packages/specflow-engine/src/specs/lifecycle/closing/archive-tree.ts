/**
 * The archive of a Specification as a commit on the integration branch that no checkout takes part in.
 * What the commit holds is decided by its base alone ({@link archivedOn}), so the same function makes
 * it, makes it again after the branch moved, and proves that somebody else's commit holds nothing more.
 */
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES, type GitReadOptions } from '../../../git/process';
import { storeExactly } from '../../../version-control/commits/exact-commit';
import { commitIdentity } from '../../../version-control/commits/git-adapter';
import { indexInfo, withTemporaryIndex } from '../../../version-control/git/temporary-index';
import { gitRead, mergeBase, readFixed, treeOf } from '../../branch-update/git';
import { assertVersionedArchiveSource } from '../admission/archive-source';
import { archiveMessage, NO_LINE_ENDING_WARNINGS, planArchiveMove } from '../archive-effects';
import type { CloseArchiveInventory } from '../model';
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
 * Refuses what a Close cannot archive. Only objects are written.
 */
export async function recordArchive(
  root: string,
  plan: { readonly specId: string; readonly slug: string; readonly head: string },
): Promise<RecordedArchive> {
  const { slug, head } = plan;
  const { move, archivedManifest } = await planArchiveMove(root, plan);
  const paths = move.files.map((file) => file.relativePath);
  // An ignored file would be published with the others.
  await assertVersionedArchiveSource(root, move.sourcePath, paths, await listUncleanPaths(root));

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

/**
 * Whether merging `head` into `main` brings the archive and nothing else, whoever made `head`: an
 * "Update branch" of the host passes, a commit with another change does not.
 */
export async function holdsOnlyArchive(
  root: string,
  archive: SpecificationArchive,
  { main, head }: { readonly main: string; readonly head: string },
): Promise<boolean> {
  const base = await mergeBase(root, main, head);

  return (
    base !== undefined && (await treeOf(root, head)) === (await archivedOn(root, archive, base))
  );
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

  const versions = await foldersAt(
    root,
    slug,
    await commitsChanging(root, [head], [activeFolder(slug)]),
  );

  return versions.some(({ active }) => active === there!.active) ? 'to-archive' : 'active-changed';
}

/**
 * The commit in the history of `main` that brought the archive, or `undefined`. It is proved by what
 * the commit holds, so it does not matter whether the host merged, squashed or rebased, or whether the
 * archive was edited later. `since`: the integration branch when the closing started; an older commit
 * is one of an earlier closing.
 */
export async function findArchiveOnMain(
  root: string,
  { slug, archiveTree }: SpecificationArchive,
  { main, since }: { readonly main: string; readonly since: string },
): Promise<string | undefined> {
  const commits = await commitsChanging(
    root,
    [main, `^${since}`],
    [activeFolder(slug), archiveFolder(slug)],
  );

  return (await foldersAt(root, slug, commits)).findLast(
    ({ active, archive }) => active === undefined && archive === archiveTree,
  )?.commit;
}

/**
 * The commits of a range that gave one of `folders` a content none of their parents has, newest first:
 * among them is one for each content the folders ever had there.
 */
async function commitsChanging(
  root: string,
  range: readonly string[],
  folders: readonly string[],
): Promise<readonly string[]> {
  const listed = await readFixed(
    root,
    ['rev-list', '--topo-order', '--full-history', ...range, '--', ...folders],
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
