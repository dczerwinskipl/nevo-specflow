import { executeGit } from '../../git/process';

/** The settings a merge depends on, as Git gives them: `merge.<name>.<setting>` and its value. */
export async function mergeSettings(root: string): Promise<string> {
  const listed = await executeGit(root, ['config', '-z', '--get-regexp', '^(merge|diff\\.rename)']);

  return listed.exitCode === 0 ? listed.stdout : '';
}

const MERGE_PROGRAM = /^merge\..+\.driver$/u;

const namesIn = (settings: string): readonly string[] =>
  settings.split('\0').map((setting) => setting.split('\n', 1)[0]!);

/** Whether the configuration has a merge driver: a program, which no read starts. */
export const hasMergeProgram = async (root: string): Promise<boolean> =>
  namesIn(await mergeSettings(root)).some((name) => MERGE_PROGRAM.test(name));

/**
 * The names of the settings with which `git merge` in a checkout of `branch` can give another result than
 * `git merge-tree`, which does not follow them. Merge drivers are among them: a preview starts none, so
 * it could not say what the merge does.
 */
export async function settingsOfCheckoutMerges(
  root: string,
  branch: string,
): Promise<readonly string[]> {
  const listed = await executeGit(root, [
    'config',
    '-z',
    '--get-regexp',
    '^(merge\\..*|branch\\..*\\.mergeoptions|pull\\.twohead|diff\\.algorithm)$',
  ]);
  const settings = listed.exitCode === 0 ? listed.stdout.split('\0').filter(Boolean) : [];
  const found = settings.flatMap((setting) => {
    const [name, value] = setting.split('\n', 2) as [string, string?];
    const isFollowed =
      name === 'merge.verifysignatures'
        ? /^(?:false|no|off|0|)$/iu.test(value ?? 'true')
        : name === 'diff.algorithm'
          ? // The one that merges use anyway.
            value === 'histogram'
          : !MERGE_PROGRAM.test(name) &&
            name !== 'pull.twohead' &&
            name !== `branch.${branch}.mergeoptions`;

    return isFollowed ? [] : [name];
  });

  return [...new Set(found)].sort();
}
