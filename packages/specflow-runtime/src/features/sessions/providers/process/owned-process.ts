import { spawn } from 'node:child_process';
import { isAbsolute, extname } from 'node:path';
import { ProviderFrameLimitError, readProviderLines, type ShortenLine } from './framing';
import { createDiagnosticStore, type DiagnosticStore } from './diagnostics';
import { terminateOwnedProcess, waitForOwnExit, type ProcessDisposition } from './termination';
import type { InvocationScope, CleanupIssue } from './scope';
import type { ProviderEnvironment } from './environment';
import { createWindowsJob } from './windows-job';
import { captureProcessIdentity } from './native-stop';
import type { NativeProcessIdentity } from './process-identity';

export class ProviderProcessError extends Error {
  readonly code:
    | 'UNAVAILABLE'
    | 'START_FAILED'
    | 'CANCELLED'
    | 'PROTOCOL_FAILED'
    | 'FRAME_TOO_LARGE'
    | 'INPUT_INVALID'
    | 'BUSY';
  readonly cleanup: readonly CleanupIssue[];
  constructor(
    code: ProviderProcessError['code'],
    message: string,
    cleanup: readonly CleanupIssue[] = [],
  ) {
    super(message);
    this.name = 'ProviderProcessError';
    this.code = code;
    this.cleanup = cleanup;
  }
}
export interface ProcessExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}
/** How long a process that closed its output may take to exit before SpecFlow stops its tree. */
const exitGraceMs = 500;

