import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { parse } from 'yaml';

import type { SpecFlowEngine } from '../../application';
import { executeGitMutation } from '../../git/mutation';
import { executeGit } from '../../git/process';
import { publishCloseCheckpoint } from './close/checkpoint';
import { CLOSE_JOURNAL_GUARD_BYTES } from './limits';
import {
  inspectRegisteredWorkspace,
  readWorkspaceRegistry,
} from '../../project/workspace/registry/registry';
import { renameWindowsSafe } from '../../project/fs/windows-safe-fs';
import {
  inspectCleanGitWorkspace,
  isUntrackedOutside,
  listUncleanPaths,
  removedWorktreeFolders,
  siblingSpecificationDirectories,
} from './preflight';
import { readableAttemptCommitHolds } from '../documents/attempt-commit-hold';
import { isExecutionStatePathOf } from '../execution-paths';
import {
  absent,
  archivableFiles,
  archivedManifestText,
  assertVersionedArchiveSource,
  inspectArchiveSource,
} from './admission/archive-source';
import { codeOf, isInUse } from './cleanup/files';
import { disabledIntegrationHooksDirectory } from './git/scratch-directories';
import { readCloseJournal } from './journal/store';
import {
  CloseOperationError,
  explainedRefusal,
  type CloseJournal,
  type ClosePlan,
  type CloseArchiveEvidence,
  type CloseArchiveInventory,
  type CloseArchiveMove,
} from './model';
import { sha256Hex } from '../../hash';
import { commitExactly, tidyMessage } from '../../version-control/commits/exact-commit';
import { commitIdentity } from '../../version-control/commits/git-adapter';
import { SPECIFICATION_ROOT } from '../repository';

/**
 * The archived files are stored with the user's own line-ending settings, as the commits that made
 * them were. With `core.autocrlf` Git warns about the line endings of every file it stores, and the
 * output of a mutation is bounded: enough archived files would stop the Close after its folder was
 * moved.
 */
export const NO_LINE_ENDING_WARNINGS = ['-c', 'core.safecrlf=false'] as const;

/** The message of the commit that archives a Specification. */
export const archiveMessage = (slug: string, operationId: string): string =>
  tidyMessage([`archive(spec): ${slug} [operation:${operationId}]`]);

function failure(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_RECOVERY_REQUIRED', message);
}

function invalid(message: string): CloseOperationError {
  return new CloseOperationError('CLOSE_PREFLIGHT', message);
}

async function hashedFiles(
  root: string,
  files: readonly string[],
): Promise<CloseArchiveInventory[]> {
  const inventory: CloseArchiveInventory[] = [];
  for (const relativePath of files) {
    inventory.push({ relativePath, sha256: sha256Hex(await readFile(join(root, relativePath))) });
  }

  return inventory;
}

async function physicalInventory(root: string, relative: string): Promise<CloseArchiveInventory[]> {
  return hashedFiles(root, await archivableFiles(root, relative));
}

async function git(root: string, args: readonly string[]): Promise<string> {
  const result = await executeGit(root, args);
  if (result.exitCode !== 0) {
    throw failure('Cannot independently verify Git archive state.');
  }

  return result.stdout.trim();
}

/** Reads whose output grows with the archived files, so it has the room the close journal has. */
async function gitRaw(root: string, args: readonly string[]): Promise<string> {
  const result = await executeGit(root, args, { maxOutputBytes: CLOSE_JOURNAL_GUARD_BYTES });
  if (result.exitCode !== 0) {
    throw invalid('Archive Git tracking state is unavailable.');
  }

  return result.stdout;
}

