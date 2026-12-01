import type { CheckoutFile } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';
import {
  buildCommitTree,
  filesUnder,
  followers,
  partnersOf,
  selectionOf,
  toggled,
} from './commitTree';

const file = (path: string, extra: Partial<CheckoutFile> = {}): CheckoutFile => ({
  path,
  status: 'M',
  kind: 'outside',
  ...extra,
});

const files = [
  file('src/identity/sign-in.ts'),
  file('src/identity/sign-in.test.ts'),
  file('src/shared/navigation.ts'),
  file('specs/active/sso/ux.md', { kind: 'saved', group: 'g' }),
  file('specs/active/sso/requirements.md', { kind: 'saved', group: 'g' }),
  file('README.md'),
  file('vendor/big.bin', { locked: 'oversize' }),
];

describe('buildCommitTree', () => {
  it('lists folders first, joins a chain of single folders into one row and filters by path', () => {
    const tree = buildCommitTree(files);
    expect(tree.folders.map((folder) => folder.name)).toEqual([
      'specs/active/sso',
      'src',
      'vendor',
    ]);
    expect(tree.folders[1]!.folders.map((folder) => folder.name)).toEqual(['identity', 'shared']);
    expect(tree.files.map((entry) => entry.path)).toEqual(['README.md']);
    expect(filesUnder(buildCommitTree(files, 'SIGN-IN')).map((entry) => entry.path)).toEqual([
      'src/identity/sign-in.test.ts',
      'src/identity/sign-in.ts',
    ]);
  });
});

describe('selection', () => {
  it('chooses files saved together together, never a locked file, and toggles all or none', () => {
    const none = new Set<string>();
    const one = toggled(files, [files[3]!], none);
    expect([...one].sort()).toEqual(['specs/active/sso/requirements.md', 'specs/active/sso/ux.md']);
    const all = toggled(files, files, none);
    expect(all.has('vendor/big.bin')).toBe(false);
    expect(selectionOf(files, all)).toBe(true);
    expect(selectionOf(files, one)).toBe('indeterminate');
    expect(toggled(files, files, all).size).toBe(0);
  });
});

describe('files saved together', () => {
  it('names the partners of a file and the files that followed a toggle', () => {
    const requirements = files.find((entry) => entry.path.endsWith('requirements.md'))!;
    expect(partnersOf(files, requirements).map((entry) => entry.path)).toEqual([
      'specs/active/sso/ux.md',
    ]);
    const none = new Set<string>();
    const after = toggled(files, [requirements], none);
    expect(followers([requirements], none, after)).toEqual(['specs/active/sso/ux.md']);
    expect(followers([requirements], after, toggled(files, [requirements], after))).toEqual([
      'specs/active/sso/ux.md',
    ]);
  });
});
