import type { ReactNode } from 'react';
import { Icon, Typography, type IconGlyph } from '@nevo/ui';

const ICONS = {
  success: { icon: 'circle-check', className: 'text-status-success' },
  attention: { icon: 'triangle-alert', className: 'text-status-attention' },
  danger: { icon: 'circle-alert', className: 'text-status-danger' },
  info: { icon: 'info', className: 'text-content-muted' },
} as const satisfies Record<string, { readonly icon: IconGlyph; readonly className: string }>;

/**
 * One row of the Close dialog: the status of the operation, or a fact about it. The icon, what it
 * says, one line under it, and an action beside both, centred against them; under them when they do
 * not fit side by side. Every row has the icon size, the gap and the text column of `InlineNote`.
 */
export function Fact({
  tone = 'info',
  icon = ICONS[tone].icon,
  heading = false,
  title,
  detail,
  action,
  children,
}: {
  readonly tone?: keyof typeof ICONS;
  readonly icon?: IconGlyph;
  /** The title heads the content under it. */
  readonly heading?: boolean;
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div data-close-fact={icon} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2">
      <span className="flex h-[1lh] items-center text-body-md">
        <Icon name={icon} size="sm" aria-hidden="true" className={ICONS[tone].className} />
      </span>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="grid min-w-0 flex-1 basis-48 gap-0.5">
          <Typography
            as={heading ? 'h3' : 'p'}
            variant="body-md"
            className="font-medium [overflow-wrap:anywhere]"
          >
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
