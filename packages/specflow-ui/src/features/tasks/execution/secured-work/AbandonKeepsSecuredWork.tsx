import { useTranslation } from 'react-i18next';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { useSpecificationSecuredWork } from './securedWork';

/**
 * In a Specification's abandon confirmation (ADR 0037, O1): abandoning keeps the agents' secured
 * work of the Specification, each attempt's named with its Task, step, attempt and files, and what
 * that means: set-aside work keeps the Specification from closing until it is restored or dropped;
 * discarded work is deleted for good by the Close. A list item of the dialog's "What happens";
 * nothing while there is none.
 */
export function AbandonKeepsSecuredWork({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const items = useSpecificationSecuredWork(specId).data?.items ?? [];
  if (items.length === 0) {
    return null;
  }

  const label = (item: SecuredWork) =>
    t('workflowExecution.abandon.keptItem', {
      task:
        item.subject.kind === 'task'
          ? item.subject.taskId
          : t('workflowExecution.abandon.specification'),
      step: item.stepTitle,
      attempt: item.attempt,
      count: item.count,
      disposition:
        item.disposition === 'set-aside'
          ? t('workflowExecution.abandon.setAside')
          : t('workflowExecution.abandon.discarded'),
    });

  return (
    <li data-abandon-keeps-secured-work={items.length}>
      {t('workflowExecution.abandon.keepsWork', { count: items.length })}
      <ul className="mt-1 grid gap-0.5 pl-4">
        {items.map((item) => (
          <li key={item.attemptId} className="[overflow-wrap:anywhere]">
            {label(item)}
          </li>
        ))}
      </ul>
      {items.some((item) => item.disposition === 'set-aside') ? (
        <span className="mt-1 block">{t('workflowExecution.abandon.keepsSetAside')}</span>
      ) : null}
      {items.some((item) => item.disposition === 'discard') ? (
        <span className="mt-1 block">{t('workflowExecution.abandon.keepsDiscarded')}</span>
      ) : null}
    </li>
  );
}
