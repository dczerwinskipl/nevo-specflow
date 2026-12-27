import type { HTMLAttributes, ReactNode } from 'react';
import { Button, Icon, Typography, cn, type IconGlyph } from '@nevo/ui';
import { SectionAddButton } from './SectionAddButton';

/**
 * A page section after the first one (Overview, Task page): the section divider, clearly stronger
 * than any divider inside a section, with 12 px on each side on a phone and 16 px from `md` up.
 * Inside a section: 8 px (`WorkspaceSection`'s gap).
 */
export const workspaceSectionDivider = 'border-t border-divider-section py-3 md:py-4';

/**
 * The page section title (owner review 2026-12-01): `section-title` in sentence case, the level above
 * every group label and row name in the section, never the small uppercase navigation label.
 */
export const workspaceSectionTitle = 'text-section-title font-sans text-content-primary';

export interface WorkspaceSectionProps extends HTMLAttributes<HTMLElement> {
  readonly id?: string;
  readonly ariaLabelledby?: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A header control: its visible or accessible name and what it does. */
export interface WorkspaceSectionHeaderControl {
  readonly label: string;
  readonly onPress: () => void;
}

export interface WorkspaceSectionHeaderProps {
  readonly id?: string;
  readonly title: string;
  readonly icon?: IconGlyph;
  /** Only where the total is exact. */
  readonly count?: number | string;
  /** The quiet "All …" link to the section's full view, when one exists. */
  readonly viewAll?: WorkspaceSectionHeaderControl;
  /** The section's add operation: the `+` {@link SectionAddButton}, its name as tooltip. */
  readonly add?: WorkspaceSectionHeaderControl;
  /** The ⋯ menu, only for operations other than viewing all and adding. */
  readonly overflow?: ReactNode;
  /** Controls of a header outside the section pattern (Now, Repository), before the pattern's. */
  readonly actions?: ReactNode;
  readonly className?: string;
  readonly headingTag?: 'h2' | 'h3' | 'h4' | 'span';
}

export function WorkspaceSectionHeader({
  id,
  title,
  icon,
  count,
  viewAll,
  add,
  overflow,
  actions,
  className,
  headingTag = 'h3',
}: WorkspaceSectionHeaderProps) {
  const hasControls = [actions, viewAll, add, overflow].some(Boolean);

  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2.5 min-h-6', className)}>
      <div className="flex items-center gap-2 min-w-0">
        {icon ? (
          <span className="flex size-5 shrink-0 items-center justify-center text-content-secondary">
            <Icon name={icon} size="sm" />
          </span>
        ) : null}
        <div className="flex items-baseline gap-2 min-w-0">
          <Typography
            as={headingTag}
            variant="section-title"
            id={id}
            tabIndex={id ? -1 : undefined}
            className="text-content-primary outline-none"
          >
            {title}
          </Typography>
          {count !== undefined ? (
            <span className="text-body-sm text-content-muted">{count}</span>
          ) : null}
        </div>
      </div>
      {hasControls ? (
        // The controls stand beside the title and never make its line taller.
        <div className="-my-1 flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {actions}
          {viewAll ? (
            <Button variant="ghost" size="sm" onClick={viewAll.onPress}>
              {viewAll.label}
            </Button>
          ) : null}
          {add ? <SectionAddButton label={add.label} onPress={add.onPress} /> : null}
          {overflow}
        </div>
      ) : null}
    </div>
  );
}

export interface WorkspaceSectionFooterProps {
  readonly children: ReactNode;
  readonly className?: string;
}

export function WorkspaceSectionFooter({ children, className }: WorkspaceSectionFooterProps) {
  if (!children) {
    return null;
  }

  return <div className={cn('pt-1.5 text-body-sm', className)}>{children}</div>;
}

export function WorkspaceSection({
  id,
  ariaLabelledby,
  className,
  children,
  ...rest
}: WorkspaceSectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={ariaLabelledby}
      className={cn('grid gap-2', className)}
      {...rest}
    >
      {children}
    </section>
  );
}

WorkspaceSection.Header = WorkspaceSectionHeader;
WorkspaceSection.Footer = WorkspaceSectionFooter;
