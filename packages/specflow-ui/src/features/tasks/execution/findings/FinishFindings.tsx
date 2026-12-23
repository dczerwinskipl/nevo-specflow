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
import { FindingStanding, FindingText } from './FindingStanding';
import {
  EMPTY_OUTCOME,
  FINDING_OUTCOMES,
  outcomeProblem,
  type FindingOutcome,
  type FindingOutcomeDraft,
} from './findingsModel';

/**
 * The open findings that hold the chosen result back: the owner says what became of each one, and
 * the finish carries it. Nothing is chosen for them; a missing answer is named once they submit.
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

  return (
    <section className="grid min-w-0 gap-5" aria-labelledby={headingId} data-finish-findings="">
      <div className="grid gap-1">
        <Typography as="h3" variant="label-sm" id={headingId}>
          {t('workflowExecution.findings.finish.heading')}
        </Typography>
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {t('workflowExecution.findings.finish.hint', { result })}
        </Typography>
      </div>
      <ul className="m-0 grid min-w-0 list-none gap-6 p-0">
        {ids.map((id) => {
          const finding = findings.find((candidate) => candidate.id === id);
          const draft = drafts[id] ?? EMPTY_OUTCOME;
          const problem = showProblems ? outcomeProblem(draft, FINDING_TEXT_MAX_LENGTH) : undefined;
          const reasonProblem = problem === 'reason' || problem === 'reason-too-long';
          const change = (next: Partial<FindingOutcomeDraft>) =>
            onChange({ ...drafts, [id]: { ...draft, ...next } });

          return (
            <li key={id} className="grid min-w-0 gap-2" data-finish-finding={id}>
              {finding ? (
                <div className="grid min-w-0 gap-2">
                  <FindingText source={finding.text} size="sm" />
                  <FindingStanding finding={finding} history={history} />
                </div>
              ) : (
                <Typography as="p" variant="body-md">
                  {id}
                </Typography>
              )}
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
            </li>
          );
        })}
      </ul>
    </section>
  );
}