/**
 * Every path `git status` reports (staged, modified, untracked) checkout-wide must be empty,
 * except another active Specification's own execution state (#181's sibling exemption — the same
 * predicate the admission-time clean-tree check already applies, never a blanket "anything outside
 * this Specification's own paths"). Fix 1: before this exemption, ANY staged or dirty file anywhere
 * in the checkout refused here, including a sibling's own pre-existing staged file that the A2
 * admission widening had already correctly tolerated, AFTER this Specification's own directory had
 * already been physically moved and committed. A genuinely alien/unexplained file — one that is not
 * a known sibling's own execution state — still refuses exactly as before. The untracked files of a
 * worktree this Close removes are accepted as at its admission (`removedWorktreeFolders`).
 */
async function assertNoUnexpectedDirtyPaths(
  plan: ClosePlan,
  siblings: readonly { readonly directory: string }[],
): Promise<void> {
  const folders = removedWorktreeFolders(plan);
  const unclean = (await listUncleanPaths(plan.source.root)).filter(
    (entry) =>
      !siblings.some((sibling) => isExecutionStatePathOf(sibling.directory, entry.path)) &&
      !isUntrackedOutside(entry, folders),
  );
  if (unclean.length > 0) {
    throw failure(
      "Archive checkout contains staged, modified or untracked files outside a known sibling Specification's own execution state.",
    );
  }
}

function destinationPath(inventory: CloseArchiveMove, old: string): string {
  return inventory.destinationPath + old.slice(inventory.sourcePath.length);
}

/** Every archived file at its destination, with its pinned hash. */
function archivedFiles(archive: CloseArchiveMove): CloseArchiveInventory[] {
  return archive.files.map((file) => ({
    relativePath: destinationPath(archive, file.relativePath),
    // Only the manifest itself: `.execution/specification.yaml` (the Specification run) moves as is.
    sha256:
      file.relativePath === archive.sourcePath + '/specification.yaml'
        ? archive.archivedManifestSha256
        : file.sha256,
  }));
}

/**
 * What the archive commit changes: every path of the source directory at the pinned commit (removed,
 * `null`) and every archived file (added, its pinned hash). They are the source inventory moved,
 * unless the Specification's execution state was uncommitted: a new Task's files are only added, a
 * removed Task's only removed, a changed record is both.
 */
async function archiveCommitContents(
  root: string,
  archive: CloseArchiveEvidence,
): Promise<ReadonlyMap<string, string | null>> {
  const committed = (
    await gitRaw(root, [
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      archive.sourceCommit,
      '--',
      archive.sourcePath,
    ])
  )
    .split('\0')
    .filter(Boolean);

  return new Map<string, string | null>([
    ...committed.map((path) => [path, null] as const),
    ...archivedFiles(archive).map((file) => [file.relativePath, file.sha256] as const),
  ]);
}

/** The index entries below `directory`, each with its mode, object, stage and path. */
async function indexRecords(root: string, directory: string): Promise<ReadonlySet<string>> {
  const listed = await gitRaw(root, ['ls-files', '--stage', '-z', '--', ':(literal)' + directory]);

  return new Set(listed.split('\0').filter(Boolean));
}

const archiveCommitPaths = async (root: string, archive: CloseArchiveEvidence): Promise<string[]> =>
  [...(await archiveCommitContents(root, archive)).keys()].sort();

export async function assertArchivedFiles(root: string, archive: CloseArchiveMove): Promise<void> {
  if (!(await absent(join(root, archive.sourcePath)))) {
    throw failure('Active source still exists after archival.');
  }

  const observed = await physicalInventory(root, archive.destinationPath);
  if (!isDeepStrictEqual(observed, archivedFiles(archive))) {
    throw failure('Archived file inventory differs from durable intent.');
  }
}

async function publish(
  engine: SpecFlowEngine,
  old: CloseJournal,
  next: CloseJournal,
): Promise<CloseJournal> {
  return publishCloseCheckpoint(engine, old, next, {
    onConflict: 'Concurrent Close archive journal modification.',
    onConflictCode: 'CLOSE_RECOVERY_REQUIRED',
    onReadbackFailure: 'Archive journal checkpoint was not durable.',
    verifyCurrent: async () => {
      const registry = await readWorkspaceRegistry(engine.context);
      if (registry.revision !== old.plan.registryRevision) {
        throw failure('Registry revision changed during archival.');
      }
    },
  });
}

