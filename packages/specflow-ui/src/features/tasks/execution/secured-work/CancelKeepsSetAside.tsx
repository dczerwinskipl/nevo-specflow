import { useTranslation } from 'react-i18next';
import { CheckboxField } from '@nevo/ui';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { useSecuredWork } from './securedWork';

/**
 * In a Task's cancel confirmation (ADR 0037, O1): the Task's stashed (set-aside) work, one line per
 * attempt, and the choice to delete it with the cancel. Unchecked, cancelling keeps it and it blocks
 * the Specification's Close until restored or dropped. Checking captures the listed attempts:
 * `selected` is exactly what the cancel then drops, whatever a later refresh of the list shows.
 * Nothing while the Task has none; one line while the list is read or could not be read, whole or
 * in part.
 */
export function CancelKeepsSetAside({
  specId,
  taskId,
  selected,
  onSelectedChange,
  disabled,
}: {
  readonly specId: string;
  readonly taskId: string;
  /** The attempts captured when the box was checked; undefined while unchecked. */
  readonly selected: readonly SecuredWork[] | undefined;
  readonly onSelectedChange: (selected: readonly SecuredWork[] | undefined) => void;
  readonly disabled: boolean;
}) {
  const { t } = useTranslation();
  const { list } = useSecuredWork({ specId, taskId });
  const unreadable = list.data?.unreadable;
  const items = (list.data?.items ?? []).filter((item) => item.disposition === 'set-aside');
  const shown = selected ?? items;
  if (shown.length === 0) {
    return list.data && !unreadable ? null : (
      <p className="text-body-sm text-content-secondary" role="status">
        {list.data || list.isError
          ? t('workflowExecution.work.cancelKeepsUnreadable')
          : t('workflowExecution.work.cancelKeepsReading')}
      </p>
    );
  }

  return (
    <section
      className="grid gap-2 border-t border-divider pt-4"
      aria-label={t('workflowExecution.work.setAside.heading')}
      data-cancel-keeps-set-aside={shown.length}
    >
      <h3 className="text-body-sm font-medium text-content-primary">
        {t('workflowExecution.work.setAside.heading')}
      </h3>
      <ul className="grid gap-0.5 text-body-sm text-content-secondary">
        {shown.map((item) => (
          <li key={item.attemptId}>
            {t('workflowExecution.work.cancelKeepsItem', {
              step: item.stepTitle,
              attempt: item.attempt,
              count: item.count,
            })}
          </li>
        ))}
      </ul>
      {unreadable ? (
        <p className="text-body-sm text-content-secondary" role="status">
          {t('workflowExecution.work.someUnreadable')}
        </p>
      ) : null}
      <CheckboxField
        checked={selected !== undefined}
        disabled={disabled}
        onCheckedChange={(checked) => onSelectedChange(checked === true ? items : undefined)}
        label={t('workflowExecution.work.cancelDrop.label')}
        description={
          selected === undefined
            ? t('workflowExecution.work.cancelKeeps')
            : t('workflowExecution.work.cancelDrop.description')
        }
      />
    </section>
  );
}
