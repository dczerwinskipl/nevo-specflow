import { describe, expect, it } from 'vitest';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import { patchNeed } from './patchNeed';

const file = (change: Partial<CommitChangedFile> = {}): CommitChangedFile => ({
  path: 'src/Program.cs',
  status: 'M',
  additions: 4,
  deletions: 2,
  binary: false,
  object: 'file',
  kind: 'code',
  ...change,
});

describe('patchNeed', () => {
  it.each([
    ['a text change is read in batches', file(), false, 'batch'],
    [
      'a binary file is never read',
      file({ binary: true, additions: 0, deletions: 0 }),
      false,
      'none',
    ],
    [
      'a symbolic link shows its targets',
      file({ object: 'symlink', oldMode: '120000', newMode: '120000', additions: 1, deletions: 1 }),
      false,
      'none',
    ],
    [
      'an added symbolic link shows its target',
      file({ status: 'A', object: 'symlink', newMode: '120000', additions: 1, deletions: 0 }),
      false,
      'none',
    ],
    [
      'a submodule shows its commits',
      file({
        object: 'submodule',
        oldMode: '160000',
        newMode: '160000',
        additions: 1,
        deletions: 1,
      }),
      false,
      'none',
    ],
    // Git's numbers for a text file that became a symbolic link: its three lines go, the target comes.
    [
      'a file that became a symbolic link shows its removed lines',
      file({
        status: 'T',
        object: 'symlink',
        oldMode: '100644',
        newMode: '120000',
        additions: 1,
        deletions: 3,
      }),
      false,
      'batch',
    ],
    [
      'a type change is told by its modes alone',
      file({ object: 'symlink', oldMode: '100755', newMode: '120000', additions: 1, deletions: 3 }),
      false,
      'batch',
    ],
    [
      'a file that became a submodule shows its removed lines',
      file({
        status: 'T',
        object: 'submodule',
        oldMode: '100644',
        newMode: '160000',
        additions: 1,
        deletions: 3,
      }),
      false,
      'batch',
    ],
    [
      'a symbolic link that became a file shows its lines',
      file({
        status: 'T',
        object: 'file',
        oldMode: '120000',
        newMode: '100644',
        additions: 3,
        deletions: 1,
      }),
      false,
      'batch',
    ],
    [
      'Load diff reads a large type change in full',
      file({
        status: 'T',
        object: 'symlink',
        oldMode: '100644',
        newMode: '120000',
        additions: 1,
        deletions: 3000,
      }),
      true,
      'full',
    ],
    [
      'a rename without content changes',
      file({ status: 'R', previousPath: 'src/Old.cs', additions: 0, deletions: 0 }),
      false,
      'none',
    ],
    [
      'a mode change only',
      file({ additions: 0, deletions: 0, oldMode: '100644', newMode: '100755' }),
      false,
      'none',
    ],
    [
      'a large file waits for Load diff',
      file({ additions: 1500, deletions: 501 }),
      false,
      'load-diff',
    ],
    [
      'at the threshold it is not large',
      file({ additions: 1000, deletions: 1000 }),
      false,
      'batch',
    ],
    ['a loaded large file is read in full', file({ additions: 4000 }), true, 'full'],
    ['a loaded file over the size threshold is read in full', file(), true, 'full'],
    [
      'Load diff never reads a binary file',
      file({ binary: true, additions: 0, deletions: 0 }),
      true,
      'none',
    ],
  ] as const)('%s', (_name, changed, loaded, need) => {
    expect(patchNeed(changed, loaded)).toBe(need);
  });
});
