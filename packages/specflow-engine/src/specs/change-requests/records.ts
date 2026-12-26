import { executeGit } from '../../git/process';
import { SPECIFICATION_ROOT } from '../repository';

const OBJECT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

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
