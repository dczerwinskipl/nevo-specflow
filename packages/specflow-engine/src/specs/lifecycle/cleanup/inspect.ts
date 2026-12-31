import { lstat, readFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { executeGit, PATH_LIST_MAX_OUTPUT_BYTES } from '../../../git/process';
import { LOCAL_CONFIG_RELATIVE_PATH } from '../../../project/git-checkout';
import { inspectLocalConfigCopy } from '../../../project/workspace/local-config-copy';
import {
  classifyWorktree,
  lastSegment,
  removedIn,
  withSizes,
  LOCAL_FOLDER,
  SCRATCH_FOLDER,
  type ClassifiedFiles,
  type ClassifyOptions,
  type ScratchContents,
  type StatusPath,
  type WorktreeContents,
  type WorktreeFacts,
} from './classify';
import { countFiles, inParallel, isLink, isMissing, measure, measureAll } from './files';
import type { FolderSize } from './model';

/** What the copies of one Close may take; above it the worktree can only be left where it is. */
export const COPY_LIMIT: FolderSize = { files: 10_000, bytes: 1024 ** 3 };

/** The worktree at a folder, also at the name a Close renamed it to. */
export interface InspectedWorktree {
  readonly branch: string;
  readonly head: string;
  readonly contents: WorktreeContents;
}

/**
 * Reads what the worktree in `root` holds. Read-only. Git gets its administrative folder by name: at
 * a renamed worktree it would otherwise record the new place, and it follows junctions, so every
 * path it reports is checked for a link above it.
 */
export async function inspectWorktree(
  root: string,
  gitCommonDir: string,
  options: ClassifyOptions,
): Promise<InspectedWorktree> {
  const gitDir = await administrativeFolder(root, gitCommonDir);
  const git = async (...args: string[]): Promise<string> => {
    const result = await executeGit(
      root,
      ['--git-dir=' + gitDir, '--work-tree=' + root, '-c', 'core.longpaths=true', ...args],
      {
        maxOutputBytes: PATH_LIST_MAX_OUTPUT_BYTES,
        timeoutMs: 60_000,
        // The check of the error text below needs the untranslated one.
        env: { LC_ALL: 'C' },
      },
    );
    // Git lists the rest and ends with 0 when it cannot read a folder.
    if (result.exitCode !== 0 || result.stderr.includes('could not open directory')) {
      throw new Error('Git cannot list the files of the worktree.');
    }

    return result.stdout;
  };

  const [status, index, head] = await Promise.all([
    git('status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=all'),
    git('ls-files', '-v', '--stage', '-z'),
    git('rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'),
  ]);
  const links = linkFinder(root);
  const tracked = await readIndex(root, index);
  const keepOnly = (await exists(join(gitDir, 'locked')))
    ? ('locked' as const)
    : tracked.repository || (await exists(join(gitDir, 'modules')))
      ? ('nested-repository' as const)
      : undefined;
  const scratch = await inspectScratch(root, options.matchBuildOutput);
  const facts: WorktreeFacts = {
    status: await Promise.all(
      parseStatus(status).map(async (entry) => {
        const link =
          entry.status === '??' || entry.status === '!!' ? await links(entry.path) : undefined;

        return link === undefined ? entry : { status: entry.status, path: link, link: true };
      }),
    ),
    uncompared: tracked.uncompared,
    local: await listLocalFolder(root),
    ...(scratch ? { scratch } : {}),
    localConfig: tracked.localConfig ? 'tracked' : await inspectLocalConfigCopy(root),
    ...(keepOnly ? { keepOnly } : {}),
  };
  const classified = classifyWorktree(facts, options);
  const contents = withSizes(classified, await measureAll(root, classified.ask));
  const kept = contents.keepOnly ?? (await overCopyLimit(root, contents));
  const [commit, ref] = head.trim().split('\n');

  return {
    head: commit ?? '',
    branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : '',
    contents: kept ? { ...contents, keepOnly: kept } : contents,
  };
}

const IN_GIT_FOLDER = /(?:^|\/)\.git\//u;

/**
 * Finds the build output in the scratch folder. A branch `dist` of a clone in it is a file below `.git/`,
 * not build output. The search stops once the other files are over the limit of
 * the copies: the worktree stays then, and what was not found counts as a file to copy.
 */
export async function inspectScratch(
  root: string,
  matchBuildOutput: ClassifyOptions['matchBuildOutput'],
  limit = COPY_LIMIT.files,
): Promise<ScratchContents | undefined> {
  // Without the slash at the end, which makes `lstat` follow a link on Linux and macOS.
  const folder = join(root, SCRATCH_FOLDER.slice(0, -1));
  if (!(await isRealFolder(dirname(folder))) || !(await isRealFolder(folder))) {
    return undefined;
  }

  const buildOutput: [path: string, pattern: string][] = [];
  const files = await countFiles(folder, limit + 1, (path) => {
    const pattern = IN_GIT_FOLDER.test(path) ? undefined : matchBuildOutput(lastSegment(path));
    if (pattern !== undefined) {
      buildOutput.push([SCRATCH_FOLDER + path, pattern]);
    }

    return pattern !== undefined;
  });

  return {
    buildOutput: new Map(buildOutput.sort(([a], [b]) => (a < b ? -1 : 1))),
    rest: files > 0,
  };
}

/** Which part of the limit `copy` is over; `too-many-files` when it is over both. */
export async function overCopyLimit(
  root: string,
  files: Pick<ClassifiedFiles, 'copy' | 'remove'>,
  limit: FolderSize = COPY_LIMIT,
): Promise<'too-many-files' | 'too-large' | undefined> {
  const { copy } = files;
  const leftOutOf = removedIn(files);
  const budget = { ...limit };
  let over = false;
  for (const path of copy) {
    over ||= (await measure(join(root, path), budget, leftOutOf(path))).partial === true;
  }

  if (!over && budget.bytes >= 0) {
    return undefined;
  }

  // Measuring stops at the part that ends first, so the files are counted on their own.
  let count = 0;
  for (const path of copy) {
    count += await countFiles(join(root, path), limit.files + 1 - count, leftOutOf(path));
    if (count > limit.files) {
      return 'too-many-files';
    }
  }

  return 'too-large';
}

/** `.git` of a linked worktree is a file that names its folder in the common Git directory. */
async function administrativeFolder(root: string, gitCommonDir: string): Promise<string> {
  const pointer = /^gitdir: (.+)$/mu.exec(await readFile(join(root, '.git'), 'utf8'))?.[1];
  const folder = pointer && resolve(root, pointer.trim());
  if (!folder || dirname(folder) !== resolve(gitCommonDir, 'worktrees')) {
    throw new Error('The folder is not a linked worktree of the project.');
  }

  return folder;
}

function parseStatus(output: string): StatusPath[] {
  const fields = output.split('\0');
  const paths: StatusPath[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index]!;
    if (field === '') {
      continue;
    }

    const status = field.slice(0, 2);
    paths.push({ status, path: field.slice(3) });
    // A rename or copy is followed by its origin.
    if (status.includes('R') || status.includes('C')) {
      index += 1;
    }
  }

  return paths;
}

