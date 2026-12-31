/** A merge in which every file is merged by its lines, whatever the attributes and the settings say. */
import { createHash } from 'node:crypto';

import { simulateMerge } from '../../version-control/git/simulated-merge';
import { changedPaths } from './git';
import { mergeAttributes } from './merge-settings';
import { SIMULATION_TIMEOUT_MS } from './merged-changes';

/** Values of the attribute `merge` with which no line gets lost: by lines, or a conflict. */
const LOSES_NOTHING: ReadonlySet<string> = new Set(['set', 'unset', 'text', 'binary']);

/** Git knows it without the object. */
const emptyTreeLike = (commit: string): string =>
  createHash(commit.length === 64 ? 'sha256' : 'sha1')
    .update('tree 0\0')
    .digest('hex');

/**
 * Merges `theirs` into `ours` without a checkout. With `merge=union` Git keeps the lines of both sides,
 * so a line that one of them removed stays and there is no conflict: such a merge changes nothing also
 * where work is missing. No attribute of a commit counts here. The attributes outside the commits
 * (`info/attributes`, `core.attributesFile`) cannot be turned off, so `undefined` when they merge a file
 * otherwise that both sides changed since `base`. Needs `git --attr-source`.
 */
export async function mergeByLines(
  root: string,
  sides: { readonly ours: string; readonly theirs: string },
  { base, settings = [] }: { readonly base: string; readonly settings?: readonly string[] },
): Promise<Awaited<ReturnType<typeof simulateMerge>> | undefined> {
  const { ours, theirs } = sides;
  const source = emptyTreeLike(ours);
  const [own, open] = await Promise.all([
    changedPaths(root, base, ours),
    changedPaths(root, ours, theirs),
  ]);
  const ofOurs = new Set(own);
  const found = await mergeAttributes(
    root,
    source,
    open.filter((path) => ofOurs.has(path)),
  );
  if ([...found].some((value) => !LOSES_NOTHING.has(value))) {
    return undefined;
  }

  return simulateMerge(root, sides, {
    settings: [`--attr-source=${source}`, '-c', 'merge.default=text', ...settings],
    timeoutMs: SIMULATION_TIMEOUT_MS,
  });
}
