import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, InlineNote } from '@nevo/ui';
import type { AgentRecommendation } from '@nevo/specflow-contracts/workflow';
import { formatResetTime } from '../../../sessions';

/** The default of the start changed while the dialog was open. */
export interface ChangedDefault {
  /** The labels of the default before and now, when they differ to the eye. */
  readonly before?: string | undefined;
  readonly now?: string | undefined;
  /** A start that accepted the earlier default was refused; nothing was started. */
  readonly refused: boolean;
}

/** The earliest time one of the providers passed over can be used again, when all are known. */
function earliestReset(excluded: AgentRecommendation['excluded']): string | undefined {
  const times = excluded.flatMap(({ until }) => (until === undefined ? [] : [until]));

  return times.length === 0
    ? undefined
    : times.reduce((first, time) => (Date.parse(time) < Date.parse(first) ? time : first));
}

/**
 * What the choice under it cannot show, and only that: the usual start has no text here. One
 * message for the dialog, above the choice.
 */
export function StartNote({
  changed,
  none,
  othersCanStart,
  spentLimit,
  contextLost,
  now,
  checking,
  onCheckAgain,
}: {
  readonly changed: ChangedDefault | undefined;
  /** No agent is selected by default, and the owner chose none yet. */
  readonly none: AgentRecommendation | undefined;
  /** With `none`: another agent than the ones its message speaks of can still be chosen. */
  readonly othersCanStart: boolean;
  /** The selected agent has used its limit; `until` when the choice does not show it. */
  readonly spentLimit: { readonly until?: string | undefined } | undefined;
  /** The selected new Session is the default instead of one with context. */
  readonly contextLost: boolean;
  /** The time the reset times are worded at. */
  readonly now: number;
  readonly checking: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { t, i18n } = useTranslation();
  const time = (at: string) => formatResetTime(at, i18n.language, now);
  const reset = none?.cause === 'limits-used-up' ? earliestReset(none.excluded) : undefined;
  // One the provider itself stopped, or that is not ready, is no choice; a used-up limit alone is.
  const choice = none?.excluded.some(({ reason }) => reason === 'limit-used-up');
  // Nobody the role prefers can start, but another enabled agent can.
  const othersOnly =
    othersCanStart &&
    (none?.cause === 'none-available' || (none?.cause === 'limits-used-up' && !choice));
  const preferredSpent = othersCanStart && none?.cause === 'limits-used-up' && choice;
  const lines: string[] = [];

  if (changed) {
    lines.push(
      changed.before && changed.now && changed.before !== changed.now
        ? t('workflowExecution.agent.recommendation.changedFrom', {
            before: changed.before,
            now: changed.now,
          })
        : t('workflowExecution.agent.recommendation.changed'),
    );
  }

  if (othersOnly) {
    lines.push(t('workflowExecution.agent.recommendation.nonePreferred'));
  } else if (preferredSpent) {
    lines.push(t('workflowExecution.agent.recommendation.preferredUsedUp'));
  } else if (none?.cause === 'none-suitable') {
    lines.push(
      othersCanStart
        ? t(
            // One at its limit can still be started by hand, so it is not unavailable.
            choice
              ? 'workflowExecution.agent.recommendation.noneSuitableWithinLimit'
              : 'workflowExecution.agent.recommendation.noneSuitableOthers',
          )
        : t('workflowExecution.agent.recommendation.noneSuitable'),
    );
  } else if (none?.cause === 'limits-used-up') {
    lines.push(
      reset
        ? t(
            choice
              ? 'workflowExecution.agent.recommendation.limitsUsedUpUntil'
              : 'workflowExecution.agent.recommendation.limitsStoppedUntil',
            { time: time(reset) },
          )
        : t(
            choice
              ? 'workflowExecution.agent.recommendation.limitsUsedUp'
              : 'workflowExecution.agent.recommendation.limitsStopped',
          ),
    );
  }

  if (spentLimit) {
    lines.push(
      spentLimit.until
        ? t('workflowExecution.agent.recommendation.spentUntil', { time: time(spentLimit.until) })
        : t('workflowExecution.agent.recommendation.spent'),
    );
  }

  if (contextLost) {
    lines.push(t('workflowExecution.agent.recommendation.contextLost'));
  }

  const body: ReactNode = lines.map((line) => (
    <span key={line} className="block">
      {line}
    </span>
  ));

  if (none?.cause === 'none-available' && !othersOnly) {
    return (
      <Alert
        role="alert"
        tone="attention"
        title={t('workflowExecution.agent.recommendation.noneAvailable')}
      >
        <div className="grid gap-2">
          {lines.length > 0 ? <div>{body}</div> : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              size="sm"
              variant="secondary"
              leadingIcon="refresh"
              onClick={onCheckAgain}
              disabled={checking}
            >
              {t('workflowExecution.agent.checkAgain')}
            </Button>
          </div>
        </div>
      </Alert>
    );
  }

  if (changed?.refused) {
    return (
      <Alert
        role="alert"
        tone="attention"
        title={t('workflowExecution.agent.session.refusedTitle')}
      >
        {body}
        {t('workflowExecution.agent.recommendation.startAgain')}
      </Alert>
    );
  }

  return lines.length > 0 ? (
    <InlineNote
      tone={changed || none || spentLimit ? 'attention' : 'info'}
      role="status"
      data-start-note=""
    >
      {body}
    </InlineNote>
  ) : null;
}
