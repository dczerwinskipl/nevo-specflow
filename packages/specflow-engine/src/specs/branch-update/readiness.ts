/**
 * What Continue checks (#264): where each conflict stands, the changes outside them and the review fingerprint.
 */
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '@nevo/workflow';
import type { SpecFlowEngine } from '../../application';
import { sha256Hex } from '../../hash';
import { isAbsent } from '../document-rules/errno';
import { isUnderLinkedFolder, readSymbolicLink } from '../document-rules/working-file';
import {
  indexChangesAgainst,
  readIndexEntries,
  rerereResolvedPaths,
  unmergedPaths,
  worktreeChanges,
  workingFileHash,
  type IndexEntry,
} from './git';
import { readConflictSet, readKeptConflicts, type KeptConflict } from './journal-store';
import { hasConflictMarkers } from './markers';
import { branchUpdateError, type BranchUpdateJournal, type ConflictEntry } from './model';
import { turnHolder } from './steps';
import { openJournal } from './operation-view';
import { readStagedEntries } from './staged-entry';

/**
 * Where one conflict stands for Continue, the one rule every client renders:
 * - `open`: a text file with a conflict marker line left;
 * - `resolved`: a text file changed since the merge and without markers (Continue stages it), or a
 *   conflict whose resolution is in the index already (staged, or removed with `git rm`);
 * - `choice-required`: a binary, delete/modify or rename conflict, or a text file Git wrote no markers
 *   into (`-merge` in `.gitattributes`), as Git left it. No marker can show it resolved, so Continue
 *   refuses it until it is staged or the owner accepts it as it is;
 * - `accepted`: such a conflict the owner accepts as it is (`acceptedAsIs`), recorded in the commit.
 */
export type ConflictResolution = 'open' | 'resolved' | 'choice-required' | 'accepted';

/** One path of the pinned conflict set, as the Engine sees it now. */
export interface ConflictPathState {
  readonly path: string;
  readonly kind: ConflictEntry['kind'];
  readonly resolution: ConflictResolution;
  /** A text file that still has a conflict marker line (`<<<<<<<` or `>>>>>>>`). */
  readonly markers: boolean;
  /** Git still has unmerged index entries for it (the Engine stages it at Continue). */
  readonly unmerged: boolean;
  /**
   * Something is there, a submodule too. `false`: the merge deletes it, because it is gone from disk or
   * was taken out of the index (`git rm --cached`; its file then stays on disk).
   */
  readonly present: boolean;
  /**
   * Changed since the conflicts were pinned: the working file differs (a deletion included) or its
   * resolution is staged. Abort discards it, so it needs a confirmation.
   */
  readonly edited: boolean;
  /**
   * What the path holds, as the changes of the uncommitted files name it: a client shows which text
   * the review fingerprint covers. Absent without a file.
   */
  readonly content?: string;
}

/** A path outside the conflict set that changed since the merge. */
export interface OutsideChange {
  readonly path: string;
  /** `staged`: its index entry changed; `modified`: its working file; `untracked`: a new file. */
  readonly change: 'staged' | 'modified' | 'untracked';
  /** As {@link ConflictPathState.present}. */
  readonly present: boolean;
  /** As {@link ConflictPathState.content}. */
  readonly content?: string;
}

/**
 * What the Engine checks before Continue (technical readiness): it says the merge CAN be concluded,
 * never that it was resolved correctly. That is the owner's judgement, confirmed by naming
 * `reviewFingerprint` (ADR 0038 D5); the fingerprint changes whenever a file of the
 * conflict set, a changed path outside it or the include set changes.
 */
