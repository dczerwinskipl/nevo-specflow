import { Trans, useTranslation } from 'react-i18next';
import { Collapsible, InlineNote } from '@nevo/ui';
import type { SecuredWorkSummary, SetAsideBlocker } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../../shared/actions';
import { Fact } from './Fact';

const COMMAND = <code className="font-mono text-body-sm" />;

/**
 * The set-aside work that blocks the Close (ADR 0037), each leading to where it is restored or
 * dropped: its Task, or the Specification's workflow. A set-aside ref no attempt record names is
 * listed by its ref with the manual remedy, since nothing else shows it.
 */
export function SetAsideBlockers({
  items,
  onOpenTask,
  onSeeWorkflow,
}: {
  readonly items: readonly SetAsideBlocker[];
  readonly onOpenTask: (taskId: string) => void;
  readonly onSeeWorkflow: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Fact
      tone="attention"
      title={t('workflowExecution.close.setAsideTitle', { count: items.length })}
      detail={t('workflowExecution.close.setAsideDescription')}
    >
      <div className="grid gap-2" data-close-set-aside-work={items.length}>
        <ul className="grid gap-1 text-body-sm">
          {items.map((item) =>
            item.kind === 'unreadable' ? (
              <li key={item.ref} className="grid gap-0.5">
                <span>{t('workflowExecution.close.setAsideUnreadable')}</span>
                <Collapsible density="inline">
                  <Collapsible.Trigger>
                    {t('workflowExecution.close.setAsideUnreadableHow')}
                  </Collapsible.Trigger>
                  <Collapsible.Content>
                    <span className="grid gap-1 [overflow-wrap:anywhere]">
                      <span>
                        <Trans
                          i18nKey="workflowExecution.close.setAsideUnreadableInspect"
                          values={{ ref: item.ref }}
                          components={{ code: COMMAND }}
                        />
                      </span>
                      <span>
                        <Trans
                          i18nKey="workflowExecution.close.setAsideUnreadableDelete"
                          values={{ ref: item.ref }}
                          components={{ code: COMMAND }}
                        />
                      </span>
                    </span>
                  </Collapsible.Content>
                </Collapsible>
              </li>
            ) : (
              <li key={item.work.ref} className="flex flex-wrap items-baseline gap-x-2">
                <span>
                  {t('workflowExecution.close.securedWorkItem', {
                    subject:
                      item.work.subject.kind === 'task'
                        ? item.work.subject.taskId
                        : t('workflowExecution.close.securedWorkSpecification'),
                    step: item.work.stepTitle,
                    attempt: item.work.attempt,
                    count: item.work.count,
                  })}
                </span>
                {item.work.subject.kind === 'task' ? (
                  <TextAction
                    onClick={() => {
                      if (item.work.subject.kind === 'task') {
                        onOpenTask(item.work.subject.taskId);
                      }
                    }}
                  >
                    {t('workflowExecution.close.setAsideOpen')}
                  </TextAction>
                ) : (
                  <TextAction onClick={onSeeWorkflow}>
                    {t('workflowExecution.close.setAsideOpenWorkflow')}
                  </TextAction>
                )}
              </li>
            ),
          )}
        </ul>
      </div>
    </Fact>
  );
}

const DISCARDED_SHOWN = 3;

/**
 * The agents' discarded work a successful Close deletes for good (ADR 0037), restore requested
 * included: one line, the first few named, the rest counted. Nothing when there is none.
 */
export function SecuredWorkDeleted({ items }: { readonly items: readonly SecuredWorkSummary[] }) {
  const { t } = useTranslation();
  if (items.length === 0) {
    return null;
  }

  const named = items.slice(0, DISCARDED_SHOWN).map((item) =>
    t('workflowExecution.close.securedWorkItem', {
      subject:
        item.subject.kind === 'task'
          ? item.subject.taskId
          : t('workflowExecution.close.securedWorkSpecification'),
      step: item.stepTitle,
      attempt: item.attempt,
      count: item.count,
    }),
  );
  const more = items.length - named.length;

  return (
    <InlineNote tone="attention" icon="trash" data-close-secured-work={items.length}>
      {t('workflowExecution.close.securedWork', {
        count: items.length,
        list: [
          ...named,
          ...(more > 0 ? [t('workflowExecution.work.more', { count: more })] : []),
        ].join(', '),
      })}
    </InlineNote>
  );
}
