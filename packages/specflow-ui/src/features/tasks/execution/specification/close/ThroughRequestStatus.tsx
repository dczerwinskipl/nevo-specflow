import { useTranslation } from 'react-i18next';
import { StatusFact } from '../../../../../shared/dialog-status';
import { useNextAction } from '../../../../git';

/** The Close is planned, and its archive gets into `branch` through a pull request of its own. */
export function ThroughRequestStatus({
  specId,
  branch,
  merged,
}: {
  readonly specId: string;
  readonly branch: string;
  /** The pull request that brought the branch there, as the host said last. */
  readonly merged: string | undefined;
}) {
  const { t } = useTranslation();
  // Without a host that it can ask, SpecFlow only pushes.
  const { provider } = useNextAction(specId);

  return (
    <StatusFact
      tone="success"
      title={
        merged === undefined
          ? t('workflowExecution.close.throughRequest.integrated', { branch })
          : t('workflowExecution.close.throughRequest.merged', { reference: merged })
      }
      detail={t(`workflowExecution.close.throughRequest.${provider ? 'archive' : 'byHand'}`, {
        branch,
      })}
    />
  );
}
