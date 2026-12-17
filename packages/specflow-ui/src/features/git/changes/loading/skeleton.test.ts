import { describe, expect, it } from 'vitest';
import type { CommitChangedFile } from '@nevo/specflow-contracts/documents';
import {
  estimatedDiffHeight,
  estimatedDiffRows,
  expectedDiffHeight,
  expectedDiffRows,
} from './skeleton';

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

describe('skeleton estimate', () => {
  it('counts changed lines, one hunk of context and its header', () => {
    expect(estimatedDiffRows(file({ additions: 4, deletions: 2 }), 'unified', 40)).toBe(
      4 + 2 + 6 + 1,
    );
  });

  it('pairs the sides in split', () => {
    expect(estimatedDiffRows(file({ additions: 4, deletions: 2 }), 'split', 40)).toBe(4 + 6 + 1);
  });

  it('has no context for an added or deleted file', () => {
    expect(
      estimatedDiffRows(file({ status: 'A', additions: 9, deletions: 0 }), 'unified', 40),
    ).toBe(10);
  });

  it('is at most one viewport of lines', () => {
    expect(estimatedDiffRows(file({ additions: 900 }), 'unified', 30)).toBe(31);
    expect(
      estimatedDiffHeight(file({ additions: 900 }), 'unified', {
        lineHeight: 20,
        viewportLines: 30,
      }),
    ).toBe(620);
  });

  it('expects the whole diff, uncapped, for the height of a diff never rendered', () => {
    expect(expectedDiffRows(file({ additions: 900 }), 'unified')).toBe(900 + 2 + 6 + 1);
    expect(expectedDiffHeight(file({ additions: 900 }), 'unified', 20)).toBe(909 * 20);
  });
});
