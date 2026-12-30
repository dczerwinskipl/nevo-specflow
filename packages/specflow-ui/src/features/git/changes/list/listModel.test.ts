import { describe, expect, it } from 'vitest';
import { fakeChangedFile } from '../api.stories-support';
import { cardsStart, changesListModel, compareTreeOrder, expandedCards } from './listModel';

describe('the list order', () => {
  it('goes depth first, a level’s folders before its files, each by name', () => {
    const paths = ['b.ts', 'src/z.ts', 'src/a/y.ts', 'a.ts', 'src/a/b/x.ts', 'docs/r.md'];
    expect([...paths].sort(compareTreeOrder)).toEqual([
      'docs/r.md',
      'src/a/b/x.ts',
      'src/a/y.ts',
      'src/z.ts',
      'a.ts',
      'b.ts',
    ]);
  });

  it('puts a repository inside the checkout among the files of its folder', () => {
    const paths = ['vendor/calendar/', 'vendor/zoo/x.ts', 'vendor/a.ts'];
    expect([...paths].sort(compareTreeOrder)).toEqual([
      'vendor/zoo/x.ts',
      'vendor/a.ts',
      'vendor/calendar/',
    ]);
  });

  it('puts SpecFlow records in their own group and notices a records-only commit', () => {
    const record = fakeChangedFile('specs/active/x/specification.yaml', {
      kind: 'specflow-record',
    });
    const model = changesListModel([record, fakeChangedFile('src/a.ts')]);
    expect(model.code.map((file) => file.path)).toEqual(['src/a.ts']);
    expect(model.records).toEqual([record]);
    expect(model.onlyRecords).toBe(false);
    expect(changesListModel([record]).onlyRecords).toBe(true);
  });
});

describe('how the cards start', () => {
  const files = (count: number, lines: number, from = 0) =>
    Array.from({ length: count }, (_, index) =>
      fakeChangedFile(`src/f${String(from + index).padStart(3, '0')}.ts`, {
        additions: lines,
        deletions: 0,
      }),
    );
  const FIRST = { only: 'src/f000.ts' };

  it('is expanded up to 50 files and 3 000 lines, and the first card alone above', () => {
    expect(cardsStart(changesListModel(files(50, 60)))).toBe('expanded');
    expect(cardsStart(changesListModel(files(51, 1)))).toEqual(FIRST);
    expect(cardsStart(changesListModel(files(4, 801)))).toEqual(FIRST);
  });

  it('leaves a large file’s lines out of the count', () => {
    const model = changesListModel([
      fakeChangedFile('pnpm-lock.yaml', { additions: 4000, deletions: 210 }),
      fakeChangedFile('src/a.ts'),
    ]);
    expect(cardsStart(model)).toBe('expanded');
  });

  it('is kept for a list read again, longer or shorter', () => {
    expect(cardsStart(changesListModel(files(60, 1)), 'expanded')).toBe('expanded');
    expect(cardsStart(changesListModel(files(4, 801)), 'expanded')).toBe('expanded');
    // The one that started expanded, not the file that is first now.
    const kept = { only: 'src/f020.ts' };
    expect(cardsStart(changesListModel(files(48, 1)), kept)).toBe(kept);
    expect(cardsStart(changesListModel([]), kept)).toBe(kept);
  });

  it('opens the first card once the one that started expanded left the list', () => {
    expect(cardsStart(changesListModel(files(48, 1, 1)), FIRST)).toEqual({ only: 'src/f001.ts' });
  });

  it('gives way to what the owner toggled', () => {
    const toggles = new Map([
      ['src/f000.ts', false],
      ['specs/active/x/tasks/index.yaml', true],
    ]);
    const model = changesListModel(files(3, 1));
    expect([...expandedCards(model, 'expanded', toggles)].sort()).toEqual([
      'specs/active/x/tasks/index.yaml',
      'src/f001.ts',
      'src/f002.ts',
    ]);
    expect([...expandedCards(model, FIRST, toggles)]).toEqual(['specs/active/x/tasks/index.yaml']);
  });

  it('never expands a record', () => {
    const model = changesListModel([
      fakeChangedFile('specs/active/x/tasks/index.yaml', { kind: 'specflow-record' }),
    ]);
    expect(cardsStart(model)).toBeUndefined();
    expect(expandedCards(model, 'expanded', new Map()).size).toBe(0);
  });
});
