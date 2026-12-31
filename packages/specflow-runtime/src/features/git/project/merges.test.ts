import { expect, it, vi } from 'vitest';

import type { HostedMergedChange } from '../hosting/port';
import { mergesOf } from './merges';
import type { ProjectRepositoryReads } from './reads';

const TIP = 'a'.repeat(40);
const LATER = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const GONE = 'd'.repeat(40);
const MAIN = 'e'.repeat(40);

/** `LATER` is on top of `TIP`, `OTHER` beside both, and `GONE` is not in the repository. */
const contain = vi.fn<ProjectRepositoryReads['contain']>((questions) =>
  Promise.resolve(
    questions.map(({ commit, head }) =>
      head === GONE
        ? 'unknown'
        : commit === head || (commit === TIP && head === LATER)
          ? 'contained'
          : 'not-contained',
    ),
  ),
);

const pull = (number: number, headCommit: string, base = 'main'): HostedMergedChange => ({
  number,
  reference: `#${number}`,
  title: `Change ${number}`,
  url: `https://host.example/pull/${number}`,
  base,
  headCommit,
});

const merge = async (head: string, pulls?: readonly HostedMergedChange[]) =>
  (
    await mergesOf(
      { integration: { branch: 'main', head: MAIN }, branches: [{ name: 'feature', head }] },
      new Map(pulls ? [['feature', pulls]] : []),
      { contain },
    )
  )[0];

const by = (number: number) => ({ state: 'merged', changeRequest: { number } });

it.each([
  ['at the merged commit', TIP, [pull(1, TIP)], by(1)],
  ['behind the merged commit', TIP, [pull(1, LATER)], by(1)],
  ['that went on after the merge', LATER, [pull(1, TIP)], { state: 'not-merged' }],
  ['with a name that was used before', OTHER, [pull(1, LATER)], { state: 'not-merged' }],
  ['merged into another branch', TIP, [pull(1, TIP, 'release/1.4')], { state: 'not-merged' }],
  [
    'merged into a branch that only looks the same',
    TIP,
    [pull(1, TIP, 'main ')],
    { state: 'not-merged' },
  ],
  ['the host has nothing of', TIP, [], { state: 'not-merged' }],
  ['the host said nothing about', TIP, undefined, { state: 'unknown' }],
  ['whose merged commit is not here', TIP, [pull(1, GONE)], { state: 'unknown' }],
  [
    'with one merged commit here and one not',
    TIP,
    [pull(2, GONE), pull(1, OTHER)],
    { state: 'unknown' },
  ],
  ['merged by the older one', TIP, [pull(2, GONE), pull(1, TIP)], by(1)],
])('tells what became of a branch %s', async (_name, head, pulls, expected) => {
  expect(await merge(head, pulls)).toMatchObject({ name: 'feature', head, ...expected });
});

it('asks once for all branches, by their raw names, and not of the integration branch', async () => {
  contain.mockClear();
  const branches = [
    { name: 'one', head: TIP },
    { name: 'main', head: MAIN },
    { name: 'one\u202e', head: OTHER },
    { name: 'two', head: LATER },
  ];
  const merged = new Map([
    ['one', [pull(1, OTHER), pull(2, LATER)]],
    ['one\u202e', [pull(3, OTHER)]],
    ['two', [pull(4, TIP)]],
  ]);
  const states = await mergesOf({ integration: { branch: 'main', head: MAIN }, branches }, merged, {
    contain,
  });

  expect(states).toMatchObject([
    { name: 'one', ...by(2) },
    { name: 'one\u202e', ...by(3) },
    { name: 'two', state: 'not-merged' },
  ]);
  expect(contain).toHaveBeenCalledOnce();
  expect(contain.mock.lastCall).toEqual([
    [
      { commit: TIP, head: OTHER },
      { commit: TIP, head: LATER },
      { commit: OTHER, head: OTHER },
      { commit: LATER, head: TIP },
    ],
    MAIN,
  ]);
  expect(
    (await mergesOf({ branches }, merged, { contain })).every(({ state }) => state === 'unknown'),
  ).toBe(true);
});
