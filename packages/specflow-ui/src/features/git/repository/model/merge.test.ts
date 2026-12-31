import { describe, expect, it } from 'vitest';
import { readinessOf } from '../../branch-update/BranchUpdate.stories-support';
import type { ConflictFile, MergeView } from '../../branch-update/statusView';
import {
  areOutsideNext,
  finishState,
  keepsWhat,
  leftOf,
  mergeRows,
  phaseOf,
  whatHappened,
  type ShownDiff,
} from './merge';
import type { OutsideFile } from './model';

const file = (path: string, overrides: Partial<ConflictFile> = {}): ConflictFile => ({
  path,
  kind: 'content',
  state: 'resolved',
  present: true,
  ...overrides,
});
const view = (overrides: Partial<MergeView> = {}): MergeView => ({
  operationId: 'update-1',
  readiness: readinessOf([{ path: 'src/a.ts', kind: 'content' }], 'all'),
  included: new Set(),
  accepted: new Set(),
  reviewed: new Set(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/logo.png']),
  ...overrides,
});
const finish = (
  overrides: Partial<MergeView> = {},
  {
    conflicts = [file('src/a.ts'), file('src/b.ts')],
    outside = [],
    diff = 'current',
    canOpenFiles = true,
  }: {
    readonly conflicts?: readonly ConflictFile[];
    readonly outside?: readonly OutsideFile[];
    readonly diff?: ShownDiff;
    readonly canOpenFiles?: boolean;
  } = {},
) => finishState({ conflicts, outside }, view(overrides), diff, canOpenFiles);
const NOT_READ = { reviewed: new Set<string>() };
const TOGETHER = { canOpenFiles: false };
const reasonOf = ({ action }: ReturnType<typeof finish>) =>
  action.kind === 'held' ? action.reason?.key.replace('git.page.merge.', '') : action.kind;

describe('who acts on a merge', () => {
  it.each([
    ['an agent works', [file('a', { state: 'open' })], { turnRunning: true }, undefined, 'agent'],
    ['it is stopped now', [file('a')], {}, 'stopping', 'agent'],
    ['markers are left', [file('a', { state: 'open' }), file('b')], {}, undefined, 'solving'],
    [
      'only a choice is left',
      [file('a', { state: 'choice-required' })],
      {},
      undefined,
      'finishing',
    ],
    ['nothing is left', [file('a')], {}, undefined, 'finishing'],
  ] as const)('%s', (_when, conflicts, readiness, stop, phase) => {
    expect(phaseOf({ conflicts }, { readiness: readinessOf([], 'all', readiness), stop })).toBe(
      phase,
    );
  });
});

describe('what the end of a merge waits for', () => {
  const choice = file('src/logo.png', { kind: 'binary', state: 'choice-required' });
  const changed: OutsideFile = { path: 'src/c.ts', change: 'modified', present: true };
  const staged: OutsideFile = { path: 'src/d.ts', change: 'staged', present: true };

  it('is nothing once the files shown are reviewed', () => {
    expect(finish()).toMatchObject({ does: 'finish', action: { kind: 'ready' } });
  });

  it('is named in the order in which it is done, one thing at a time', () => {
    const conflicts = [choice, file('src/a.ts')];
    const outside = [changed, staged];

    const leadsTo = (key: string) => ({
      does: 'review',
      action: { kind: 'ready' },
      note: { key: `git.page.merge.${key}` },
      canReview: false,
    });
    expect(finish(NOT_READ, { conflicts, outside })).toMatchObject(leadsTo('chooseFirst'));
    const accepted = new Set([choice.path]);
    expect(reasonOf(finish({ ...NOT_READ, accepted }, { conflicts, outside }))).toBe('stagedFirst');
    expect(finish({ ...NOT_READ, accepted }, { conflicts, outside: [changed] })).toMatchObject(
      leadsTo('outsideFirst'),
    );
    const answered = { ...NOT_READ, accepted, included: new Set([changed.path]) };
    expect(finish(answered, { conflicts, outside: [changed] })).toMatchObject({
      does: 'review',
      action: { kind: 'ready' },
      note: { key: 'git.page.merge.toReview', values: { done: 0, all: 3 } },
    });
  });

  it('is answered on the page by somebody who cannot open the files: nothing leads to them', () => {
    const conflicts = [choice, file('src/a.ts')];
    const accepted = new Set([choice.path]);
    const closed = { conflicts, outside: [changed], ...TOGETHER };

    expect(reasonOf(finish(NOT_READ, closed))).toBe('chooseFirst');
    expect(reasonOf(finish({ ...NOT_READ, accepted }, closed))).toBe('outsideFirst');
  });

  it.each([
    ['whose merge could not be read', { isUnread: true }, 'current', 'unread'],
    ['whose changes could not be read', {}, 'unread', 'unread'],
    ['whose changes are old', {}, 'behind', 'oldChanges'],
  ] as const)('is a read, before an answer about files %s', (_what, overrides, diff, reason) => {
    const accepted = new Set([choice.path]);
    for (const state of [
      finish({ ...NOT_READ, ...overrides }, { conflicts: [choice], diff }),
      finish({ ...NOT_READ, ...overrides, accepted }, { outside: [changed], diff }),
      finish({ ...NOT_READ, ...overrides }, { diff }),
    ]) {
      expect(state).toMatchObject({ does: 'review', canReadAgain: true, canReview: false });
      expect(reasonOf(state)).toBe(reason);
    }
  });

  it('is to read the file that was taken in, when only that one is left', () => {
    expect(
      finish(
        { reviewed: new Set(['src/a.ts']), included: new Set([changed.path]) },
        { conflicts: [file('src/a.ts')], outside: [changed] },
      ),
    ).toMatchObject({ does: 'review', note: { values: { done: 1, all: 2 } } });
  });

  it('is one word about all files for somebody who cannot open them', () => {
    const asked = finish(NOT_READ, TOGETHER);
    expect(asked).toMatchObject({ does: 'finish', canReview: true });
    expect(reasonOf(asked)).toBe('allResolved');
    expect(finish({}, TOGETHER)).toMatchObject({ does: 'finish', action: { kind: 'ready' } });
  });

  it('is one word about a merge that stopped without a conflict', () => {
    const readiness = readinessOf([], 'all');
    const part = { conflicts: [] };
    const asked = finish({ readiness, reviewed: new Set() }, part);
    expect(asked).toMatchObject({ does: 'finish', action: { kind: 'held' }, canReview: true });
    expect(finish({ readiness, reviewed: new Set(['']) }, part).action).toEqual({ kind: 'ready' });
  });

  it('is never a review of changes that are not shown', () => {
    const reading = finish(NOT_READ, { ...TOGETHER, diff: 'reading' });
    expect(reasonOf(reading)).toBe('readingChanges');
    expect(reading.canReview).toBe(false);
    // Beside a diff the button there waits for it: the page can lead to the file meanwhile.
    expect(finish(NOT_READ, { diff: 'reading' }).action).toEqual({ kind: 'ready' });

    const behind = finish({}, { diff: 'behind' });
    expect(reasonOf(behind)).toBe('oldChanges');
    expect(behind).toMatchObject({ canReview: false, canReadAgain: true });
  });

  it('waits without a word while what it needs is read', () => {
    for (const state of [finish({ rechecking: true }), finish({ readiness: undefined })]) {
      expect(state).toEqual({ does: 'finish', action: { kind: 'held' }, canReview: false });
    }

    expect(finish({}, { diff: 'loading' }).action).toEqual({ kind: 'held' });

    for (const state of [finish({ isUnread: true }), finish({}, { diff: 'unread' })]) {
      expect(reasonOf(state)).toBe('unread');
      expect(state).toMatchObject({ canReadAgain: true, canReview: false });
    }
  });

  it('names the files that are other ones since the review, or says that it changed', () => {
    const since = (paths: readonly string[]) => finish({ ...NOT_READ, changed: paths }).note;
    // How far the review is stays on the page beside the news.
    expect(since(['src/a.ts'])).toMatchObject({
      values: { changed: { values: { count: 1, files: 'a.ts' } }, done: 0, all: 2 },
    });
    expect(since(['1/a', '1/b', '1/c', '1/d', '1/e'])).toMatchObject({
      values: {
        changed: { values: { count: 5, files: { values: { files: 'a, b, c', count: 2 } } } },
      },
    });
    // Which one is not known: the files that are to be read again say it themselves.
    expect(since([])?.key).toBe('git.page.merge.toReview');
    expect(reasonOf(finish({ ...NOT_READ, changed: [] }, TOGETHER))).toBe('changedSinceReview');
  });

  it('keeps the tick still while the merge ends', () => {
    expect(finish({ isFinishing: true })).toMatchObject({
      action: { kind: 'running' },
      canReview: false,
    });
  });
});

describe('a file that Git left without markers', () => {
  it.each([
    ['binary', {}, 'happened.binary', 'keep.version'],
    ['delete-modify', { present: true }, 'happened.deleteModify', 'keep.file'],
    ['delete-modify', { present: false }, 'happened.deleteModify', 'keep.deleted'],
    ['rename', { from: 'src/Old.ts' }, 'happened.renamed', 'keep.version'],
    ['rename', {}, 'happened.rename', 'keep.version'],
    ['content', {}, 'happened.noMarkers', 'keep.version'],
  ] as const)('says why it asks and what stays: %s %o', (kind, more, why, keeps) => {
    const asked = file('src/New.ts', { kind, state: 'choice-required', ...more });
    expect(whatHappened(asked)?.key).toBe(`git.page.merge.${why}`);
    expect(keepsWhat(asked).key).toBe(`git.page.merge.${keeps}`);
    // Resolved in Git, it asks nothing.
    expect(whatHappened({ ...asked, state: 'resolved' })).toBeUndefined();
  });
});

describe('how much of a merge the page shows', () => {
  const plain = (count: number, state: ConflictFile['state'] = 'open') =>
    Array.from({ length: count }, (_, index) => file(`src/${index}.ts`, { state }));
  const choices = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      file(`src/${index}.png`, { kind: 'binary', state: 'choice-required' }),
    );
  const outsideOf = (count: number, change: OutsideFile['change'] = 'modified') =>
    Array.from({ length: count }, (_, index): OutsideFile => ({
      path: `docs/${index}.md`,
      change,
      present: true,
    }));
  const shown = (
    conflicts: readonly ConflictFile[],
    outside: readonly OutsideFile[] = [],
    {
      isOneColumn = true,
      linesAbove = 0,
      isOutsideOpen = areOutsideNext({ conflicts, outside }, view()),
    } = {},
  ) => {
    const rows = mergeRows(
      { conflicts, outside },
      { left: leftOf({ conflicts, outside }, view()), isOneColumn, isOutsideOpen, linesAbove },
    );

    return [rows.conflicts, rows.outside];
  };

  it.each([
    ['many to solve', plain(38), [], [3, 0]],
    ['no link for a single row', plain(4), [], [4, 0]],
    ['a link for two', plain(5), [], [3, 0]],
    ['a choice among the first', [...choices(1), ...plain(37)], [], [3, 0]],
    ['choices alone', choices(3), [], [3, 0]],
    ['the last step', plain(38, 'resolved'), outsideOf(5), [1, 3]],
    ['the last step with little', plain(2, 'resolved'), outsideOf(2), [2, 2]],
    ['the last step with one file more', plain(1, 'resolved'), outsideOf(4), [1, 4]],
    ['all done', plain(38, 'resolved'), [], [3, 0]],
  ] as const)('on a phone: %s', (_what, conflicts, outside, rows) => {
    expect(shown(conflicts, outside)).toEqual(rows);
  });

  it('gives up a row for every other line of the section, and never the last one', () => {
    expect(shown(plain(38), [], { linesAbove: 1 })).toEqual([2, 0]);
    expect(shown(plain(38), [], { linesAbove: 4 })).toEqual([1, 0]);
    expect(shown(plain(38, 'resolved'), outsideOf(5), { linesAbove: 1 })).toEqual([1, 2]);
    expect(shown(plain(38, 'resolved'), outsideOf(5), { linesAbove: 3 })).toEqual([1, 1]);
  });

  it('folds beside the changes from eight files on, whatever is left to do', () => {
    const wide = { isOneColumn: false, linesAbove: 2 };

    expect(shown(plain(7), outsideOf(7), wide)).toEqual([7, 7]);
    expect(shown(choices(8), outsideOf(8), wide)).toEqual([5, 5]);
  });

  it('comes to the files outside once every conflict has its answer', () => {
    const next = (conflicts: readonly ConflictFile[], overrides: Partial<MergeView> = {}) =>
      areOutsideNext({ conflicts, outside: outsideOf(1) }, view(overrides));

    expect(next(plain(1))).toBe(false);
    expect(next(choices(1))).toBe(false);
    expect(next(choices(1), { accepted: new Set(['src/0.png']) })).toBe(true);
    expect(next(plain(1, 'resolved'))).toBe(true);
    // All of them are taken in already.
    expect(next(plain(1, 'resolved'), { included: new Set(['docs/0.md']) })).toBe(false);
  });
});
