import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { channel } from 'node:diagnostics_channel';
import type { EventEmitter } from 'node:events';

import { WorkTally } from './client-read';
import { resolveGitExecutable } from './executable';
import { GitOutputDecoder } from './output-decoder';
import { assertSameRepository } from './repository-pin';

const gitProcessChannel = channel('nevo.specflow.engine.git-process');
const gitProcessEndChannel = channel('nevo.specflow.engine.git-process-end');

const processes = new WorkTally();

/** How many Git processes of the Engine run now, reads and changes. */
export function runningGitProcesses(): number {
  return processes.running;
}

// Keep native Git discovery fast on the ordinary path, but respect explicit
// PATH changes (including executable-unavailable admission and recovery tests).
let resolvedPath: string | undefined;
let resolvedExecutable: string | undefined;
function currentGitExecutable(): string {
  const path = process.env.PATH ?? '';
  if (resolvedPath !== path || resolvedExecutable === undefined) {
    resolvedExecutable = resolveGitExecutable(process.platform, path);
    resolvedPath = path;
  }

  return resolvedExecutable;
}

/**
 * Which Git the next process runs: the resolved executable and the `PATH` it was found on (a bare
 * `git` is whichever `PATH` names first). A capability probed once is cached by this identity.
 */
export function gitExecutableIdentity(): string {
  return `${currentGitExecutable()}\0${process.env.PATH ?? ''}`;
}

/**
 * The only environment variables an Engine command may set itself: a temporary index (never the
 * user's), an object store of its own for a read that makes objects, the fixed identity and dates of an Engine-made object, so a repeated step writes the
 * same object, no system-wide attributes file for a read whose result must not depend on the Git
 * installation, no optional locks for a read, the locale of a command whose messages are read, and
 * for a network command the user's SSH program, no prompt and a trace of the hooks it ran. Every
 * other `GIT_*` variable is removed.
 */
export type GitProcessEnvName =
  | 'GIT_ATTR_NOSYSTEM'
  | 'GIT_INDEX_FILE'
  | 'GIT_OBJECT_DIRECTORY'
  | 'GIT_OPTIONAL_LOCKS'
  | 'GIT_AUTHOR_NAME'
  | 'GIT_AUTHOR_EMAIL'
  | 'GIT_AUTHOR_DATE'
  | 'GIT_COMMITTER_NAME'
  | 'GIT_COMMITTER_EMAIL'
  | 'GIT_COMMITTER_DATE'
  | 'GIT_TERMINAL_PROMPT'
  | 'GIT_ASKPASS'
  | 'GCM_INTERACTIVE'
  | 'GIT_SSH'
  | 'GIT_SSH_COMMAND'
  | 'GIT_SSH_VARIANT'
  | 'GIT_TRACE2_EVENT'
  | 'SSH_ASKPASS_REQUIRE'
  | 'LC_ALL';

export interface GitProcessInput {
  readonly env?: Partial<Readonly<Record<GitProcessEnvName, string>>>;
  /** Written to the process's stdin, then closed (absent: no stdin). */
  readonly stdin?: string | Uint8Array;
  /**
   * It ends its work also when SpecFlow is stopped. Windows otherwise ends every process that Node
   * started together with it, and a Git that was moving files leaves them half moved, with its lock.
   * On POSIX every command goes on. Only for one without `hooks`: on Windows it has no console, so a
   * program of the user could open a window of its own (Git itself opens none for a content filter).
   */
  readonly outlivesSpecFlow?: true;
  /** The repository's hooks run, because the user relies on them for this command (absent: none runs). */
  readonly hooks?: 'run';
}

/**
 * Settings of the user that start a program no Engine command needs, switched off for each of them; a
 * command's own `-c` comes later and wins. Empty is "off" for every Git version (an old one takes
 * `false` for a program's name).
 *
 * Settings that do start a program the user needs stay as they are: content filters (Git LFS,
 * git-crypt), merge drivers, and what reaches a remote (SSH, credential helpers). External diff and
 * textconv programs have no such setting: a command that could start one takes `--no-ext-diff` and
 * `--no-textconv`.
 */
