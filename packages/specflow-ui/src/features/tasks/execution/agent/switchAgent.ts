import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import type {
  AgentAttemptView,
  InterruptAgentStepExecutionResult,
  AgentInterruptOption,
  AgentInterruptUnavailableReason,
  AgentTurnEnd,
} from '@nevo/specflow-contracts/workflow';
import { providerLimitState, type ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { useAppServices } from '../../../../app/useAppServices';
import type { UnavailableAgent } from './agentOption';
import {
  formatResetTime,
  holdRefetchInterval,
  useHoldEnd,
  providerLimitsSource,
  useProviderLimitsState,
  type LimitsReading,
  type ProviderLimitsState,
} from '../../../sessions';

/**
 * The provider limit that stopped an attempt is still exhausted now, by the same limits reading the
 * agent picker shows (`GET /api/session-providers/limits`) and by the same judgement as its
 * "Limit 100%" (`providerLimitState`). `resetsAt`: when it can be used again, when known. A reading the
 * picker does not have (none yet, refused, no window) blocks nothing: only a cause of the past is
 * then known, and Resume agent stays the way on (owner, 2026-12-15 round 4: the primary action
 * follows current availability, not the historical cause). It is information and refuses nothing:
 * whether an agent may run only the Runtime says (ADR 0030 decision 9).
 */
export function exhaustedLimitOf(
  end: AgentTurnEnd | undefined,
  reading: LimitsReading | undefined,
  now: number,
): { readonly resetsAt?: string } | undefined {
  if (end?.cause !== 'provider-limit' || reading === undefined) {
    return undefined;
  }

  const { state, until } = providerLimitState(reading, now);

  return state === 'used-up' ? { ...(until ? { resetsAt: until } : {}) } : undefined;
}

/**
 * The stopped attempt A a Switch agent… ends (ADR 0036), as the screen that opened the dialog shows
 * it: the dialog names A, its agent and why it stopped. The agent it selects is the default of the
 * next attempt, as in every start (ADR 0030 decision 9).
 */
export interface SwitchFrom {
  readonly step: string;
  readonly attempt: number;
  /** A's attempt id: the notes it resolved are named by it. */
  readonly attemptId?: string | undefined;
  /** A's agent as everywhere else ("Claude Code · Opus 4.6"). */
  readonly agent: string;
  /** A's provider id. */
  readonly provider: string;
  /** Why A stopped, the shared stop-cause message (#382); absent when no cause is known. */
  readonly cause?: string | undefined;
  /** The kind of the limit that stopped A, when it was a provider limit (a rate limit is not a usage limit). */
  readonly limit?: 'usage' | 'rate' | 'budget' | 'unspecified' | undefined;
  /**
   * Switch agent, set work aside… / discard work… (ADR 0037): A's files are set aside or discarded
   * (secured on a private ref and set back), not committed; Restore brings them back.
   */
  readonly secure?: SecureDisposition | undefined;
}

/** How the owner secures an agent's work instead of committing it (ADR 0037). */
export type SecureDisposition = 'set-aside' | 'discard';

/** Which of Resume agent and Switch agent… is a stopped attempt's one button. */
export type StoppedLead = 'resume' | 'switch' | undefined;

/**
 * The one button of a stopped attempt (owner, 2026-12-15 round 4): Resume agent unless resuming is
 * blocked now (the Runtime refuses Continue); then Switch agent… when the interrupt can run. When
 * both are blocked neither leads: the caller shows what removes the blocker, if anything does.
 * `preferSwitch` (the provider refused to resume, ADR 0036, or its limit reads 100%) puts Switch
 * agent… first while it can run; Resume agent still can, so it leads otherwise.
 */
export function stoppedLead(input: {
  readonly resumeBlocked: boolean;
  readonly preferSwitch?: boolean;
  readonly interrupt: AgentInterruptOption;
}): StoppedLead {
  const switchable = input.interrupt.kind === 'available';
  if (input.resumeBlocked) {
    return switchable ? 'switch' : undefined;
  }

  return input.preferSwitch === true && switchable ? 'switch' : 'resume';
}

/** Why Switch agent… cannot run now, short, under its disabled `⋯` item. */
export function interruptUnavailableHint(
  t: TFunction,
  reason: AgentInterruptUnavailableReason,
): string {
  return t(`switchAgent.unavailable.${reason}`);
}

/** Whether a stopped attempt can be interrupted (Switch agent…) now. */
export const canInterrupt = (view: Pick<AgentAttemptView, 'interrupt'>) =>
  view.interrupt.kind === 'available';

/** The reading that may hold a resume back; none while the owner allowed starts in spite of it. */
const readingOf = (limits: ProviderLimitsState, provider: string): LimitsReading | undefined =>
  'allowedUntil' in limits && limits.allowedUntil?.has(provider)
    ? undefined
    : limits.readings?.get(provider);

/**
 * The exhausted limit that puts Switch agent… before Resume agent of a stopped attempt: read only
 * when the attempt stopped at its provider's limit, from the same limits reading the agent picker
 * uses (round 4). Resume agent stays possible.
 */
export function useExhaustedLimit(
  specId: string,
  end: AgentTurnEnd | undefined,
  provider: string | undefined,
  now: number,
): { readonly resetsAt?: string } | undefined {
  const { managedSessionsApi } = useAppServices();
  const limits = useProviderLimitsState(
    end?.cause === 'provider-limit' && provider !== undefined
      ? providerLimitsSource(managedSessionsApi, specId)
      : undefined,
  );
  const reading = provider !== undefined ? readingOf(limits, provider) : undefined;

  return exhaustedLimitOf(end, reading, now);
}

/**
 * The stop of the attempt's provider that still holds Resume agent, when it is the limit the attempt
 * itself stopped at: what the attempt says of its stop is then the whole reason.
 */
export function ownLimitHold(
  end: AgentTurnEnd | undefined,
  refusal: UnavailableAgent | undefined,
): { readonly resetsAt?: string } | undefined {
  return end?.cause === 'provider-limit' && refusal?.cause === 'provider-limit'
    ? { ...(refusal.until ? { resetsAt: refusal.until } : {}) }
    : undefined;
}

/** The short reason under a disabled Resume agent: "Usage limit · 14:20". */
export function limitHint(
  t: TFunction,
  end: AgentTurnEnd | undefined,
  exhausted: { readonly resetsAt?: string },
  locale: string,
  now: number,
): string {
  const limit = t(`switchAgent.limitHint.${end?.limit?.kind ?? 'unspecified'}`);
  // One reset time on the screen: the one recorded at the stop (what the note says) while it is
  // still ahead, else the live reading's.
  const recorded = end?.limit?.resetsAt;
  const resetsAt =
    recorded !== undefined && Date.parse(recorded) > now ? recorded : exhausted.resetsAt;

  return resetsAt
    ? t('switchAgent.limitHintAt', { limit, time: formatResetTime(resetsAt, locale, now) })
    : limit;
}

/**
 * The provider refused to resume the attempt's conversation at its last Turn (ADR 0036): Switch
 * agent… leads; Resume agent stays available in the ⋯ with the reason (owner, PR 2 option a).
 */
export const resumeRefused = (end: AgentTurnEnd | undefined) =>
  end?.cause === 'native-resume-refused';

/** Why Resume agent of a stopped row waits behind Switch agent…, and whether it is refused now. */
export interface ResumeBehind {
  readonly hint: string;
  readonly held: boolean;
}

const providerOf = (work: { readonly actor: object }) =>
  'provider' in work.actor ? String(work.actor.provider) : undefined;

/**
 * The Specification NOW's stopped rows: for each, the short reason (`hint`) Resume agent does not
 * lead now. `held`: the Runtime starts no agent of the row's provider (`startHeld` of the provider
 * catalogue, the answer every start is judged by), so no row of that provider resumes, whatever
 * stopped it. Else, as on the Task, the limit that stopped the attempt still reads 100%, and Resume
 * agent stays possible. Both are read only while a row is stopped, and again when another one stops.
 */
export function useResumeBlocked(
  specId: string,
  works: readonly {
    readonly taskId: string;
    readonly activityAt: string;
    readonly state: string;
    readonly stop?: AgentTurnEnd | undefined;
    readonly actor: object;
  }[],
  t: TFunction,
  locale: string,
  now: number,
): (work: (typeof works)[number]) => ResumeBehind | undefined {
  const { managedSessionsApi } = useAppServices();
  const stopped = works.filter((work) => work.state === 'stopped');
  const limits = useProviderLimitsState(
    stopped.some((work) => work.stop?.cause === 'provider-limit')
      ? providerLimitsSource(managedSessionsApi, specId)
      : undefined,
  );
  // Another provider's hold is nothing to these rows.
  const ofRows = (items: readonly ProviderDescriptor[] | undefined) =>
    items?.filter((item) => stopped.some((work) => providerOf(work) === item.providerId));
  const providers = useQuery({
    queryKey: [
      'workflow',
      'stopped-rows-providers',
      specId,
      stopped.map((work) => `${work.taskId}@${work.activityAt}`),
    ],
    queryFn: ({ signal }) => managedSessionsApi.providers({ specId }, signal),
    enabled: stopped.length > 0,
    placeholderData: keepPreviousData,
    retry: false,
    refetchInterval: ({ state }) => holdRefetchInterval(ofRows(state.data?.items)),
  });
  useHoldEnd(ofRows(providers.data?.items), providers.refetch);

  return (work) => {
    const providerId = providerOf(work);
    if (work.state !== 'stopped' || providerId === undefined) {
      return undefined;
    }

    const hold = providers.data?.items.find((item) => item.providerId === providerId)?.startHeld;
    if (hold) {
      const until = hold.until === undefined ? {} : { resetsAt: hold.until };

      return {
        held: true,
        hint:
          hold.cause === 'provider-limit'
            ? limitHint(t, work.stop, until, locale, now)
            : t('create.provider.unavailableNow'),
      };
    }

    const exhausted = exhaustedLimitOf(work.stop, readingOf(limits, providerId), now);

    return exhausted
      ? { held: false, hint: limitHint(t, work.stop, exhausted, locale, now) }
      : undefined;
  };
}

/** What became of an interrupt's commit of the work in progress, by the post actions it answered. */
export type InterruptCommit =
  | { readonly state: 'secured' }
  | { readonly state: 'pending' }
  | {
      readonly state: 'failed';
      readonly code: string;
      /** The post action that failed: a set-aside's or discard's `work-snapshot`, or the `attempt-commit`. */
      readonly action: 'work-snapshot' | 'attempt-commit' | 'commit-execution-state';
    };

/**
 * Whether the interrupt secured attempt A's work (ADR 0036): the interrupt itself can succeed while
 * its `attempt-commit` failed, or has not run yet (no answer for it: still pending). Without work
 * there is nothing to secure unless its commit reported a failure.
 */
export function interruptCommitOf(
  result: Pick<InterruptAgentStepExecutionResult, 'postActions'>,
  work: 'none' | 'commit' | SecureDisposition,
): InterruptCommit {
  // A set-aside or discard secures the files first (`work-snapshot`), then commits SpecFlow's records.
  const failed = result.postActions.find((action) => action.status === 'failed');
  if (failed?.status === 'failed') {
    return { state: 'failed', code: failed.code, action: failed.action };
  }

  const commit = result.postActions.find((action) => action.action === 'attempt-commit');

  return commit === undefined && work !== 'none' ? { state: 'pending' } : { state: 'secured' };
}
