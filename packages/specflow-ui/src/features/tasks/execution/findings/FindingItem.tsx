import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Typography, cn } from '@nevo/ui';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { DisclosureToggle } from '../../../../shared/actions';
import { FindingLine, FindingText } from './FindingStanding';
import {
  attemptIn,
  shortPlaceOf,
  type FindingMention,
  type RepeatingSignal,
} from './findingsModel';

/**
 * Where a finding comes from, on one line of a closed row: the file and its line stand for the place,
 * and the name gives way first. Assistive technology and the details have the whole place.
 */
function FindingSource({ origin, place }: { readonly origin: string; readonly place: string }) {
  const { name, line } = shortPlaceOf(place);

  return (
    <Typography as="p" variant="body-sm" className="relative flex min-w-0 text-content-muted">
      <span className="sr-only">{`${origin} · ${place}`}</span>
      <span aria-hidden className="min-w-0 truncate">
        {origin}
      </span>
      <span
        aria-hidden
        className={cn(
          'shrink-[999] truncate whitespace-pre',
          // A longer name keeps its beginning when the origin is long too.
          name.length > 10 ? 'min-w-[10ch]' : 'min-w-0',
        )}
        data-finding-place=""
      >
        {` · ${name}`}
      </span>
      <span aria-hidden className="shrink-0">
        {line}
      </span>
    </Typography>
  );
}

/**
 * One finding as a compact row: the problem in at most two lines, what repeats with it, its state with
 * what was said last in at most two lines, then its id, the step that raised it and the file and line
 * of its place. Its details open in place: the whole problem, all that was said in full, then, apart,
 * the attempts and the whole place. Used by the findings screen and the Finish dialog.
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
  readonly signals?: readonly RepeatingSignal[];
  readonly history: WorkflowHistory | undefined;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly menu?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { t } = useTranslation();
  const contentId = useId();
  const origin = [id, stepTitle].filter(Boolean).join(' · ');
  const attempts = mentions.flatMap(({ did, by }) => {
    const step = attemptIn(history, by)?.stepTitle;

    return step
      ? [t(`workflowExecution.findings.details.${did}`, { step, attempt: by.attempt })]
      : [];
  });

  return (
    <li
      className="grid min-w-0 scroll-my-2 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 border-t border-divider py-3 pl-2 first:border-t-0 focus-visible:outline-2 focus-visible:outline-focus-ring"
      // Focused when the screen was opened for this finding.
      tabIndex={-1}
      data-finding={id}
    >
      <div id={contentId} className="grid min-w-0 gap-1">
        <FindingText source={text} size={size} brief={!open} />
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
        {open ? details : state}
        {open ? (
          // The attempt that raised it names the step.
          <Typography as="p" variant="body-sm" className="pt-2 text-content-muted">
            {attempts.length > 0 ? [id, ...attempts].join(' · ') : origin}
          </Typography>
        ) : null}
      </div>
      <div
        className={cn(
          'col-span-full flex min-w-0 items-center gap-x-2 gap-y-1',
          open && 'flex-wrap',
        )}
      >
        {open ? (
          <Typography
            as="p"
            variant="body-sm"
            className="min-w-0 text-content-muted [overflow-wrap:anywhere]"
          >
            {place}
          </Typography>
        ) : (
          <FindingSource origin={origin} place={place} />
        )}
        <DisclosureToggle
          className="shrink-0"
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
      {children ? <div className="col-span-full min-w-0">{children}</div> : null}
      {menu ? <div className="col-start-2 row-start-1">{menu}</div> : null}
    </li>
  );
}