const NO_PROGRAMS = [
  '-c',
  'core.fsmonitor=',
  '-c',
  'log.showSignature=false',
  // A folder of the checkout is never taken for a repository of its own because of the files in it.
  '-c',
  'safe.bareRepository=explicit',
] as const;
/** Nothing can lie under a file, so no hook is ever found there. */
const NO_HOOKS = ['-c', `core.hooksPath=${process.execPath}/no-hooks`] as const;

const withheld = new Set<string>();

/**
 * Environment variables no Git process gets from now on: Git starts hooks and helpers of the
 * repository, which have no use for a token meant for something else. A name stays withheld until
 * this process ends, also when the configuration no longer has it.
 */
export function withholdFromGit(names: Iterable<string>): void {
  for (const name of names) {
    withheld.add(name.toUpperCase());
  }
}

/**
 * Sanitizes Git discovery/config overrides for every Engine process, keeps back secrets, and starts no
 * program the configuration names unless the command needs it. Throws for a checkout whose repository
 * was replaced ({@link assertSameRepository}).
 */
export function spawnLocalGit(
  cwd: string,
  args: readonly string[],
  input: GitProcessInput = {},
): ChildProcessByStdio<Writable | null, Readable, Readable> {
  assertSameRepository(cwd);
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.toUpperCase().startsWith('GIT_') || withheld.has(name.toUpperCase())) {
      delete env[name];
    }
  }

  Object.assign(env, input.env ?? {});
  const settings = input.hooks === 'run' ? NO_PROGRAMS : [...NO_PROGRAMS, ...NO_HOOKS];
  const child = spawn(currentGitExecutable(), [...settings, ...args], {
    cwd,
    env,
    shell: false,
    windowsHide: true,
    // Own process group on POSIX so a hung clean-filter grandchild dies with git (see
    // `terminateGitProcessTree`); Windows has no process groups and uses a tree kill instead. There
    // it keeps the process out of the job object that ends with Node.
    detached: process.platform !== 'win32' || input.outlivesSpecFlow === true,
    stdio: [input.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  }) as ChildProcessByStdio<Writable | null, Readable, Readable>;
  const startedAt = performance.now();
  const ended = processes.start();
  let recordedEnd = false;
  const finish = (code: number | null): void => {
    ended();
    if (!recordedEnd && gitProcessEndChannel.hasSubscribers) {
      recordedEnd = true;
      try {
        gitProcessEndChannel.publish({
          cwd,
          args: [...args],
          pid: child.pid,
          durationMs: performance.now() - startedAt,
          code,
        });
      } catch {
        // Profiling subscribers must never change Git process execution.
      }
    }
  };

  // A process that could not be started has an `error` and no `exit`.
  child.once('exit', (code) => finish(code)).once('error', () => finish(null));
  if (input.stdin !== undefined && child.stdin) {
    // A process that exits before reading all of it closes the pipe; its exit code tells.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input.stdin);
  }

  if (gitProcessChannel.hasSubscribers) {
    try {
      gitProcessChannel.publish({ cwd, args: [...args], pid: child.pid });
    } catch {
      // Profiling subscribers must never change Git process execution.
    }
  }

  return child;
}

/** Shared bounded, incremental UTF-8 output handling; cancellation stays with each policy. */
export class BoundedGitOutput {
  private readonly decoder = new GitOutputDecoder();
  private bytes = 0;
  private readonly maxBytes: number;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  write(channel: 'stdout' | 'stderr', data: Buffer): boolean {
    this.bytes += data.byteLength;
    if (this.bytes > this.maxBytes) {
      return false;
    }

    this.decoder.write(channel, data);

    return true;
  }

  finish(): { readonly stdout: string; readonly stderr: string } {
    return this.decoder.finish();
  }
}

/** What the termination helpers need from a child process (a seam for tests). */
export interface TerminableChild {
  readonly pid?: number | undefined;
  /** Set by Node once the leader exited; absent on test doubles. */
  readonly exitCode?: number | null | undefined;
  readonly signalCode?: NodeJS.Signals | null | undefined;
  kill(signal?: NodeJS.Signals): boolean;
}

