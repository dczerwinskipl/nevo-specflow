import { describe, expect, it } from 'vitest';
import { parseSelection, selectionSearch } from './address';

describe('address of the Repository page', () => {
  it('reads what it names, a pull request also by a number', () => {
    expect(parseSelection({ show: 'uncommitted', item: 'src/a.ts', list: 'uncommitted' })).toEqual({
      show: 'uncommitted',
      item: 'src/a.ts',
      list: 'uncommitted',
    });
    // The router reads `item=80` as a number.
    expect(parseSelection({ show: 'pull', item: 80, file: 'src/a.ts' })).toEqual({
      show: 'pull',
      item: '80',
      file: 'src/a.ts',
    });
  });

  it('leaves out what the page does not know, and what belongs to it', () => {
    expect(parseSelection({ show: 'stash', item: 'x', file: 'y', list: 'tags' })).toEqual({});
    expect(parseSelection({ item: 'src/a.ts' })).toEqual({});
    expect(parseSelection({ show: 'pull', item: 'abc' })).toEqual({ show: 'pull' });
    expect(parseSelection({ show: 'commit', item: {}, file: ['a'] })).toEqual({ show: 'commit' });
  });

  it('is written with every other value cleared', () => {
    expect(selectionSearch({ show: 'pull', item: '80' })).toEqual({
      show: 'pull',
      item: 80,
      file: undefined,
      list: undefined,
    });
    expect(parseSelection(selectionSearch({ show: 'pull', item: '80' }))).toEqual({
      show: 'pull',
      item: '80',
    });
  });
});
