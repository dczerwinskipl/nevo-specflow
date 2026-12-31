import { supportsAttrSource } from '../../git/attr-source';
import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../git/process';
import { changedPaths, gitRead } from './git';

/** The settings a merge depends on, as Git gives them: `merge.<name>.<setting>` and its value. */
export async function mergeSettings(root: string): Promise<string> {
  const listed = await executeGit(root, ['config', '-z', '--get-regexp', '^(merge|diff\\.rename)']);

  return listed.exitCode === 0 ? listed.stdout : '';
}

const MERGE_PROGRAM = /^merge\.(.+)\.driver$/u;

const namesIn = (settings: string): readonly string[] =>
  settings.split('\0').map((setting) => setting.split('\n', 1)[0]!);

/** Whether the configuration has a merge driver: a program, which no read starts. */
export const hasMergeProgram = async (root: string): Promise<boolean> =>
  namesIn(await mergeSettings(root)).some((name) => MERGE_PROGRAM.test(name));

/** The values of the attribute `merge` that `paths` have in the tree `source`, and outside the commits. */
export async function mergeAttributes(
  root: string,
  source: string,
  paths: readonly string[],
): Promise<ReadonlySet<string>> {
  if (paths.length === 0) {
    return new Set();
  }

  const command = [`--attr-source=${source}`, 'check-attr', '-z', '--stdin', 'merge'];
  const found = await gitRead(root, command, {
    stdin: paths.map((path) => path + '\0').join(''),
    maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
  });
  // Three fields for each: the path, the attribute and its value.
  const values = found.split('\0').filter((_field, index) => index % 3 === 2);

  return new Set(values.filter((value) => value !== 'unspecified'));
}

/**
 * The names of the settings with which `git merge` in a checkout of `branch` can give another result than
 * `git merge-tree`, which does not follow them. Merge drivers are among them: a preview starts none, so
 * it could not say what the merge does. One that no file of the merge uses changes nothing.
 */
export async function settingsOfCheckoutMerges(
  root: string,
  branch: string,
  sides: { readonly ours: string; readonly theirs: string | undefined },
): Promise<readonly string[]> {
  const listed = await executeGit(root, [
    'config',
    '-z',
    '--get-regexp',
    '^(merge\\..*|branch\\..*\\.mergeoptions|pull\\.twohead)$',
  ]);
  const settings = listed.exitCode === 0 ? listed.stdout.split('\0').filter(Boolean) : [];
  const byDefault = settings.findLast((setting) => setting.startsWith('merge.default\n'));
  const programs = settings.flatMap((setting) => programIn(setting) ?? []);
  const used =
    programs.length === 0
      ? new Set<string>()
      : await driversOf(root, sides, byDefault?.split('\n', 2)[1]);
  const found = settings.flatMap((setting) => {
    const [name, value] = setting.split('\n', 2) as [string, string?];
    const program = programIn(setting);
    const isFollowed =
      name === 'merge.verifysignatures'
        ? /^(?:false|no|off|0|)$/iu.test(value ?? 'true')
        : name === 'pull.twohead'
          ? // The one that merges use anyway.
            value === 'ort'
          : program !== undefined
            ? used !== 'unknown' && !used.has(program)
            : name !== `branch.${branch}.mergeoptions`;

    return isFollowed ? [] : [name];
  });

  return [...new Set(found)].sort();
}

/** The name of the merge driver that a setting is about. */
const programIn = (setting: string): string | undefined =>
  MERGE_PROGRAM.exec(setting.split('\n', 1)[0]!)?.[1];

/** The drivers the files of a merge use; a file that is the same on both sides uses none. */
async function driversOf(
  root: string,
  { ours, theirs }: { readonly ours: string; readonly theirs: string | undefined },
  byDefault: string | undefined,
): Promise<ReadonlySet<string> | 'unknown'> {
  if (theirs === undefined || !(await supportsAttrSource(root))) {
    return 'unknown';
  }

  const paths = await changedPaths(root, ours, theirs);
  const used = await mergeAttributes(root, ours, paths);

  return byDefault === undefined ? used : new Set([...used, byDefault]);
}
