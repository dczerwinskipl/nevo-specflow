import { executeGit } from '../../git/process';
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

  const differs = async (...paths: readonly string[]) =>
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
  const [outside, records] = await Promise.all([
    differs('.', `:(exclude)${SPECIFICATION_ROOT}`),
    differs(SPECIFICATION_ROOT),
  ]);

  return outside === 0 && records === 1;
}
