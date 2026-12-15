import type { TFunction } from 'i18next';
import { useQuery } from '@tanstack/react-query';
import type {
  AgentAttemptView,
  AgentInterruptOption,
  AgentInterruptUnavailableReason,
  AgentTurnEnd,
} from '@nevo/specflow-contracts/workflow';
import type { AgentNoteEntry } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../../app/useAppServices';
import { workflowHistoryKey } from './useAttemptCommit';
import {
  formatResetTime,
  selectLimitWindows,
  useProviderLimitsState,
  type LimitsReading,
} from '../../../sessions';

/**
 * The provider limit that stopped an attempt is still exhausted now, by the same limits reading the
 * agent picker shows (`GET /api/session-providers/limits`): a non-stale account window of that
 * provider fully used. `resetsAt`: when the last of those windows resets, when known. A reading the
 * picker does not have (none yet, refused, no window) blocks nothing: only a cause of the past is
 * then known, and Resume agent stays the way on (owner, 2026-12-15 round 4: the primary action
 * follows current availability, not the historical cause).
 */
export function exhaustedLimitOf(
  end: AgentTurnEnd | undefined,
  reading: LimitsReading | undefined,
  now: number,
): { readonly resetsAt?: string } | undefined {
  if (end?.cause !== 'provider-limit' || reading === undefined) {
    return undefined;
  }

  const exhausted = (selectLimitWindows(reading, now)?.shown ?? []).filter(
    (entry) => entry.percentage >= 100 && !entry.stale && entry.window.scope !== 'model',
  );
  if (exhausted.length === 0) {
    return undefined;
  }

  const resets = exhausted.map((entry) => entry.resetsAt);
  const last = resets.every((at): at is string => at !== undefined)
    ? resets.reduce((latest, at) => (Date.parse(at) > Date.parse(latest) ? at : latest))
    : undefined;

  return last ? { resetsAt: last } : {};
}

/**
 * The stopped attempt A a Switch agent… ends (ADR 0036), as the screen that opened the dialog shows
 * it: the dialog names A, its agent and why it stopped, and preselects another agent while A's
 * provider cannot run (round 2 Q14).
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
  /** A's provider cannot run now (its limit is still exhausted): another agent is preselected. */
  readonly providerBlocked?: boolean | undefined;
}

/** Which of Resume agent and Switch agent… is a stopped attempt's one button. */
export type StoppedLead = 'resume' | 'switch' | undefined;

/**
 * The one button of a stopped attempt (owner, 2026-12-15 round 4): Resume agent unless resuming is
 * blocked now (the provider limit is still exhausted, or the resume was refused); then Switch
 * agent… when the interrupt can run. When both are blocked neither leads: the caller shows what
 * removes the blocker, if anything does.
 */
export function stoppedLead(input: {
  readonly resumeBlocked: boolean;
  readonly interrupt: AgentInterruptOption;
}): StoppedLead {
  if (!input.resumeBlocked) {
    return 'resume';
  }

  return input.interrupt.kind === 'available' ? 'switch' : undefined;
}

/** Why Switch agent… cannot run now, short, under its disabled `⋯` item. */
export function interruptUnavailableHint(
  t: TFunction,
  reason: AgentInterruptUnavailableReason,
): string {
  return t(`switchAgent.unavailable.${reason}`);
}

/**
 * The attempt whose change decided a note (its status event's author), when an agent attempt made
 * it: `attemptId` names it. Owner and ad-hoc Session changes have none.
 */
export function decidingAttemptOf(
  entry: AgentNoteEntry,
): { readonly attemptId: string; readonly taskId?: string } | undefined {
  const event = entry.events.find((candidate) => candidate.id === entry.state.statusEventId);
  const author = event?.author;

  return author?.kind === 'attempt'
    ? { attemptId: author.attemptId, ...(author.taskId ? { taskId: author.taskId } : {}) }
    : undefined;
}

/** The notes an attempt resolved (done, decided by it), oldest first, by title. */
export function notesResolvedBy(
  entries: readonly AgentNoteEntry[],
  attemptId: string,
): readonly string[] {
  return entries
    .filter(
      (entry) => entry.state.status === 'done' && decidingAttemptOf(entry)?.attemptId === attemptId,
    )
    .map((entry) => entry.note.title);
}

/** Whether a stopped attempt can be interrupted (Switch agent…) now. */
export const canInterrupt = (view: Pick<AgentAttemptView, 'interrupt'>) =>
  view.interrupt.kind === 'available';

/**
 * The exhausted limit that blocks Resume agent of a stopped attempt now: read only when the attempt
 * stopped at its provider's limit, from the same limits reading the agent picker uses (no new limit
 * system, round 4). `undefined`: resuming is not blocked by a limit.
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
      ? {
          queryKey: [{ specId }],
          read: (signal) => managedSessionsApi.providerLimits({ specId }, signal),
        }
      : undefined,
  );
  const reading = provider !== undefined ? limits.readings?.get(provider) : undefined;

  return exhaustedLimitOf(end, reading, now);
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
  const resetsAt = exhausted.resetsAt ?? end?.limit?.resetsAt;

  return resetsAt
    ? t('switchAgent.limitHintAt', { limit, time: formatResetTime(resetsAt, locale, now) })
    : limit;
}

/**
 * The Specification NOW's stopped rows: for each, the short reason Resume agent is blocked now (its
 * provider's limit is still exhausted), from one limits reading for the page, read only while a row
 * stopped at a provider limit.
 */
export function useResumeBlockedByLimit(
  specId: string,
  works: readonly {
    readonly state: string;
    readonly stop?: AgentTurnEnd | undefined;
    readonly actor: object;
  }[],
  t: TFunction,
  locale: string,
  now: number,
): (work: (typeof works)[number]) => string | undefined {
  const { managedSessionsApi } = useAppServices();
  const limited = works.some(
    (work) => work.state === 'stopped' && work.stop?.cause === 'provider-limit',
  );
  const limits = useProviderLimitsState(
    limited
      ? {
          queryKey: [{ specId }],
          read: (signal) => managedSessionsApi.providerLimits({ specId }, signal),
        }
      : undefined,
  );

  return (work) => {
    const provider = 'provider' in work.actor ? String(work.actor.provider) : undefined;
    if (work.state !== 'stopped' || provider === undefined) {
      return undefined;
    }

    const exhausted = exhaustedLimitOf(work.stop, limits.readings?.get(provider), now);

    return exhausted ? limitHint(t, work.stop, exhausted, locale, now) : undefined;
  };
}

/**
 * Whether the agent attempt that resolved a note ended interrupted by the owner (ADR 0036): its
 * fixes are then unverified work in progress, and Notes marks them so. Read from the workflow
 * history of the attempt's subject, only for a note an agent attempt decided.
 */
export function useResolvedByInterruptedAttempt(
  specId: string,
  entry: AgentNoteEntry | undefined,
): boolean {
  const { workflowExecutionApi } = useAppServices();
  const decider = entry?.state.status === 'done' ? decidingAttemptOf(entry) : undefined;
  const history = useQuery({
    queryKey: workflowHistoryKey(specId, decider?.taskId),
    queryFn: ({ signal }) =>
      workflowExecutionApi.history(
        decider?.taskId === undefined ? { specId } : { specId, taskId: decider.taskId },
        signal,
      ),
    enabled: decider !== undefined,
    retry: false,
  });

  return (
    decider !== undefined &&
    (history.data?.items ?? []).some(
      (item) =>
        item.kind === 'attempt' &&
        item.agent?.attemptId === decider.attemptId &&
        item.agent.ended === 'interrupted',
    )
  );
}
