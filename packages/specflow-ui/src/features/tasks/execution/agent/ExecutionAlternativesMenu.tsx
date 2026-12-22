import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator, OverflowMenu } from '@nevo/ui';
import type { SessionSelection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { reuseSelection } from './sessionChoice';
import { reuseSessionDisplayTitle, type ExecutionTargetSummary } from './executionTarget';

export interface ExecutionAlternativesMenuProps {
  readonly specId: string;
  readonly target: ExecutionTargetSummary;
  readonly stepTitle: string;
  readonly viewedSessionId?: string | undefined;
  readonly hasAgentOption: boolean;
  readonly agentDisabled?: boolean | undefined;
  readonly manualDisabled?: boolean | undefined;
  readonly onSelectAgent: (selection?: SessionSelection) => void;
  readonly onExecuteManual?: (() => void) | undefined;
}

/**
 * Compact contextual `⋯` menu beside the next step with available execution alternatives:
 * start in a new Session, continue in the current or an earlier eligible Session, execute
 * manually, and configure execution.
 */
export function ExecutionAlternativesMenu({
  specId,
  target,
  stepTitle,
  viewedSessionId,
  hasAgentOption,
  agentDisabled = false,
  manualDisabled = false,
  onSelectAgent,
  onExecuteManual,
}: ExecutionAlternativesMenuProps) {
  const { t } = useTranslation();
  const { specificationApi } = useAppServices();
  const workspace = useSpecificationWorkspace(specId, specificationApi).data;

  const sessionItems = [
    ...(target.canStartFreshAlternative
      ? [
          {
            id: 'fresh',
            label: t('workflowExecution.execution.alternatives.startFresh'),
            onSelect: () => onSelectAgent({ kind: 'fresh' }),
            disabled: agentDisabled,
          },
        ]
      : []),
    ...target.alternativeSessions.map((entry) => {
      const sessionTitle = workspace?.sessions.find(
        (session) => session.id === entry.sessionId,
      )?.title;
      const isCurrent = viewedSessionId !== undefined && entry.sessionId === viewedSessionId;

      return {
        id: `reuse:${entry.sessionId}`,
        label: isCurrent
          ? t('workflowExecution.execution.alternatives.continueHere')
          : t('workflowExecution.execution.alternatives.continueIn', {
              session: reuseSessionDisplayTitle(t, entry, sessionTitle),
            }),
        onSelect: () => onSelectAgent(reuseSelection(entry)),
        disabled: agentDisabled,
      };
    }),
  ];

  const hasManualItem = target.canExecuteManually && onExecuteManual !== undefined;
  const hasConfigureItem = hasAgentOption && target.mode === 'manual';

  if (sessionItems.length === 0 && !hasManualItem && !hasConfigureItem) {
    return null;
  }

  return (
    <OverflowMenu
      size="sm"
      label={stepTitle}
      triggerLabel={t('workflowExecution.execution.alternatives.trigger')}
      title={t('workflowExecution.execution.alternatives.trigger')}
    >
      {sessionItems.map((item) => (
        <MenuItem key={item.id} disabled={item.disabled} onSelect={item.onSelect}>
          {item.label}
        </MenuItem>
      ))}
      {hasManualItem ? (
        <MenuItem disabled={manualDisabled} onSelect={onExecuteManual}>
          {t('workflowExecution.execution.executeManually')}
        </MenuItem>
      ) : null}
      {(sessionItems.length > 0 || hasManualItem) && hasConfigureItem ? <MenuSeparator /> : null}
      {hasConfigureItem ? (
        <MenuItem disabled={agentDisabled} onSelect={() => onSelectAgent(target.sessionSelection)}>
          {t('workflowExecution.execution.alternatives.configure')}
        </MenuItem>
      ) : null}
    </OverflowMenu>
  );
}
