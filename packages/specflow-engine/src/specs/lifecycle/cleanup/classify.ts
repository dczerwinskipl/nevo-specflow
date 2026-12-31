import { createHash } from 'node:crypto';

import { AGENT_SCRATCH_DIRECTORY } from '@nevo/specflow-contracts/documents';

import {
  LOCAL_CONFIG_COPY_RECORD_RELATIVE_PATH,
  type LocalConfigCopyState,
} from '../../../project/workspace/local-config-copy';
import { LOCAL_CONFIG_RELATIVE_PATH } from '../../../project/git-checkout';
import { WORKSPACE_IDENTITY_RELATIVE_PATH } from '../../../project/workspace/identity';
import type { LeftOut } from './files';
import type {
  AskedFile,
  AskedFileKind,
  CloseCleanup,
  CloseFilesChoice,
  KeepOnlyReason,
  MeasuredSize,
} from './model';

/** The folder whose content only SpecFlow and its agents write; Git ignores it as a whole. */
export const LOCAL_FOLDER = '.nevo/local/';
/** Where agents try things out, so it can hold whole builds. */
export const SCRATCH_FOLDER = `${AGENT_SCRATCH_DIRECTORY}/`;
const CACHE = '.nevo/local/cache';
const STATE = '.nevo/local/state/';
const ENGINE_FILES: ReadonlySet<string> = new Set([
  WORKSPACE_IDENTITY_RELATIVE_PATH,
  LOCAL_CONFIG_COPY_RECORD_RELATIVE_PATH,
]);

/** How many asked files a decision can name; above it the worktree can only be left. */
export const ASKED_FILES_MAX = 200;

/** A path of `git status` with its two-letter status, or the link it is reached through. */
export interface StatusPath {
  readonly status: string;
  readonly path: string;
  readonly link?: true;
}

export interface ScratchContents {
  /**
   * Build output by its name alone, because Git ignores all of the folder: each path with the pattern
   * of `git.worktrees.buildOutput` it matched.
   */
  readonly buildOutput: ReadonlyMap<string, string>;
  /** Whether it has any other file. */
  readonly rest: boolean;
}

/** What a worktree holds besides unchanged tracked files. */
export interface WorktreeFacts {
  readonly status: readonly StatusPath[];
  /** Tracked files on disk that Git is told not to compare. */
  readonly uncompared: readonly string[];
  /** The entries of `.nevo/local/`, those of its `state/` one by one. */
  readonly local: readonly { readonly path: string; readonly link?: true }[];
  /** What {@link SCRATCH_FOLDER} holds; absent when there is no such folder. */
  readonly scratch?: ScratchContents;
  readonly localConfig: LocalConfigCopyState | 'tracked';
  readonly keepOnly?: Exclude<KeepOnlyReason, 'too-many-files' | 'too-large'>;
}

export interface ClassifyOptions {
  /** The pattern of `git.worktrees.buildOutput` that a name, the last segment of a path, matches. */
  readonly matchBuildOutput: (name: string) => string | undefined;
  /** The folders of the Specifications the Close is for, each ending with `/`. */
  readonly specificationFolders: readonly string[];
}

/** What happens to each file of a worktree a Close removes, unchanged tracked files left out. */
export interface ClassifiedFiles {
  /** Changed tracked files and untracked files of the closing Specifications: nothing is removed. */
  readonly changed: readonly string[];
  readonly remove: readonly string[];
  /** The paths of `remove` in {@link SCRATCH_FOLDER}, each with the pattern it matched. */
  readonly scratchBuildOutput?: ScratchContents['buildOutput'];
  /** Below {@link LOCAL_FOLDER}; without what `remove` names inside of them ({@link removedIn}). */
  readonly copy: readonly string[];
  readonly ask: readonly AskedFile[];
  readonly keepOnly?: KeepOnlyReason;
}

export interface WorktreeContents extends ClassifiedFiles {
  readonly ask: readonly (AskedFile & MeasuredSize)[];
  /**
   * Digest of `ask`: a decision is valid only for the files that were shown. The sizes are part of
   * it, so a file added to a folder that was shown is noticed.
   */
  readonly seen: string;
}

