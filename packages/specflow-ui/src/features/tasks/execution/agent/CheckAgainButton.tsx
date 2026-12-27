import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';

/** Reads again what a dialog of the agent could not read or was refused; the action of its note. */
export function CheckAgainButton({
  checking,
  onCheckAgain,
}: {
  readonly checking: boolean;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon="refresh"
      className="mt-1"
      onClick={onCheckAgain}
      disabled={checking}
      aria-busy={checking}
    >
      {checking
        ? t('workflowExecution.agent.checkingAgain')
        : t('workflowExecution.agent.checkAgain')}
    </Button>
  );
}
