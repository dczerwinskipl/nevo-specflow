import { useTranslation } from 'react-i18next';
import { Icon, Typography, cn } from '@nevo/ui';
import { useAppServices } from '../../../../app/useAppServices';
import { productIcons } from '../../../../shared/product-icons';
import { SessionLink } from '../../../sessions';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { useAgentTitles } from './modelTitles';
import {
  compactAgentLabel,
  reuseSessionDisplayTitle,
  type ExecutionTargetSummary,
} from './executionTarget';

/**
 * Compact, single-line summary of where and with which agent the next step will execute:
 * `<Session target (with link where appropriate)> · <Provider · Model> [· <Work mode>]`.
 */
export function ExecutionTargetLine({
  specId,
  target,
  linkSession = true,
  showWorkMode = false,
  className,
}: {
  readonly specId: string;
  readonly target: ExecutionTargetSummary;
  /** Render an existing Session's name as a link (false when already inside that Session). */
  readonly linkSession?: boolean;
  readonly showWorkMode?: boolean;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { specificationApi } = useAppServices();
  const workspace = useSpecificationWorkspace(specId, specificationApi).data;
  const titles = useAgentTitles(specId);

  if (target.mode === 'manual') {
    const manualKey =
      target.fallbackReason === 'agent-unconfigured'
        ? 'workflowExecution.execution.target.agentNeedsConfigFallback'
        : target.fallbackReason === 'agent-unavailable'
          ? 'workflowExecution.execution.target.agentUnavailableFallback'
          : 'workflowExecution.execution.target.manual';

    return (
      <Typography
        as="span"
        variant="body-sm"
        className={cn('text-content-muted [overflow-wrap:anywhere]', className)}
        data-execution-target=""
      >
        {t(manualKey)}
      </Typography>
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
    ) : (
      <span>{t('workflowExecution.agent.session.option.fresh')}</span>
    );

  const agentLabel = target.launch
    ? compactAgentLabel(target.launch, titles, target.reuseOption?.sessionId)
    : '';
  const workMode = showWorkMode ? target.workModeTitle : undefined;

  if (!sessionNode && !agentLabel && !workMode) {
    return null;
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
