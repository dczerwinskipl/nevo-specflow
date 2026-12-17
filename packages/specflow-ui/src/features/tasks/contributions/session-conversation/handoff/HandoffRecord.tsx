import { useTranslation } from 'react-i18next';
import { User } from 'lucide-react';
import type { IconGlyph } from '@nevo/ui';
import { productIcons } from '../../../../../shared/product-icons';
import type { HandoffModel, HandoffNext, HandoffRoute } from './deriveHandoff';
import { HandoffCommitRow, HandoffNextRow, HandoffRows, HandoffSummaryRow } from './HandoffRows';

const NEXT_ICONS: Record<HandoffNext['icon'], IconGlyph> = {
  session: productIcons.session.item,
  person: User,
  return: 'undo',
  specification: productIcons.specification.item,
};

export interface HandoffRecordProps {
  readonly model: HandoffModel;
  /** The region's accessible name ("Implementation, attempt 2"). */
  readonly label: string;
  /** The attempt's Task, for the ⋯ menu's Open the Task. */
  readonly taskId: string | undefined;
  readonly onOpenSpecification: () => void;
  readonly onOpenTask: () => void;
  /** Absent (no router): a row that would open a Session only names it. */
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
  /** Opens the commit's changes; absent: the commit row only names the commit. */
  readonly onViewChanges?: ((sha: string) => void) | undefined;
}

/**
 * The hand-off record of one ended attempt in the Session conversation (workflow-execution.md, "The hand-off record"): up
 * to three rows on the shared navigation row geometry, separated by hairlines. 1, what happened
 * ("Implementation · Done", ⋯ with the subject's routes); 2, the commit (View changes); 3, what's
 * next ("Handed off to Review", its executor). A row with nothing to say is absent.
 */
export function HandoffRecord({
  model,
  label,
  taskId,
  onOpenSpecification,
  onOpenTask,
  onOpenSession,
  onViewChanges,
}: HandoffRecordProps) {
  const { t } = useTranslation();
  const { commit, next } = model;
  const open = (route: HandoffRoute | undefined): (() => void) | undefined => {
    if (route?.kind === 'specification') {
      return onOpenSpecification;
    }

    return route?.kind === 'session' && onOpenSession
      ? () => onOpenSession(route.sessionId)
      : undefined;
  };

  return (
    <section aria-label={label} className="px-4 py-1" data-handoff-record={model.mark}>
      <HandoffRows>
        <HandoffSummaryRow
          mark={model.mark}
          step={model.step}
          result={model.result}
          secondary={model.secondary}
          menu={model.menu}
          taskId={taskId}
          onOpenSpecification={onOpenSpecification}
          onOpenTask={onOpenTask}
        />
        {commit ? <HandoffCommitRow commit={commit} onViewChanges={onViewChanges} /> : null}
        {next ? (
          <HandoffNextRow
            icon={NEXT_ICONS[next.icon]}
            // The row's text is its accessible name ("Handed off to Review Claude · Opus 5.5").
            prefix={
              next.handedOff
                ? t('workflowExecution.sessionNotice.history.handedToLabel')
                : undefined
            }
            label={next.label}
            secondary={next.secondary}
            onOpen={open(next.open)}
          />
        ) : null}
      </HandoffRows>
    </section>
  );
}
