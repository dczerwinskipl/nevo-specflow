import { describe, expect, it } from 'vitest';
import { readinessOf } from '../../branch-update/BranchUpdate.stories-support';
import type { ConflictFile, MergeView } from '../../branch-update/statusView';
import { finishState, keepsWhat, phaseOf, whatHappened, type ShownDiff } from './merge';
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
  readiness: readinessOf([], 'all'),
  included: new Set(),
  accepted: new Set(),
  reviewed: true,
  ...overrides,
});
const finish = (
  overrides: Partial<MergeView> = {},
  {
    conflicts = [file('src/a.ts'), file('src/b.ts')],
    outside = [],
    diff = 'current',
  }: {
    readonly conflicts?: readonly ConflictFile[];
    readonly outside?: readonly OutsideFile[];
    readonly diff?: ShownDiff;
  } = {},
) => finishState({ conflicts, outside }, view(overrides), diff);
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
    expect(finish()).toEqual({ action: { kind: 'ready' }, canReview: true });
  });

  it('is named in the order in which it is done, one thing at a time', () => {
    const conflicts = [choice, file('src/a.ts')];
    const outside = [changed, staged];
    const reviewed = { reviewed: false };

    expect(reasonOf(finish(reviewed, { conflicts, outside }))).toBe('chooseFirst');
    const accepted = new Set([choice.path]);
    expect(reasonOf(finish({ ...reviewed, accepted }, { conflicts, outside }))).toBe('stagedFirst');
    expect(reasonOf(finish({ ...reviewed, accepted }, { conflicts, outside: [changed] }))).toBe(
      'outsideFirst',
    );
    const answered = { ...reviewed, accepted, included: new Set([changed.path]) };
    const settled = finish(answered, { conflicts, outside: [changed] });
    expect(reasonOf(settled)).toBe('allResolved');
    expect(settled.canReview).toBe(true);
  });

  it('is never a review of changes that are not shown', () => {
    const reading = finish({ reviewed: false }, { diff: 'reading' });
    expect(reasonOf(reading)).toBe('readingChanges');
    expect(reading.canReview).toBe(false);

    const behind = finish({}, { diff: 'behind' });
    expect(reasonOf(behind)).toBe('oldChanges');
    expect(behind).toMatchObject({ canReview: false, canReadAgain: true });
  });

  it('waits without a word while what it needs is read', () => {
    for (const state of [finish({ rechecking: true }), finish({ readiness: undefined })]) {
      expect(state).toEqual({ action: { kind: 'held' }, canReview: false });
    }

    expect(finish({}, { diff: 'loading' })).toEqual({ action: { kind: 'held' }, canReview: false });

    for (const state of [finish({ isUnread: true }), finish({}, { diff: 'unread' })]) {
      expect(reasonOf(state)).toBe('unread');
      expect(state).toMatchObject({ canReadAgain: true, canReview: false });
    }
  });

  it('names the files that are other ones since the review, or says that it changed', () => {
    const since = (paths: readonly string[]) => finish({ reviewed: false, changed: paths }).action;
    expect(since(['src/a.ts'])).toMatchObject({ reason: { values: { count: 1, files: 'a.ts' } } });
    expect(since(['1/a', '1/b', '1/c', '1/d', '1/e'])).toMatchObject({
      reason: { values: { count: 5, files: { values: { files: 'a, b, c', count: 2 } } } },
    });
    expect(reasonOf(finish({ reviewed: false, changed: [] }))).toBe('changedSinceReview');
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
