import { useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import { AgentBlocker, Paths } from './AgentBlocker';
import { ownRefusal } from './agentAttempt';
import type { UnavailableAgent } from './agentOption';

const STRONG = 'font-medium text-content-primary';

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
}: {
  /** Why Continue is refused: the projection's, or the one a refused Continue answered with. */
  readonly refusal: UnavailableAgent;
  readonly specId: string;
  readonly step: string;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();
  const own = ownRefusal(refusal);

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
        <div className="mt-2">
          <Button size="sm" variant="secondary" leadingIcon="refresh" onClick={onCheckAgain}>
            {t('workflowExecution.agent.checkAgain')}
          </Button>
        </div>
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
      checking={false}
      onCheckAgain={onCheckAgain}
    />
  );
}
