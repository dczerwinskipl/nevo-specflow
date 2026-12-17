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
    ['a symbolic link shows its targets', file({ object: 'symlink' }), false, 'none'],
    ['a submodule shows its commits', file({ object: 'submodule' }), false, 'none'],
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