/** The archive move of a source {@link inspectArchiveSource} accepts, with the hash of every file. */
export async function planArchiveMove(
  root: string,
  plan: { readonly specId: string; readonly slug: string },
): Promise<{ readonly move: CloseArchiveMove; readonly archivedManifest: string }> {
  const { files, archivedManifest, manifestSha256, ...paths } = await inspectArchiveSource(
    root,
    plan,
  );
  const manifest = paths.sourcePath + '/specification.yaml';
  const hashed = await hashedFiles(root, files);

  return {
    move: {
      ...paths,
      // The archived manifest and its pinned hash come from one read: a later edit does not match.
      files: hashed.map((file) =>
        file.relativePath === manifest ? { ...file, sha256: manifestSha256 } : file,
      ),
      archivedManifestSha256: sha256Hex(archivedManifest),
    },
    archivedManifest,
  };
}

/**
 * The pinned archive move: one directory rename, then the archived manifest, then the proof that
 * the archive holds exactly the pinned files. The move may tear; it is never re-run automatically.
 */
export async function moveToArchive(
  root: string,
  move: CloseArchiveMove,
  archivedManifest: string,
  afterArchiveMove?: () => Promise<void>,
): Promise<void> {
  const archiveParent = join(root, SPECIFICATION_ROOT, 'archive');
  if (await absent(archiveParent)) {
    await mkdir(archiveParent);
  }

  const parentStat = await lstat(archiveParent);
  if (
    !parentStat.isDirectory() ||
    parentStat.isSymbolicLink() ||
    (await realpath(archiveParent)) !== archiveParent
  ) {
    throw failure('Archive parent path is not a physical directory.');
  }

  await renameWindowsSafe(join(root, move.sourcePath), join(root, move.destinationPath), {
    directory: true,
  });
  // Test-only OS crash boundary at the durable atomic rename, before rewriting
  // the manifest. No automatic replay of an uncertain archive move.
  await afterArchiveMove?.();
  await writeFile(join(root, move.destinationPath, 'specification.yaml'), archivedManifest, 'utf8');
  await assertArchivedFiles(root, move);
}

/**
 * {@link moveToArchive} of a Close whose journal records the intent. When the folder provably did not
 * move, mostly because a program has a file in it open, the journal returns to `reserved`: only the
 * call that made the move can know that, and the Close is then released like any other refusal.
 */
export async function moveReservedToArchive(
  engine: SpecFlowEngine,
  journals: { readonly reserved: CloseJournal; readonly initiated: CloseJournal },
  move: CloseArchiveMove,
  archivedManifest: string,
  afterArchiveMove?: () => Promise<void>,
): Promise<void> {
  const { root } = journals.reserved.plan.source;
  try {
    await moveToArchive(root, move, archivedManifest, afterArchiveMove);
  } catch (error) {
    const state = await inspectArchiveMove(root, move).catch(() => undefined);
    if (state !== 'source-unmoved') {
      throw error;
    }

    await publish(engine, journals.initiated, journals.reserved);
    if (error instanceof CloseOperationError) {
      throw error;
    }

    throw explainedRefusal(
      'CLOSE_PREFLIGHT',
      isInUse(error)
        ? 'Another program is using the Specification folder. Close it and try again.'
        : `The Specification folder cannot be moved to the archive (${codeOf(error) ?? 'unknown error'}).`,
    );
  }
}

/** Where an interrupted archive move stopped, proved against its pinned inventory. */
export type ArchiveMoveState =
  'source-unmoved' | 'moved-original-manifest' | 'moved-archived-manifest';

/**
 * Read-only: the physical state of a pinned archive move. Exactly one of the active source and the
 * archive must exist and hold exactly the pinned files (with the original or the archived manifest);
 * anything else is `CLOSE_RECOVERY_REQUIRED`.
 */
