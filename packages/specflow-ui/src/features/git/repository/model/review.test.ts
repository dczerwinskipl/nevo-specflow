import { describe, expect, it } from 'vitest';
import type { ConflictFile } from '../../branch-update/statusView';
import type { OutsideFile } from './model';
import {
  firstOfMerge,
  firstToAnswer,
  listProgress,
  nextToReview,
  reviewFiles,
  reviewProgress,
  unreadFirst,
  type ReviewFile,
  type ReviewState,
} from './review';

const file = (item: string, state: ReviewState, show: ReviewFile['show'] = 'conflict') => ({
  item,
  state,
  show,
});

describe('the files of a merge on their way into its commit', () => {
  const conflict = (path: string, state: ConflictFile['state']): ConflictFile => ({
    path,
    kind: 'content',
    state,
    present: true,
  });
  const outside = (path: string, change: OutsideFile['change'] = 'modified'): OutsideFile => ({
    path,
    change,
    present: true,
  });

  it('are read once they are resolved, chosen or taken in', () => {
    const files = reviewFiles(
      {
        conflicts: [
          conflict('open', 'open'),
          conflict('choice', 'choice-required'),
          conflict('chosen', 'choice-required'),
          conflict('kept', 'accepted'),
          conflict('read', 'resolved'),
        ],
        outside: [outside('left'), outside('in'), outside('staged', 'staged')],
      },
      {
        accepted: new Set(['chosen']),
        included: new Set(['in']),
        // A file that got its markers back is not read any more, whatever it was before.
        reviewed: new Set(['read', 'open', 'in']),
      },
    );
    expect(files.map(({ item, state }) => [item, state])).toEqual([
      ['open', 'open'],
      ['choice', 'choice'],
      ['chosen', 'ready'],
      ['kept', 'ready'],
      ['read', 'reviewed'],
      ['left', 'left'],
      ['in', 'reviewed'],
      ['staged', 'staged'],
    ]);
    // The files that nobody took in are no part of it.
    expect(reviewProgress(files)).toEqual({ done: 2, all: 7 });
    // Each list has all of its own.
    expect(listProgress(files, 'conflict')).toEqual({ done: 1, all: 5 });
    expect(listProgress(files, 'outside')).toEqual({ done: 1, all: 3 });
  });
});

describe('the next file to answer for', () => {
  const next = (states: readonly ReviewState[], after: number) =>
    nextToReview(
      states.map((state, index) => file(String(index), state)),
      () => 'code',
      { show: 'conflict', item: String(after) },
    )?.item;

  it.each([
    ['the one after it', ['ready', 'ready', 'ready'], 1, '2'],
    ['over what waits for somebody else', ['ready', 'open', 'staged', 'ready'], 0, '3'],
    ['also one with a choice', ['ready', 'choice', 'ready'], 0, '1'],
    ['also one that is not taken in', ['ready', 'reviewed', 'left'], 0, '2'],
    ['from the beginning, after the end', ['ready', 'reviewed', 'ready'], 2, '0'],
    ['none, when it was the last one', ['reviewed', 'ready', 'open'], 1, undefined],
  ] as const)('is %s', (_which, states, after, item) => {
    expect(next(states, after)).toBe(item);
  });

  it('is the next one down, not the next one of the page', () => {
    const files = ['src/b.ts', 'src/a.ts', 'src/deep/c.ts'].map((path) => file(path, 'ready'));
    const after = { show: 'conflict', item: 'src/deep/c.ts' } as const;
    expect(nextToReview(files, () => 'code', after)?.item).toBe('src/a.ts');
  });

  it('is a record of SpecFlow only after the other files, as the changes have it', () => {
    const files = ['.nevo/specs/a.json', 'src/a.ts', 'src/b.ts'].map((path) => file(path, 'ready'));
    const kindOf = (path: string) => (path.startsWith('.nevo/') ? 'specflow-record' : undefined);
    const after = (item: string) => nextToReview(files, kindOf, { show: 'conflict', item })?.item;

    expect(firstToAnswer(files, kindOf)?.item).toBe('src/a.ts');
    expect(after('src/b.ts')).toBe('.nevo/specs/a.json');
    expect(after('.nevo/specs/a.json')).toBe('src/a.ts');
  });
});

describe('where the button of a merge leads', () => {
  const lead = (...files: readonly ReviewFile[]) => firstToAnswer(files, () => 'code');
  const week = file('src/week.ts', 'left', 'outside');

  it('is what its line asks for, before what is only to be read', () => {
    expect(lead(file('a', 'ready'), file('b', 'choice'), week)?.item).toBe('b');
    expect(lead(file('a', 'ready'), file('b', 'reviewed'), week)).toEqual({
      show: 'outside',
      item: 'src/week.ts',
    });
    expect(lead(file('a', 'reviewed'), file('b', 'ready'))?.item).toBe('b');
    expect(lead(file('a', 'reviewed'), file('b', 'open'))).toBeUndefined();
  });
});

describe('what an open merge begins with', () => {
  it.each([
    ['a file to resolve', ['ready', 'choice', 'open'], '2'],
    ['then one to choose', ['reviewed', 'ready', 'choice'], '2'],
    ['then one to read', ['reviewed', 'ready'], '1'],
    ['then what it was', ['reviewed', 'reviewed'], '0'],
  ] as const)('%s', (_what, states, item) => {
    expect(firstOfMerge(states.map((state, index) => file(String(index), state)))).toEqual({
      show: 'conflict',
      item,
    });
  });

  it('comes to the files outside once the conflicts were read', () => {
    expect(firstOfMerge([file('a', 'reviewed'), file('b', 'left', 'outside')])).toEqual({
      show: 'outside',
      item: 'b',
    });
    expect(firstOfMerge([])).toBeUndefined();
  });
});

it('puts what was read at the end of a list that is cut', () => {
  const files = ['a', 'b', 'c', 'd'].map((path) => ({ path }));
  expect(unreadFirst(files, new Set(['a', 'c'])).map(({ path }) => path)).toEqual([
    'b',
    'd',
    'a',
    'c',
  ]);
});
