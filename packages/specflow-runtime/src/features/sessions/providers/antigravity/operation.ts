import {
  NATIVE_RESUME_REFUSED_REASON,
  type RespondInteraction,
  type TurnStop,
} from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../../persistence/protocol';
import { SessionError } from '../../errors';
import {
  abortedStop,
  isFrameTooLarge,
  nativeName,
  outputEndedStop,
  stopDetails,
  stoppedOutcome,
  turnStop,
} from '../stop';
import {
  ProviderTimeouts,
  type EmitFact,
  type Invocation,
  type ProviderOperation,
} from '../driver';
import { ProviderProcessError, type launchOwnedProcess } from '../process';
import { antigravityMessage } from './discovery';
import {
  AntigravityProtocolError,
  createAntigravityProtocol,
  parseAntigravityFrame,
  parseAntigravityInit,
  type AntigravityInit,
} from './protocol';

export type AntigravityProcess = Pick<
  Awaited<ReturnType<typeof launchOwnedProcess>>,
  'write' | 'endInput' | 'lines' | 'endedMidLine' | 'dispose' | 'done'
>;
export interface AntigravityInteractions {
  activate(): void;
  disableContinuation(): void;
  awaitNativeIdle(signal: AbortSignal): Promise<void>;
  respond(key: string, response: RespondInteraction): Promise<{ deliveredKeys: readonly string[] }>;
  close(): Promise<void>;
  releaseFileAccess?(): void;
  /** Invocation-private discovery processes must settle as well as the native CLI. */
  processSettlementVerified?(): boolean;
  done: Promise<void>;
}

/** A dispatched operation that ended in a way whose author is known: the message says how. */
class AntigravityStopped extends SessionError {
  readonly by: TurnStop['by'];
  constructor(by: TurnStop['by'], code: SessionError['code'], message: string) {
    super(code, message);
    this.by = by;
  }
}

const details = stopDetails('Antigravity');

/** The output ended before a result: how the process exited says who ended it (`outputEndedStop`). */
class AntigravityOutputEnded extends SessionError {
  constructor() {
    super('PROVIDER_UNAVAILABLE', details.outputEnded);
  }
}

const settlementMs = 5000;
const shutdownOutputBytes = 4 * 1024 * 1024;

export interface AntigravityOperationOptions {
  launch(
    signal: AbortSignal,
  ): Promise<{ owner: AntigravityProcess; interactions?: AntigravityInteractions }>;
  beforeInput(init: AntigravityInit, signal: AbortSignal): Promise<void>;
  beforeDispatch?(signal: AbortSignal): Promise<void>;
  onRejected?: (reason: string) => void;
  ignoredUnknownFrames?: ReadonlySet<string>;
  /** The version of the launched Antigravity, once known. */
  cliVersion?(): string | undefined;
}

/** One native invocation. CLI outcomes and stopped-tree receipts remain separate;
 * Engine admission/settlement belongs to the existing managed invocation wrapper. */