/** What `git status` does not say about tracked files. */
async function readIndex(root: string, output: string) {
  const uncompared: string[] = [];
  const folders = new Set<string>();
  let repository = false;
  let localConfig = false;
  // `<tag> <mode> <object> <stage>\t<path>`
  for (const entry of output.split('\0').filter(Boolean)) {
    const path = entry.slice(entry.indexOf('\t') + 1);
    const tag = entry[0]!;
    localConfig ||= path === LOCAL_CONFIG_RELATIVE_PATH;
    if (entry.startsWith('160000 ', 2)) {
      repository ||= await hasEntries(join(root, path));
    } else if ((tag === 'S' || tag !== tag.toUpperCase()) && (await exists(join(root, path)))) {
      uncompared.push(path);
    }

    for (let folder = dirname(path); folder !== '.' && !folders.has(folder);) {
      folders.add(folder);
      folder = dirname(folder);
    }
  }

  // `git status` lists a repository in an untracked folder, but not one in a folder with tracked files.
  await inParallel(folders, async (folder) => {
    if (await exists(join(root, folder, '.git'))) {
      repository = true;
    }

    return !repository;
  });

  return { uncompared, repository, localConfig };
}

async function listLocalFolder(root: string): Promise<WorktreeFacts['local']> {
  const folder = LOCAL_FOLDER.slice(0, -1);
  const entries = async (path: string) => {
    if (!(await isRealFolder(join(root, path)))) {
      return undefined;
    }

    return (await readdir(join(root, path), { withFileTypes: true })).map((entry) => ({
      path: path + '/' + entry.name,
      ...(isLink(entry) ? { link: true as const } : {}),
    }));
  };

  const local = (await entries(folder)) ?? [];
  const state = await entries(folder + '/state');

  return state ? [...local.filter((entry) => entry.path !== folder + '/state'), ...state] : local;
}

/** The first link on the way to a path of the worktree, the path itself included. */
function linkFinder(root: string): (path: string) => Promise<string | undefined> {
  const known = new Map<string, Promise<boolean>>();
  const linked = (path: string) => {
    const found =
      known.get(path) ??
      lstat(join(root, path)).then(isLink, (error: unknown) => {
        if (isMissing(error)) {
          return false;
        }

        throw error;
      });
    known.set(path, found);

    return found;
  };

  return async (path) => {
    const segments = path.replace(/\/$/u, '').split('/');
    for (let length = 1; length <= segments.length; length += 1) {
      const above = segments.slice(0, length).join('/');
      if (await linked(above)) {
        return above;
      }
    }

    return undefined;
  };
}

async function hasEntries(path: string): Promise<boolean> {
  return (await isRealFolder(path)) && (await readdir(path)).length > 0;
}

async function isRealFolder(path: string): Promise<boolean> {
  try {
    const stat = await lstat(path);

    return stat.isDirectory() && !isLink(stat);
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }

    throw error;
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);

    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }

    throw error;
  }
}
