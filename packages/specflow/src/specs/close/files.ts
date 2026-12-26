import {
  CloseOperationError,
  type CloseFilesChoice,
  type PendingCleanup,
  type WorktreeFiles,
} from '@nevo/specflow-engine';
import { InvalidArgumentError, type Command } from 'commander';

/** The decision about the files of the worktree that a Close removes. */
export interface CliFileOptions {
  readonly copyFiles?: boolean;
  readonly deleteFile?: readonly string[];
  readonly keepWorktree?: boolean;
}

export function withFileOptions(command: Command): Command {
  return command
    .option(
      '--copy-files',
      'Copy every file that is not in Git to .nevo/local/closed, then remove the worktree',
    )
    .option(
      '--delete-file <path>',
      'Delete this file with the worktree and copy the others (repeat for each)',
      (path: string, previous: string[] | undefined) => [...(previous ?? []), path],
    )
    .option('--keep-worktree', 'Leave the worktree on disk; SpecFlow stops managing it');
}

/** The digest of no list, for a list that was not read yet. */
const UNSEEN = '0'.repeat(64);

/**
 * Runs `close` with the decision of `options`. The list of files is only known from the answer of the
 * Close, so the first call decides about a list nobody saw. The Close goes through when it has
 * nothing to ask about, else it answers with the list and is called again.
 */
export async function closeWithFiles<Result extends { readonly cleanup?: PendingCleanup }>(
  options: CliFileOptions,
  close: (files: CloseFilesChoice | undefined) => Promise<Result>,
): Promise<Result> {
  const deleted = options.deleteFile ?? [];
  if (options.keepWorktree) {
    if (options.copyFiles || deleted.length > 0) {
      throw new InvalidArgumentError(
        '--keep-worktree cannot be used with --copy-files or --delete-file.',
      );
    }

    return close({ worktree: 'keep' });
  }

  if (!options.copyFiles && deleted.length === 0) {
    return close(undefined);
  }

  const decide = (seen: string) => close({ worktree: 'remove', delete: deleted, seen });
  let files: WorktreeFiles | undefined;
  try {
    const result = await decide(UNSEEN);
    files = result.cleanup?.files;
    if (!files) {
      return result;
    }
  } catch (error) {
    files = error instanceof CloseOperationError ? error.worktree : undefined;
    if (!files) {
      throw error;
    }
  }

  const asked = files.ask.entries.map((file) => file.path);
  const unknown = deleted.filter((path) => !asked.includes(path));
  if (unknown.length > 0) {
    throw new CloseOperationError(
      'CLOSE_FILES_NEED_DECISION',
      'Not in the list of files: ' + unknown.join(', '),
      { explained: true, worktree: files },
    );
  }

  return decide(files.ask.seen);
}

const KIND: Readonly<Record<WorktreeFiles['ask']['entries'][number]['kind'], string>> = {
  untracked: '',
  ignored: 'ignored by Git',
  'hidden-change': 'Git does not compare it (skip-worktree or assume-unchanged)',
  'local-config': 'local settings',
  link: 'link',
};

/** The files a person decides about and the commands that decide; `again` repeats the Close. */
export function fileDecisionLines(files: WorktreeFiles, again: string): string[] {
  const keep = 'Keep the worktree: ' + again + ' --keep-worktree';
  if (files.keepOnly) {
    return [keep];
  }

  return [
    ...askedLines(files),
    `Copy them to ${files.copy.destination} and remove the worktree: ${again} --copy-files`,
    `Delete some and copy the others: ${again} --delete-file <path>`,
    keep,
  ];
}

/** What a Close does with the files of the worktree, for a preview. */
export function worktreeFilesLines(files: WorktreeFiles): string[] {
  const { remove, copy, ask } = files;

  return [
    ...(remove.count > 0 ? ['Deleted with the worktree: ' + listed(remove.entries, remove)] : []),
    ...(copy.count > 0
      ? [
          `Copied to ${copy.destination}: ` +
            listed(
              copy.entries.map((entry) => `${entry.path} (${sizeText(entry)})`),
              copy,
            ),
        ]
      : []),
    ...(ask.count > 0 ? ['Files not in Git:', ...askedLines(files)] : []),
  ];
}

function askedLines({ ask }: WorktreeFiles): string[] {
  const more = ask.count - ask.entries.length;

  return [
    ...ask.entries.map(
      (file) => `  ${[file.path, sizeText(file), KIND[file.kind]].filter(Boolean).join('  ')}`,
    ),
    ...(more > 0 ? [`  and ${more} more`] : []),
  ];
}

function listed(entries: readonly string[], { count }: { readonly count: number }): string {
  const named = entries.slice(0, 5);

  return named.join(', ') + (count > named.length ? ` and ${count - named.length} more` : '');
}

function sizeText(size: {
  readonly files: number;
  readonly bytes: number;
  readonly partial?: true;
}): string {
  const text = (size.files === 1 ? '' : `${size.files} files, `) + bytesText(size.bytes);

  return size.partial ? 'at least ' + text : text;
}

function bytesText(bytes: number): string {
  let value = bytes;
  let unit = 'B';
  for (const next of ['KB', 'MB', 'GB']) {
    if (value < 1024) {
      break;
    }

    value /= 1024;
    unit = next;
  }

  return `${unit === 'B' ? value : value.toFixed(1)} ${unit}`;
}
