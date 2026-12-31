import {
  BoundedGitOutput,
  type GitProcessInput,
  onGitProcessEnd,
  spawnLocalGit,
  terminateGitProcessTree,
} from './process-shared';

import { answerOnce } from './ask-once';
import { ClientLeftError, currentClientRead } from './client-read';
import { GitCapabilityError } from './errors';
import { currentScratchObjects } from './scratch-objects';

const MAX_OUTPUT_BYTES = 1024 * 1024;
/**
 * `maxOutputBytes` of a read that lists paths: the uncommitted files of a checkout or the files of a
 * commit, which may hold the whole history of a Specification.
 */
export const PATH_LIST_MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** The `GitCapabilityError.reason` of a read whose output passed `maxOutputBytes`. */
export const OUTPUT_LIMIT_REASON = 'output-limit';
const TIMEOUT_MS = 10000;
/** After SIGTERM (git removes its lock files on it) the group is killed outright. */
const ESCALATION_MS = 1500;
/**
 * A read whose client left is rejected at once, and its process ends by itself within this time or is
 * ended. Nearly all do: they take a few tens of milliseconds, and ending one on Windows takes longer
 * than that. It also names the process by its PID, which another process could have by then.
 */
const LEFT_GRACE_MS = 1000;

export interface GitCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface GitReadOptions extends GitProcessInput {
  /** Deadline of this one process (default 10 s). */
  readonly timeoutMs?: number;
  /**
   * Most bytes of stdout and stderr together (default 1 MiB). Past it the process ends and the read
   * fails with `GIT_OPERATION_FAILED`, reason `output-limit`.
   */
  readonly maxOutputBytes?: number;
  /**
   * The command makes objects. In `withScratchObjects` they never reach the repository; elsewhere
   * they do, as an operation needs.
   */
  readonly makesObjects?: true;
}

/**
 * Engine-owned local Git process boundary for READ-ONLY commands. Never use shell interpolation, an
 * ambient Git context or provider/Runtime process adapters. A command that can hold the index lock
 * or move a ref goes through `executeGitMutation`, whose timeout is never a proof of "nothing
 * happened". Every read runs with optional locks off, so `git status` never rewrites the index. When
 * this reader has to end a process it sends SIGTERM first and escalates to SIGKILL. It ends with the
 * client it reads for (`runClientRead`), and answers a question asked before in the same read
 * (`askGitOnce`).
 */
interface InFlightRead {
  readonly epoch: number;
  readonly promise: Promise<GitCommandResult>;
  waiters: number;
  abort?: () => void;
}

let readEpoch = 0;
const inFlightReads = new Map<string, InFlightRead>();

/**
 * Invalidates in-flight read coalescing so no read started after a Git mutation begins can join a
 * process that started before the mutation.
 */
export function invalidateInFlightGitReads(): void {
  readEpoch += 1;
  inFlightReads.clear();
}

