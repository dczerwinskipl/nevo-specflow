import { useTranslation } from 'react-i18next';
import { Icon, Typography, cn } from '@nevo/ui';
import { useAppServices } from '../../../../app/useAppServices';
import { productIcons } from '../../../../shared/product-icons';
import { GitOperationLine } from '../../../git';
import { SessionLink } from '../../../sessions';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { agentUnavailableWhy } from './agentBlockerKey';
import { useAgentTitles } from './modelTitles';
import {
  compactAgentLabel,
  reuseSessionDisplayTitle,
  type ExecutionTargetSummary,
} from './executionTarget';

/**
 * Compact summary of where and with which agent (or why manually) the next step will execute, or the
 * Git operation it waits for.
 */
export function ExecutionTargetLine({
  specId,
  target,
  linkSession = true,
  showWorkMode = false,
  showAgent = true,
  layout = 'inline',
  className,
}: {
  readonly specId: string;
  readonly target: ExecutionTargetSummary;
  /** Render an existing Session's name as a link (false when already inside that Session). */
  readonly linkSession?: boolean;
  readonly showWorkMode?: boolean;
  /**
   * Name the agent. The Task list does not: its rows know no readiness and no usage limits, so the
   * start may propose another agent. A new Session alone says nothing there, so it is left out too.
   */
  readonly showAgent?: boolean;
  readonly layout?: 'inline' | 'stacked';
  readonly className?: string;
}) {
  const { t, i18n } = useTranslation();
  const { specificationApi } = useAppServices();
  const workspace = useSpecificationWorkspace(specId, specificationApi).data;
  const titles = useAgentTitles(specId);

  // The commit is the problem, never the agent of this step.
  if (target.commitWait) {
    const { failed, step } = target.commitWait;

    return (
      <span
        className={cn('grid min-w-0 gap-0.5 text-body-sm [overflow-wrap:anywhere]', className)}
        data-execution-target=""
      >
        <span
          className={cn(
            'inline-flex min-w-0 items-center gap-1.5',
            failed ? 'text-status-attention' : 'text-content-muted',
          )}
        >
          <Icon
            name={failed ? 'triangle-alert' : 'circle-alert'}
            size="sm"
            aria-hidden="true"
            className="shrink-0"
          />
          <span>{t('workflowExecution.execution.target.stepBlocked')}</span>
        </span>
        {step ? (
          <Typography as="span" variant="body-sm" className="text-content-muted">
            {t('workflowExecution.execution.target.waitsForCommit', { step })}
          </Typography>
        ) : null}
      </span>
    );
  }

  if (target.gitOperation) {
    return (
      <GitOperationLine specId={specId} operation={target.gitOperation} className={className} />
    );
  }

  if (target.mode === 'manual') {
    if (target.fallbackReason === undefined) {
      return (
        <span
          className={cn(
            'inline-flex min-w-0 items-center gap-1.5 text-body-sm text-content-muted [overflow-wrap:anywhere]',
            className,
          )}
          data-execution-target=""
        >
          <Icon
            name={productIcons.ownerWorking}
            size="sm"
            aria-hidden="true"
            className="shrink-0"
          />
          <span>{t('workflowExecution.execution.target.manual')}</span>
        </span>
      );
    }

    const reasonDetail =
      target.fallbackDetail ??
      (target.unavailableAgent
        ? agentUnavailableWhy(target.unavailableAgent, t, target.stepTitle ?? '', i18n.language)
        : undefined);

    return (
      <span
        className={cn('grid min-w-0 gap-0.5 text-body-sm [overflow-wrap:anywhere]', className)}
        data-execution-target=""
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 text-status-attention">
          <Icon name="triangle-alert" size="sm" aria-hidden="true" className="shrink-0" />
          <span>{t('workflowExecution.execution.target.agentUnavailable')}</span>
        </span>
        {reasonDetail ? (
          <Typography as="span" variant="body-sm" className="text-content-muted">
            {reasonDetail}
          </Typography>
        ) : null}
      </span>
    );
  }

  if (target.mode === 'agent' && !target.canExecutePrimary && target.unavailableAgent) {
    const blockedDetail =
      target.fallbackDetail ??
      agentUnavailableWhy(target.unavailableAgent, t, target.stepTitle ?? '', i18n.language);

    return (
      <span
        className={cn('grid min-w-0 gap-0.5 text-body-sm [overflow-wrap:anywhere]', className)}
        data-execution-target=""
      >
        <span className="inline-flex min-w-0 items-center gap-1.5 text-status-attention">
          <Icon name="triangle-alert" size="sm" aria-hidden="true" className="shrink-0" />
          <span>{t('workflowExecution.execution.target.agentUnavailable')}</span>
        </span>
        {blockedDetail ? (
          <Typography as="span" variant="body-sm" className="text-content-muted">
            {blockedDetail}
          </Typography>
        ) : null}
      </span>
    );
  }

  const sessionTitle = target.reuseOption
    ? workspace?.sessions.find((session) => session.id === target.reuseOption!.sessionId)?.title
    : undefined;
  const reuseLabel = target.reuseOption
    ? reuseSessionDisplayTitle(t, target.reuseOption, sessionTitle)
    : undefined;

  const sessionNode =
    target.sessionKind === undefined ? null : target.sessionKind === 'current-session' ? (
      <span>{t('workflowExecution.execution.target.currentSession')}</span>
    ) : target.sessionKind === 'existing-session' && target.reuseOption && reuseLabel ? (
      linkSession ? (
        <SessionLink sessionId={target.reuseOption.sessionId} title={reuseLabel} />
      ) : (
        <span>{reuseLabel}</span>
      )
    ) : !showAgent && !target.agentNeedsConfiguration ? null : (
      <span>{t('workflowExecution.agent.session.option.fresh')}</span>
    );

  const agentLabel = target.launch
    ? !showAgent
      ? ''
      : compactAgentLabel(target.launch, titles, target.reuseOption?.sessionId)
    : target.agentNeedsConfiguration
      ? t('workflowExecution.execution.target.agentToChoose')
      : '';
  const workMode = showWorkMode ? target.workModeTitle : undefined;

  if (!sessionNode && !agentLabel && !workMode) {
    return null;
  }

  if (layout === 'stacked') {
    const agentDetails = [agentLabel, workMode].filter(Boolean).join(' · ');

    return (
      <span
        className={cn(
          'grid min-w-0 gap-0.5 text-body-sm text-content-muted [overflow-wrap:anywhere]',
          className,
        )}
        data-execution-target=""
      >
        {sessionNode ? (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Icon
              name={productIcons.session.item}
              size="sm"
              aria-hidden="true"
              className="shrink-0"
            />
            {sessionNode}
          </span>
        ) : null}
        {agentDetails ? <span>{agentDetails}</span> : null}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-body-sm text-content-muted [overflow-wrap:anywhere]',
        className,
      )}
      data-execution-target=""
    >
      {sessionNode ? (
        <>
          <Icon
            name={productIcons.session.item}
            size="sm"
            aria-hidden="true"
            className="shrink-0"
          />
          {sessionNode}
        </>
      ) : null}
      {agentLabel ? (
        <>
          {sessionNode ? <span aria-hidden="true">·</span> : null}
          <span>{agentLabel}</span>
        </>
      ) : null}
      {workMode ? (
        <>
          {sessionNode || agentLabel ? <span aria-hidden="true">·</span> : null}
          <span>{workMode}</span>
        </>
      ) : null}
    </span>
  );
}
