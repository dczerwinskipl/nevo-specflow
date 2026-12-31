import { executeGit } from '../../git/process';
import { gitRead, OUTSIDE_RECORDS } from '../branch-update';
import { SPECIFICATION_ROOT } from '../repository';

/** `specs/**`, `!specs/**`, `startsWith(…, 'specs/')`; not `src/specs/`. */
const RECORDS_PATH = new RegExp(`(?<![\\w./-])(?:\\./)?${SPECIFICATION_ROOT}/`, 'u');

const OBJECT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

/** Whether a definition of CI names the folder of SpecFlow's records, so it already decides about it. */
export const namesRecords = (definition: string): boolean => RECORDS_PATH.test(definition);

/**
 * Whether what `head` brings to `base` changes SpecFlow's records and nothing else. `false` also when
 * this repository does not have both commits: it is asked only for advice.
 */
export async function changesOnlyRecords(
  root: string,
  base: string,
  head: string,
): Promise<boolean> {
  if (!OBJECT_ID.test(base) || !OBJECT_ID.test(head)) {
    return false;
  }

  const [outside, records] = await Promise.all([
    differs(root, base, head, OUTSIDE_RECORDS),
    differs(root, base, head, [SPECIFICATION_ROOT]),
  ]);

  return outside === 0 && records === 1;
}

/** What counts as work: {@link OUTSIDE_RECORDS}, or every file of a branch by its name. */
export type CountedPaths = readonly string[];

/** Whether `head` brings `base` a change of anything but SpecFlow's records. */
export const changesCode = async (
  root: string,
  base: string,
  head: string,
  counted: CountedPaths = OUTSIDE_RECORDS,
): Promise<boolean> => (await differs(root, base, head, counted)) === 1;

/** Whether `commit` has a commit that none of `known` has and that changes more than records. */
export const hasCodeCommits = async (
  root: string,
  commit: string,
  known: readonly string[],
  counted: CountedPaths = OUTSIDE_RECORDS,
): Promise<boolean> => {
  const found = await gitRead(root, [
    'rev-list',
    '--max-count=1',
    '--no-merges',
    '--full-history',
    commit,
    '--not',
    ...known,
    '--',
    ...counted,
  ]);

  return found.trim() !== '';
};

/** 1: `paths` differ between the merge base and `head`; 0: they do not; else Git cannot say. */
const differs = async (root: string, base: string, head: string, paths: readonly string[]) =>
  (
    await executeGit(root, [
      'diff',
      '--quiet',
      '--no-ext-diff',
      `${base}...${head}`,
      '--',
      ...paths,
    ])
  ).exitCode;
