import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Field,
  InlineNote,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TextArea,
  Typography,
} from '@nevo/ui';
import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { FindingItem } from './FindingItem';
import { FindingStanding } from './FindingStanding';
import {
  FINDING_OUTCOMES,
  findingVersionOf,
  mentionsOf,
  stepTitleIn,
  type FindingAnswer,
  type FindingOutcome,
  type FindingOutcomeDraft,
} from './findingsModel';
import { useOpenDetails } from './useOpenDetails';

/**
 * The open findings that hold the chosen result back: the owner says what became of each one, and
 * the finish carries it. Nothing is chosen for them, and a missing answer is named once they submit.
 * The dialog's footer counts how many are decided. A finding whose data is not there gets no outcome,
 * only its id and one way for the whole list to read them again.
 */
export function FinishFindings({
  answers,
  reading,
  onRead,
  history,
  drafts,
  onChange,
  result,
  showProblems,
}: {
  /** The findings the result waits for, as the Engine names them. */
  readonly answers: readonly FindingAnswer[];
  /** The findings are being read again. */
  readonly reading: boolean;
  readonly onRead: () => void;
  readonly history: WorkflowHistory | undefined;
  readonly drafts: Readonly<Record<string, FindingOutcomeDraft>>;
  readonly onChange: (drafts: Readonly<Record<string, FindingOutcomeDraft>>) => void;
  /** The chosen result's title. */
  readonly result: string;
  readonly showProblems: boolean;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const details = useOpenDetails();

  return (
    <section className="grid min-w-0 gap-2" aria-labelledby={headingId} data-finish-findings="">
      <div className="grid gap-1">
        <Typography as="h3" variant="label-sm" id={headingId}>
          {t('workflowExecution.findings.finish.heading')}
        </Typography>
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.findings.finish.hint', { result })}
        </Typography>
      </div>
      {answers.some(({ problem }) => problem === 'unread') ? (
        <div className="grid justify-items-start gap-2" data-finish-unread="">
          <InlineNote tone="attention" role="status">
            {t(`workflowExecution.findings.finish.unread.${reading ? 'loading' : 'failed'}`)}
          </InlineNote>
          {/* Kept while it reads, so the focus stays on it. */}
          <Button
            variant="secondary"
            size="sm"
            className="ml-6"
            aria-disabled={reading || undefined}
            onClick={reading ? undefined : onRead}
          >
            {t('common.retry')}
          </Button>
        </div>
      ) : null}
      <ul className="m-0 grid min-w-0 list-none p-0">
        {answers.map(({ id, finding, draft, problem: found }) => {
          if (!finding) {
            return (
              <li
                key={id}
                className="grid min-w-0 gap-1 border-t border-divider py-3 pl-2 first:border-t-0"
              >
                <Typography as="p" variant="body-md">
                  {id}
                </Typography>
                <Typography as="p" variant="body-sm" className="text-content-secondary">
                  {t(
                    `workflowExecution.findings.finish.unread.${reading ? 'textLoading' : 'text'}`,
                  )}
                </Typography>
              </li>
            );
          }

          // An answer that no longer fits its finding is told at once, a missing one on submit.
          const problem = showProblems || found === 'changed' ? found : undefined;
          const choiceProblem = problem === 'outcome' || problem === 'changed';
          const reasonProblem = problem === 'reason' || problem === 'reason-too-long';
          const change = (next: Partial<FindingOutcomeDraft>) =>
            onChange({ ...drafts, [id]: { ...draft, ...next, about: findingVersionOf(finding) } });
          const outcome = (
            <div className="grid min-w-0 gap-2 pt-1" data-finish-finding={id}>
              <Field invalid={choiceProblem}>
                <Select
                  value={draft.outcome ?? ''}
                  onValueChange={(outcome) => change({ outcome: outcome as FindingOutcome })}
                >
                  <SelectTrigger
                    aria-label={t('workflowExecution.findings.finish.outcome', { id })}
                    aria-required
                  >
                    <SelectValue placeholder={t('workflowExecution.findings.finish.choose')} />
                  </SelectTrigger>
                  <SelectContent>
                    {FINDING_OUTCOMES.map((outcome) => (
                      <SelectItem key={outcome} value={outcome}>
                        {t(`workflowExecution.findings.finish.${outcome}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {choiceProblem ? (
                  <Field.Error>
                    {t(
                      `workflowExecution.findings.finish.${problem === 'changed' ? 'changed' : 'outcomeRequired'}`,
                    )}
                  </Field.Error>
                ) : null}
              </Field>
              {draft.outcome === 'rejected' || draft.outcome === 'risk-accepted' ? (
                <Field invalid={reasonProblem}>
                  <Field.Label>{t('workflowExecution.findings.decision.reason')}</Field.Label>
                  <TextArea
                    rows={2}
                    value={draft.reason}
                    aria-required
                    onChange={(event) => change({ reason: event.target.value })}
                  />
                  {reasonProblem ? (
                    <Field.Error>
                      {problem === 'reason'
                        ? t('workflowExecution.findings.decision.reasonRequired')
                        : t('workflowExecution.findings.decision.reasonTooLong', {
                            max: FINDING_TEXT_MAX_LENGTH,
                            current: draft.reason.trim().length,
                          })}
                    </Field.Error>
                  ) : null}
                </Field>
              ) : null}
            </div>
          );

          return (
            <FindingItem
              key={id}
              id={id}
              text={finding.text}
              place={finding.place}
              stepTitle={stepTitleIn(history, finding.step)}
              size="sm"
              state={<FindingStanding finding={finding} history={history} />}
              details={<FindingStanding finding={finding} full history={history} />}
              mentions={mentionsOf(finding)}
              history={history}
              open={details.isOpen(id)}
              onToggle={() => details.toggle(id)}
            >
              {outcome}
            </FindingItem>
          );
        })}
      </ul>
    </section>
  );
}