export async function inspectArchiveMove(
  root: string,
  move: CloseArchiveMove,
): Promise<ArchiveMoveState> {
  const sourcePresent = !(await absent(join(root, move.sourcePath)));
  const archivePresent = !(await absent(join(root, move.destinationPath)));
  if (sourcePresent && !archivePresent) {
    const inventory = await physicalInventory(root, move.sourcePath);
    if (!isDeepStrictEqual(inventory, move.files)) {
      throw failure('Pre-move source differs from the pinned archive inventory.');
    }

    return 'source-unmoved';
  }

  if (!sourcePresent && archivePresent) {
    const inventory = await physicalInventory(root, move.destinationPath);
    const relocated = move.files.map((file) => ({
      relativePath: destinationPath(move, file.relativePath),
      sha256: file.sha256,
    }));
    if (isDeepStrictEqual(inventory, relocated)) {
      return 'moved-original-manifest';
    }

    await assertArchivedFiles(root, move);

    return 'moved-archived-manifest';
  }

  throw failure('Neither canonical source nor archived destination can be proved.');
}

/**
 * Finishes an interrupted pinned archive move from the state {@link inspectArchiveMove} proves:
 * the unmoved source is moved (after it is planned again and equals the pin), a moved archive with
 * the original manifest gets the pinned archived manifest. Only on the operator's confirmation that
 * nothing else writes the checkout; never automatically.
 */
export async function completeArchiveMove(
  root: string,
  move: CloseArchiveMove,
  plan: { readonly specId: string; readonly slug: string },
): Promise<void> {
  const state = await inspectArchiveMove(root, move);
  if (state === 'source-unmoved') {
    const planned = await planArchiveMove(root, plan);
    if (!isDeepStrictEqual(planned.move, move)) {
      throw failure('The source no longer plans the pinned archive move.');
    }

    await moveToArchive(root, move, planned.archivedManifest);

    return;
  }

  if (state === 'moved-original-manifest') {
    const manifestPath = join(root, move.destinationPath, 'specification.yaml');
    const archived = archivedManifestText(parse(await readFile(manifestPath, 'utf8')) as object);
    if (sha256Hex(archived) !== move.archivedManifestSha256) {
      throw failure('The moved manifest does not give the pinned archived manifest.');
    }

    await writeFile(manifestPath, archived, 'utf8');
    await assertArchivedFiles(root, move);
  }
}

