import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { FindingSignal, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { DisclosureToggle } from '../../../../shared/actions';
import { FindingLine, FindingText } from './FindingStanding';
import { attemptIn, type FindingMention } from './findingsModel';

/**
 * One finding as a compact row: the problem in at most two lines, its state in one, then its id,
 * the step that raised it and its place. Its details open in place: the whole problem, what was
 * said last in full and the attempts. Used by the findings screen and the Finish dialog.
 */
export function FindingItem({
  id,
  text,
  place,
  stepTitle,
  size = 'md',
  state,
  details,
  mentions = [],
  signals = [],
  history,
  open,
  onToggle,
  menu,
  children,
}: {
  readonly id: string;
  readonly text: string;
  readonly place: string;
  /** The step that raised it, the only one that verifies it; left out until its title is known. */
  readonly stepTitle?: string | undefined;
  readonly size?: 'md' | 'sm';
  /** The state in short. */
  readonly state: ReactNode;
  /** The state with what was said, instead of `state` while the details are open. */
  readonly details: ReactNode;
  readonly mentions?: readonly FindingMention[];
  /** What repeats with this finding. */
  readonly signals?: readonly FindingSignal[];
  readonly history: WorkflowHistory | undefined;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly menu?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const contentId = useId();
  const attempts = mentions.flatMap(({ did, by }) => {
    const step = attemptIn(history, by)?.stepTitle;

    return step
      ? [t(`workflowExecution.findings.details.${did}`, { step, attempt: by.attempt })]
      : [];
  });

  return (
    <li
      className="flex min-w-0 scroll-mt-2 items-start gap-2 border-t border-divider py-3 pl-2 first:border-t-0 focus-visible:outline-2 focus-visible:outline-focus-ring"
      // Focused when the screen was opened for this finding.
      tabIndex={-1}
      data-finding={id}
    >
      <div className="grid min-w-0 flex-1 gap-1">
        <div id={contentId} className="grid min-w-0 gap-1">
          <FindingText source={text} size={size} brief={!open} />
          {open ? details : state}
          {signals.map((signal, index) => (
            <FindingLine
              key={index}
              lead={t(`workflowExecution.findings.signal.${signal.kind}`, {
                count: signal.rounds,
                place: signal.place ?? place,
              })}
              leadClassName="text-status-attention"
            />
          ))}
          {open && attempts.length > 0 ? (
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {attempts.join(' · ')}
            </Typography>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Typography
            as="p"
            variant="body-sm"
            className="min-w-0 text-content-muted [overflow-wrap:anywhere]"
          >
            {[id, stepTitle, place].filter(Boolean).join(' · ')}
          </Typography>
          <DisclosureToggle
            expanded={open}
            aria-controls={contentId}
            aria-label={t(`workflowExecution.findings.details.${open ? 'hideOf' : 'showOf'}`, {
              id,
            })}
            onClick={onToggle}
          >
            {t(`workflowExecution.findings.details.${open ? 'hide' : 'show'}`)}
          </DisclosureToggle>
        </div>
        {children}
      </div>
      {menu}
    </li>
  );
}
