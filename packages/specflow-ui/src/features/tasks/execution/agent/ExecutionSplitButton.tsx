import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator, SplitButton } from '@nevo/ui';
import type { SessionSelection } from '@nevo/specflow-contracts/workflow';
import { useAppServices } from '../../../../app/useAppServices';
import { useSpecificationWorkspace } from '../../../specs/read-model';
import { reuseSelection } from './sessionChoice';
import {
  compactAgentLabel,
  primaryExecutionLabel,
  reuseSessionDisplayTitle,
  type ExecutionTargetSummary,
} from './executionTarget';
import { useAgentTitles } from './modelTitles';

export interface ExecutionSplitButtonProps {
  readonly specId: string;
  readonly target: ExecutionTargetSummary;
  readonly viewedSessionId?: string | undefined;
  readonly hasAgentOption: boolean;
  readonly agentDisabled?: boolean | undefined;
  readonly manualDisabled?: boolean | undefined;
  readonly manualBusy?: boolean | undefined;
  readonly primaryVariant?: 'primary' | 'secondary' | undefined;
  readonly primaryDescribedBy?: string | undefined;
  readonly size?: 'sm' | 'md' | undefined;
  /**
   * Opens the agent's start. `selection`: only a Session the owner chose in the menu; without one the
   * start follows the default, also when it became another one meanwhile.
   */
  readonly onSelectAgent: (selection?: SessionSelection) => void;
  readonly onExecuteManual?: (() => void) | undefined;
  /** Optional explicit action to inspect the unstarted step's definition (replaces chevron navigation). */
  readonly onPreviewStep?: (() => void) | undefined;
}

/**
 * Unified execution control across Session handoff, Next step preview, and NOW:
 * renders one recommended primary action as a `SplitButton` with available execution
 * alternatives in its attached menu, or a plain `Button` when no alternatives apply.
 */
export function ExecutionSplitButton({
  specId,
  target,
  viewedSessionId,
  hasAgentOption,
  agentDisabled = false,
  manualDisabled = false,
  manualBusy = false,
  primaryVariant = 'primary',
  primaryDescribedBy,
  size = 'sm',
  onSelectAgent,
  onExecuteManual,
  onPreviewStep,
}: ExecutionSplitButtonProps) {
  const { t } = useTranslation();
  const { specificationApi } = useAppServices();
  const workspace = useSpecificationWorkspace(specId, specificationApi).data;
  const titles = useAgentTitles(specId);

  const sessionItems = [
    ...(target.canStartFreshAlternative
      ? [
          {
            id: 'fresh',
            label: t('workflowExecution.execution.alternatives.startFresh'),
            description: undefined as string | undefined,
            onSelect: () => onSelectAgent({ kind: 'fresh' }),
            disabled: agentDisabled,
          },
        ]
      : []),
    ...target.alternativeSessions.map((entry) => {
      const sessionTitle = workspace?.sessions.find(
        (session) => session.id === entry.sessionId,
      )?.title;
      const displayTitle = reuseSessionDisplayTitle(t, entry, sessionTitle);
      const isCurrent = viewedSessionId !== undefined && entry.sessionId === viewedSessionId;

      return {
        id: `reuse:${entry.sessionId}`,
        label: isCurrent
          ? t('workflowExecution.execution.alternatives.continueHere')
          : t('workflowExecution.execution.alternatives.continueIn', {
              session: displayTitle,
            }),
        description: isCurrent
          ? displayTitle
          : compactAgentLabel(entry.launch, titles, entry.sessionId) || undefined,
        onSelect: () => onSelectAgent(reuseSelection(entry)),
        disabled: agentDisabled,
      };
    }),
  ];

  const hasManualItem = target.canExecuteManually && onExecuteManual !== undefined;
  const hasConfigureItem = hasAgentOption && target.mode === 'manual';
  const hasExecutionAlternatives = sessionItems.length > 0 || hasManualItem || hasConfigureItem;
  const showPreviewItem = onPreviewStep !== undefined && hasExecutionAlternatives;
  const hasAlternatives = hasExecutionAlternatives || showPreviewItem;

  const menu = hasAlternatives ? (
    <>
      {sessionItems.map((item) => (
        <MenuItem
          key={item.id}
          {...(item.description ? { description: item.description } : {})}
          disabled={item.disabled}
          onSelect={item.onSelect}
        >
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
        <MenuItem disabled={agentDisabled} onSelect={() => onSelectAgent()}>
          {primaryExecutionLabel(t, target.reuseOption ? 'continue-with-agent' : 'run-with-agent')}
        </MenuItem>
      ) : null}
      {showPreviewItem ? (
        <>
          <MenuSeparator />
          <MenuItem onSelect={onPreviewStep}>
            {t('workflowExecution.execution.alternatives.viewStep')}
          </MenuItem>
        </>
      ) : null}
    </>
  ) : undefined;

  const menuDisabled =
    sessionItems.every((item) => item.disabled) &&
    (!hasManualItem || manualDisabled) &&
    (!hasConfigureItem || agentDisabled) &&
    !showPreviewItem;

  if (target.mode === 'manual') {
    if (!onExecuteManual) {
      return null;
    }

    return (
      <SplitButton
        size={size}
        variant={primaryVariant}
        disabled={manualDisabled || !target.canExecutePrimary}
        aria-busy={manualBusy}
        onClick={onExecuteManual}
        menu={menu}
        menuDisabled={menuDisabled}
        menuTriggerLabel={t('workflowExecution.execution.alternatives.trigger')}
      >
        {manualBusy
          ? t('workflowExecution.now.starting')
          : primaryExecutionLabel(t, 'execute-manually')}
      </SplitButton>
    );
  }

  return (
    <SplitButton
      size={size}
      variant={primaryVariant}
      leadingIcon="circle-play"
      disabled={agentDisabled || !target.canExecutePrimary}
      aria-describedby={primaryDescribedBy}
      onClick={() => onSelectAgent()}
      menu={menu}
      menuDisabled={menuDisabled}
      menuTriggerLabel={t('workflowExecution.execution.alternatives.trigger')}
    >
      {primaryExecutionLabel(t, target.primary)}
    </SplitButton>
  );
}
