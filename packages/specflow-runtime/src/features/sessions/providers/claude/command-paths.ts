import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, win32 } from 'node:path';

import {
  AGENT_SCRATCH_DIRECTORY,
  type AgentShellFlavour,
  type AllowlistedCliPaths,
} from '@nevo/specflow-contracts/documents';

/**
 * `path` of a command as this platform writes it, or `undefined` for one that starts at the root of
 * the current drive: `/x` in PowerShell, and in Git Bash everything but a drive (`/c/work` is `C:\work`).
 */
function nativePath(path: string, windows: boolean, shell: AgentShellFlavour): string | undefined {
  if (!windows) {
    return path;
  }

  const drive = shell === 'posix' ? /^\/([a-zA-Z])(?=\/|$)(.*)$/.exec(path) : null;
  if (drive) {
    return `${drive[1]!.toUpperCase()}:${drive[2] === '' ? '\\' : drive[2]!}`;
  }

  return /^[/\\](?![/\\])/.test(path) ? undefined : path;
}

/**
 * Whether the paths an allowlisted product CLI command touches are ones the host may approve (D20),
 * fail-closed:
 *
 * - the leading `cd` folder is absolute (the judge refuses any other) and inside the worktree;
 * - a relative path is judged only from that folder: without a leading absolute `cd` the provider's
 *   request does not name the shell's current folder, so a relative path is refused;
 * - output redirections go only into the worktree's scratch folder (`AGENT_SCRATCH_DIRECTORY`),
 *   never into `.git`, its hooks, other `.nevo` files or anything else;
 * - input redirections and `--…-file` values stay inside the worktree.
 *
 * Each path is judged as written (lexically, case-insensitive on Windows) and as a canonical real
 * path, the deepest existing ancestor resolved, so a link or junction pointing out is caught. On
 * Windows a Git Bash drive path (`/c/work`) is read as `C:\work`; any other root-relative path
 * (`/tmp`) is refused, since Git Bash maps it somewhere outside the worktree.
 */
export async function commandPathsInsideWorkspace(
  paths: AllowlistedCliPaths,
  workspace: string,
  platform: NodeJS.Platform,
  files: { realpath(path: string): Promise<string> } = { realpath },
  shell: AgentShellFlavour = 'posix',
): Promise<boolean> {
  if (paths.cd === undefined && paths.outputs.length === 0 && paths.inputs.length === 0) {
    return true;
  }

  const windows = platform === 'win32';
  const flavour = windows ? win32 : posix;
  const fold = (path: string) => (windows ? path.toLowerCase() : path);
  const native = (path: string) => nativePath(path, windows, shell);

  const root = flavour.resolve(workspace);
  let realRoot: string;
  try {
    realRoot = flavour.resolve(await files.realpath(root));
  } catch {
    return false;
  }

  const within = (base: string, path: string, strict: boolean) => {
    const relative = flavour.relative(fold(base), fold(path));

    return (
      (relative === '' ? !strict : true) &&
      !relative.startsWith('..') &&
      !flavour.isAbsolute(relative)
    );
  };

  /** The canonical path of `path`: its deepest existing ancestor resolved, the rest appended. */
  const canonical = async (path: string): Promise<string | undefined> => {
    let existing = path;
    const rest: string[] = [];
    for (;;) {
      try {
        return flavour.join(await files.realpath(existing), ...rest);
      } catch {
        const parent = flavour.dirname(existing);
        if (parent === existing) {
          return undefined;
        }

        rest.unshift(flavour.basename(existing));
        existing = parent;
      }
    }
  };

  /** Inside `folder` (a folder of the worktree), as written and as a real path. */
  const inside = async (path: string, folder: string, strict: boolean) => {
    const real = await canonical(path);
    const realFolder = flavour.join(realRoot, flavour.relative(root, folder));

    return within(folder, path, strict) && !!real && within(realFolder, real, strict);
  };

  // No `..` in any path word: the kernel follows a link first and only then applies `..`, so a
  // lexical normalisation could judge another folder than the one the shell reaches.
  const words = [...(paths.cd !== undefined ? [paths.cd] : []), ...paths.outputs, ...paths.inputs];
  if (words.some((word) => word.split(/[/\\]/).includes('..'))) {
    return false;
  }

  let cwd: string | undefined;
  if (paths.cd !== undefined) {
    const target = native(paths.cd);
    if (target === undefined || !flavour.isAbsolute(target)) {
      return false;
    }

    cwd = flavour.resolve(target);
    if (!(await inside(cwd, root, false))) {
      return false;
    }

    // A folder reached through a link is the owner's call: its real path must be the one written,
    // read from the worktree's real path. The worktree itself may be written in another form of the
    // same folder (a Windows 8.3 short name such as `RUNNER~1`, a linked parent folder): that is
    // the host's own worktree, not a link the command goes through.
    const real = await files.realpath(cwd).catch(() => undefined);
    const written = flavour.join(realRoot, flavour.relative(root, cwd));
    if (real === undefined || fold(flavour.resolve(real)) !== fold(written)) {
      return false;
    }
  }

  /** A path the command names: absolute, or relative to the known folder of the leading `cd`. */
  const located = (path: string): string | undefined => {
    const target = native(path);
    if (target === undefined) {
      return undefined;
    }

    if (flavour.isAbsolute(target)) {
      return flavour.resolve(target);
    }

    return cwd === undefined ? undefined : flavour.resolve(cwd, target);
  };

  const scratch = flavour.join(root, ...AGENT_SCRATCH_DIRECTORY.split('/'));
  for (const output of paths.outputs) {
    const path = located(output);
    if (
      path === undefined ||
      deviceOrStream(flavour.relative(scratch, path)) ||
      !(await inside(path, scratch, true))
    ) {
      return false;
    }
  }

  for (const input of paths.inputs) {
    const path = located(input);
    if (path === undefined || !(await inside(path, root, true))) {
      return false;
    }
  }

  return true;
}

/**
 * Whether `folder`, written as `shell` reads it, is the workspace's own root and not a folder in it. The
 * host approves the product CLI there alone: Git and the CLI take their configuration from the folder
 * they run in.
 */
export async function isWorkspaceRoot(
  folder: string,
  workspace: string,
  shell: AgentShellFlavour,
): Promise<boolean> {
  const path = nativePath(folder, process.platform === 'win32', shell);
  if (path === undefined || !isAbsolute(path)) {
    return false;
  }

  try {
    const [real, root] = await Promise.all([realpath(path), realpath(workspace)]);

    return relative(root, real) === '';
  } catch {
    return false;
  }
}

/**
 * Which `.git` the workspace root has: the text of a linked worktree's file, or the identity of the
 * directory; `undefined` when there is neither. A sandbox may protect it from writes and still let an
 * agent rename it and put its own repository there.
 */
export async function repositoryEntry(workspace: string): Promise<string | undefined> {
  const path = join(workspace, '.git');
  try {
    const entry = await lstat(path, { bigint: true });
    if (entry.isFile()) {
      return 'file:' + (await readFile(path, 'utf8'));
    }

    return entry.isDirectory()
      ? 'directory:' + String(entry.dev) + ':' + String(entry.ino)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A Windows device name (`NUL`, `CON`, `COM1`, …) or an alternate data stream (`a:b`) in a path. */
function deviceOrStream(relative: string): boolean {
  return relative
    .split(/[/\\]/)
    .some(
      (segment) =>
        segment.includes(':') || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(segment),
    );
}
