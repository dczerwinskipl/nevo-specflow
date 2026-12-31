import {
  CloseOperationError,
  type CloseFilesChoice,
  type PendingCleanup,
  type WorktreeFiles,
} from '@nevo/specflow-engine';
import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';

import { quotedPath } from './command-line';
import { closeWithFiles, fileDecisionLines, withFileOptions, worktreeFilesLines } from './files';
import { closeRefusalLines } from './refusal';
import { closeResultLines } from './result';

const seen = 'a'.repeat(64);
const files: WorktreeFiles = {
  remove: {
    entries: [
      { path: '.nevo/local/scratch/app/', buildOutput: { names: ['bin', 'obj'], count: 12 } },
      { path: 'node_modules/' },
    ],
    count: 2,
  },
  copy: {
    entries: [{ path: '.nevo/local/notes/', files: 2, bytes: 2048 }],
    count: 1,
    destination: '.nevo/local/closed/sso',
  },
  ask: {
    entries: [
      { path: 'notes.txt', kind: 'untracked', files: 1, bytes: 12 },
      { path: 'data/', kind: 'ignored', files: 10_000, bytes: 3 * 1024 ** 3, partial: true },
    ],
    count: 3,
    seen,
  },
};
const needsDecision = () =>
  new CloseOperationError('CLOSE_FILES_NEED_DECISION', 'The worktree has files.', {
    explained: true,
    worktree: files,
  });
/** A Close that asks about `files` until the decision was made about them. */
const asking = () =>
  vi.fn((choice: CloseFilesChoice | undefined): Promise<{ cleanup?: PendingCleanup }> =>
    choice?.worktree === 'keep' || choice?.seen === seen
      ? Promise.resolve({})
      : Promise.reject(needsDecision()),
  );
const again = 'nevo-specflow specs close-resume 1';