/** An Engine-only archive operation, before any Specification Close settlement. */
export async function archiveSpecificationWithCommit(
  engine: SpecFlowEngine,
  operationId: string,
  afterArchiveIntent?: () => Promise<void>,
  afterArchiveCommit?: () => Promise<void>,
  afterArchiveMove?: () => Promise<void>,
  afterIndex?: () => Promise<void>,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (record?.plan.gitOff) {
    throw invalid('A Close with Git off archives without an archive commit.');
  }

  if (
    record?.stage !== 'reserved' ||
    record.plan.gitOff ||
    record.plan.kind !== 'specification-close' ||
    record.plan.location !== 'active'
  ) {
    throw invalid('Archive requires an unmodified reserved Specification Close.');
  }

  // Validate an Engine-owned, empty, non-symlinked hooksPath BEFORE moving
  // archive files. Never point internal commits at a potentially executable
  // repository hook, including after an untrusted filesystem replacement.
  const disabledHooksDirectory = await disabledIntegrationHooksDirectory(engine);
  const source = record.plan.source;
  const registry = await engine.readRegistry();
  if (registry.revision !== record.plan.registryRevision) {
    throw invalid('Registry changed after reservation.');
  }

  const actual = await inspectRegisteredWorkspace(engine.context, registry, source.workspaceId);
  if (actual.status !== 'available' || actual.root !== source.root) {
    throw invalid('Canonical source checkout unavailable.');
  }

  const oldPath = 'specs/active/' + record.plan.slug;
  // The Specification's uncommitted execution state goes into the archive commit; a sibling
  // Specification's own pending execution state does not block it either (#181); nothing else may
  // be dirty, and never a path a waiting agent attempt commit takes (D15).
  const siblings = await siblingSpecificationDirectories(
    actual.root,
    source.workspaceId,
    registry,
    record.plan.specId,
  );
  // Read before the check below, so it judged every entry named here.
  const indexed = await indexRecords(source.root, oldPath);
  const facts = await inspectCleanGitWorkspace(actual.workspace, {
    specificationDirectory: oldPath,
    acceptExecutionState: true,
    siblingDirectories: siblings.map((entry) => entry.directory),
    acceptUntrackedOutside: removedWorktreeFolders(record.plan),
    holds: await readableAttemptCommitHolds(engine, source.workspaceId),
  });
  if (
    facts.head !== source.head ||
    facts.branch !== source.branch ||
    facts.instanceId !== source.instanceId
  ) {
    throw invalid('Source Git commit or physical incarnation changed.');
  }

  const { move, archivedManifest } = await planArchiveMove(source.root, record.plan);
  await assertVersionedArchiveSource(
    source.root,
    oldPath,
    move.files.map((file) => file.relativePath),
    await listUncleanPaths(source.root),
  );

  const archive: CloseArchiveEvidence = { sourceCommit: source.head, ...move };
  const initiated = await publish(engine, record, {
    ...record,
    stage: 'archive-initiated',
    archive,
  });
  // Test-only crash point; journal remains reserved and immutable after error.
  await afterArchiveIntent?.();
  await moveReservedToArchive(
    engine,
    { reserved: record, initiated },
    archive,
    archivedManifest,
    afterArchiveMove,
  );
  await publish(engine, initiated, {
    ...initiated,
    stage: 'archive-commit-initiated',
  });

  try {
    // The commit is made of the pinned hashes: a file edited since the move stays as it is, and the
    // proof below then stops the Close.
    const ref = 'refs/heads/' + source.branch;
    const checkSource = async (): Promise<void> => {
      if (
        (await git(source.root, ['symbolic-ref', '--quiet', 'HEAD'])) !== ref ||
        (await git(source.root, ['rev-parse', '--verify', 'HEAD'])) !== source.head
      ) {
        throw failure('Archive source branch changed before the archive commit.');
      }
    };

    await checkSource();
    const contents = await archiveCommitContents(source.root, archive);
    // An entry staged since the check stays, and the proof below then stops the Close.
    const moved = [...(await indexRecords(source.root, oldPath))]
      .filter((record) => indexed.has(record))
      .map((record) => record.slice(record.indexOf('\t') + 1));
    await commitExactly(
      {
        root: source.root,
        ref,
        parent: source.head,
        contents,
        movedPaths: moved.filter((path) => !contents.has(path)),
        conversion: NO_LINE_ENDING_WARNINGS,
        message: archiveMessage(record.plan.slug, operationId),
        identity: commitIdentity(),
      },
      {
        read: executeGit,
        write: (args, input) =>
          executeGitMutation(
            source.root,
            ['-c', 'core.hooksPath=' + disabledHooksDirectory, ...args],
            input,
          ),
        recheck: checkSource,
        ...(afterIndex ? { afterIndex } : {}),
      },
    );
  } catch {
    throw failure(
      'Archive commit effect is uncertain; preserve journal and inspect Git before reconciliation.',
    );
  }

  // Test-only crash barrier AFTER the real scoped Git commit but BEFORE its
  // evidence is published to the Close journal.
  await afterArchiveCommit?.();

  return reconcileArchiveCommit(engine, operationId, true);
}

