import { AGENT_SCRATCH_DIRECTORY } from '@nevo/specflow-contracts/documents';
import {
  CloseOperationError,
  type CloseFilesChoice,
  type PendingCleanup,
  type WorktreeFiles,
} from '@nevo/specflow-engine';
import { InvalidArgumentError, Option, type Command } from 'commander';

/** The decision about the files of the worktree that a Close removes. */
export interface CliFileOptions {
  readonly copyFiles?: boolean;
  readonly deleteFile?: readonly string[];
  readonly seen?: string;
  readonly keepWorktree?: boolean;
}

export function withFileOptions(command: Command): Command {
  return command
    .option('--copy-files', 'Copy the listed files to .nevo/local/closed, then remove the worktree')
    .option(
      '--delete-file <path>',
      'Delete this file with the worktree and copy the others (repeat for each)',
      (path: string, previous: string[] | undefined) => [...(previous ?? []), path],
    )
    .option('--seen <digest>', 'The list of files --delete-file is about, from the printed command')
    .addOption(
      new Option(
        '--keep-worktree',
        'Leave the worktree on disk; SpecFlow stops managing it',
      ).conflicts(['copyFiles', 'deleteFile']),
    );
}

const NAMED_MAX = 5;
/** The digest of no list, for a list that was not read yet. */
const UNSEEN = '0'.repeat(64);

/**
 * Runs `close` with the decision of `options`. Files are deleted only from the list the person saw
 * (`--seen`). To copy all of them no list is needed: the first call gets the current one, unless the
 * Close has nothing to ask about.
 */
export async function closeWithFiles<Result extends { readonly cleanup?: PendingCleanup }>(
  { copyFiles, deleteFile = [], keepWorktree, seen }: CliFileOptions,
  close: (files: CloseFilesChoice | undefined) => Promise<Result>,
): Promise<Result> {
  if (keepWorktree) {
    return close({ worktree: 'keep' });
  }

  if (!copyFiles && deleteFile.length === 0) {
    return close(undefined);
  }

  if (deleteFile.length > 0 && seen === undefined) {
    throw new InvalidArgumentError(
      '--delete-file needs --seen. Run the command without --delete-file: it lists the files and prints both.',
    );
  }

  const decide = (digest: string) =>
    close({ worktree: 'remove', delete: deleteFile, seen: digest });
  let answer: Result | undefined;
  let files: WorktreeFiles | undefined;
  let refusal: unknown;
  try {
    answer = await decide(seen ?? UNSEEN);
    files = answer.cleanup?.files;
  } catch (error) {
    refusal = error;
    files = error instanceof CloseOperationError ? error.worktree : undefined;
  }

  if (files && seen === undefined) {
    return decide(files.ask.seen);
  }

  if (files && files.ask.seen === seen) {
    assertListed(deleteFile, files);
  }

  if (answer) {
    return answer;
  }

  throw refusal;
}

/** A path that is not in the list is the reason a decision about the current list was not taken. */
function assertListed(paths: readonly string[], files: WorktreeFiles): void {
  const asked = new Set(files.ask.entries.map((file) => file.path));
  const unknown = paths.filter((path) => !asked.has(path));
  if (unknown.length > 0) {
    throw new CloseOperationError(
      'CLOSE_FILES_NEED_DECISION',
      'Not in the list of files: ' + unknown.join(', '),
      { explained: true, worktree: files },
    );
  }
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
    return files.keepOnly === 'locked' ? ['Try again: ' + again, keep] : [keep];
  }

  return [
    ...removedLines(files),
    ...askedLines(files),
    `Copy them to ${files.copy.destination} and remove the worktree: ${again} --copy-files`,
    `Delete some and copy the others: ${again} --delete-file <path> --seen ${files.ask.seen}`,
    keep,
  ];
}

/** What a Close does with the files of the worktree, for a preview. */
export function worktreeFilesLines(files: WorktreeFiles): string[] {
  const { copy } = files;

  return [
    ...removedLines(files),
    ...(copy.count > 0
      ? [
          `Copied to ${copy.destination}: ` +
            listed(
              copy.entries.slice(0, NAMED_MAX).map((entry) => `${entry.path} (${sizeText(entry)})`),
              copy.count,
            ),
        ]
      : []),
    ...askedLines(files),
  ];
}

function removedText({ path, buildOutput }: WorktreeFiles['remove']['entries'][number]): string {
  return buildOutput
    ? `${path} (${buildOutput.names.join(', ')} in ${buildOutput.count} places)`
    : path;
}

/** Names all of the scratch folder: there only a name says that it is build output. */
function removedLines({ remove: { entries, count } }: WorktreeFiles): string[] {
  const inScratch = entries.filter(({ path }) => path.startsWith(AGENT_SCRATCH_DIRECTORY + '/'));
  const others = entries.filter((entry) => !inScratch.includes(entry)).slice(0, NAMED_MAX);

  return count > 0
    ? ['Deleted with the worktree: ' + listed([...inScratch, ...others].map(removedText), count)]
    : [];
}

function askedLines({ ask }: WorktreeFiles): string[] {
  if (ask.count === 0) {
    return [];
  }

  const more = ask.count - ask.entries.length;

  return [
    'Files not in Git:',
    ...ask.entries.map(
      (file) => `  ${[file.path, sizeText(file), KIND[file.kind]].filter(Boolean).join('  ')}`,
    ),
    ...(more > 0 ? [`  and ${more} more`] : []),
  ];
}

function listed(named: readonly string[], count: number): string {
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