export interface ContinueReadiness {
  readonly conflicts: readonly ConflictPathState[];
  readonly markersRemaining: readonly string[];
  /** Conflicts no marker can show resolved, neither staged nor accepted: Continue refuses them. */
  readonly choiceRequired: readonly string[];
  /** The conflicts the owner accepts as Git left them. */
  readonly acceptedAsIs: readonly string[];
  /** Accepted paths that are not such a conflict waiting for a choice: the request is invalid. */
  readonly invalidAccept: readonly string[];
  /** Changed paths outside C that are not included: Continue refuses them. */
  readonly outsideChanges: readonly OutsideChange[];
  /** Changed paths outside C the owner included. */
  readonly included: readonly OutsideChange[];
  /** Included paths that did not change, or are in C: the request is invalid. */
  readonly invalidInclude: readonly string[];
  /** An agent Turn holds the checkout. */
  readonly turnRunning: boolean;
  /**
   * Git reported conflicts but left no unmerged entry (rerere staged recorded resolutions): the
   * files rerere resolved, for the owner to review. Present only then; may be empty when Git
   * cannot name them.
   */
  readonly rerereResolved?: readonly string[];
  /**
   * No marker, no conflict waiting for a choice, no outside change that is not included, no Turn, and
   * Git could say what it would commit: the Engine can conclude the merge.
   */
  readonly ready: boolean;
  readonly reviewFingerprint: string;
}

/** What the owner chose for Continue: the paths outside C included, the conflicts accepted. */
export interface ContinueChoice {
  readonly include?: readonly string[];
  readonly acceptedAsIs?: readonly string[];
}

/**
 * What a reader of the review was shown of one file: its content (`content` of the readiness), that it
 * is deleted (`absent`), that it is as in the last commit (`unchanged`), or nothing, because its
 * content could not be shown (`not-shown`).
 */
export interface ReviewedFile {
  readonly path: string;
  readonly shown: string;
}

/** Every file whose content the merge commit takes from the checkout, as the readiness names it. */
export const reviewedAsItIs = ({
  conflicts,
  included,
}: Pick<ContinueReadiness, 'conflicts' | 'included'>): ReviewedFile[] =>
  [...conflicts, ...included].map(({ path, content, present }) => ({
    path,
    shown: content ?? (present ? 'not-shown' : 'absent'),
  }));

export async function readinessOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
): Promise<ContinueReadiness> {
  return (await assess(engine, journal, choice)).readiness;
}

/** What Abort discards: the conflicts edited since the merge stopped, and the changes outside them. */
export async function readDiscarded(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
): Promise<{
  readonly resolved: readonly string[];
  readonly outside: readonly OutsideChange[];
}> {
  // Nothing is confirmed, so Git is not asked what it would commit: a filter that hangs stops no Abort.
  const { readiness } = await assess(engine, journal, {}, { asksGit: false });

  return {
    resolved: readiness.conflicts.filter((state) => state.edited).map((state) => state.path),
    outside: readiness.outsideChanges,
  };
}

/** What a path of the review holds: the bytes shown, and what `git add` makes of them. */
export interface ReviewedContent {
  readonly digest: string | null;
  /** Absent: the merge commit has no such path. */
  readonly entry: IndexEntry | undefined;
  /** It is not in the index any more: nothing is staged for it. */
  readonly takenOut: boolean;
}