export async function launchOwnedProcess(options: {
  invocationId: string;
  /** Closed when the process is gone. */
  scope: Pick<InvocationScope, 'close'>;
  executable: string;
  args: readonly string[];
  cwd: string;
  environment: ProviderEnvironment;
  signal: AbortSignal;
  /** The most bytes the process and its descendants may take together. Only Windows enforces it. */
  memory?: number;
  diagnostics?: DiagnosticStore;
  /** Keep protocol stdout out of diagnostics when only process stderr is useful. */
  diagnosticStreams?: readonly ('stdout' | 'stderr')[];
  secrets?: readonly string[];
  maxFrameBytes?: number;
  /** Brings a line over the frame limit back under it; without it such a line is refused. */
  shortenLine?: ShortenLine;
  /**
   * Durably records the native-stop evidence of the started process before the launch returns
   * (on Windows before any provider code runs). A failure stops the process and fails the launch.
   */
  record?: (identity: NativeProcessIdentity) => Promise<void>;
}) {
  let child: ReturnType<typeof spawn>;
  let windowsJob: ReturnType<typeof createWindowsJob> | undefined;
  const secretValues = Object.keys(options.environment.sources)
    .filter((key) => options.environment.sources[key] === 'secret')
    .map((key) => options.environment.values[key]!);
  let capture: ReturnType<DiagnosticStore['open']>;
  try {
    capture = (options.diagnostics ?? createDiagnosticStore()).open(options.invocationId, [
      ...secretValues,
      ...(options.secrets ?? []),
    ]);
  } catch {
    const cleanup = await options.scope.close();

    throw new ProviderProcessError(
      'START_FAILED',
      'Provider diagnostic capacity is unavailable.',
      cleanup,
    );
  }

  try {
    if (
      !isAbsolute(options.executable) ||
      !isAbsolute(options.cwd) ||
      options.args.some((a) => a.includes('\0')) ||
      Buffer.byteLength(JSON.stringify(options.args)) > 1024 * 1024
    ) {
      throw new ProviderProcessError(
        'INPUT_INVALID',
        'Verified bounded provider command is required.',
      );
    }

    if (
      process.platform === 'win32' &&
      ['.cmd', '.bat', '.ps1'].includes(extname(options.executable).toLowerCase())
    ) {
      throw new ProviderProcessError(
        'INPUT_INVALID',
        'Resolve the provider launcher to its native executable or Node entrypoint.',
      );
    }

    if (options.signal.aborted) {
      throw new ProviderProcessError('CANCELLED', 'Provider startup was cancelled.');
    }

    windowsJob =
      process.platform === 'win32'
        ? createWindowsJob(options.executable, options.args, options.memory)
        : undefined;
    child = spawn(
      windowsJob?.executable ?? options.executable,
      windowsJob?.args ?? [...options.args],
      {
        cwd: options.cwd,
        env: windowsJob?.environment ?? { ...options.environment.values },
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: windowsJob ? ['pipe', 'pipe', 'pipe', 'ipc'] : ['pipe', 'pipe', 'pipe'],
      },
    );
  } catch (error) {
    await windowsJob?.stop();
    capture.release();
    const cleanup = await options.scope.close();

    throw new ProviderProcessError(
      error instanceof ProviderProcessError ? error.code : 'START_FAILED',
      error instanceof ProviderProcessError ? error.message : 'Provider process could not start.',
      cleanup,
    );
  }

  const ready = new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', (error) =>
      reject(
        new ProviderProcessError(
          (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'UNAVAILABLE' : 'START_FAILED',
          'Provider process could not start.',
        ),
      ),
    );
  });
  const exited = new Promise<ProcessExit>((resolve) =>
    child.once('close', (code, signal) => resolve({ code, signal })),
  );
  // Every stream has an error owner even before a protocol consumer attaches.
  const ignoreStreamError = () => undefined;
  child.stdin!.on('error', ignoreStreamError);
  child.stdout!.on('error', ignoreStreamError);
  child.stderr!.on('error', ignoreStreamError);
  let disposing = false;
  const stderr = (async () => {
    try {
      for await (const chunk of child.stderr!) {
        if (!options.diagnosticStreams || options.diagnosticStreams.includes('stderr')) {
          capture.write('stderr', chunk as Buffer);
        }
      }
    } catch {
      if (!disposing) {
        capture.write('stderr', Buffer.from('[diagnostic stream unavailable]\n'));
      }
    }
  })();
  const done = exited.then(async (result) => {
    await stderr;
    capture.finish();

    return result;
  });
  let termination: Promise<ProcessDisposition> | undefined;
  function stopTree() {
    termination ??= (
      windowsJob
        ? windowsJob.stop(child.exitCode !== null || child.signalCode !== null).finally(() => {
            // A bootstrap can still be loading before job assignment. It cannot dispatch
            // after the job closes; terminate its exact ChildProcess handle as well.
            if (child.exitCode === null) {
              child.kill();
            }
          })
        : terminateOwnedProcess(child)
    ).catch(() => ({ state: 'unknown', reason: 'unverified-tree' }) as const);

    return termination;
  }

  // Cache tree evidence at root exit instead of re-running termination on a long-retained handle.
  // Preserve stdout for the protocol consumer until its explicit disposal.
  let exitedItself = false;
  const rootExit = new Promise<void>((resolve) =>
    child.once('exit', () => {
      exitedItself = termination === undefined;
      void stopTree();
      resolve();
    }),
  );
  let outputEnded = false;
  let endedMidLine = false;
  let disposal:
    | Promise<{
        process: ProcessDisposition;
        exit?: ProcessExit;
        /** The process exited before SpecFlow began to stop it: `exit` is its own. */
        exitedItself?: true;
        cleanup: Awaited<ReturnType<InvocationScope['close']>>;
      }>
    | undefined;
  function dispose() {
    disposing = true;
    disposal ??= (async () => {
      if (outputEnded) {
        // The end of the output usually comes just before the exit. Stopping the tree at once would
        // hide whether, and how, the process ended by itself.
        await waitForOwnExit(rootExit, exitGraceMs, options.signal);
      }

      let processDisposition: ProcessDisposition;
      try {
        processDisposition = await stopTree();
      } catch {
        processDisposition = { state: 'unknown', reason: 'unverified-tree' };
      }

      options.signal.removeEventListener('abort', onAbort);
      child.stdin!.destroy();
      child.stdout!.destroy();
      child.stderr!.destroy();
      if (processDisposition.state === 'unknown') {
        child.unref();
      }

      await stderr;
      capture.finish();
      const exit = processDisposition.state === 'stopped' ? await done : undefined;

      const cleanup = await options.scope.close(processDisposition.state === 'stopped');

      return {
        process: processDisposition,
        cleanup,
        ...(exit ? { exit } : {}),
        ...(exit && exitedItself ? { exitedItself: true as const } : {}),
      };
    })();

    return disposal;
  }

  function onAbort() {
    void dispose();
  }

  options.signal.addEventListener('abort', onAbort, { once: true });
  if (options.signal.aborted) {
    onAbort();
  }

  try {
    await ready;
    const record = options.record;
    const identify = async () => {
      if (!record) {
        return;
      }

      const identity = captureProcessIdentity(child.pid!, windowsJob?.name);
      if (!identity) {
        throw new ProviderProcessError(
          'START_FAILED',
          'Provider process identity could not be recorded.',
        );
      }

      await record(identity);
    };

    if (windowsJob) {
      await windowsJob.ready(child, options.environment.values, identify);
    } else {
      await identify();
    }

    if (options.signal.aborted) {
      throw new ProviderProcessError('CANCELLED', 'Provider startup was cancelled.');
    }
  } catch (error) {
    const result = await dispose();

    throw new ProviderProcessError(
      error instanceof ProviderProcessError
        ? error.code
        : (error as NodeJS.ErrnoException).code === 'UNAVAILABLE'
          ? 'UNAVAILABLE'
          : 'START_FAILED',
      error instanceof ProviderProcessError ? error.message : 'Provider process could not start.',
      result.cleanup,
    );
  }

  let consumed = false,
    writing = false;
  let inputClosing: Promise<void> | undefined;

  return {
    done,
    dispose,
    /** Graceful EOF drains the current native Turn; it is not cancellation. */
    endInput() {
      if (inputClosing) {
        return inputClosing;
      }

      if (disposal || options.signal.aborted) {
        return Promise.reject(
          new ProviderProcessError('CANCELLED', 'Provider operation is stopping.'),
        );
      }

      if (writing) {
        return Promise.reject(new ProviderProcessError('BUSY', 'Provider input is backpressured.'));
      }

      inputClosing = new Promise<void>((resolve, reject) => {
        const stream = child.stdin!;
        let finished = false;
        const finish = (error?: Error) => {
          if (finished) {
            return;
          }

          finished = true;
          stream.removeListener('error', onError);
          stream.removeListener('close', onClose);
          if (error) {
            reject(
              new ProviderProcessError('PROTOCOL_FAILED', 'Provider input stream is unavailable.'),
            );
          } else {
            resolve();
          }
        };

        const onError = () => finish(new Error('input-error'));
        const onClose = () =>
          finish(stream.writableFinished ? undefined : new Error('input-closed'));
        stream.once('error', onError);
        stream.once('close', onClose);
        stream.end(() => finish());
      });

      return inputClosing;
    },
    async write(message: string) {
      if (disposal || options.signal.aborted) {
        throw new ProviderProcessError('CANCELLED', 'Provider operation is stopping.');
      }

      if (writing) {
        throw new ProviderProcessError('BUSY', 'Provider input is backpressured.');
      }

      if (inputClosing) {
        throw new ProviderProcessError('INPUT_INVALID', 'Provider input has already ended.');
      }

      if (Buffer.byteLength(message) > 1024 * 1024) {
        throw new ProviderProcessError('INPUT_INVALID', 'Provider input exceeds its byte budget.');
      }

      writing = true;
      try {
        await new Promise<void>((resolve, reject) =>
          child.stdin!.write(message, (error) =>
            error
              ? reject(
                  new ProviderProcessError(
                    'PROTOCOL_FAILED',
                    'Provider input stream is unavailable.',
                  ),
                )
              : resolve(),
          ),
        );
      } finally {
        writing = false;
      }
    },
    /** The provider's output ended inside its last line. */
    endedMidLine: () => endedMidLine,
    async *lines(): AsyncGenerator<string> {
      if (consumed) {
        throw new ProviderProcessError('BUSY', 'Provider output already has a consumer.');
      }

      consumed = true;
      async function* source() {
        for await (const chunk of child.stdout!) {
          if (!options.diagnosticStreams || options.diagnosticStreams.includes('stdout')) {
            capture.write('stdout', chunk as Buffer);
          }

          yield chunk as Buffer;
        }

        outputEnded = true;
      }

      try {
        yield* readProviderLines(
          source(),
          options.maxFrameBytes,
          () => {
            endedMidLine = true;
          },
          options.shortenLine,
        );
      } catch (error) {
        if (error instanceof ProviderFrameLimitError) {
          throw new ProviderProcessError(
            'FRAME_TOO_LARGE',
            'Provider output has a line over the frame limit.',
          );
        }

        throw new ProviderProcessError(
          'PROTOCOL_FAILED',
          'Provider output violates the bounded transport contract.',
        );
      } finally {
        await dispose();
      }
    },
  };
}
