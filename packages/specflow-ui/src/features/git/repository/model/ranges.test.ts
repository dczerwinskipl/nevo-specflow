import { describe, expect, it } from 'vitest';
import { chain, shaOf } from '../reads.stories-support';
import { baseOfCommits } from './ranges';

describe('where a list of commits begins', () => {
  it('is the parent of the oldest one', () => {
    expect(baseOfCommits(chain(3, { base: shaOf('pushed') }))).toBe(shaOf('pushed'));
  });

  it('is on the side of the branch when a merge brought commits between them', () => {
    const own = chain(2, { head: shaOf('own'), base: shaOf('pushed') });
    const merged = chain(3, { head: shaOf('merged'), base: shaOf('older') });
    const merge = { sha: shaOf('merge'), parents: [own[0]!.sha, merged[0]!.sha] };

    expect(baseOfCommits([merge, ...merged, ...own])).toBe(shaOf('pushed'));
  });

  it('is unknown for no commits and for the first commit of a repository', () => {
    expect(baseOfCommits([])).toBeUndefined();
    expect(baseOfCommits([{ sha: shaOf('root'), parents: [] }])).toBeUndefined();
  });
});
