import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import { primaryExecutionLabel } from '../../execution/agent/executionTarget';
import type { NextStepOffer, NextStepStart } from './nextStep';

/**
 * The one recommended primary action for the next step (Run with agent, Continue with agent,
 * or Execute manually), shared between the Session's outcome notice and the next step's preview.
 * Alternative execution strategies live in the compact contextual menu beside the next step.
 */
export function NextStepStartButtons({
  offer,
  onRun,
  onExecuteManual,
  manualBusy = false,
}: {
  readonly offer: NextStepOffer;
  readonly onRun: (next: NextStepStart) => void;
  readonly onExecuteManual?: (() => void) | undefined;
  readonly manualBusy?: boolean;
}) {
  const { t } = useTranslation();
  const { target } = offer;

  if (target.mode === 'manual') {
    if (!onExecuteManual) {
      return null;
    }

    return (
      <Button
        size="sm"
        variant="primary"
        disabled={manualBusy || !target.canExecutePrimary}
        aria-busy={manualBusy}
        onClick={onExecuteManual}
      >
        {manualBusy
          ? t('workflowExecution.now.starting')
          : primaryExecutionLabel(t, 'execute-manually')}
      </Button>
    );
  }

  return (
    <Button
      size="sm"
      variant="primary"
      leadingIcon="circle-play"
      disabled={!target.canExecutePrimary}
      onClick={() =>
        onRun({
          ...offer.start,
          ...(target.sessionSelection ? { session: target.sessionSelection } : {}),
        })
      }
    >
      {primaryExecutionLabel(t, target.primary)}
    </Button>
  );
}