describe('The decision about the files of a worktree', () => {
  it('is not made for the person', async () => {
    const close = asking();
    await expect(closeWithFiles({}, close)).rejects.toMatchObject({ worktree: files });
    expect(close.mock.calls).toEqual([[undefined]]);
  });

  it('copies everything but the named files', async () => {
    const close = asking();
    await closeWithFiles({ copyFiles: true }, close);
    expect(close).toHaveBeenLastCalledWith({ worktree: 'remove', delete: [], seen });
    await closeWithFiles({ deleteFile: ['notes.txt'], seen }, close);
    expect(close).toHaveBeenLastCalledWith({ worktree: 'remove', delete: ['notes.txt'], seen });
  });

  it('deletes only from the list the person saw', async () => {
    const close = asking();
    await expect(closeWithFiles({ deleteFile: ['notes.txt'] }, close)).rejects.toThrow(
      '--delete-file needs --seen.',
    );
    expect(close).not.toHaveBeenCalled();
    await expect(
      closeWithFiles({ deleteFile: ['notes.txt'], seen: 'b'.repeat(64) }, close),
    ).rejects.toMatchObject({ message: 'The worktree has files.', worktree: files });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('answers the list of a Close that is merged already', async () => {
    const cleanup = { reason: 'files-need-decision', worktree: 'sso', files } as const;
    const close = vi.fn().mockResolvedValueOnce({ cleanup }).mockResolvedValueOnce({});
    await expect(closeWithFiles({ copyFiles: true }, close)).resolves.toEqual({});
    expect(close).toHaveBeenLastCalledWith({ worktree: 'remove', delete: [], seen });
  });

  it('refuses a file that is not in the list', async () => {
    const close = vi.fn(() => Promise.reject(needsDecision()));
    await expect(closeWithFiles({ deleteFile: ['note.txt'], seen }, close)).rejects.toMatchObject({
      message: 'Not in the list of files: note.txt',
      worktree: files,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps the worktree', async () => {
    const close = asking();
    await closeWithFiles({ keepWorktree: true }, close);
    expect(close.mock.calls).toEqual([[{ worktree: 'keep' }]]);
  });
});

describe('What the CLI prints about a worktree', () => {
  const operation = { operationId: '1', specId: 'spec-1', kind: 'specification-close' } as const;
  const list = [
    '  notes.txt  12 B',
    '  data/  at least 10000 files, 3.0 GB  ignored by Git',
    '  and 1 more',
  ];
  const deleted =
    'Deleted with the worktree: .nevo/local/scratch/app/ (bin, obj in 12 places), node_modules/';

  it('lists the files with the commands that decide', () => {
    expect(fileDecisionLines(files, again)).toEqual([
      deleted,
      'Files not in Git:',
      ...list,
      `Copy them to .nevo/local/closed/sso and remove the worktree: ${again} --copy-files`,
      `Delete some and copy the others: ${again} --delete-file <path> --seen ${seen}`,
      `Keep the worktree: ${again} --keep-worktree`,
    ]);
    expect(fileDecisionLines({ ...files, keepOnly: 'nested-repository' }, again)).toEqual([
      `Keep the worktree: ${again} --keep-worktree`,
    ]);
  });

  it('says what the preview of a Close found', () => {
    expect(worktreeFilesLines(files)).toEqual([
      deleted,
      'Copied to .nevo/local/closed/sso: .nevo/local/notes/ (2 files, 2.0 KB)',
      'Files not in Git:',
      ...list,
    ]);
  });

  it('has no heading without files to decide about', () => {
    const none = { ...files, ask: { ...files.ask, entries: [], count: 0 } };

    expect(fileDecisionLines(none, again)).not.toContain('Files not in Git:');
    expect(worktreeFilesLines(none)).not.toContain('Files not in Git:');
  });

  it('names everything it deletes of the scratch folder, and five of the rest', () => {
    const paths = (folder: string) =>
      Array.from({ length: 7 }, (_, index) => `${folder}${String(index)}/dist/`);
    const scratch = paths('.nevo/local/scratch/');
    const rest = paths('packages/');
    const entries = [...scratch, ...rest].map((path) => ({ path }));
    const many = { ...files, remove: { entries, count: 14 } };
    const line = `Deleted with the worktree: ${[...scratch, ...rest.slice(0, 5)].join(', ')} and 2 more`;

    expect(worktreeFilesLines(many)).toContain(line);
    expect(fileDecisionLines(many, again)).toContain(line);
  });

  it('says that --copy-files is about the listed files', () => {
    const { options } = withFileOptions(new Command());
    expect(options.find(({ long }) => long === '--copy-files')?.description).toBe(
      'Copy the listed files to .nevo/local/closed, then remove the worktree',
    );
  });

  it('says that a Close is done when only its worktree is left', () => {
    const result = (reason: PendingCleanup['reason'], keepOnly?: WorktreeFiles['keepOnly']) =>
      closeResultLines('Close', {
        ...operation,
        status: 'cleanup-pending',
        cleanup: {
          reason,
          worktree: 'sso',
          ...(keepOnly ? { files: { ...files, keepOnly } } : {}),
        },
      });
    expect(result('files-in-use')).toEqual([
      'Closed. The worktree sso is still on disk.',
      'Another program is using it. Close it and try again.',
      `Try again: ${again}`,
      `Keep the worktree: ${again} --keep-worktree`,
      'Operation ID: 1',
    ]);
    expect(result('worktree-changed')).not.toContain(`Try again: ${again}`);
    expect(result('files-need-decision', 'locked')).toEqual([
      'Closed. The worktree sso is still on disk.',
      'The worktree is locked in Git. Unlock it or keep it.',
      `Try again: ${again}`,
      `Keep the worktree: ${again} --keep-worktree`,
      'Operation ID: 1',
    ]);
  });

  it('names the Worktree Close that merges an archive, with the project of the call', () => {
    const archived = {
      ...operation,
      status: 'requires-resolution',
      reason: 'archived-not-merged',
    } as const;
    const merge = 'Merge it: nevo-specflow specs worktree close spec-1 --yes';
    expect(closeResultLines('Close', archived)).toEqual([
      'Close: requires-resolution',
      'Archived, not merged.',
      merge,
      'Operation ID: 1',
    ]);
    const refusal = {
      code: 'CLOSE_PREFLIGHT',
      reason: 'repository',
      message: 'main has changes.',
    } as const;
    expect(closeResultLines('Close', { ...archived, refusal }, '/srv/app').slice(1, 3)).toEqual([
      'Archived, not merged: main has changes.',
      merge + ' --project-root /srv/app',
    ]);
  });

  it('quotes a project folder only when it has to', () => {
    expect(quotedPath('D:\\repos\\app\\', 'win32')).toBe('D:/repos/app/');
    expect(quotedPath('D:\\my repos', 'win32')).toBe('"D:/my repos"');
    expect(quotedPath("/home/a b's", 'linux')).toBe("'/home/a b'\\''s'");
  });

  it('names the earlier Close to finish, and keeps codes and diagnostics to the last line', () => {
    expect(
      closeRefusalLines(
        {
          code: 'CLOSE_OPERATION_PENDING',
          reason: 'operation-pending',
          message: 'An earlier Close is not finished.',
          heldBy: { kind: 'close', operationId: '1' },
        },
        { operationId: '2', again },
      ),
    ).toEqual([
      'An earlier Close is not finished.',
      `Finish it: ${again}`,
      'Details: CLOSE_OPERATION_PENDING',
    ]);
    expect(
      closeRefusalLines(
        {
          code: 'GIT_UNAVAILABLE',
          reason: 'git-unavailable',
          message: 'Git did not start.',
          detail: 'spawn git ENOENT',
        },
        { operationId: '2', again },
      ).at(-1),
    ).toBe('Details: GIT_UNAVAILABLE: spawn git ENOENT');
  });

  it('names the command that finishes a Close whose merge is not proven', () => {
    expect(
      closeRefusalLines(
        {
          code: 'CLOSE_RECOVERY_REQUIRED',
          reason: 'recovery',
          message: 'The merge into main is not confirmed.',
          unfinishedMerge: { branch: 'main', commit: 'abc' },
        },
        { operationId: '1', again: 'nevo-specflow specs close spec --yes' },
      ),
    ).toEqual([
      'The merge into main is not confirmed.',
      `Finish it: ${again}`,
      'Details: CLOSE_RECOVERY_REQUIRED',
    ]);
  });

  it('names the pull of an integration branch that is out of date, and Git for another branch', () => {
    const remedy = (branch: string) =>
      closeRefusalLines(
        {
          code: 'CLOSE_PREFLIGHT',
          reason: 'repository',
          message: `Local ${branch} is out of date.`,
          repository: [{ kind: 'target-behind-upstream', branch, upstream: `origin/${branch}` }],
        },
        { operationId: '1', again, integrationBranch: 'main' },
      )[1];

    expect(remedy('main')).toBe('Pull it: nevo-specflow specs branch pull --integration');
    expect(remedy('feature/parent')).toBe('Run git pull.');
  });
});