function leaderExited(child: TerminableChild): boolean {
  return (
    (child.exitCode !== undefined && child.exitCode !== null) ||
    (child.signalCode !== undefined && child.signalCode !== null)
  );
}

const TASKKILL_GRACE_MS = 1000;

export interface TerminationSeams {
  readonly platform?: NodeJS.Platform;
  /** POSIX: signals a whole process group (default `process.kill(-pid, signal)`). */
  readonly signalGroup?: (pid: number, signal: NodeJS.Signals) => void;
  /** Windows: runs `taskkill /pid <pid> /T /F` and calls `done` when it ended, failed or not. */
  readonly taskkill?: (pid: number, done: () => void) => void;
  /**
   * Signals even though the leader already exited. Only the `exit` handler of a mutation sets it, to
   * sweep a grandchild (a filter) that outlived git: it runs in the same turn as the exit event.
   */
  readonly sweep?: boolean;
}

/**
 * Ends git AND everything it started (clean filters, credential helpers): `child.kill()` alone ends
 * git only, and a surviving grandchild keeps the stdout/stderr pipes open. POSIX children are spawned
 * as their own process group leader, so the whole group is signalled; Windows has no groups, so the
 * tree is killed with `taskkill /T /F` (always forceful; there is no graceful tree signal), which finds
 * the grandchildren only while git itself still runs: git is killed directly only after it.
 *
 * Once the leader has exited the call does nothing (unless `seams.sweep`, on POSIX): `taskkill` finds
 * nothing by the PID of a process that is gone, and the process group id is
 * the leader's pid, and after the last member of the group is gone the number can be handed to an
 * unrelated process, which a late `kill(-pid)` would then hit. The remaining window is the few
 * microseconds between Node reaping the leader and the `exit` sweep, and it needs the whole group
 * gone and the pid recycled within it.
 */
export function terminateGitProcessTree(
  child: TerminableChild,
  signal: NodeJS.Signals,
  seams: TerminationSeams = {},
): void {
  const platform = seams.platform ?? process.platform;
  if (leaderExited(child) && (seams.sweep !== true || platform === 'win32')) {
    return;
  }

  const pid = child.pid;
  if (pid === undefined) {
    child.kill(signal);

    return;
  }

  if (platform === 'win32') {
    let killed = false;
    const killGit = (): void => {
      if (!killed) {
        killed = true;
        clearTimeout(fallback);
        child.kill(signal);
      }
    };

    // A taskkill that hangs or cannot be started must not leave Git running.
    const fallback = setTimeout(killGit, TASKKILL_GRACE_MS).unref();
    try {
      (seams.taskkill ?? runTaskkill)(pid, killGit);
    } catch {
      killGit();
    }

    return;
  }

  try {
    (seams.signalGroup ?? ((target, sig) => process.kill(-target, sig)))(pid, signal);
  } catch {
    // The group is already gone (ESRCH) or could not be signalled: end git itself.
    child.kill(signal);
  }
}

function runTaskkill(pid: number, done: () => void): void {
  const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
    windowsHide: true,
    stdio: 'ignore',
  });
  killer.on('error', done);
  killer.on('close', done);
  killer.unref();
}

interface EndingChild extends Pick<EventEmitter, 'on'> {
  readonly stdout?: { destroy(): unknown } | null;
  readonly stderr?: { destroy(): unknown } | null;
}

/**
 * Calls `done` once when the process is over. Normally that is `close` (all output read). The
 * outcome never depends on `close` alone: when `exit` fired and the pipes stay open (a grandchild
 * holds them) the output read so far is final after `graceMs` and the streams are destroyed.
 */
export function onGitProcessEnd(
  child: EndingChild,
  graceMs: number,
  done: (code: number | null) => void,
): void {
  let finished = false;
  let timer: NodeJS.Timeout | undefined;
  const finish = (code: number | null): void => {
    if (finished) {
      return;
    }

    finished = true;
    if (timer) {
      clearTimeout(timer);
    }

    done(code);
  };

  child.on('exit', (code: number | null) => {
    if (finished) {
      return;
    }

    timer = setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(code);
    }, graceMs);
    timer.unref();
  });
  child.on('close', (code: number | null) => finish(code));
}