/** The readiness, and what every path the merge commit takes from the checkout holds. */
export async function assess(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
  { asksGit = true }: { readonly asksGit?: boolean } = {},
): Promise<{
  readonly readiness: ContinueReadiness;
  /** The accepted conflicts with their working file's hash (recorded at Continue). */
  readonly kept: readonly KeptConflict[];
  readonly reviewed: ReadonlyMap<string, ReviewedContent>;
  /** Git was asked what it would commit and could not say it. */
  readonly isUnstageable: boolean;
}> {
  const root = journal.plan.root;
  const conflicts = await readConflictSet(engine.context, journal);
  const inC = new Set(conflicts.map((entry) => entry.path));
  const unmergedNow = new Set(await unmergedPaths(root));
  const acceptSet = new Set(choice.acceptedAsIs ?? []);
  // Accepted at an earlier Continue that was refused or interrupted after staging: still accepted
  // while the working file is the one the owner accepted.
  const kept = new Map(await readKeptConflicts(engine.context, journal));
  const index = await readIndexEntries(root, [...inC]);
  const states: ConflictPathState[] = [];
  const hashes: [string, string | null][] = [];
  const digests: [string, string | null][] = [];
  for (const entry of conflicts) {
    // Taken out of the index, it is deleted whatever is left on disk.
    const takenOut = !index.has(entry.path);
    let bytes: Buffer | undefined;
    try {
      bytes = takenOut ? undefined : await readFile(join(root, entry.path));
    } catch {
      bytes = undefined;
    }

    const hash = bytes !== undefined ? sha256Hex(bytes) : null;
    const unmerged = unmergedNow.has(entry.path);
    const markers = bytes !== undefined && hasConflictMarkers(bytes);
    const { digest, kind, content } = takenOut ? NOTHING : await heldAt(root, entry.path, hash);
    // A text file its markers, or an edit since the merge, speak for; any other needs a choice.
    const text = entry.kind === 'content' && (markers || hash === null || hash !== entry.pinned);
    states.push({
      path: entry.path,
      kind: entry.kind,
      resolution: text
        ? markers
          ? 'open'
          : 'resolved'
        : !unmerged
          ? kept.has(entry.path) && kept.get(entry.path) === hash
            ? 'accepted'
            : 'resolved'
          : acceptSet.has(entry.path)
            ? 'accepted'
            : 'choice-required',
      markers,
      unmerged,
      present: kind !== 'nothing',
      edited: hash !== entry.pinned || !unmerged,
      ...content,
    });
    hashes.push([entry.path, hash]);
    digests.push([entry.path, digest]);
  }

  const outside = new Map<string, OutsideChange['change']>();
  for (const path of await indexChangesAgainst(root, journal.mergedIndexTree!)) {
    if (!inC.has(path)) {
      outside.set(path, 'staged');
    }
  }

  const worktree = await worktreeChanges(root);
  for (const path of worktree.modified) {
    if (!inC.has(path) && !outside.has(path)) {
      outside.set(path, 'modified');
    }
  }

  for (const path of worktree.untracked) {
    // Staged and untracked at once: taken out of the index alone, which the commit takes as a deletion.
    if (!inC.has(path) && !outside.has(path)) {
      outside.set(path, 'untracked');
    }
  }

  const includeSet = new Set(choice.include ?? []);
  const staged = [...outside].flatMap(([path, change]) => (change === 'staged' ? [path] : []));
  const outsideIndex = await readIndexEntries(root, [
    ...staged,
    ...[...includeSet].filter((path) => outside.has(path)),
  ]);
  const takenOutOf = (path: string) => outside.get(path) === 'staged' && !outsideIndex.has(path);
  const changes: OutsideChange[] = [];
  const outsideDigests: [string, string, string | null][] = [];
  for (const [path, change] of [...outside].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { digest, kind, content } = takenOutOf(path)
      ? NOTHING
      : await heldAt(root, path, await workingFileHash(root, path));
    changes.push({ path, change, present: kind !== 'nothing', ...content });
    outsideDigests.push([path, change, digest]);
  }

  const outsideChanges = changes.filter((entry) => !includeSet.has(entry.path));
  const included = changes.filter((entry) => includeSet.has(entry.path));
  const invalidInclude = [...includeSet].filter((path) => !outside.has(path)).sort();
  const markersRemaining = states
    .filter((state) => state.resolution === 'open')
    .map((state) => state.path);
  const choiceRequired = states
    .filter((state) => state.resolution === 'choice-required')
    .map((state) => state.path);
  const acceptedAsIs = states
    .filter((state) => state.resolution === 'accepted')
    .map((state) => state.path);
  const acceptable = new Set(acceptedAsIs);
  const invalidAccept = [...acceptSet].filter((path) => !acceptable.has(path)).sort();
  const hashOf = new Map(hashes);
  const turnRunning = (await turnHolder(engine, journal.plan.workspaceId)) !== undefined;
  const committed = [...inC, ...included.map(({ path }) => path)];
  const isTakenOut = (path: string) => (inC.has(path) ? !index.has(path) : takenOutOf(path));
  // Only once the files can be confirmed: a filter can take long, and an agent at work is asked often.
  const isAsked = asksGit && !turnRunning && markersRemaining.length === 0;
  const entries = isAsked
    ? await readStagedEntries(
        root,
        committed.filter((path) => !isTakenOut(path)),
      )
    : undefined;
  const digestOf = new Map([
    ...digests,
    ...outsideDigests.map(([path, , digest]): [string, string | null] => [path, digest]),
  ]);
  const rerereResolved = conflicts.length === 0 ? await rerereResolvedPaths(root) : undefined;

  return {
    readiness: {
      conflicts: states,
      markersRemaining,
      choiceRequired,
      acceptedAsIs,
      invalidAccept,
      outsideChanges,
      included,
      invalidInclude,
      turnRunning,
      ...(rerereResolved !== undefined ? { rerereResolved } : {}),
      // A choice naming what it cannot name (a path resolved meanwhile, an unchanged path) is never
      // ready: the lists say which paths to drop from it.
      ready:
        entries !== undefined &&
        choiceRequired.length === 0 &&
        outsideChanges.length === 0 &&
        invalidAccept.length === 0 &&
        invalidInclude.length === 0,
      reviewFingerprint: sha256Hex(
        canonicalJson({
          operationId: journal.operationId,
          key: journal.plan.reviewKey ?? null,
          // Every move of the record (a resolver recorded, a Continue that was interrupted or
          // refused) asks for a fresh review.
          revision: journal.updatedAt,
          conflicts: digests,
          unmerged: states.filter((state) => state.unmerged).map((state) => state.path),
          outside: outsideDigests,
          // What Git makes of the files: also their mode, a submodule's commit, a changed filter.
          entries: entries && committed.map((path) => [path, entries.get(path) ?? null]),
          // Somebody staged one anew, though Continue stages the file whatever is there.
          index: committed.map((path) => [path, index.get(path) ?? outsideIndex.get(path) ?? null]),
          include: [...includeSet].sort(),
          accepted: acceptedAsIs,
        }),
      ),
    },
    kept: acceptedAsIs.map((path): KeptConflict => [path, hashOf.get(path) ?? null]),
    reviewed: new Map(
      committed.map((path) => [
        path,
        {
          digest: digestOf.get(path) ?? null,
          entry: entries?.get(path),
          takenOut: isTakenOut(path),
        },
      ]),
    ),
    isUnstageable: isAsked && entries === undefined,
  };
}

