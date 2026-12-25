import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';

/**
 * The Runtime refused the start because the agent is not available now. Why (a limit) is said by
 * the agent's card, to whoever may see it.
 */
export function AgentUnavailableNotice() {
  const { t } = useTranslation();

  return (
    <Alert tone="attention" role="alert" title={t('sessionStart.form.agentUnavailableTitle')}>
      {t('sessionStart.form.agentUnavailableBody')}
    </Alert>
  );
}