export function classifyWorktree(facts: WorktreeFacts, options: ClassifyOptions): ClassifiedFiles {
  const changed = new Set<string>();
  // First, because only the name says that it is build output: a person should see it.
  const remove = new Set(facts.scratch?.buildOutput.keys());
  const copy = new Set<string>();
  const ask = new Map<string, AskedFileKind>();

  for (const { status, path, link } of facts.status) {
    const ignored = status === '!!';
    if (!ignored && status !== '??') {
      changed.add(path);
    } else if (path.startsWith(LOCAL_FOLDER)) {
      // Listed from the folder itself, below.
    } else if (!ignored && options.specificationFolders.some((folder) => path.startsWith(folder))) {
      changed.add(path);
    } else if (ignored && options.matchBuildOutput(lastSegment(path)) !== undefined) {
      remove.add(path);
    } else {
      ask.set(path, link ? 'link' : ignored ? 'ignored' : 'untracked');
    }
  }

  for (const path of facts.uncompared) {
    ask.set(path, 'hidden-change');
  }

  for (const { path, link } of facts.local) {
    if (path === LOCAL_CONFIG_RELATIVE_PATH) {
      if (facts.localConfig === 'unchanged') {
        remove.add(path);
      } else if (facts.localConfig !== 'tracked' && facts.localConfig !== 'absent') {
        ask.set(path, link ? 'link' : 'local-config');
      }
    } else if (path === CACHE || ENGINE_FILES.has(path)) {
      remove.add(path);
    } else if (path.startsWith(STATE) || path + '/' === STATE) {
      ask.set(path, link ? 'link' : 'ignored');
    } else if (path + '/' !== SCRATCH_FOLDER || facts.scratch?.rest !== false) {
      copy.add(path);
    }
  }

  const asked = [...ask]
    .map(([path, kind]) => ({ path, kind }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  const keepOnly =
    facts.keepOnly ?? (asked.length > ASKED_FILES_MAX ? ('too-many-files' as const) : undefined);

  return {
    changed: [...changed],
    remove: [...remove],
    ...(facts.scratch ? { scratchBuildOutput: facts.scratch.buildOutput } : {}),
    copy: [...copy],
    ask: asked,
    ...(keepOnly ? { keepOnly } : {}),
  };
}

/** What is left out of a copy of an entry of `copy`: what `remove` names inside of it. */
export function removedIn({ remove }: Pick<ClassifiedFiles, 'remove'>): (entry: string) => LeftOut {
  const removed = new Set(remove);

  return (entry) => (path) => removed.has(entry + '/' + path);
}

export function withSizes(files: ClassifiedFiles, ask: WorktreeContents['ask']): WorktreeContents {
  return { ...files, ask, seen: digest(ask) };
}

/** Whether `choice` decides every asked file of `contents`. */
export function isDecided(
  contents: WorktreeContents,
  choice: CloseFilesChoice | undefined,
): boolean {
  if (choice?.worktree === 'keep') {
    return true;
  }

  if (contents.keepOnly) {
    return false;
  }

  return (
    contents.ask.length === 0 ||
    (choice?.seen === contents.seen &&
      choice.delete.every((path) => contents.ask.some((file) => file.path === path)))
  );
}

/** `cleanup` with a new decision. Once the folder may be partly deleted, the recorded one stays. */
export function withChoice(
  cleanup: CloseCleanup,
  choice: CloseFilesChoice | undefined,
): CloseCleanup {
  return choice && cleanup.settled !== true ? { ...cleanup, files: choice } : cleanup;
}

/** The asked files a decided choice keeps: all it does not name for deletion. */
export function chosenCopies(
  contents: WorktreeContents,
  choice: CloseFilesChoice | undefined,
): readonly string[] {
  const deleted = new Set(choice?.worktree === 'remove' ? choice.delete : []);

  return contents.ask.map((file) => file.path).filter((path) => !deleted.has(path));
}

export function lastSegment(path: string): string {
  return path.replace(/\/$/u, '').split('/').pop() ?? '';
}

function digest(files: WorktreeContents['ask']): string {
  const lines = files.map(({ kind, path, files: count, bytes }) =>
    [kind, path, count, bytes, ''].join('\0'),
  );

  return createHash('sha256').update(lines.join(''), 'utf8').digest('hex');
}
