import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@nevo/ui';

/** The wait for a preview, said only when it is noticeable. */
export function AgentHtmlLoading() {
  const { t } = useTranslation();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 300);

    return () => clearTimeout(timer);
  }, []);

  return slow ? (
    <span className="flex items-center gap-2 text-body-sm text-content-muted">
      <Spinner size="sm" />
      {t('agentHtml.loading')}
    </span>
  ) : null;
}
