import type { WorktreeChangedFile } from '@nevo/specflow-contracts/documents';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { readinessOf } from '../../branch-update/BranchUpdate.stories-support';
import { fakeWorktree } from '../../changes/api.stories-support';

/*
 * What the Engine answers after `git rm --cached` of three files of a merge, which stay on disk:
 * `both.txt`, changed on both sides, `theirs.txt`, deleted here and changed there, and `added.txt`, new
 * there and included. The test "deletes a file taken out of the index alone" of
 * packages/specflow-engine/test/branch-update/branch-update.test.ts reads the same from Git: keep both
 * in step.
 */

const onDisk = (letter: string) => ({ content: letter.repeat(64) });

/** With the fields a file does not have left out, as the Engine leaves them out. */
const deleted = ({ content: _content, ...file }: WorktreeChangedFile): WorktreeChangedFile => file;

const list = fakeWorktree([
  { path: 'added.txt', status: 'A', untracked: true, ...onDisk('a') },
  { path: 'both.txt', status: 'D' },
  { path: 'theirs.txt', status: 'A', untracked: true, ...onDisk('c') },
]);

export const takenOutList = {
  ...list,
  files: list.files.map((file) => (file.status === 'D' ? deleted(file) : file)),
};

const conflict = {
  resolution: 'resolved',
  markers: false,
  unmerged: false,
  present: false,
  edited: true,
} as const;

export const takenOutReadiness: ContinueReadiness = {
  ...readinessOf([], 'all'),
  conflicts: [
    { path: 'both.txt', kind: 'content', ...conflict },
    { path: 'theirs.txt', kind: 'delete-modify', ...conflict },
  ],
  included: [{ path: 'added.txt', change: 'staged', present: false }],
};
