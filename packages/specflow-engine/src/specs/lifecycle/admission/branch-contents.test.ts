import { describe, expect, it } from 'vitest';

import {
  branchContents,
  changesProjectConfig,
  isContained,
  otherSpecificationPaths,
} from './branch-contents';

const own = 'specs/active/own/overview.md';
const foreign = 'specs/active/other/overview.md';

describe('branchContents', () => {
  it('names only the files of other Specifications the target does not have yet', () => {
    const contents = branchContents(
      [own, 'specs/archive/own/overview.md', foreign, 'specs/active/merged/overview.md', 'a.ts'],
      [own, 'specs/archive/own/overview.md', foreign, 'a.ts', 'specs/active/target-only/x.md'],
    );

    expect(otherSpecificationPaths(contents, ['own'])).toEqual([foreign]);
    expect(otherSpecificationPaths(contents, ['own', 'other'])).toEqual([]);
    // A slug that only starts like the closing one is another Specification.
    expect(otherSpecificationPaths(contents, ['oth'])).toContain(foreign);
  });

  it('counts a changed project configuration only while the target has another one', () => {
    const config = '.nevo/config.yaml';

    expect(changesProjectConfig(branchContents([config], [config]))).toBe(true);
    expect(changesProjectConfig(branchContents([config], []))).toBe(false);
    expect(changesProjectConfig(branchContents([own], [own, config]))).toBe(false);
  });

  it('is contained when the target has every change, and never without a change', () => {
    expect(isContained(branchContents([own, 'a.ts'], ['target-only.ts']))).toBe(true);
    expect(isContained(branchContents([own, 'a.ts'], ['a.ts']))).toBe(false);
    expect(isContained(branchContents([], []))).toBe(false);
  });
});
