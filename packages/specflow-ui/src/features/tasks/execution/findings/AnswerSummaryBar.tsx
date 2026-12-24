import { useTranslation } from 'react-i18next';
import { SegmentedControl, Typography } from '@nevo/ui';
import type { AnswerSummary } from './answersModel';

export type AnswerFilter = 'needed' | 'all';

/** What still needs the person in their step and what they passed on, with the filter of the list. */
export function AnswerSummaryBar({
  summary: { waiting, waitingBlocking, fixed, disputed },
  filter,
  onFilterChange,
}: {
  readonly summary: AnswerSummary;
  readonly filter: AnswerFilter;
  readonly onFilterChange: (filter: AnswerFilter) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 justify-items-start gap-2" data-answer-summary="">
      <Typography
        as="p"
        variant="body-sm"
        role="status"
        className="flex flex-wrap gap-x-4 gap-y-1 text-content-secondary"
      >
        <span className={waiting.length > 0 ? 'font-medium text-content-primary' : undefined}>
          {t('workflowExecution.findings.answer.summary.waiting', { number: waiting.length })}
          {waitingBlocking > 0
            ? ` (${t('workflowExecution.findings.answer.summary.blocking', { number: waitingBlocking })})`
            : ''}
        </span>
        <span>
          {t('workflowExecution.findings.answer.summary.answered', { number: fixed + disputed })}
        </span>
      </Typography>
      <SegmentedControl
        aria-label={t('workflowExecution.findings.answer.summary.filter')}
        layout="fit"
        value={filter}
        onValueChange={(value) => onFilterChange(value as AnswerFilter)}
      >
        {(['needed', 'all'] as const).map((value) => (
          <SegmentedControl.Item key={value} value={value}>
            {t(`workflowExecution.findings.answer.summary.${value}`)}
          </SegmentedControl.Item>
        ))}
      </SegmentedControl>
    </div>
  );
}
