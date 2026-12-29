import { useTranslation } from 'react-i18next';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { useSpecificationSecuredWork } from './securedWork';

/**
 * In a Specification's abandon confirmation (ADR 0037, O1): one item of the dialog's "What happens"
 * naming the agents' stashed and discarded work that abandoning keeps, by Task and files, with one
 * line on what it means for the Close; nothing while there is none. A list that is still read, or
 * could not be read (whole or in part), says so: the owner may confirm meanwhile, and what there is
 * stays kept.
 */
export function AbandonKeepsSecuredWork({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const list = useSpecificationSecuredWork(specId);
  const items = list.data?.items ?? [];
  const unreadable = list.data?.unreadable;
  if (items.length === 0) {
    return list.data && !unreadable ? null : (
      <li>
        <span role="status">
          {list.data || list.isError
            ? t('workflowExecution.abandon.keptUnreadable')
            : t('workflowExecution.abandon.keptReading')}
        </span>
      </li>
    );
  }

  const label = (item: SecuredWork) =>
    t(
      item.disposition === 'set-aside'
        ? 'workflowExecution.abandon.keptSetAside'
        : 'workflowExecution.abandon.keptDiscarded',
      {
        task:
          item.subject.kind === 'task'
            ? item.subject.taskId
            : t('workflowExecution.abandon.specification'),
        count: item.count,
      },
    );
  const setAside = items.some((item) => item.disposition === 'set-aside');
  const discarded = items.some((item) => item.disposition === 'discard');

  return (
    <li data-abandon-keeps-secured-work={items.length} className="[overflow-wrap:anywhere]">
      {t('workflowExecution.abandon.kept', { list: items.map(label).join(', ') })}
      <span className="block text-content-secondary">
        {setAside && discarded
          ? t('workflowExecution.abandon.keptBoth')
          : setAside
            ? t('workflowExecution.abandon.keptSetAsideBlocks')
            : t('workflowExecution.abandon.keptDiscardedDeleted')}
      </span>
      {unreadable ? (
        <span className="block" role="status">
          {t('workflowExecution.work.someUnreadable')}
        </span>
      ) : null}
    </li>
  );
}
