/**
 * What Continue checks (#264): where each conflict stands, the changes outside them and the review fingerprint.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '@nevo/workflow';
import type { SpecFlowEngine } from '../../application';
import { sha256Hex } from '../../hash';
import { isUnderLinkedFolder, readSymbolicLink } from '../document-rules/working-file';
import {
  indexChangesAgainst,
  rerereResolvedPaths,
  unmergedPaths,
  worktreeChanges,
  workingFileHash,
} from './git';
import { readConflictSet, readKeptConflicts, type KeptConflict } from './journal-store';
import { hasConflictMarkers } from './markers';
import { branchUpdateError, type BranchUpdateJournal, type ConflictEntry } from './model';
import { turnHolder } from './steps';
import { openJournal } from './operation-view';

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
  /** The working file exists (absent: deleted, as chosen or not). */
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
   * No marker, no conflict waiting for a choice, no outside change that is not included, no Turn:
   * the Engine can conclude the merge.
   */
  readonly ready: boolean;
  readonly reviewFingerprint: string;
}

/** What the owner chose for Continue: the paths outside C included, the conflicts accepted. */
export interface ContinueChoice {
  readonly include?: readonly string[];
  readonly acceptedAsIs?: readonly string[];
}

export async function readinessOf(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
): Promise<ContinueReadiness> {
  return (await assess(engine, journal, choice)).readiness;
}

/** The readiness, and the working file hash of every path its review fingerprint covers. */
export async function assess(
  engine: SpecFlowEngine,
  journal: BranchUpdateJournal,
  choice: ContinueChoice,
): Promise<{
  readonly readiness: ContinueReadiness;
  /** The accepted conflicts with their working file's hash (recorded at Continue). */
  readonly kept: readonly KeptConflict[];
  readonly reviewed: ReadonlyMap<string, string | null>;
}> {
  const root = journal.plan.root;
  const conflicts = await readConflictSet(engine.context, journal);
  const inC = new Set(conflicts.map((entry) => entry.path));
  const unmergedNow = new Set(await unmergedPaths(root));
  const acceptSet = new Set(choice.acceptedAsIs ?? []);
  // Accepted at an earlier Continue that was refused or interrupted after staging: still accepted
  // while the working file is the one the owner accepted.
  const kept = new Map(await readKeptConflicts(engine.context, journal));
  const states: ConflictPathState[] = [];
  const hashes: [string, string | null][] = [];
  for (const entry of conflicts) {
    let bytes: Buffer | undefined;
    try {
      bytes = await readFile(join(root, entry.path));
    } catch {
      bytes = undefined;
    }

    const hash = bytes !== undefined ? sha256Hex(bytes) : null;
    const unmerged = unmergedNow.has(entry.path);
    const markers = bytes !== undefined && hasConflictMarkers(bytes);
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
      present: bytes !== undefined,
      edited: hash !== entry.pinned || !unmerged,
      ...(await contentOf(root, entry.path, hash)),
    });
    hashes.push([entry.path, hash]);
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
    if (!inC.has(path)) {
      outside.set(path, 'untracked');
    }
  }

  const includeSet = new Set(choice.include ?? []);
  const changes: OutsideChange[] = [];
  const outsideHashes: [string, string, string | null][] = [];
  for (const [path, change] of [...outside].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const hash = await workingFileHash(root, path);
    changes.push({ path, change, ...(await contentOf(root, path, hash)) });
    outsideHashes.push([path, change, hash]);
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
        !turnRunning &&
        markersRemaining.length === 0 &&
        choiceRequired.length === 0 &&
        outsideChanges.length === 0 &&
        invalidAccept.length === 0 &&
        invalidInclude.length === 0,
      reviewFingerprint: sha256Hex(
        canonicalJson({
          operationId: journal.operationId,
          // Every move of the record (a resolver recorded, a Continue that was interrupted or
          // refused) asks for a fresh review.
          revision: journal.updatedAt,
          conflicts: hashes,
          unmerged: states.filter((state) => state.unmerged).map((state) => state.path),
          outside: outsideHashes,
          include: [...includeSet].sort(),
          accepted: acceptedAsIs,
        }),
      ),
    },
    kept: acceptedAsIs.map((path): KeptConflict => [path, hashOf.get(path) ?? null]),
    reviewed: new Map([
      ...hashes,
      ...outsideHashes.map(([path, , hash]): [string, string | null] => [path, hash]),
    ]),
  };
}

/**
 * The content of a path whose bytes have `hash`: a symbolic link's is its own, never its target's, and
 * a path behind a linked folder has none.
 */
async function contentOf(
  root: string,
  path: string,
  hash: string | null,
): Promise<{ readonly content?: string }> {
  if (await isUnderLinkedFolder(root, path)) {
    return {};
  }

  const content = (await readSymbolicLink(join(root, path)))?.sha256 ?? hash;

  return content === null ? {} : { content };
}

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
