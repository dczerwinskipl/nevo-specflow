import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import { InlineNote } from '@nevo/ui';
import type { SecuredWorkSummary, SetAsideBlocker } from '@nevo/specflow-contracts/workflow';
import type { BlockerTask } from '../BlockerGroups';
import { MONO } from './PathList';
import { Row, Rows } from './Row';

const COMMAND = <code className={MONO} />;

type Tasks = ReadonlyMap<string, BlockerTask>;

/** Whose work it is: the Task by its title (its key while that is not known), or the Specification. */
const subjectOf = (t: TFunction, { subject }: SecuredWorkSummary, tasks: Tasks) =>
  subject.kind === 'task'
    ? (tasks.get(subject.taskId)?.title ?? subject.taskId)
    : t('workflowExecution.close.uncommitted.thisSpecification');

/**
 * The set-aside work that blocks the Close (ADR 0037), each leading to where it is restored or
 * dropped: its Task, or the Specification's workflow. A set-aside ref no attempt record names has the
 * manual remedy behind it, since nothing else shows it.
 */
export function SetAsideBlockers({
  items,
  tasks,
  onOpenTask,
  onSeeWorkflow,
}: {
  readonly items: readonly SetAsideBlocker[];
  readonly tasks: Tasks;
  readonly onOpenTask: (taskId: string) => void;
  readonly onSeeWorkflow: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 gap-4" data-close-set-aside-work={items.length}>
      <InlineNote
        tone="attention"
        title={t('workflowExecution.close.setAsideTitle', { count: items.length })}
      >
        {t('workflowExecution.close.setAsideDescription')}
      </InlineNote>
      <Rows>
        {items.map((item) => {
          if (item.kind === 'unreadable') {
            return (
              <Row
                key={item.ref}
                name={t('workflowExecution.close.setAsideUnreadable')}
                show={t('workflowExecution.close.whatToDo')}
              >
                <p>{t('workflowExecution.close.setAsideUnreadableWhy')}</p>
                <p>
                  <Trans
                    i18nKey="workflowExecution.close.setAsideUnreadableInspect"
                    values={{ ref: item.ref }}
                    components={{ code: COMMAND }}
                  />
                </p>
                <p>
                  <Trans
                    i18nKey="workflowExecution.close.setAsideUnreadableDelete"
                    values={{ ref: item.ref }}
                    components={{ code: COMMAND }}
                  />
                </p>
              </Row>
            );
          }

          const { subject } = item.work;

          return (
            <Row
              key={item.work.ref}
              name={t('workflowExecution.close.setAsideItem', {
                subject: subjectOf(t, item.work, tasks),
                attempt: item.work.attempt,
              })}
              action={
                subject.kind === 'task'
                  ? {
                      label: t('workflowExecution.close.setAsideOpen'),
                      onSelect: () => onOpenTask(subject.taskId),
                    }
                  : {
                      label: t('workflowExecution.close.setAsideOpenWorkflow'),
                      onSelect: onSeeWorkflow,
                    }
              }
            />
          );
        })}
      </Rows>
    </div>
  );
}

/**
 * The agents' discarded work a successful Close deletes for good (ADR 0037), restore requested
 * included: one row, each attempt behind it. Nothing when there is none.
 */
export function SecuredWorkDeleted({
  items,
  tasks,
}: {
  readonly items: readonly SecuredWorkSummary[];
  readonly tasks: Tasks;
}) {
  const { t } = useTranslation();
  if (items.length === 0) {
    return null;
  }

  return (
    <Row name={t('workflowExecution.close.securedWork')} show={t('workflowExecution.close.show')}>
      <p>{t('workflowExecution.close.securedWorkGone')}</p>
      <ul className="grid list-disc gap-0.5 pl-5 marker:text-content-muted">
        {items.map((item) => (
          <li key={item.ref} className="[overflow-wrap:anywhere]">
            {t('workflowExecution.close.securedWorkItem', {
              subject: subjectOf(t, item, tasks),
              step: item.stepTitle,
              attempt: item.attempt,
              count: item.count,
            })}
          </li>
        ))}
      </ul>
    </Row>
  );
}