export function createAntigravityOperation(
  invocation: Invocation,
  emit: EmitFact,
  signal: AbortSignal,
  options: AntigravityOperationOptions,
): ProviderOperation {
  const context = invocation.providerContext;
  if (!context || !invocation.beforeDispatch) {
    throw new SessionError('SESSION_RECOVERY_REQUIRED', 'Durable provider context is required.');
  }

  const controller = new AbortController();
  let owner: AntigravityProcess | undefined;
  let interactions: AntigravityInteractions | undefined;
  let reader: AsyncIterator<string> | undefined;
  let dispatched = false;
  let closed = false;
  /** The last frame Antigravity sent, by its identifiers, and the one being handled now. */
  let lastFrame: string | undefined;
  let reading: string | undefined;
  let pendingOutcome: Extract<DriverFact, { kind: 'outcome' }> | undefined;
  const stopped = Promise.withResolvers<Awaited<NonNullable<ProviderOperation['settlement']>>>();
  const aborted = Promise.withResolvers<never>();
  // The abort can race a completed read; keep its rejection consumed in both cases.
  void aborted.promise.catch(() => undefined);
  function cancel() {
    if (!closed) {
      controller.abort(signal.reason);
      aborted.reject(new SessionError('INTERACTION_EXPIRED', 'Antigravity operation stopped.'));
      void owner?.dispose().catch(() => undefined);
    }
  }

  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) {
    cancel();
  }

  const publish: EmitFact = async (fact) => {
    if (fact.kind === 'outcome') {
      interactions?.disableContinuation();
      pendingOutcome = fact;
    } else {
      await emit(fact);
    }
  };

  const done = (async () => {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let failure: unknown;
    let launched = false;
    let nativeQuiesced = false;
    function timeout(ms: number, phase: 'initialize' | 'settlement' = 'initialize') {
      clearTimeout(deadline);
      deadline = setTimeout(() => {
        controller.abort(phase + '-timeout');
        aborted.reject(
          new AntigravityStopped(
            'specflow',
            'PROVIDER_UNAVAILABLE',
            phase === 'initialize'
              ? 'Antigravity initialization timed out.'
              : `Antigravity did not finish within ${String(settlementMs / 1000)} s after its result, so SpecFlow stopped it.`,
          ),
        );
        void owner?.dispose().catch(() => undefined);
      }, ms);
      deadline.unref();
    }

    try {
      controller.signal.throwIfAborted();
      timeout(ProviderTimeouts.discoveryMs);
      // Launch owns partial acquisition rollback. Do not race it and lose the
      // eventual process handle; its AbortSignal is the startup cancellation path.
      const launchedResources = await options.launch(controller.signal);
      owner = launchedResources.owner;
      interactions = launchedResources.interactions;
      launched = true;
      controller.signal.throwIfAborted();
      timeout(ProviderTimeouts.initializeMs);
      reader = owner.lines()[Symbol.asyncIterator]();
      const first = await Promise.race([reader.next(), aborted.promise]);
      if (first.done) {
        throw new AntigravityProtocolError();
      }

      const firstFrame = parseAntigravityFrame(first.value);
      // A resume Antigravity refuses (ADR 0036), by phase, never by text: an `ERROR` result of no
      // Turn instead of `init` (a missing or deleted conversation; recorded with CLI 1.5.25,
      // docs/reference/providers/antigravity-provider.md). The Turn ends refused before anything
      // is bound or sent. An `init` of another conversation is a protocol error, never bound.
      if (context.resume && refusedResume(firstFrame)) {
        throw resumeRefused();
      }

      const init = parseAntigravityInit(firstFrame);
      if (context.resume && context.nativeSessionId !== init.conversationId) {
        throw new AntigravityProtocolError();
      }

      // Validate the selected account and effective native policy before binding
      // this context durably to the canonical Session.
      await Promise.race([options.beforeInput(init, controller.signal), aborted.promise]);
      controller.signal.throwIfAborted();
      await emit({ kind: 'correlation', providerSessionId: init.conversationId });
      if (init.model !== undefined && init.model !== '' && init.model.length <= 200) {
        await emit({ kind: 'model', model: init.model });
      }

      await Promise.race([
        options.beforeDispatch
          ? options.beforeDispatch(controller.signal)
          : invocation.beforeDispatch!(),
        aborted.promise,
      ]);
      controller.signal.throwIfAborted();
      interactions?.activate();
      const protocol = createAntigravityProtocol(
        publish,
        init.conversationId,
        !context.resume,
        options.ignoredUnknownFrames,
      );
      dispatched = true;
      await owner.write(
        JSON.stringify({
          event: 'user',
          message: {
            content: antigravityMessage(invocation.selection, invocation.request.message),
          },
        }) + '\n',
      );
      clearTimeout(deadline);
      const bridgeFailure = interactions
        ? interactions.done.then(() => {
            throw new AntigravityStopped(
              'specflow',
              'INTERACTION_EXPIRED',
              'The question transport between SpecFlow and Antigravity stopped.',
            );
          })
        : undefined;
      void bridgeFailure?.catch(() => undefined);
      while (!protocol.terminal) {
        const next = await Promise.race([
          reader.next(),
          aborted.promise,
          ...(bridgeFailure ? [bridgeFailure] : []),
        ]);
        if (next.done) {
          throw new AntigravityOutputEnded();
        }

        reading = undefined;
        let frame: Record<string, unknown>;
        try {
          frame = parseAntigravityFrame(next.value);
        } catch (error) {
          if (!owner.endedMidLine()) {
            throw error;
          }

          // A last line cut off by the end of the output is no frame. Ending the reader waits for
          // the process while a stop request can still end that wait.
          await Promise.race([reader.return?.(), aborted.promise]);

          throw new AntigravityOutputEnded();
        }

        reading = frameName(frame);
        lastFrame = reading;
        await protocol.frame(frame);
      }

      // A result can precede the native Stop hook and durable continuation writes.
      // EOF requests graceful draining, not cancellation. Keep the output iterator
      // alive: returning it would dispose the process before natural completion.
      timeout(settlementMs, 'settlement');
      // The CLI may flush diagnostics or additional frames while shutting down.
      // Drain them without parsing/publishing further execution facts. Both time
      // and total output remain bounded, even when the producer never reaches EOF.
      const drain = (async () => {
        let bytes = 0;
        for (;;) {
          const next = await reader.next();
          if (next.done) {
            return;
          }

          bytes += Buffer.byteLength(next.value) + 1;
          if (bytes > shutdownOutputBytes) {
            throw new AntigravityProtocolError();
          }
        }
      })();
      void drain.catch(() => undefined);
      const graceful = (async () => {
        await owner.endInput();
        controller.signal.throwIfAborted();
        if (!interactions) {
          throw new SessionError('PROVIDER_UNAVAILABLE', 'Native idle evidence is unavailable.');
        }

        await Promise.all([
          drain,
          interactions.awaitNativeIdle(controller.signal),
          owner.done.then((exit) => {
            if (
              exit.signal !== null ||
              exit.code === null ||
              (pendingOutcome?.outcome === 'completed' && exit.code !== 0)
            ) {
              // Neither a signal nor an error code proves who ended it (`outputEndedStop`).
              throw new AntigravityStopped(
                'unknown',
                'PROVIDER_UNAVAILABLE',
                'The Antigravity process reported a result but did not exit cleanly.',
              );
            }
          }),
        ]);
      })();
      await Promise.race([graceful, aborted.promise, ...(bridgeFailure ? [bridgeFailure] : [])]);
      controller.signal.throwIfAborted();
      nativeQuiesced = true;
    } catch (error) {
      failure = error;
      options.onRejected?.(
        `Antigravity operation failed (dispatched=${String(dispatched)}, nativeQuiesced=${String(nativeQuiesced)}): ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    } finally {
      clearTimeout(deadline);
      interactions?.disableContinuation();
      closed = true;
      signal.removeEventListener('abort', cancel);
      // Quiesce native execution before waiting on canonical interaction cleanup.
      const disposition = await owner?.dispose().catch(() => undefined);
      if (disposition?.process.state === 'stopped') {
        interactions?.releaseFileAccess?.();
      }

      const bridgeClosed = await interactions?.close().then(
        () => true,
        () => false,
      );
      await reader?.return?.().catch(() => undefined);
      const unknown =
        interactions?.processSettlementVerified?.() === false ||
        (launched && disposition?.process.state !== 'stopped') ||
        (failure instanceof ProviderProcessError &&
          failure.cleanup.some((issue) => issue.code === 'PROCESS_NOT_STOPPED'));
      const forcedStop =
        disposition?.process.state === 'stopped' && disposition.process.reason === 'tree-killed';
      const evidence = {
        lastMethod: lastFrame,
        cliVersion: options.cliVersion?.(),
        exit: disposition?.exit,
      };
      // SpecFlow refused Antigravity's output and stopped the process itself, and the tree is
      // proven ended: the outcome is known (interrupted, by SpecFlow), not an uncertain one.
      const refused =
        !unknown &&
        dispatched &&
        !signal.aborted &&
        !pendingOutcome &&
        bridgeClosed !== false &&
        (failure instanceof AntigravityProtocolError || isFrameTooLarge(failure));
      let result: Extract<DriverFact, { kind: 'outcome' }> | undefined;
      let stop: TurnStop | undefined;
      if (
        !unknown &&
        !failure &&
        nativeQuiesced &&
        !forcedStop &&
        pendingOutcome &&
        bridgeClosed !== false
      ) {
        result = pendingOutcome;
      } else if (dispatched) {
        const cause = unknown
          ? { by: 'unknown' as const, detail: undefined }
          : signal.aborted
            ? abortedStop(signal.reason, 'Antigravity')
            : failure === undefined && forcedStop
              ? {
                  by: 'specflow' as const,
                  detail:
                    'Antigravity reported a result but left processes running, so SpecFlow stopped them.',
                }
              : antigravityStopCause(failure, reading, disposition);
        stop = turnStop(cause.by, cause.detail, evidence);
        if (refused) {
          result = {
            kind: 'outcome',
            outcome: 'interrupted',
            error: { code: 'INTERRUPTED', message: stop.detail ?? details.rejected, stop },
          };
        }
      } else if (!unknown) {
        result = signal.aborted
          ? { kind: 'outcome', ...stoppedOutcome(signal.reason) }
          : {
              kind: 'outcome',
              outcome: 'failed',
              error:
                failure instanceof SessionError
                  ? {
                      code: failure.code,
                      message: failure.message,
                      ...(failure.details?.reason === NATIVE_RESUME_REFUSED_REASON
                        ? { reason: NATIVE_RESUME_REFUSED_REASON }
                        : {}),
                    }
                  : {
                      code: 'PROVIDER_UNAVAILABLE',
                      message: 'Antigravity could not initialize the requested operation.',
                    },
            };
      }

      let source: Awaited<NonNullable<ProviderOperation['settlement']>>['source'];
      if (unknown) {
        source = 'unverified';
      } else if (pendingOutcome && result) {
        source = 'native-result';
      } else if (refused) {
        source = 'host-stopped';
      } else if (!dispatched) {
        source = 'not-started';
      } else if (signal.aborted || (pendingOutcome && forcedStop)) {
        source = 'forced-stop';
      } else {
        source = 'unverified';
      }

      stopped.resolve({
        process: unknown ? 'unknown' : 'stopped',
        source,
        ...(result ? { result } : {}),
        ...(stop ? { stop } : {}),
      });
      if (result) {
        await emit(result);
      } else {
        await emit({
          kind: 'lost',
          message: unknown
            ? 'Antigravity process-tree settlement is unknown.'
            : 'Antigravity stopped without a confirmed native outcome.',
          ...(stop ? { stop } : {}),
        });
      }
    }
  })();

  return {
    done,
    settlement: stopped.promise,
    respond(key, response) {
      if (closed || !dispatched || !interactions) {
        return Promise.reject(
          new SessionError('INTERACTION_EXPIRED', 'The native question expired.'),
        );
      }

      return interactions.respond(key, response);
    },
  };
}

/** A frame by its identifiers only: its event, and the step type of a step update. */
function frameName(frame: Record<string, unknown>): string | undefined {
  const event = nativeName(frame.event);
  const step = frame.step_update;
  const type =
    typeof step === 'object' && step !== null
      ? nativeName((step as Record<string, unknown>).step_type)
      : undefined;

  return event && type ? `${event}/${type}` : event;
}

/** Who ended a dispatched operation that no stop request ended, from why it failed. */
function antigravityStopCause(
  failure: unknown,
  reading: string | undefined,
  disposition: Parameters<typeof outputEndedStop>[1],
): { readonly by: TurnStop['by']; readonly detail: string } {
  if (failure instanceof AntigravityOutputEnded) {
    return outputEndedStop('Antigravity', disposition);
  }

  if (failure instanceof AntigravityStopped) {
    return { by: failure.by, detail: failure.message };
  }

  if (failure instanceof AntigravityProtocolError) {
    return {
      by: 'specflow',
      detail: reading
        ? `${details.rejected} SpecFlow could not accept its ${reading} frame.`
        : details.rejected,
    };
  }

  if (isFrameTooLarge(failure)) {
    return { by: 'specflow', detail: details.tooLarge };
  }

  if (failure instanceof ProviderProcessError) {
    return { by: 'unknown', detail: details.connection };
  }

  return { by: 'specflow', detail: details.internal };
}

function resumeRefused() {
  return new SessionError(
    'PROVIDER_UNAVAILABLE',
    'Antigravity did not resume the conversation of this Session.',
    { reason: NATIVE_RESUME_REFUSED_REASON },
  );
}

/** The first frame of a resume is an `ERROR` result of no Turn: Antigravity refused the resume. */
function refusedResume(frame: Record<string, unknown>): boolean {
  if (frame.event !== 'result' || !frame.result || typeof frame.result !== 'object') {
    return false;
  }

  const result = frame.result as Record<string, unknown>;

  return result.status === 'ERROR' && result.num_turns === 0;
}
