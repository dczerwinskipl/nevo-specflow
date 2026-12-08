import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import { AgentBlocker, Paths } from './AgentBlocker';
import { ownRefusal } from './agentAttempt';
import { agentUnavailableWhy } from './agentBlockerKey';
import type { UnavailableAgent } from './agentOption';

const STRONG = 'font-medium text-content-primary';

/** Why Continue is refused, in one line: the summary the agent's Session shows before the details. */
export function continueRefusedSummary(
  t: TFunction,
  refusal: UnavailableAgent,
  step: string,
): string {
  const own = ownRefusal(refusal);

  return own === 'baseline-changed'
    ? t('workflowExecution.sessionNotice.blocked.changed', {
        count: refusal.count ?? refusal.paths?.length ?? 0,
      })
    : own === 'session-gone'
      ? t('workflowExecution.sessionNotice.blocked.gone')
      : agentUnavailableWhy(refusal, t, step);
}

/**
 * Why Continue is refused, in the Now block and in the agent's Session (workflow-execution.md "After
 * the agent stops"): the files that changed since the agent stopped, its Session gone, or the shared
 * blocker alert for every other reason.
 */
export function ContinueRefused({
  refusal,
  specId,
  step,
  onCheckAgain,
  checking = false,
  compact = false,
}: {
  /** Why Continue is refused: the projection's, or the one a refused Continue answered with. */
  readonly refusal: UnavailableAgent;
  readonly specId: string;
  readonly step: string;
  /** Absent where Check again is offered beside the explanation (the agent's Session). */
  readonly onCheckAgain?: (() => void) | undefined;
  /** Check again is reading the subject again: the button says so and takes no second click. */
  readonly checking?: boolean;
  /**
   * The agent's Session folds this under "Blocker details" below its own one-line summary: no
   * headline repeating it, no second icon; only the files and what resolves it.
   */
  readonly compact?: boolean;
}) {
  const { t } = useTranslation();
  const own = ownRefusal(refusal);

  if (own === 'baseline-changed' && compact) {
    return (
      <div className="text-body-sm text-content-secondary">
        <Paths option={refusal} />
        <p className="mt-1">{t('workflowExecution.agentAttempt.changed.body')}</p>
      </div>
    );
  }

  if (own === 'session-gone' && compact) {
    return (
      <p className="text-body-sm text-content-secondary">
        {t('workflowExecution.agentAttempt.gone.body')}
      </p>
    );
  }

  if (own === 'baseline-changed') {
    return (
      <InlineNote tone="attention" role="alert">
        <span className={STRONG}>
          {t('workflowExecution.agentAttempt.changed.title', {
            count: refusal.count ?? refusal.paths?.length ?? 0,
          })}
        </span>
        <Paths option={refusal} />
        <span className="mt-1 block">{t('workflowExecution.agentAttempt.changed.body')}</span>
        {onCheckAgain ? (
          <div className="mt-2">
            <Button
              size="sm"
              variant="secondary"
              leadingIcon="refresh"
              onClick={onCheckAgain}
              disabled={checking}
              aria-busy={checking}
            >
              {checking
                ? t('workflowExecution.agent.checkingAgain')
                : t('workflowExecution.agent.checkAgain')}
            </Button>
          </div>
        ) : null}
      </InlineNote>
    );
  }

  if (own === 'session-gone') {
    return (
      <InlineNote tone="attention" role="alert">
        <span className={STRONG}>{t('workflowExecution.agentAttempt.gone.title')}</span>{' '}
        {t('workflowExecution.agentAttempt.gone.body')}
      </InlineNote>
    );
  }

  return (
    <AgentBlocker
      option={refusal}
      specId={specId}
      step={step}
      role={undefined}
      checking={checking}
      onCheckAgain={onCheckAgain}
    />
  );
}
