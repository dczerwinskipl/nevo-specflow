import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TextArea,
  Typography,
} from '@nevo/ui';
import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import type { Finding, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { FindingItem } from './FindingItem';
import { FindingStanding } from './FindingStanding';
import {
  EMPTY_OUTCOME,
  FINDING_OUTCOMES,
  mentionsOf,
  outcomeProblem,
  stepTitleIn,
  type FindingOutcome,
  type FindingOutcomeDraft,
} from './findingsModel';
import { useOpenDetails } from './useOpenDetails';

/**
 * The open findings that hold the chosen result back: the owner says what became of each one, and
 * the finish carries it. Nothing is chosen for them; how many are decided is counted, and a missing
 * answer is named once they submit.
 */
export function FinishFindings({
  ids,
  findings,
  history,
  drafts,
  onChange,
  result,
  showProblems,
}: {
  /** The findings the result waits for, as the Engine names them. */
  readonly ids: readonly string[];
  readonly findings: readonly Finding[];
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
  const decided = ids.filter(
    (id) => outcomeProblem(drafts[id] ?? EMPTY_OUTCOME, FINDING_TEXT_MAX_LENGTH) === undefined,
  ).length;

  return (
    <section className="grid min-w-0 gap-2" aria-labelledby={headingId} data-finish-findings="">
      <div className="grid gap-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <Typography as="h3" variant="label-sm" id={headingId}>
            {t('workflowExecution.findings.finish.heading')}
          </Typography>
          <Typography
            as="p"
            variant="body-sm"
            role="status"
            className="text-content-secondary"
            data-finish-decided=""
          >
            {t('workflowExecution.findings.finish.decided', { count: decided, total: ids.length })}
          </Typography>
        </div>
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.findings.finish.hint', { result })}
        </Typography>
      </div>
      <ul className="m-0 grid min-w-0 list-none p-0">
        {ids.map((id) => {
          const finding = findings.find((candidate) => candidate.id === id);
          const draft = drafts[id] ?? EMPTY_OUTCOME;
          const problem = showProblems ? outcomeProblem(draft, FINDING_TEXT_MAX_LENGTH) : undefined;
          const reasonProblem = problem === 'reason' || problem === 'reason-too-long';
          const change = (next: Partial<FindingOutcomeDraft>) =>
            onChange({ ...drafts, [id]: { ...draft, ...next } });
          const outcome = (
            <div className="grid min-w-0 gap-2 pt-1" data-finish-finding={id}>
              <Field invalid={problem === 'outcome'}>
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
                {problem === 'outcome' ? (
                  <Field.Error>
                    {t('workflowExecution.findings.finish.outcomeRequired')}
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

          return finding ? (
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
          ) : (
            <li key={id} className="grid min-w-0 gap-1 py-3 pl-2">
              <Typography as="p" variant="body-md">
                {id}
              </Typography>
              {outcome}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
