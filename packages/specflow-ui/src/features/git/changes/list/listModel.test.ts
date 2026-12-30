import { describe, expect, it } from 'vitest';
import { fakeChangedFile } from '../api.stories-support';
import { changesListModel, compareTreeOrder, expandedCards, initialExpanded } from './listModel';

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

describe('the initial expansion', () => {
  const files = (count: number, lines: number) =>
    Array.from({ length: count }, (_, index) =>
      fakeChangedFile(`src/f${String(index).padStart(3, '0')}.ts`, {
        additions: lines,
        deletions: 0,
      }),
    );

  it('expands every card up to 50 files and 3 000 lines', () => {
    const model = changesListModel(files(50, 60));
    expect(initialExpanded(model).size).toBe(50);
  });

  it('expands only the first card above 50 files', () => {
    const model = changesListModel(files(51, 1));
    expect([...initialExpanded(model)]).toEqual(['src/f000.ts']);
  });

  it('expands only the first card above 3 000 lines', () => {
    const model = changesListModel(files(4, 801));
    expect([...initialExpanded(model)]).toEqual(['src/f000.ts']);
  });

  it('leaves a large file’s lines out of the count', () => {
    const model = changesListModel([
      fakeChangedFile('pnpm-lock.yaml', { additions: 4000, deletions: 210 }),
      fakeChangedFile('src/a.ts'),
    ]);
    expect(initialExpanded(model).size).toBe(2);
  });

  it('keeps what the owner toggled and starts every other card as a new one', () => {
    const toggles = new Map([
      ['src/f000.ts', false],
      ['specs/active/x/tasks/index.yaml', true],
    ]);
    const model = changesListModel(files(3, 1));
    expect([...expandedCards(model, toggles)].sort()).toEqual([
      'specs/active/x/tasks/index.yaml',
      'src/f001.ts',
      'src/f002.ts',
    ]);
  });

  it('never expands a record', () => {
    const model = changesListModel([
      fakeChangedFile('specs/active/x/tasks/index.yaml', { kind: 'specflow-record' }),
    ]);
    expect(initialExpanded(model).size).toBe(0);
  });
});
