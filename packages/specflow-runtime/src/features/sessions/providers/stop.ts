import { RUNTIME_STOPPED, type TurnStop } from '@nevo/specflow-contracts/sessions';
import type { DriverFact } from '../persistence/protocol';
import { ProviderProcessError, type ProcessExit } from './process';

/**
 * The outcome of an operation SpecFlow aborted: `interrupted` with {@link RUNTIME_STOPPED} when the
 * Runtime shuts down, else `cancelled` (a stop request, or SpecFlow stopping it itself; whether the
 * owner asked is the Turn's own `cancelRequested`, never this outcome).
 */
export function stoppedOutcome(
  reason: unknown,
): Omit<Extract<DriverFact, { kind: 'outcome' }>, 'kind'> {
  return reason === 'shutdown'
    ? {
        outcome: 'interrupted',
        error: { code: RUNTIME_STOPPED, message: 'The Runtime shut down while the agent worked.' },
      }
    : { outcome: 'cancelled' };
}

/** What is known of a provider process when its operation ends, beside who ended it. */
export interface StopEvidence {
  readonly lastMethod?: string | undefined;
  readonly cliVersion?: string | undefined;
  readonly exit?: ProcessExit | undefined;
}

/**
 * A sentence of SpecFlow's own within what the Turn stores (`TurnStopSchema.detail`), so that no
 * name in it can make the store refuse the reason.
 */
function storedSentence(detail: string): string {
  return detail
    .toWellFormed()
    .replace(/\p{Cc}/gu, ' ')
    .slice(0, 1024)
    .toWellFormed();
}

/**
 * A stop as the Turn records it, always within its schema: only a short native identifier is kept
 * as its last method, and a version that is not a short text is left out.
 */
export function turnStop(
  by: TurnStop['by'],
  detail: string | undefined,
  evidence: StopEvidence = {},
): TurnStop {
  const lastMethod = nativeName(evidence.lastMethod);
  const cliVersion = /^[\x20-\x7e]{1,128}$/u.exec(evidence.cliVersion ?? '')?.[0];

  return {
    by,
    ...(detail ? { detail: storedSentence(detail) } : {}),
    ...(lastMethod ? { lastMethod } : {}),
    ...(cliVersion ? { cliVersion } : {}),
    ...(evidence.exit ? { exit: { code: evidence.exit.code, signal: evidence.exit.signal } } : {}),
  };
}

/** A name from the provider that is safe to show or log: a short identifier, never content. */
export function nativeName(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_.:/-]{1,128}$/u.test(value) ? value : undefined;
}

/** The sentences for how a dispatched provider process ended without its own result. */
export function stopDetails(title: string) {
  return {
    /** SpecFlow refused the provider's output and stopped the process. */
    rejected: `SpecFlow stopped the ${title} process because it sent output that SpecFlow does not support.`,
    /** The same, for a message over the frame limit, which SpecFlow does not read. */
    tooLarge: `SpecFlow stopped the ${title} process because it sent output that SpecFlow does not support. It sent a message over 1 MiB.`,
    /** The process ended by itself, normally, before its result (see {@link outputEndedStop}). */
    exited: `The ${title} process ended before it reported a result.`,
    /** The output ended before a result; what ended the process is not known. */
    outputEnded: `The output of the ${title} process ended before it reported a result.`,
    /** The stdio connection to the process failed; who ended it is not known. */
    connection: `SpecFlow lost its connection to the ${title} process.`,
    /** SpecFlow's own code failed while the process ran, for example storing the Turn. */
    internal: `SpecFlow stopped the ${title} process because of an error in its own handling of the Turn.`,
  } as const;
}

/**
 * Who ended a process whose output ended before its result. A closed stream proves nothing about
 * that, and neither does a signal or an error code (a killed process may report one): only an exit
 * with code 0 before SpecFlow began to stop the process is the provider's own.
 */
export function outputEndedStop(
  title: string,
  disposition: { readonly exit?: ProcessExit; readonly exitedItself?: true } | undefined,
): { readonly by: TurnStop['by']; readonly detail: string } {
  const details = stopDetails(title);
  const exit = disposition?.exitedItself ? disposition.exit : undefined;
  if (exit?.code === 0) {
    return { by: 'provider', detail: details.exited };
  }

  const how = exit?.signal
    ? ` The process was ended by the signal ${exit.signal}.`
    : exit?.code != null
      ? ` The process exited with code ${String(exit.code)}.`
      : '';

  return { by: 'unknown', detail: details.outputEnded + how };
}

/** SpecFlow refused to read a line of the provider's output because of its size. */
export const isFrameTooLarge = (failure: unknown): boolean =>
  failure instanceof ProviderProcessError && failure.code === 'FRAME_TOO_LARGE';

/** Who ended an operation whose signal was aborted (see {@link stoppedOutcome}), and why. */
export function abortedStop(
  reason: unknown,
  title: string,
): { readonly by: TurnStop['by']; readonly detail: string } {
  if (reason === 'shutdown') {
    return { by: 'specflow', detail: 'The Runtime shut down while the agent worked.' };
  }

  if (reason === 'persistence-loss') {
    return {
      by: 'specflow',
      detail: `SpecFlow stopped the ${title} process because it could no longer follow the Turn.`,
    };
  }

  return {
    by: 'owner',
    detail: `The ${title} process was ended on a stop request before it reported a result.`,
  };
}
