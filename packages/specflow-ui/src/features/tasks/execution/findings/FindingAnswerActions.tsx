import { useTranslation } from 'react-i18next';
import { InlineNote, Menu, MenuContent, MenuItem, MenuTrigger } from '@nevo/ui';
import type { AnswerFindingRequest, FindingAnswer } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';
import type { AnswerProblem } from './answersModel';

export type AnswerKind = FindingAnswer['kind'];
export type AnswerInput = AnswerFindingRequest['answer'];

/** An answer that was not saved, with what the texts about it need. */
export interface RefusedAnswer {
  readonly problem: AnswerProblem;
  readonly error: unknown;
  /** The title of the step it was meant for. */
  readonly step: string;
}

/** Why an answer was not saved, in one sentence; `ended` and `elsewhere` say what changed. */
export function useAnswerProblemText() {
  const { t } = useTranslation();

  return ({ problem, error, step }: RefusedAnswer): string => {
    const said = t(`workflowExecution.findings.answer.problem.${problem}`, { step });

    return problem === 'failed'
      ? `${said} ${t(workflowRefusalKey(workflowRefusalOf(error)), { tasks: '' })}`
      : said;
  };
}

/** What may be said now: everything while there is no answer of the viewer, else its changes. */
export function AnswerItems({
  own,
  removable = false,
  disabled = false,
  onSave,
  onEdit,
}: {
  readonly own?: FindingAnswer | undefined;
  /** Saved in this attempt: an answer of an ended one stays. */
  readonly removable?: boolean;
  readonly disabled?: boolean;
  readonly onSave?: (answer: AnswerInput) => void;
  readonly onEdit?: (kind: AnswerKind) => void;
}) {
  const { t } = useTranslation();
  const fix = (
    <MenuItem disabled={disabled} onSelect={() => onSave?.({ kind: 'addressed' })}>
      {t('workflowExecution.findings.answer.markFixed')}
    </MenuItem>
  );
  const dispute = (
    <MenuItem disabled={disabled} onSelect={() => onEdit?.('disputed')}>
      {t('workflowExecution.findings.answer.dispute')}
    </MenuItem>
  );
  if (!own) {
    return (
      <>
        {fix}
        {dispute}
      </>
    );
  }

  return (
    <>
      <MenuItem onSelect={() => onEdit?.(own.kind)}>
        {t(
          `workflowExecution.findings.answer.${
            own.kind === 'disputed' ? 'editReason' : own.text ? 'editNote' : 'addNote'
          }`,
        )}
      </MenuItem>
      {own.kind === 'disputed' ? fix : dispute}
      {removable ? (
        <MenuItem onSelect={() => onSave?.(null)}>
          {t('workflowExecution.findings.answer.remove')}
        </MenuItem>
      ) : null}
    </>
  );
}

/**
 * The person's own answer to one finding, under it: marked as fixed or disputed at once, then changed
 * from one menu. The line keeps its height, so the rows below stay where they are.
 */
export function FindingAnswerActions({
  id,
  own,
  removable,
  offered,
  saving,
  refused,
  onSave,
  onEdit,
}: {
  readonly id: string;
  /** The viewer's answer, when it is the one in force. */
  readonly own: FindingAnswer | undefined;
  readonly removable: boolean;
  /** The viewer still works on the step; without it only what was not saved is told. */
  readonly offered: boolean;
  readonly saving: boolean;
  readonly refused: RefusedAnswer | undefined;
  readonly onSave: (answer: AnswerInput) => void;
  readonly onEdit: (kind: AnswerKind) => void;
}) {
  const { t } = useTranslation();
  const problemText = useAnswerProblemText();
  const labelled = (action: 'markFixed' | 'dispute' | 'change') => {
    const label = t(`workflowExecution.findings.answer.${action}`);

    return {
      'aria-label': `${label}: ${id}`,
      children: label,
    };
  };

  return (
    <div className="grid min-w-0 gap-2 pt-1" data-finding-answer="">
      {offered || saving ? (
        <div className="flex min-h-6 flex-wrap items-center gap-x-5 gap-y-2 text-body-sm">
          {saving ? (
            <span role="status" className="text-content-muted">
              {t('workflowExecution.findings.answer.saving')}
            </span>
          ) : own ? (
            <Menu modal={false}>
              <MenuTrigger asChild>
                <TextAction {...labelled('change')} />
              </MenuTrigger>
              <MenuContent align="start">
                <AnswerItems own={own} removable={removable} onSave={onSave} onEdit={onEdit} />
              </MenuContent>
            </Menu>
          ) : (
            <>
              <TextAction
                {...labelled('markFixed')}
                onClick={() => onSave({ kind: 'addressed' })}
              />
              <TextAction {...labelled('dispute')} onClick={() => onEdit('disputed')} />
            </>
          )}
        </div>
      ) : null}
      {refused && !saving ? (
        <InlineNote tone={refused.problem === 'elsewhere' ? 'attention' : 'danger'} role="alert">
          {problemText(refused)}
        </InlineNote>
      ) : null}
    </div>
  );
}