/** Never retry a Git commit. Only certify the resulting physical commit. */
export async function reconcileArchiveCommit(
  engine: SpecFlowEngine,
  operationId: string,
  confirmedNoActiveGitProcess: boolean,
): Promise<CloseJournal> {
  const record = await readCloseJournal(engine.context, operationId);
  if (record?.stage !== 'archive-commit-initiated' || !record.archive) {
    throw failure('No pending archive commit intent to reconcile.');
  }

  if (!confirmedNoActiveGitProcess) {
    throw failure('Archive Git process quiescence has not been established.');
  }

  const archive = record.archive,
    root = record.plan.source.root;
  const sha = await git(root, ['rev-parse', '--verify', 'HEAD']);
  const parent = await git(root, ['rev-list', '--parents', '-n', '1', sha]);
  if (parent !== sha + ' ' + archive.sourceCommit) {
    throw failure('Archive commit must be exactly one descendant of pinned source.');
  }

  const tree = await git(root, ['rev-parse', '--verify', 'HEAD^{tree}']);
  // #181 sibling exemption, not a blanket scope to this Specification's own paths (Fix 1): a
  // sibling's own pre-existing dirty or staged file must not refuse this Close after its directory
  // already moved, but a genuinely alien file elsewhere still must.
  const registry = await readWorkspaceRegistry(engine.context);
  const siblings = await siblingSpecificationDirectories(
    root,
    record.plan.source.workspaceId,
    registry,
    record.plan.specId,
  );
  await assertNoUnexpectedDirtyPaths(record.plan, siblings);

  await assertArchivedFiles(root, archive);
  const diffs = (
    await gitRaw(root, [
      'diff-tree',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      '-r',
      '-z',
      archive.sourceCommit,
      sha,
    ])
  )
    .split('\0')
    .filter(Boolean)
    .sort();
  const exact = await archiveCommitPaths(root, archive);
  if (!isDeepStrictEqual(diffs, exact)) {
    throw failure('Archive commit includes unrelated paths or omitted planned data.');
  }

  return publish(engine, record, {
    ...record,
    stage: 'archive-committed',
    archive: { ...archive, committedHead: sha, committedTree: tree },
  });
}

/** Independent post-effect commit proof, shared by recovery inspection and CAS. */
async function proveArchiveCommitPhysical(
  plan: ClosePlan,
  archive: CloseArchiveEvidence,
  sha: string,
  siblings: readonly { readonly directory: string }[],
): Promise<string> {
  const { root } = plan.source;
  const parent = await git(root, ['rev-list', '--parents', '-n', '1', sha]);
  if (parent !== sha + ' ' + archive.sourceCommit) {
    throw failure('Archive commit must be exactly one descendant of pinned source.');
  }

  const tree = await git(root, ['rev-parse', '--verify', sha + '^{tree}']);
  // #181 sibling exemption, not a blanket scope to this Specification's own paths: see
  // `assertNoUnexpectedDirtyPaths`.
  await assertNoUnexpectedDirtyPaths(plan, siblings);

  const diffs = (
    await gitRaw(root, [
      'diff-tree',
      '--no-commit-id',
      '--name-only',
      '--no-renames',
      '-r',
      '-z',
      archive.sourceCommit,
      sha,
    ])
  )
    .split('\0')
    .filter(Boolean)
    .sort();
  const exact = await archiveCommitPaths(root, archive);
  if (!isDeepStrictEqual(diffs, exact)) {
    throw failure('Archive commit includes unrelated paths or omitted planned data.');
  }

  return tree;
}

/** Physical recovery evidence; never returns authority to retry uncertain Git. */
export type ArchivePhysicalRecovery =
  | 'not-started'
  | 'source-unmoved'
  | 'moved-original-manifest'
  | 'moved-archived-manifest'
  | 'commit-effect-uncertain'
  | 'committed-and-verified';

