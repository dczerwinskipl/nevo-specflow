import type { ReactNode } from 'react';
import { Icon, Typography } from '@nevo/ui';

const ICONS = {
  success: { icon: 'circle-check', className: 'text-status-success' },
  attention: { icon: 'triangle-alert', className: 'text-status-attention' },
  danger: { icon: 'circle-alert', className: 'text-status-danger' },
  info: { icon: 'info', className: 'text-content-muted' },
} as const;

/**
 * The status of the Close dialog, with its only icon: what it says, at most one short line under it,
 * and an action beside both, centred against them; under them when they do not fit side by side. What
 * else the dialog has to say is a {@link Row}. Icon size, gap and text column of `InlineNote`.
 */
export function Fact({
  tone,
  title,
  detail,
  action,
  children,
}: {
  readonly tone: keyof typeof ICONS;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { icon, className } = ICONS[tone];

  return (
    <div data-close-fact={icon} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2">
      <span className="flex h-[1lh] items-center text-body-md">
        <Icon name={icon} size="sm" aria-hidden="true" className={className} />
      </span>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
          <Typography as="p" variant="body-md" className="font-medium [overflow-wrap:anywhere]">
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
