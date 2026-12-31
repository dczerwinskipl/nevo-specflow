import { createHash } from 'node:crypto';

import type { BranchSpecification, CommitCount } from '@nevo/specflow-contracts/specs';

/** Looks like the id of a commit; there is none. */
export const commitId = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 40);

/**
 * A branch of the demo project that no active Specification has: one for each state the Repository tells
 * apart, then many ordinary ones.
 */
export interface DemoProjectBranch {
  readonly name: string;
  readonly subject: string;
  /** Hours before now, so the demo never grows old. */
  readonly age: number;
  readonly unpushed: CommitCount;
  /**
   * `published`: the remote has the branch, at an older commit when some are unpushed. `deleted`: it had
   * it. Absent: never pushed.
   */
  readonly remote?: 'published' | 'deleted';
  readonly worktree?: { readonly name: string; readonly rebasing?: true; readonly managed?: true };
  readonly merged?: {
    readonly number: number;
    readonly base?: string;
    /**
     * What was merged: the commit of the branch, an older one (it `went-on`), or a commit that is
     * `not-here`, in this repository.
     */
    readonly head: 'same' | 'went-on' | 'not-here';
  };
  readonly specifications?: readonly BranchSpecification[];
}

const MANY = 104;
const DAY = 24;

const NOTABLE: readonly DemoProjectBranch[] = [
  {
    name: 'fix/retry-after-timeout',
    subject: 'fix: wait longer after each timeout',
    age: 2,
    unpushed: { count: 3 },
  },
  {
    name: 'feature/quiet-notifications',
    subject: 'feat: no notification while the page is open',
    age: 6,
    unpushed: { count: 1 },
    remote: 'published',
  },
  {
    name: 'feature/keyboard-navigation',
    subject: 'feat: move through the list with the arrow keys',
    age: 9,
    unpushed: { count: 2 },
    remote: 'published',
    worktree: { name: 'keyboard-navigation', managed: true, rebasing: true },
  },
  {
    name: 'docs/style-guide',
    subject: 'docs: how to write a message of an error',
    age: DAY,
    unpushed: { count: 0 },
    remote: 'published',
    worktree: { name: 'style-guide' },
  },
  {
    name: 'feature/usage-report',
    subject: 'feat: export the report as a table',
    age: 2 * DAY,
    unpushed: { count: 4 },
    remote: 'deleted',
  },
  {
    name: 'feature/search-filters',
    subject: 'feat: keep the filters in the address',
    age: 3 * DAY,
    unpushed: { count: 6 },
    remote: 'deleted',
    merged: { number: 74, head: 'went-on' },
  },
  {
    name: 'feature/saved-views',
    subject: 'feat: name a saved view',
    age: 4 * DAY,
    unpushed: { count: 5 },
    remote: 'deleted',
    merged: { number: 72, head: 'not-here' },
  },
  {
    name: 'fix/release-notes',
    subject: 'fix: list the changes of a patch release',
    age: 5 * DAY,
    unpushed: { count: 2 },
    remote: 'deleted',
    merged: { number: 70, base: 'release/1.4', head: 'same' },
  },
  {
    name: 'feature/shell',
    subject: 'feat: one shell for all screens',
    age: 7 * DAY,
    unpushed: { count: 9 },
    remote: 'deleted',
    merged: { number: 73, head: 'same' },
    specifications: [
      {
        specId: 'archived-shell',
        record: {
          slug: 'archived-shell',
          title: 'Responsive application shell and workspace navigation',
          location: 'archive',
        },
      },
    ],
  },
  {
    name: 'poprawki/zażółć',
    subject: 'fix: letters outside ASCII in a file name',
    age: 6 * DAY,
    unpushed: { count: 1 },
  },
  {
    name: 'release/1.4',
    subject: 'chore: release 1.4.2',
    age: 8 * DAY,
    unpushed: { count: 0 },
    remote: 'published',
  },
  {
    name: 'main',
    subject: 'chore: release 1.4.0',
    age: 20 * DAY,
    unpushed: { count: 0 },
    remote: 'published',
  },
  {
    name: 'import/old-repository',
    subject: 'chore: the history before the move',
    age: 300 * DAY,
    unpushed: { count: 20_000, partial: true },
  },
  {
    name: 'import/older-repository',
    subject: 'chore: the history before the first move',
    age: 400 * DAY,
    unpushed: { unknown: true },
  },
];

const PLACES = ['queue', 'editor', 'sign-in', 'search', 'settings', 'report', 'menu', 'import'];
const CHANGES = [
  'empty-state',
  'loading',
  'long-names',
  'focus-order',
  'error-text',
  'time-zone',
  'small-screen',
  'dark-theme',
  'sorting',
  'pagination',
  'permissions',
  'cache',
  'translations',
];

/** Of ten: six merged and deleted at the host, two never pushed, one deleted there, one published. */
const ordinary = (index: number): DemoProjectBranch => {
  const place = PLACES[index % PLACES.length]!;
  const change = CHANGES[Math.floor(index / PLACES.length)]!;
  const common = {
    name: `fix/${place}-${change}`,
    subject: `fix(${place}): ${change.replaceAll('-', ' ')}`,
    age: 10 * DAY + index * 17,
  };
  const kind = index % 10;
  const unpushed = { count: 1 + (index % 4) };
  if (kind < 6) {
    const number = 69 - (Math.floor(index / 10) * 6 + kind);

    return { ...common, unpushed, remote: 'deleted', merged: { number, head: 'same' } };
  }

  if (kind < 8) {
    return { ...common, unpushed };
  }

  return kind === 8
    ? { ...common, unpushed, remote: 'deleted' }
    : { ...common, unpushed: { count: 0 }, remote: 'published' };
};

export const DEMO_PROJECT_BRANCHES: readonly DemoProjectBranch[] = [
  ...NOTABLE,
  ...Array.from({ length: MANY }, (_, index) => ordinary(index)),
];
