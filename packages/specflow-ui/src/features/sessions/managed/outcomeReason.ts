import type { TFunction } from 'i18next';
import { PROVIDER_LIMIT_REASON, type ConversationEntry } from '@nevo/specflow-contracts/sessions';
import { formatResetTime } from '../limits/limitPresentation';

type TurnError = NonNullable<ConversationEntry['error']>;

/** Stable failure reasons the UI words itself (`TurnError.reason`). */
const knownReasons = [
  'claude-policy-check-failed',
  'project-busy',
  'execution-workspace-unavailable',
  'checkout-write-locked-no-readonly',
] as const;
/** Error codes the Runtime records without words of its own in the conversation. */
const explainedCodes = ['TURN_CONFLICT', 'PROCESS_STOPPED', 'RUNTIME_STOPPED'] as const;

const includes = <T extends string>(list: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (list as readonly string[]).includes(value);

/**
 * Why a Turn that did not complete ended (full-session.md "Outcome reason"), in this order: a
 * stable reason the UI words itself (a provider limit by its kind, with when it resets while that
 * is still ahead); else what SpecFlow said about it in the Turn (its error and warning notices, the
 * actual cause, e.g. a process it stopped); else an error code the Runtime records without words of
 * its own; else the Runtime's own message; else the outcome in plain words.
 */
export function outcomeCause(
  outcome: 'failed' | 'cancelled' | 'interrupted',
  error: TurnError | undefined,
  notices: readonly string[],
  t: TFunction,
  clock: { readonly locale: string; readonly now: number } = {
    locale: 'en',
    now: Date.now(),
  },
): string {
  if (error?.reason === PROVIDER_LIMIT_REASON) {
    const cause = t(
      `managedSession.outcomeReason.provider-limit.${error.limit?.kind ?? 'unspecified'}`,
    );
    const resetsAt = error.limit?.resetsAt;

    return resetsAt !== undefined && Date.parse(resetsAt) > clock.now
      ? `${cause} ${t('managedSession.outcomeReason.resetsAt', {
          time: formatResetTime(resetsAt, clock.locale, clock.now),
        })}`
      : cause;
  }

  if (includes(knownReasons, error?.reason)) {
    return t(`managedSession.outcomeReason.${error.reason}`);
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
