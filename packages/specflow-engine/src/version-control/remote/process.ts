import { forgetGitAnswers } from '../../git/ask-once';
import { invalidateInFlightGitReads, type GitCommandResult } from '../../git/process';
import {
  onGitProcessEnd,
  spawnLocalGit,
  terminateGitProcessTree,
  type GitProcessInput,
} from '../../git/process-shared';
import { ProjectHomeError } from '../../project/home/error';
import { readSshEnvironment } from './ssh';

export interface RemoteGitResult extends GitCommandResult {
  readonly timedOut: boolean;
}

/**
 * No prompt of any kind: an empty `GIT_ASKPASS` also switches off `core.askPass` and `SSH_ASKPASS`.
 * `LC_ALL`: a failure is told apart by Git's messages, which are translated otherwise.
 */
const REMOTE_ENV: GitProcessInput['env'] = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GCM_INTERACTIVE: 'never',
  SSH_ASKPASS_REQUIRE: 'never',
  LC_ALL: 'C',
};

/** Output beyond it is dropped from the start; it never ends the command (a hook may print a lot). */
const OUTPUT_KEPT_BYTES = 256 * 1024;
const NOT_STARTED = 'Git could not be started.';
const OUTPUT_GRACE_MS = 1000;
/** After SIGTERM (Git removes its lock files on it) the process tree is killed outright. */
const ESCALATION_MS = 1500;
const TERMINATION_GRACE_MS = 3000;

/**
 * Runs one Git command that talks to a remote, without a terminal or stdin. It always answers: a
 * command past `timeoutMs` is ended with everything it started, and a Git that could not be started
 * is exit code -1 with the reason as its message. Only a replaced repository is an error.
 */
export async function runRemoteGit(
  cwd: string,
  args: readonly string[],
  timeoutMs: number,
  options: Pick<GitProcessInput, 'hooks'> = {},
): Promise<RemoteGitResult> {
  let env: GitProcessInput['env'];
  try {
    env = { ...REMOTE_ENV, ...(await readSshEnvironment(cwd)) };
  } catch (error) {
    // A replaced repository is no failure of the remote: it stops every Git command alike.
    if (error instanceof ProjectHomeError) {
      throw error;
    }

    return { exitCode: -1, stdout: '', stderr: NOT_STARTED, timedOut: false };
  }

  invalidateInFlightGitReads();

  return new Promise<RemoteGitResult>((resolve) => {
    const child = spawnLocalGit(cwd, args, { ...options, env });
    const output = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
    const timers: NodeJS.Timeout[] = [];
    let timedOut = false;

    const after = (ms: number, action: () => void): void => {
      timers.push(setTimeout(action, ms).unref());
    };

    const settle = (exitCode: number, message?: string): void => {
      timers.forEach(clearTimeout);
      resolve({
        exitCode,
        stdout: output.stdout.toString('utf8'),
        stderr: message ?? output.stderr.toString('utf8'),
        timedOut,
      });
    };

    after(timeoutMs, () => {
      timedOut = true;
      const message = `Git did not finish within ${String(Math.round(timeoutMs / 1000))} seconds.`;
      output.stderr = Buffer.concat([output.stderr, Buffer.from(`\n${message}`)]);
      terminateGitProcessTree(child, 'SIGTERM');
      after(ESCALATION_MS, () => terminateGitProcessTree(child, 'SIGKILL'));
      after(TERMINATION_GRACE_MS, () => settle(-1));
    });

    for (const channel of ['stdout', 'stderr'] as const) {
      child[channel].on('data', (data: Buffer) => {
        output[channel] = Buffer.concat([output[channel], data]).subarray(-OUTPUT_KEPT_BYTES);
      });
    }

    child.on('error', () => settle(-1, NOT_STARTED));
    child.on('exit', () => {
      if (timedOut) {
        // Git is gone; sweep what it started (SSH, a credential helper) that ignored SIGTERM.
        terminateGitProcessTree(child, 'SIGKILL', { sweep: true });
      }
    });
    onGitProcessEnd(child, OUTPUT_GRACE_MS, (code) => settle(code ?? -1));
  }).finally(() => {
    forgetGitAnswers();
    invalidateInFlightGitReads();
  });
}
