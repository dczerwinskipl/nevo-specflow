import type { TFunction } from 'i18next';
import { PROVIDER_LIMIT_REASON, type ConversationEntry } from '@nevo/specflow-contracts/sessions';
import { limitResetText, providerLimitText } from '../limits/limitStop';

type TurnError = NonNullable<ConversationEntry['error']>;

/** Stable failure reasons the UI words itself (`TurnError.reason`). */
const knownReasons = [
  'claude-policy-check-failed',
  'project-busy',
  'execution-workspace-unavailable',
  'checkout-write-locked-no-readonly',
  'native-resume-refused',
  'git-operation-in-progress',
  'saved-answer',
] as const;
/** Error codes the Runtime records without words of its own in the conversation. */
const explainedCodes = ['TURN_CONFLICT', 'PROCESS_STOPPED', 'RUNTIME_STOPPED'] as const;

const includes = <T extends string>(list: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (list as readonly string[]).includes(value);

/**
 * Why a Turn that did not complete ended (full-session.md "Outcome reason"), in this order: a
 * stable reason the UI words itself (a provider limit by its kind, naming the provider when known,
 * with when it resets while that is still ahead); else who ended the provider process in the UI
 * language, followed by the recorded detail (`TurnError.stop`, English) and SpecFlow's other notices
 * of the Turn; else what SpecFlow said about it in the Turn (its error and warning notices); else an error code the Runtime records without words of
 * its own; else the Runtime's own message; else the outcome in plain words.
 */
export function outcomeCause(
  outcome: 'failed' | 'cancelled' | 'interrupted',
  error: TurnError | undefined,
  notices: readonly string[],
  t: TFunction,
  context: { readonly locale: string; readonly now: number; readonly provider?: string } = {
    locale: 'en',
    now: Date.now(),
  },
): string {
  if (error?.reason === PROVIDER_LIMIT_REASON) {
    const cause = providerLimitText(t, error.limit?.kind ?? 'unspecified', context.provider);
    const reset = limitResetText(t, error.limit?.resetsAt, context.locale, context.now);

    return reset ? `${cause} ${reset}` : cause;
  }

  if (includes(knownReasons, error?.reason)) {
    return t(`managedSession.outcomeReason.${error.reason}`);
  }

  const stop = error?.stop?.detail;
  if (stop) {
    return [stopLead(error, outcome, t), stop, ...notices.filter((notice) => notice !== stop)].join(
      ' ',
    );
  }

  if (notices.length > 0) {
    return notices.join(' ');
  }

  if (includes(explainedCodes, error?.code)) {
    return t(`managedSession.outcomeReason.${error.code}`);
  }

  const message = error?.message;

  return message !== undefined && message !== ''
    ? message
    : t(`managedSession.outcomeReason.${outcome}`);
}

/** Who ended the process, in the UI language: the lead of the recorded detail. */
function stopLead(
  error: TurnError,
  outcome: 'failed' | 'cancelled' | 'interrupted',
  t: TFunction,
): string {
  switch (error.stop?.by) {
    case 'specflow':
    case 'provider':
      return t(`managedSession.outcomeReason.stoppedBy.${error.stop.by}`);
    case 'owner':
      return t('managedSession.outcomeReason.cancelled');
    case 'unknown':
    case undefined:
      return t(
        `managedSession.outcomeReason.${includes(explainedCodes, error.code) ? error.code : outcome}`,
      );
  }
}