const NOTHING = { digest: null, kind: 'nothing', content: {} } as const;

/**
 * What a path holds whose bytes have `hash`. The `digest` of a symbolic link is its own, never its
 * target's. The `content` is the digest a reader may know: none for a path behind a linked folder.
 */
async function heldAt(
  root: string,
  path: string,
  hash: string | null,
): Promise<{
  readonly digest: string | null;
  readonly kind: 'file' | 'folder' | 'nothing';
  readonly content: { readonly content?: string };
}> {
  const digest = (await readSymbolicLink(join(root, path)))?.sha256 ?? hash;
  const isNamed = digest !== null && !(await isUnderLinkedFolder(root, path));

  return {
    digest,
    kind: digest !== null ? 'file' : await kindAt(join(root, path)),
    content: isNamed ? { content: digest } : {},
  };
}

/** Of a path whose bytes were not read: also a file that cannot be opened is one. */
async function kindAt(absolutePath: string): Promise<'file' | 'folder' | 'nothing'> {
  try {
    return (await lstat(absolutePath)).isDirectory() ? 'folder' : 'file';
  } catch (error) {
    if (isAbsent(error)) {
      return 'nothing';
    }

    throw error;
  }
}

/** The digest of what `path` holds now, as {@link assess} answers it. */
export const workingDigest = async (root: string, path: string): Promise<string | null> =>
  (await heldAt(root, path, await workingFileHash(root, path))).digest;

/** The readiness of Continue for an include set (the UI asks it again when the include set changes). */
export async function readContinueReadiness(
  engine: SpecFlowEngine,
  input: {
    readonly specId: string;
    readonly operationId: string;
  } & ContinueChoice,
): Promise<ContinueReadiness> {
  const journal = await openJournal(engine, input.specId, input.operationId);
  if (journal.stage !== 'conflicts') {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      'The update is not waiting for its conflicts.',
      {
        stage: journal.stage,
      },
    );
  }

  return readinessOf(engine, journal, input);
}
