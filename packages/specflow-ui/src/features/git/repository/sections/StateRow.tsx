import type { ReactNode } from 'react';
import { Collapsible, cn } from '@nevo/ui';
import { HeldReason, SectionActionButton, type SectionAction } from './Section';

const NAME =
  'min-h-8 min-w-0 flex-1 py-1 text-body-sm text-content-primary pointer-coarse:min-h-11 pointer-coarse:text-body-md';

/** In line with the name of a row, after its chevron. */
export const UNDER_NAME = 'pl-5.5';

/**
 * How much there is of one thing, and the way to it: the name opens its list in place, and the button
 * beside it acts on all of it. Why the button waits stands under the name.
 */
export function StateRow({
  marker,
  label,
  isOpen,
  isMarked = false,
  onToggle,
  action,
  lead,
  children,
}: {
  readonly marker: string;
  readonly label: ReactNode;
  readonly isOpen: boolean;
  /** Closed, it holds what stands beside the page. */
  readonly isMarked?: boolean;
  readonly onToggle: (isOpen: boolean) => void;
  readonly action?: SectionAction | undefined;
  /** What to know without opening it. */
  readonly lead?: ReactNode;
  /** The list, drawn only while it is open. */
  readonly children: ReactNode;
}) {
  const reasonId = `repository-${marker}-reason`;
  const isCurrent = isMarked && !isOpen;

  return (
    <div data-repository-section={marker}>
      <Collapsible isExpanded={isOpen} onExpandedChange={onToggle} className="-ml-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Collapsible.Trigger
            className={cn(NAME, action && 'pr-0', isCurrent && 'bg-surface-selected')}
            {...(isCurrent ? { 'aria-current': true } : {})}
          >
            {label}
          </Collapsible.Trigger>
          {action ? <SectionActionButton action={action} reasonId={reasonId} /> : null}
        </div>
        <Under action={action} reasonId={reasonId} lead={lead} className="pl-8" />
        <Collapsible.Content>{isOpen ? children : null}</Collapsible.Content>
      </Collapsible>
    </div>
  );
}

/** A row with nothing to list: only its sentence and its button. */
export function PlainRow({
  marker,
  label,
  action,
  lead,
}: Pick<Parameters<typeof StateRow>[0], 'marker' | 'label' | 'action' | 'lead'>) {
  const reasonId = `repository-${marker}-reason`;

  return (
    <div data-repository-section={marker}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={cn(NAME, UNDER_NAME, 'flex items-center')}>{label}</span>
        {action ? <SectionActionButton action={action} reasonId={reasonId} /> : null}
      </div>
      <Under action={action} reasonId={reasonId} lead={lead} className={UNDER_NAME} />
    </div>
  );
}

const Under = ({
  action,
  reasonId,
  lead,
  className,
}: {
  readonly action: SectionAction | undefined;
  readonly reasonId: string;
  readonly lead: ReactNode;
  readonly className: string;
}) => (
  <div className={cn('grid gap-2 pb-1 empty:hidden', className)}>
    <HeldReason action={action} id={reasonId} />
    {lead}
  </div>
);
