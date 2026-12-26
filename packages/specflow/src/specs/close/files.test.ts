import {
  CloseOperationError,
  type CloseFilesChoice,
  type PendingCleanup,
  type WorktreeFiles,
} from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { closeWithFiles, fileDecisionLines, worktreeFilesLines } from './files';
import { closeRefusalLines } from './refusal';
import { closeResultLines } from './result';

const seen = 'a'.repeat(64);
const files: WorktreeFiles = {
  remove: { entries: ['node_modules/'], count: 1 },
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
    await closeWithFiles({ deleteFile: ['notes.txt'] }, close);
    expect(close).toHaveBeenLastCalledWith({ worktree: 'remove', delete: ['notes.txt'], seen });
  });

  it('answers the list of a Close that is merged already', async () => {
    const cleanup = { reason: 'files-need-decision', worktree: 'sso', files } as const;
    const close = vi.fn().mockResolvedValueOnce({ cleanup }).mockResolvedValueOnce({});
    await expect(closeWithFiles({ copyFiles: true }, close)).resolves.toEqual({});
    expect(close).toHaveBeenLastCalledWith({ worktree: 'remove', delete: [], seen });
  });

  it('refuses a file that is not in the list', async () => {
    const close = asking();
    await expect(closeWithFiles({ deleteFile: ['note.txt'] }, close)).rejects.toMatchObject({
      message: 'Not in the list of files: note.txt',
      worktree: files,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps the worktree, and not together with a decision to remove it', async () => {
    const close = asking();
    await closeWithFiles({ keepWorktree: true }, close);
    expect(close.mock.calls).toEqual([[{ worktree: 'keep' }]]);
    await expect(closeWithFiles({ keepWorktree: true, copyFiles: true }, close)).rejects.toThrow(
      '--keep-worktree cannot be used with',
    );
  });
});

describe('What the CLI prints about a worktree', () => {
  const list = [
    '  notes.txt  12 B',
    '  data/  at least 10000 files, 3.0 GB  ignored by Git',
    '  and 1 more',
  ];

  it('lists the files with the commands that decide', () => {
    expect(fileDecisionLines(files, again)).toEqual([
      ...list,
      `Copy them to .nevo/local/closed/sso and remove the worktree: ${again} --copy-files`,
      `Delete some and copy the others: ${again} --delete-file <path>`,
      `Keep the worktree: ${again} --keep-worktree`,
    ]);
    expect(fileDecisionLines({ ...files, keepOnly: 'locked' }, again)).toEqual([
      `Keep the worktree: ${again} --keep-worktree`,
    ]);
  });

  it('says what the preview of a Close found', () => {
    expect(worktreeFilesLines(files)).toEqual([
      'Deleted with the worktree: node_modules/',
      'Copied to .nevo/local/closed/sso: .nevo/local/notes/ (2 files, 2.0 KB)',
      'Files not in Git:',
      ...list,
    ]);
  });

  it('says that a Close is done when only its worktree is left', () => {
    const result = (reason: PendingCleanup['reason']) =>
      closeResultLines('Close', {
        operationId: '1',
        status: 'cleanup-pending',
        cleanup: { reason, worktree: 'sso' },
      });
    expect(result('files-in-use')).toEqual([
      'Closed. The worktree sso is still on disk.',
      'Another program is using it. Close it and try again.',
      `Try again: ${again}`,
      `Keep the worktree: ${again} --keep-worktree`,
      'Operation ID: 1',
    ]);
    expect(result('worktree-changed')).not.toContain(`Try again: ${again}`);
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
        { again },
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
        { again },
      ).at(-1),
    ).toBe('Details: GIT_UNAVAILABLE: spawn git ENOENT');
  });
});
