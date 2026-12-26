import type { ReactNode } from 'react';
import { Icon, Typography, type IconGlyph } from '@nevo/ui';

/**
 * One fact of a planned Close: a line, what explains it under it, and an action beside both, centred
 * against them; under them when they do not fit side by side.
 */
export function Fact({
  icon,
  iconClassName = 'text-content-muted',
  title,
  detail,
  action,
  children,
}: {
  readonly icon: IconGlyph;
  readonly iconClassName?: string;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div
      data-close-fact={icon}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-2 border-t border-divider pt-4 first:border-t-0 first:pt-0"
    >
      <span className="flex h-[1lh] items-center text-body-md">
        <Icon name={icon} size="sm" aria-hidden="true" className={iconClassName} />
      </span>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
          <Typography as="p" variant="body-md" className="[overflow-wrap:anywhere]">
            {title}
          </Typography>
          {detail ? (
            <Typography
              as="p"
              variant="body-sm"
              className="text-content-secondary [overflow-wrap:anywhere]"
            >
              {detail}
            </Typography>
          ) : null}
        </div>
        {action}
      </div>
      {children ? <div className="col-start-2 min-w-0">{children}</div> : null}
    </div>
  );
}
