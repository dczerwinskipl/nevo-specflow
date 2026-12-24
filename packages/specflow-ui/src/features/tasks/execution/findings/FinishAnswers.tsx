import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { InlineNote, Typography } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions';
import type { AnswerSummary } from './answersModel';

/**
 * The person's answers as the finish hands them over: nothing is asked again. The blocking findings
 * without an answer are told apart from the rest, with what becomes of them: the finish is allowed,
 * and they stay open until the review settles them.
 */
export function FinishAnswers({
  summary: { waiting, waitingBlocking, fixed, disputed },
  onOpen,
}: {
  readonly summary: AnswerSummary;
  /** Leads to the findings, the first of the named ones focused. */
  readonly onOpen?: ((ids: readonly string[]) => void) | undefined;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const minor = waiting.length - waitingBlocking;

  return (
    <section
      className="grid min-w-0 justify-items-start gap-2 text-body-sm"
      aria-labelledby={headingId}
      data-finish-answers=""
    >
      <Typography as="h3" variant="label-sm" id={headingId}>
        {t('workflowExecution.findings.answer.finish.heading')}
      </Typography>
      {fixed + disputed > 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.findings.answer.finish.given', { fixed, disputed })}
        </Typography>
      ) : null}
      {waitingBlocking > 0 ? (
        <InlineNote tone="attention">
          {t('workflowExecution.findings.answer.finish.blocking', { number: waitingBlocking })}
        </InlineNote>
      ) : null}
      {minor > 0 || waiting.length === 0 ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {minor > 0
            ? t('workflowExecution.findings.answer.finish.minor', { number: minor })
            : t('workflowExecution.findings.answer.finish.allGiven')}
        </Typography>
      ) : null}
      {onOpen ? (
        <TextAction chevron="navigate" onClick={() => onOpen(waiting.map(({ id }) => id))}>
          {t(
            `workflowExecution.findings.answer.finish.${waiting.length > 0 ? 'toWaiting' : 'toAll'}`,
          )}
        </TextAction>
      ) : null}
    </section>
  );
}