function coalesceInFlightRead(
  key: string,
  start: (onAbort: (abort: () => void) => void) => Promise<GitCommandResult>,
): Promise<GitCommandResult> {
  const epoch = readEpoch;
  let entry = inFlightReads.get(key);
  if (entry?.epoch !== epoch) {
    const created: InFlightRead = {
      epoch,
      waiters: 1,
      promise: undefined as unknown as Promise<GitCommandResult>,
    };
    inFlightReads.set(key, created);
    const promise = start((abort) => {
      created.abort = abort;
      if (created.waiters === 0) {
        abort();
      }
    }).finally(() => {
      if (inFlightReads.get(key) === created) {
        inFlightReads.delete(key);
      }
    });
    // Avoid unhandled rejection if all waiters leave before settlement.
    promise.catch(() => undefined);
    (created as { promise: Promise<GitCommandResult> }).promise = promise;
    entry = created;
  } else {
    entry.waiters += 1;
  }

  const read = currentClientRead();

  return new Promise<GitCommandResult>((resolve, reject) => {
    let settled = false;
    const ended = read?.startGit(() => {
      if (settled) {
        return;
      }

      settled = true;
      entry.waiters -= 1;
      if (entry.waiters === 0) {
        if (inFlightReads.get(key) === entry) {
          inFlightReads.delete(key);
        }

        entry.abort?.();
      }

      reject(new ClientLeftError());
    });

    entry.promise.then(
      (result) => {
        if (!settled) {
          settled = true;
          ended?.();
          resolve(result);
        }
      },
      (error: unknown) => {
        if (!settled) {
          settled = true;
          ended?.();
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
  });
}

export async function executeGit(
  cwd: string,
  args: readonly string[],
  options: GitReadOptions = {},
): Promise<GitCommandResult> {
  currentClientRead()?.throwIfLeft();
  const { env, stdin, hooks, timeoutMs, maxOutputBytes, makesObjects } = options;
  // What it made is gone with the scratch objects, so its answer is not for the next ones.
  const madeIn = makesObjects && currentScratchObjects()?.id;

  if (env === undefined && stdin === undefined && hooks === undefined) {
    const key = JSON.stringify([cwd, args, timeoutMs, maxOutputBytes, madeIn]);
    const canCoalesce = makesObjects !== true && currentScratchObjects() === undefined;

    return answerOnce(key, () =>
      canCoalesce
        ? coalesceInFlightRead(key, (onAbort) => runWithObjects(cwd, args, options, onAbort))
        : runWithObjects(cwd, args, options),
    );
  }

  return runWithObjects(cwd, args, options);
}

async function runWithObjects(
  cwd: string,
  args: readonly string[],
  options: GitReadOptions,
  onAbort?: (abort: () => void) => void,
): Promise<GitCommandResult> {
  const scratch = currentScratchObjects();
  if (scratch === undefined) {
    return runGitRead(cwd, args, options, onAbort);
  }

  const objects = await scratch.environment(options.makesObjects === true);
  // The folder takes a moment, and the client can have left meanwhile.
  currentClientRead()?.throwIfLeft();

  return runGitRead(cwd, args, { ...options, env: { ...objects, ...options.env } }, onAbort);
}

function runGitRead(
  cwd: string,
  args: readonly string[],
  options: GitReadOptions,
  onAbort?: (abort: () => void) => void,
): Promise<GitCommandResult> {
  const read = onAbort ? undefined : currentClientRead();

  return new Promise((resolve, reject) => {
    const child = spawnLocalGit(cwd, args, {
      ...options,
      env: { GIT_OPTIONAL_LOCKS: '0', ...options.env },
    });
    currentScratchObjects()?.waitFor(child);
    let done = false;
    const output = new BoundedGitOutput(options.maxOutputBytes ?? MAX_OUTPUT_BYTES);

    const settle = (): boolean => {
      if (done) {
        return false;
      }

      done = true;
      ended?.();
      clearTimeout(timeout);

      return true;
    };

    const terminate = (): void => {
      terminateGitProcessTree(child, 'SIGTERM');
      const escalation = setTimeout(() => terminateGitProcessTree(child, 'SIGKILL'), ESCALATION_MS);
      escalation.unref();
      child.once('exit', () => {
        clearTimeout(escalation);
        // Git is gone; sweep what it left behind (a helper that ignored SIGTERM).
        terminateGitProcessTree(child, 'SIGKILL', { sweep: true });
      });
    };

    const fail = (error: GitCapabilityError): void => {
      if (settle()) {
        terminate();
        reject(error);
      }
    };

    const timeout = setTimeout(() => {
      fail(new GitCapabilityError('GIT_UNAVAILABLE', 'Git command timed out.', 'timeout'));
    }, options.timeoutMs ?? TIMEOUT_MS);
    timeout.unref();

    const abortRead = (): void => {
      if (settle()) {
        const late = setTimeout(terminate, LEFT_GRACE_MS).unref();
        child.once('exit', () => clearTimeout(late));
        reject(new ClientLeftError());
      }
    };

    const ended = read?.startGit(abortRead);
    onAbort?.(abortRead);

    const collect = (channel: 'stdout' | 'stderr', data: Buffer): void => {
      if (!output.write(channel, data)) {
        fail(
          new GitCapabilityError(
            'GIT_OPERATION_FAILED',
            'Git output exceeds safety limit.',
            OUTPUT_LIMIT_REASON,
          ),
        );

        return;
      }
    };

    child.stdout.on('data', (data: Buffer) => collect('stdout', data));
    child.stderr.on('data', (data: Buffer) => collect('stderr', data));
    child.on('error', (error) => {
      fail(
        new GitCapabilityError(
          'GIT_UNAVAILABLE',
          'Git could not be started.',
          spawnFailureReason(error),
        ),
      );
    });
    onGitProcessEnd(child, 1000, (code) => {
      if (settle()) {
        resolve({ exitCode: code ?? -1, ...output.finish() });
      }
    });
  });
}

/**
 * Why a Git process could not be started: `executable-unavailable` when there is no Git to run
 * (not found, not permitted), `spawn-failed` for anything that passes (out of descriptors,
 * processes or memory).
 */
export function spawnFailureReason(error: unknown): 'executable-unavailable' | 'spawn-failed' {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;

  return code === 'ENOENT' || code === 'EACCES' ? 'executable-unavailable' : 'spawn-failed';
}