export async function inspectArchivePhysicalRecovery(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<ArchivePhysicalRecovery> {
  const record = await readCloseJournal(engine.context, operationId);
  if (!record) {
    throw failure('Unknown archive operation.');
  }

  if (record.plan.gitOff) {
    throw failure('An archive without Git has no archive commit to inspect.');
  }

  const root = record.plan.source.root;
  const archive = record.archive;
  if (record.stage === 'reserved') {
    const location = 'specs/active/' + record.plan.slug;
    if (
      !(await absent(join(root, 'specs/archive/' + record.plan.slug))) ||
      (await absent(join(root, location)))
    ) {
      throw failure('Reserved archive checkout must contain only the original active source.');
    }

    return 'not-started';
  }

  if (
    !archive ||
    ![
      'archive-initiated',
      'archive-commit-initiated',
      'archive-committed',
      'archived-linked-awaiting-integration',
      ...(record.stage === 'completed' && !record.integration ? ['completed'] : []),
    ].includes(record.stage)
  ) {
    throw failure('Archive physical recovery is unsupported at this lifecycle stage.');
  }

  const sourcePresent = !(await absent(join(root, archive.sourcePath)));
  const archivePresent = !(await absent(join(root, archive.destinationPath)));
  if (sourcePresent && archivePresent) {
    throw failure('Both active and archived source directories exist: do not overwrite.');
  }

  const branch = await git(root, ['symbolic-ref', '--quiet', 'HEAD']);
  if (branch !== 'refs/heads/' + record.plan.source.branch) {
    throw failure('Archive checkout switched branches during recovery.');
  }

  const currentHead = await git(root, ['rev-parse', '--verify', 'HEAD']);
  if (record.stage === 'archive-initiated') {
    if (currentHead !== archive.sourceCommit) {
      throw failure('Source HEAD moved before the archive commit intent.');
    }

    return inspectArchiveMove(root, archive);
  }

  if (sourcePresent || !archivePresent) {
    throw failure('Archive commit intent requires exactly one archived destination.');
  }

  await assertArchivedFiles(root, archive);
  const registry = await readWorkspaceRegistry(engine.context);
  const siblings = await siblingSpecificationDirectories(
    root,
    record.plan.source.workspaceId,
    registry,
    record.plan.specId,
  );
  if (record.stage === 'archive-commit-initiated') {
    if (currentHead === archive.sourceCommit) {
      return 'commit-effect-uncertain';
    }

    // Git may have committed before the process died: prove effects without
    // promoting journal state or launching a second mutation.
    await proveArchiveCommitPhysical(record.plan, archive, currentHead, siblings);

    return 'commit-effect-uncertain';
  }

  const { committedHead, committedTree } = archive;
  // A settled archive holds no claim: later commits, such as a branch update, may follow it.
  const isSettled =
    record.stage === 'archived-linked-awaiting-integration' || record.stage === 'completed';
  if (
    !committedHead ||
    !committedTree ||
    (currentHead !== committedHead &&
      !(isSettled && (await isAncestor(root, committedHead, currentHead))))
  ) {
    throw failure('Journaled archive commit differs from the physical checkout.');
  }

  const tree = await proveArchiveCommitPhysical(record.plan, archive, committedHead, siblings);
  if (tree !== committedTree) {
    throw failure('Archived commit tree differs from durable journal proof.');
  }

  return 'committed-and-verified';
}

async function isAncestor(root: string, ancestor: string, descendant: string): Promise<boolean> {
  const result = await executeGit(root, ['merge-base', '--is-ancestor', ancestor, descendant]);

  return result.exitCode === 0;
}

/** Read-only crash diagnosis, grounded in actual physical state. */
export async function inspectArchiveRecovery(
  engine: SpecFlowEngine,
  operationId: string,
): Promise<'not-started' | 'move-incomplete' | 'commit-uncertain' | 'committed'> {
  const state = await inspectArchivePhysicalRecovery(engine, operationId);
  if (state === 'not-started') {
    return 'not-started';
  }

  if (
    state === 'source-unmoved' ||
    state === 'moved-original-manifest' ||
    state === 'moved-archived-manifest'
  ) {
    return 'move-incomplete';
  }

  if (state === 'commit-effect-uncertain') {
    return 'commit-uncertain';
  }

  return 'committed';
}
